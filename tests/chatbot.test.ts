import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { loadConfig } from "../src/secure/env.ts";
import { secureIndexes } from "../src/secure/store.ts";

const origin = "http://localhost:3002";
const values = {
  WEBSITE_URL: "https://site.example.test",
  NODE_ENV: "test",
  HOST: "127.0.0.1",
  PORT: "8000",
  MONGO_URL: "mongodb://localhost/unused",
  ADMIN_ORIGIN: "http://localhost:3003",
  CORS_ORIGINS: origin + ",http://localhost:3003",
  TRUST_PROXY: "127.0.0.1",
  COOKIE_NAME: "ngt-chatbot-test",
  COOKIE_SECURE: "false",
  COOKIE_SAME_SITE: "strict",
  ACCESS_TOKEN_KEY: randomBytes(32).toString("hex"),
  DATA_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
};
let memory: MongoMemoryServer;
let server: { close(): void; address(): { port: number } };
let api: string;
let verify: typeof import("../src/chatbot/modules/contact/verify.service.ts");

const visitor = () => ({ ip: "203.0.113." + Math.ceil(Math.random() * 250), browser: randomUUID() });
const call = (path: string, body: unknown, from = visitor(), headers: Record<string, string> = {}) =>
  fetch(api + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { Origin: origin, "Content-Type": "application/json", "X-Forwarded-For": from.ip, "X-Chat-Browser": from.browser, ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

before(async () => {
  // The chatbot reads its settings when it is loaded. Blank service keys: no test may reach OpenAI or a voice service.
  Object.assign(process.env, values, { ALLOWED_ORIGINS: origin, OPENAI_API_KEY: "", SARVAM_API_KEY: "", ELEVENLABS_API_KEY: "", CARTESIA_API_KEY: "", DEEPGRAM_API_KEY: "" });
  memory = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  await mongoose.connect(memory.getUri("ngt_chatbot_test"));
  await secureIndexes();
  // @ts-expect-error The Express entry point is JavaScript.
  const { createApp } = await import("../server.js");
  verify = await import("../src/chatbot/modules/contact/verify.service.ts");
  server = await new Promise(resolve => {
    const running = createApp(loadConfig(values)).listen(0, "127.0.0.1", () => resolve(running));
  });
  api = "http://127.0.0.1:" + server.address().port + "/api/v1";
});
after(async () => {
  server?.close();
  await mongoose.disconnect();
  await memory?.stop();
});

test("the chat's public settings are served, and only to the website's own origins", async () => {
  const response = await call("/chat/config", undefined);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.enabled, true);
  assert.equal((await call("/chat/config", undefined, visitor(), { Origin: "https://elsewhere.example" })).status, 403);
});

test("without an AI key the chat answers with the Trust's own contacts", async () => {
  const from = visitor(), sessionId = randomUUID();
  const response = await call("/chat", { sessionId, message: "What is Ann Sewa?" }, from);
  assert.equal(response.status, 200);
  const text = await response.text();
  assert.match(text, /96549 00525/);
  assert.doesNotMatch(text, /mokshavoyage/i);
});

test("bad input is refused", async () => {
  assert.equal((await call("/chat", { sessionId: "x", message: "" })).status, 400);
  assert.equal((await call("/chat/start", { name: { $gt: "" } })).status, 400);
});

test("a shared address and a common name never open someone else's chat", async () => {
  const first = visitor(), sessionId = randomUUID();
  const start = async (from: typeof first, id: string) => (await (await call("/chat/start", { sessionId: id, name: "Rahul" }, from)).json()).data;
  await start(first, sessionId);
  const asked = await call("/chat", { sessionId, message: "My private question" }, first);
  assert.equal(asked.status, 200);
  await asked.text();
  // The same browser does get its chat back, so the check below is a real one
  assert.equal((await start(first, randomUUID())).sessionId, sessionId);
  const other = await start({ ip: first.ip, browser: randomUUID() }, randomUUID());
  assert.notEqual(other.sessionId, sessionId);
  assert.doesNotMatch(JSON.stringify(other), /private question/);
});

test("earlier chats of a phone number need its verified code", async () => {
  const response = await call("/chat/history", { phone: "9876543210" });
  assert.ok([400, 401, 403].includes(response.status), String(response.status));
});

test("there is no master code, and a stored code is hashed and never given back", async () => {
  const phone = "9876543210";
  for (const code of ["123456", "000000"]) assert.equal((await verify.verifyPhoneOtpService(phone, code)).success, false);
  // WhatsApp is not set up here, so nothing is sent and the answer says so without the code
  const sent = await verify.sendPhoneOtpService(phone, "CHAT_CALL");
  assert.equal(sent.success, false);
  assert.doesNotMatch(JSON.stringify(sent), /\d{6}/);
});

test("the chat is limited per visitor", async () => {
  const from = visitor();
  const statuses = await Promise.all(Array.from({ length: 60 }, () => call("/chat/start", { sessionId: randomUUID(), name: "Asha" }, from).then(r => r.status)));
  assert.ok(statuses.includes(429));
});

test("the team's chat routes stay behind the gate", async () => {
  for (const path of ["/admin/chats", "/admin/chatbot", "/admin/service-keys"]) assert.ok([401, 404].includes((await call(path, undefined)).status));
});
