/* The chatbot's log lines, through the backend's own logger (src/secure/log.ts). Its texts are cut short, and phone numbers
   and email addresses in them are masked. */
import { log } from "../../secure/log.ts";

const clean = (value: unknown) =>
  (value instanceof Error ? value.message : typeof value === "string" ? value : JSON.stringify(value) ?? "")
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[email]")
    .replace(/(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}/g, "[phone]")
    .slice(0, 500);
const write = (level: "error" | "warn" | "info" | "debug") => (message: unknown, ...rest: unknown[]) =>
  log[level]({ event: "chatbot", message: [message, ...rest].map(clean).join(" ") });

export const logger = { error: write("error"), warn: write("warn"), info: write("info"), http: write("debug"), debug: write("debug") };
