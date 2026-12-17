import { log } from "./log.ts";
import { randomUUID } from "node:crypto";
import type { ErrorRequestHandler, Request, RequestHandler } from "express";
import { z } from "zod";

export class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const requestId: RequestHandler = (_req, res, next) => {
  res.locals.requestId = randomUUID();
  res.setHeader("X-Request-Id", res.locals.requestId);
  next();
};

export function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    const fields = [...new Set(result.error.issues.map(issue => issue.path.join(".")).filter(Boolean))];
    throw new HttpError(400, fields.length ? "Invalid fields: " + fields.join(", ") : "Invalid request");
  }
  return result.data;
}

function safeKeys(value: unknown): boolean {
  if (!value || typeof value !== "object") return true;
  return Object.entries(value).every(([key, entry]) =>
    !/[.$]/.test(key) && !["__proto__", "constructor", "prototype"].includes(key) && safeKeys(entry));
}

export const rejectUnsafeKeys: RequestHandler = (req, _res, next) => {
  if (!safeKeys(req.body) || !safeKeys(req.query)) return next(new HttpError(400, "Invalid request field"));
  next();
};

export function cookie(req: Request, name: string) {
  const pair = req.headers.cookie?.split(";").map(value => value.trim()).find(value => value.startsWith(name + "="));
  return pair?.slice(name.length + 1);
}

export const reportError: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  if (res.headersSent) return next(error);
  const sizeError = typeof error === "object" && error !== null && "type" in error && error.type === "entity.too.large";
  const jsonError = error instanceof SyntaxError && "status" in error && error.status === 400;
  const status = error instanceof HttpError ? error.status : sizeError ? 413 : jsonError ? 400 : 500;
  const message = error instanceof HttpError ? error.message : sizeError ? "Request too large" : jsonError ? "Invalid JSON" : "Request could not be completed";
  if (status >= 500) log.error({ event: "request_error", requestId: res.locals.requestId, status, err: error });
  res.status(status).json({ success: false, message, requestId: res.locals.requestId });
};
