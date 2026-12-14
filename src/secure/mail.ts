import nodemailer from "nodemailer";
import type { Config } from "./env.ts";
import { HttpError } from "./http.ts";
import { emailAttachments, renderEmail } from "./emailLayout.ts";
import type { Letter } from "./emailTemplates.ts";

interface Extra {
  html?: string; replyTo?: string; cc?: string[]; bcc?: string[];
  attachments?: Array<{ filename: string; content: Buffer; cid?: string; contentType?: string; contentDisposition?: "inline" | "attachment" }>;
}

export async function mail(config: Config, address: string | string[], subject: string, text: string, extra: Extra = {}) {
  if (!config.SMTP_HOST || !config.SMTP_FROM) throw new HttpError(503, "Email is not configured");
  const transport = nodemailer.createTransport({
    host: config.SMTP_HOST,
    port: config.SMTP_PORT,
    secure: config.SMTP_SECURE,
    requireTLS: config.NODE_ENV === "production" && !config.SMTP_SECURE,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 10_000,
    auth: config.SMTP_USER && config.SMTP_PASS ? { user: config.SMTP_USER, pass: config.SMTP_PASS } : undefined,
  });
  await transport.sendMail({ from: config.SMTP_FROM, to: address, subject, text, ...extra });
}

/** Sends one of the designed NGT emails (HTML + plain-text alternative + inline images). */
export function sendLetter(config: Config, address: string, letter: Letter) {
  const { html, text } = renderEmail(letter.spec, "email");
  return mail(config, address, letter.subject, text, { html, replyTo: letter.replyTo, attachments: emailAttachments() });
}
