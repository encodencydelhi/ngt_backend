import pino, { type DestinationStream } from "pino";
import { logLevelSchema, defaultLogLevel, type LogLevel } from "./env.ts";

const privateFields = ["password", "token", "accessToken", "refreshToken", "code", "otp", "totp", "secret", "authorization", "cookie", "pan", "aadhaar", "email", "mobile", "phone"];
const duplicateKeyMessage = /\b(?:E11000|E11001)\b|\bduplicate key\b|\bdup key\b/i;
const emailInText = /[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi;
const duplicateMessage = "MongoDB duplicate key error";

function safeErrorCode(value: unknown): value is string | number {
  return typeof value === "number" && Number.isSafeInteger(value) || typeof value === "string" && /^[A-Z][A-Z0-9_]{1,63}$/.test(value);
}

function sanitizeMessage(value: unknown) {
  if (typeof value !== "string") return value;
  return duplicateKeyMessage.test(value) ? duplicateMessage : value.replace(emailInText, "[redacted]");
}

function sanitizeStack(value: unknown, duplicate = false) {
  if (typeof value !== "string") return undefined;
  const stack = duplicate || duplicateKeyMessage.test(value) ? [duplicateMessage, ...value.split("\n").filter(line => /^\s+at\s/.test(line))].join("\n") : value;
  return stack.replace(emailInText, "[redacted]");
}

function serializeError(error: unknown) {
  if (!error || typeof error !== "object") return { message: sanitizeMessage(String(error)) };
  const details = error as Record<string, unknown>;
  const duplicate = details.code === 11000 || details.code === 11001 || typeof details.message === "string" && duplicateKeyMessage.test(details.message);
  // Mongo errors can carry the entire duplicate value in keyValue, errorResponse,
  // message and stack. Keep diagnostic metadata without serializing raw fields.
  return {
    type: error instanceof Error ? error.constructor.name : sanitizeMessage(details.name),
    message: duplicate ? duplicateMessage : sanitizeMessage(details.message),
    stack: sanitizeStack(details.stack, duplicate),
    ...(safeErrorCode(details.code) && { code: details.code }),
    status: typeof details.status === "number" ? details.status : undefined,
  };
}

export function createLogger(level: LogLevel, destination?: DestinationStream) {
  return pino(
    {
      level,
      base: { service: "ngt_backend" },
      formatters: { level: label => ({ level: label }) },
      serializers: { err: serializeError, msg: sanitizeMessage, message: sanitizeMessage, error: sanitizeMessage, stack: sanitizeStack },
      redact: {
        paths: [...privateFields, ...privateFields.map(field => "*." + field), "err.code", "headers.authorization", "headers.cookie"],
        censor: (value, path) => path.length === 2 && path[0] === "err" && path[1] === "code" && safeErrorCode(value) ? value : "[redacted]",
      },
    },
    destination ?? process.stdout,
  );
}

const configured = logLevelSchema.safeParse(process.env.LOG_LEVEL);
export const log = createLogger(configured.success ? configured.data : defaultLogLevel(process.env.NODE_ENV));
