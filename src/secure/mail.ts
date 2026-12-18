import nodemailer from "nodemailer";
import { sha256 } from "./crypto.ts";
import { emailSuppressions, unsubscribeSignature } from "./deliveryWebhooks.ts";
import type { Config } from "./env.ts";
import { HttpError } from "./http.ts";
import { log } from "./log.ts";
import { renderEmail } from "./emailLayout.ts";
import type { Letter } from "./emailTemplates.ts";

interface MailAttachment {
  filename: string;
  content: Buffer;
  contentType?: string;
}

interface Extra {
  html?: string; replyTo?: string; cc?: string[]; bcc?: string[];
  attachments?: MailAttachment[];
}

const transports = new Map<string, ReturnType<typeof nodemailer.createTransport>>();

function getTransport(config: Config) {
  const key = `${config.SMTP_HOST}:${config.SMTP_PORT}:${config.SMTP_SECURE}:${config.SMTP_USER ?? ""}`;
  let transport = transports.get(key);
  if (!transport) {
    transport = nodemailer.createTransport({
      pool: true,
      maxConnections: 5,
      maxMessages: 100,
      host: config.SMTP_HOST,
      port: config.SMTP_PORT,
      secure: config.SMTP_SECURE,
      requireTLS: config.NODE_ENV === "production" && !config.SMTP_SECURE,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 10_000,
      auth: config.SMTP_USER && config.SMTP_PASS ? { user: config.SMTP_USER, pass: config.SMTP_PASS } : undefined,
    });
    transports.set(key, transport);
  }
  return transport;
}

export async function mail(config: Config, address: string | string[], subject: string, text: string, extra: Extra = {}) {
  if (!config.SMTP_HOST || !config.SMTP_FROM) throw new HttpError(503, "Email is not configured");
  const list = (Array.isArray(address) ? address : [address]).map(a => a.trim().toLowerCase()).filter(Boolean);
  if (!list.length) return;
  if (config.NODE_ENV !== "test") {
    const suppressed = await emailSuppressions().find({ _id: { $in: list.map(sha256) } }, { projection: { _id: 1 } }).toArray().catch(() => []);
    const blocked = new Set(suppressed.map(s => s._id));
    const allowed = list.filter(a => !blocked.has(sha256(a)));
    if (!allowed.length) {
      log.info({ event: "email_suppressed", count: list.length });
      return;
    }
    address = Array.isArray(address) ? allowed : allowed[0];
  }
  const single = typeof address === "string" ? address : list.length === 1 ? list[0] : undefined;
  const unsubHeaders: Record<string, string> = {};
  if (single && config.WEBSITE_URL?.startsWith("https://")) {
    const sig = unsubscribeSignature(config.ACCESS_TOKEN_KEY, single);
    const url = `${config.WEBSITE_URL.replace(/\/$/, "")}/api/v1/notifications/unsubscribe?email=${encodeURIComponent(single)}&sig=${sig}`;
    unsubHeaders["List-Unsubscribe"] = `<mailto:${config.SMTP_FROM}?subject=unsubscribe>, <${url}>`;
    unsubHeaders["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click";
  } else {
    unsubHeaders["List-Unsubscribe"] = `<mailto:${config.SMTP_FROM}?subject=unsubscribe>`;
  }
  await getTransport(config).sendMail({ from: config.SMTP_FROM, to: address, subject, text, headers: unsubHeaders, ...extra });
}

/** Renders the branded email. Artwork is loaded by the HTML body, so it adds no message attachments. */
export function sendLetter(
  config: Config,
  address: string | string[],
  letter: Letter,
  extra: Pick<Extra, "cc" | "bcc" | "attachments"> = {},
) {
  const { html, text } = renderEmail(letter.spec);
  return mail(config, address, letter.subject, text, { ...extra, html, replyTo: letter.replyTo });
}
