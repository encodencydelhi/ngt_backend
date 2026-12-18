import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import { after, before, test } from "node:test";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { loadConfig } from "../src/secure/env.ts";
import { createHealth } from "../src/secure/health.ts";
import { createShutdown } from "../src/secure/shutdown.ts";
// @ts-expect-error The Express entry point is JavaScript.
import { createApp } from "../server.js";

const origin = "http://localhost:3003";
const config = loadConfig({
  WEBSITE_URL: "https://site.example.test",
  NODE_ENV: "test",
  HOST: "127.0.0.1",
  PORT: "8000",
  MONGO_URL: "mongodb://localhost/unused",
  ADMIN_ORIGIN: origin,
  CORS_ORIGINS: origin,
  COOKIE_NAME: "ngt-health-test",
  COOKIE_SECURE: "false",
  COOKIE_SAME_SITE: "strict",
  ACCESS_TOKEN_KEY: randomBytes(32).toString("hex"),
  DATA_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
});
let memory: MongoMemoryServer;

before(async () => {
  memory = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  await mongoose.connect(memory.getUri("ngt_health_test"));
});
after(async () => {
  await mongoose.disconnect();
  await memory?.stop();
});
const url = (server: Server) => {
  const address = server.address();
  assert(address && typeof address !== "string");
  return "http://127.0.0.1:" + address.port;
};
const listen = (server: Server) => new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
const close = (server: Server) => new Promise<void>(resolve => server.close(() => resolve()));

test("liveness and Mongo readiness are root routes, remain private and mark unavailable on shutdown", async context => {
  const health = createHealth();
  const server = createServer(createApp(config, { health }));
  await listen(server);
  context.after(() => close(server));
  const base = url(server);
  for (const [path, status] of [
    ["healthz", "ok"],
    ["readyz", "ready"],
  ] as const) {
    const response = await fetch(base + "/" + path, { headers: { Origin: "https://unlisted.example" } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(await response.json(), { status });
  }
  assert.equal(await (await fetch(base)).text(), "Server Running");
  health.markShuttingDown();
  const response = await fetch(base + "/readyz");
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { status: "unavailable" });
});

test("health does not ping, readiness caches failures and shares concurrent probes", async context => {
  let pings = 0;
  const health = createHealth(async () => {
    pings++;
    throw new Error("private database error");
  });
  const server = createServer(createApp(config, { health }));
  await listen(server);
  context.after(() => close(server));
  const base = url(server);
  assert.deepEqual(await (await fetch(base + "/healthz")).json(), { status: "ok" });
  assert.equal(pings, 0);
  const responses = await Promise.all(Array.from({ length: 4 }, () => fetch(base + "/readyz")));
  for (const response of responses) {
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { status: "unavailable" });
  }
  assert.equal(pings, 1);
  health.markShuttingDown();
  assert.equal((await fetch(base + "/readyz")).status, 503);
  assert.equal(pings, 1);
});

test("graceful shutdown refuses new connections, drains a request and stops timers before disconnect", async context => {
  let entered!: () => void, release!: () => void;
  const inFlight = new Promise<void>(resolve => {
    entered = resolve;
  });
  const finish = new Promise<void>(resolve => {
    release = resolve;
  });
  const server = createServer(async (_req, res) => {
    entered();
    await finish;
    res.end("finished");
  });
  await listen(server);
  const base = url(server);
  const response = fetch(base);
  await inFlight;
  let stops = 0,
    disconnected = 0,
    code: number | undefined;
  let ready = true,
    timers = 0,
    cleared = 0,
    forced: number | undefined;
  const handles: NodeJS.Timeout[] = [];
  context.after(() => handles.forEach(handle => clearTimeout(handle)));
  const shutdown = createShutdown({
    server,
    markNotReady: () => {
      ready = false;
    },
    stopTimers: [
      () => {
        stops++;
      },
    ],
    disconnect: async () => {
      disconnected++;
    },
    timeoutMs: 4000,
    setExitCode: value => {
      code = value;
    },
    exit: value => { forced = value; },
    setTimer: (callback, ms) => {
      const handle = setTimeout(callback, ms);
      handles.push(handle);
      timers++;
      return handle;
    },
    clearTimer: timer => {
      cleared++;
      clearTimeout(timer);
    },
  });
  const done = shutdown("test");
  try {
    assert.equal(ready, false);
    assert.equal(stops, 1);
    assert.equal(disconnected, 0);
    assert.equal(server.listening, false);
    await assert.rejects(fetch(base, { signal: AbortSignal.timeout(1000) }));
  } finally {
    release();
  }
  assert.equal(await (await response).text(), "finished");
  await done;
  assert.equal(disconnected, 1);
  assert.equal(timers, 2);
  assert.equal(cleared, 1);
  assert.equal(handles[0].hasRef(), false);
  assert.equal(forced, undefined);
  assert.equal(code, 0);
});

test("drain deadline closes outstanding connections and a repeated signal requests immediate failure exit", async context => {
  let entered!: () => void;
  const inFlight = new Promise<void>(resolve => {
    entered = resolve;
  });
  const server = createServer(() => entered());
  await listen(server);
  const response = fetch(url(server)).catch(error => error);
  await inFlight;
  let disconnects = 0,
    forced: number | undefined,
    completed: number | undefined;
  const handles: NodeJS.Timeout[] = [];
  context.after(() => handles.forEach(handle => clearTimeout(handle)));
  const shutdown = createShutdown({
    server,
    markNotReady: () => {},
    stopTimers: [],
    timeoutMs: 20,
    setTimer: (callback, ms) => { const handle = setTimeout(callback, ms); handles.push(handle); return handle; },
    disconnect: async () => {
      disconnects++;
    },
    exit: code => {
      forced = code;
    },
    setExitCode: code => {
      completed = code;
    },
  });
  const done = shutdown("first");
  await shutdown("second");
  assert.equal(forced, 1);
  await done;
  assert((await response) instanceof Error);
  assert.equal(disconnects, 1);
  assert.equal(completed, 0);
});

test("shutdown watchdog bounds a stalled disconnect and exits if a handle keeps the completed process alive", async () => {
  for (const complete of [false, true]) {
    const server = createServer();
    await listen(server);
    const scheduled = new Map<number, { callback: () => void; ms: number }>();
    let nextTimer = 0, forced: number | undefined, exitCode: number | undefined;
    let entered!: () => void, release!: () => void;
    const disconnectEntered = new Promise<void>(resolve => { entered = resolve; });
    const finishDisconnect = new Promise<void>(resolve => { release = resolve; });
    const shutdown = createShutdown({
      server, markNotReady: () => {}, stopTimers: [], timeoutMs: 8000,
      disconnect: async () => { entered(); await finishDisconnect; },
      exit: code => { forced = code; }, setExitCode: code => { exitCode = code; },
      setTimer: (callback, ms) => { scheduled.set(++nextTimer, { callback, ms }); return nextTimer; },
      clearTimer: timer => { if (typeof timer === "number") scheduled.delete(timer); },
    });
    const done = shutdown("SIGTERM");
    await disconnectEntered;
    const watchdog = [...scheduled.values()].find(timer => timer.ms === 9000);
    assert(watchdog);
    if (complete) {
      release();
      await done;
      assert.equal(exitCode, 0);
    }
    watchdog.callback();
    assert.equal(forced, complete ? 0 : 1);
    if (!complete) { release(); await done; }
  }
});
