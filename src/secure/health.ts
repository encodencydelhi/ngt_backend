import { Router } from "express";
import { z } from "zod";
import { parse } from "./http.ts";
import { database } from "./store.ts";

const empty = z.strictObject({});

export function createHealth(
  ping = async () => {
    await database().command({ ping: 1 }, { timeoutMS: 1500 });
  },
) {
  const router = Router();
  let shuttingDown = false;
  let cached: { ready: boolean; until: number } | undefined;
  let pending: Promise<boolean> | undefined;

  function checkReadiness() {
    if (cached && cached.until > Date.now()) return Promise.resolve(cached.ready);
    pending ??= Promise.resolve()
      .then(ping)
      .then(
        () => true,
        () => false,
      )
      .then(ready => {
        cached = { ready, until: Date.now() + 2000 };
        return ready;
      })
      .finally(() => {
        pending = undefined;
      });
    return pending;
  }

  router.get("/healthz", (req, res) => {
    res.set("Cache-Control", "no-store");
    parse(empty, req.query);
    res.json({ status: "ok" });
  });

  router.get("/readyz", async (req, res) => {
    res.set("Cache-Control", "no-store");
    parse(empty, req.query);
    const ready = !shuttingDown && (await checkReadiness()) && !shuttingDown;
    res.status(ready ? 200 : 503).json({ status: ready ? "ready" : "unavailable" });
  });

  return {
    router,
    markShuttingDown() {
      shuttingDown = true;
    },
  };
}
