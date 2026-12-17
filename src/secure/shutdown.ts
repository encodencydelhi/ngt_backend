import { log } from "./log.ts";
import type { Server } from "node:http";
import { setTimeout, clearTimeout } from "node:timers";

type ShutdownDeps = {
  server: Pick<Server, "close" | "closeIdleConnections" | "closeAllConnections">;
  markNotReady: () => void;
  stopTimers: (() => void)[];
  disconnect: () => Promise<unknown>;
  timeoutMs: number;
  setExitCode?: (code: number) => void;
  exit?: (code: number) => void;
  setTimer?: (callback: () => void, ms: number) => number | NodeJS.Timeout;
  clearTimer?: (timer: number | NodeJS.Timeout) => void;
};

export function createShutdown(deps: ShutdownDeps) {
  let started = false;
  const exit = deps.exit ?? (code => process.exit(code));
  const setExitCode =
    deps.setExitCode ??
    (code => {
      process.exitCode = code;
    });
  const setTimer = deps.setTimer ?? setTimeout;
  const clearTimer = deps.clearTimer ?? clearTimeout;

  async function shutdown(reason: string, code = 0) {
    if (started) {
      exit(1);
      return;
    }
    started = true;
    let completed = false;
    // Leave the watchdog unreferenced so normal shutdown can exit naturally.
    // It still enforces a deadline if Mongo or another open handle keeps us alive.
    const watchdog = setTimer(() => {
      const exitCode = completed ? code : 1;
      log.warn({ event: "shutdown_forced_exit", exitCode, completed });
      exit(exitCode);
    }, Math.min(deps.timeoutMs + 1000, 9500));
    if (typeof watchdog !== "number") watchdog.unref();
    log.info({ event: "shutdown_started", reason });
    deps.markNotReady();
    const closed = new Promise<void>(resolve => {
      deps.server.close(() => resolve());
    });
    let timer: number | NodeJS.Timeout | undefined;
    try {
      deps.server.closeIdleConnections();
      for (const stop of deps.stopTimers) stop();
      const deadline = new Promise<void>(resolve => {
        timer = setTimer(resolve, deps.timeoutMs);
      });
      await Promise.race([closed, deadline]);
    } catch {
      code = 1;
      log.error({ event: "shutdown_drain_failed" });
    } finally {
      if (timer !== undefined) clearTimer(timer);
      deps.server.closeAllConnections();
      try {
        await deps.disconnect();
      } catch {
        code = 1;
        log.error({ event: "shutdown_disconnect_failed" });
      }
      log.info({ event: "shutdown_complete", exitCode: code });
      setExitCode(code);
      completed = true;
    }
  }

  return shutdown;
}

export function registerShutdown(deps: ShutdownDeps) {
  const shutdown = createShutdown(deps);
  const terminate = () => void shutdown("SIGTERM");
  const interrupt = () => void shutdown("SIGINT");
  const fatal = (error: unknown) => {
    log.error({ event: "fatal", err: error, message: error instanceof Error ? error.message : String(error), stack: error instanceof Error ? error.stack : undefined });
    void shutdown("fatal", 1);
  };
  process.on("SIGTERM", terminate);
  process.on("SIGINT", interrupt);
  process.on("unhandledRejection", fatal);
  process.on("uncaughtException", fatal);
}
