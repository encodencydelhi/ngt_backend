import { log } from "../log.ts";
import { createHash } from "node:crypto";
import { v2 as cloudinary } from "cloudinary";
import { HttpError } from "../http.ts";
import { DEFAULT_MAIN_MODEL, runtimeEnv } from "../runtimeSettings.ts";

/*
 * What the Media Feed module needs from the rest of the backend, in one place: its optional keys, a logger, Cloudinary
 * and the error type. Every key is optional: without one, that source or feature says so in Admin → Media Feed.
 */

// Admin → Settings → Keys & integrations first, then .env (Cloudinary and the data key are .env only)
const value = runtimeEnv;

export const env = {
  get OPENAI_API_KEY() { return value("OPENAI_API_KEY"); },
  get OPENAI_MODEL() { return value("OPENAI_MODEL") ?? DEFAULT_MAIN_MODEL; },
  // signs the admin's 30-minute links to our saved copies; derived, so the data key itself never leaves this process
  get ENCRYPTION_KEY() {
    const key = value("DATA_ENCRYPTION_KEY");
    if (!key) throw new Error("DATA_ENCRYPTION_KEY is not set");
    return createHash("sha256").update("ngt-media-copy:" + key).digest("hex");
  },
};

const write = (level: "info" | "warn" | "error", message: string) =>
  log[level]({ event: "media_feed", message: message.slice(0, 500) });

export const logger = {
  info: (message: string) => write("info", message),
  warn: (message: string) => write("warn", message),
  error: (message: string) => write("error", message),
};

export function isCloudinaryConfigured() {
  return Boolean(value("CLOUDINARY_NAME") && value("CLOUDINARY_API_KEY") && value("CLOUDINARY_API_SECRET"));
}

let configured = false;
function configure() {
  if (configured || !isCloudinaryConfigured()) return;
  cloudinary.config({ cloud_name: value("CLOUDINARY_NAME"), api_key: value("CLOUDINARY_API_KEY"), api_secret: value("CLOUDINARY_API_SECRET"), secure: true });
  configured = true;
}

// Configured on first use: the keys come from .env, loaded before any request.
const lazy = {
  get uploader() { configure(); return cloudinary.uploader; },
  get utils() { configure(); return cloudinary.utils; },
};
export default lazy;

export class ApiError extends HttpError {
  static notFound(message: string) { return new ApiError(404, message); }
  static badRequest(message: string) { return new ApiError(400, message); }
}
