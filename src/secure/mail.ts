import nodemailer from "nodemailer";
import type { Config } from "./env.ts";
import { HttpError } from "./http.ts";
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
