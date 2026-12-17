import pino, { type DestinationStream } from "pino";
import { logLevelSchema, defaultLogLevel, type LogLevel } from "./env.ts";

const privateFields = ["password", "token", "accessToken", "refreshToken", "code", "otp", "totp", "secret", "authorization", "cookie", "pan", "aadhaar", "email", "mobile", "phone"];

export function createLogger(level: LogLevel, destination?: DestinationStream) {
  return pino(
    {
      level,
      base: { service: "ngt_backend" },
      formatters: { level: label => ({ level: label }) },
      redact: {
        paths: [...privateFields, ...privateFields.map(field => "*." + field), "headers.authorization", "headers.cookie"],
        censor: "[redacted]",
      },
    },
    destination ?? process.stdout,
  );
}

const configured = logLevelSchema.safeParse(process.env.LOG_LEVEL);
export const log = createLogger(configured.success ? configured.data : defaultLogLevel(process.env.NODE_ENV));
