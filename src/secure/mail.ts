import nodemailer from "nodemailer";
import { sha256 } from "./crypto.ts";
import { emailSuppressions, unsubscribeSignature } from "./deliveryWebhooks.ts";
import type { Config } from "./env.ts";
import { HttpError } from "./http.ts";
import { log } from "./log.ts";
import { deliveryOverride, teamAddress } from "./messageTemplates/store.ts";
import { applyEmail } from "./messageTemplates/render.ts";
import { embedEmailArtwork, renderEmail } from "./emailLayout.ts";
import type { Letter } from "./emailTemplates.ts";

interface MailAttachment {
  filename: string;
  content: Buffer;
  contentType?: string;
}

interface Extra {
  html?: string; replyTo?: string; cc?: string[]; bcc?: string[];
  attachments?: MailAttachment[];
  purpose?: "transactional" | "optional";
}

const transports = new Map<string, ReturnType<typeof nodemailer.createTransport>>();

// One pooled connection per mail setting. The password is part of the key (as a hash), so a new login saved in
// Admin → Settings → Keys & integrations opens a fresh connection and the old pool is closed.
function getTransport(config: Config) {
  const key = `${config.SMTP_HOST}:${config.SMTP_PORT}:${config.SMTP_SECURE}:${config.SMTP_USER ?? ""}:${sha256(config.SMTP_PASS ?? "").slice(0, 16)}`;
  let transport = transports.get(key);
  if (!transport) {
    for (const old of transports.values()) old.close();
    transports.clear();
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
  const { purpose = "transactional", cc, bcc, ...message } = extra;
  const normalize = (recipients: string | string[] = []) =>
    (Array.isArray(recipients) ? recipients : recipients.split(",")).map(value => value.trim().toLowerCase()).filter(Boolean);
  const list = normalize(address);
  if (!list.length) return;
  const copies = normalize(cc), blindCopies = normalize(bcc);
  const recipients = [...list, ...copies, ...blindCopies];
  const suppressions = await emailSuppressions().find(
    { _id: { $in: recipients.map(sha256) } }, { projection: { _id: 1, reason: 1 } },
  ).toArray();
  const blocked = new Set(suppressions.filter(row => purpose === "optional" || row.reason !== "unsubscribe").map(row => row._id));
  const allowed = list.filter(value => !blocked.has(sha256(value)));
  const allowedCopies = copies.filter(value => !blocked.has(sha256(value)));
  const allowedBlindCopies = blindCopies.filter(value => !blocked.has(sha256(value)));
  if (!allowed.length) {
    log.info({ event: "email_suppressed", count: list.length, purpose });
    // An essential mail blocked by a bounce/complaint is a delivery failure for the caller.
    if (purpose === "transactional") throw new HttpError(503, "Email delivery unavailable");
    return;
  }

  const unsubHeaders: Record<string, string> = {};
  if (purpose === "optional") {
    const single = allowed.length === 1 ? allowed[0] : undefined;
    if (single && config.WEBSITE_URL?.startsWith("https://")) {
      const sig = unsubscribeSignature(config.ACCESS_TOKEN_KEY, single);
      const url = config.WEBSITE_URL.replace(/\/$/, "") + "/api/v1/notifications/unsubscribe?email=" + encodeURIComponent(single) + "&sig=" + sig;
      unsubHeaders["List-Unsubscribe"] = "<mailto:" + config.SMTP_FROM + "?subject=unsubscribe>, <" + url + ">";
      unsubHeaders["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click";
    } else {
      unsubHeaders["List-Unsubscribe"] = "<mailto:" + config.SMTP_FROM + "?subject=unsubscribe>";
    }
  }
  if (message.html) {
    const embedded = embedEmailArtwork(message.html);
    message.html = embedded.html;
    if (embedded.attachments.length) message.attachments = [...(message.attachments ?? []), ...embedded.attachments];
  }
  await getTransport(config).sendMail({ from: config.SMTP_FROM, to: typeof address === "string" ? allowed.join(",") : allowed, cc: allowedCopies, bcc: allowedBlindCopies,
    subject, text, headers: unsubHeaders, ...message });
}

/** Preserve receipt attachments alongside any inline artwork. */
export async function sendLetter(
  config: Config,
  address: string | string[],
  letter: Letter,
  extra: Pick<Extra, "cc" | "bcc" | "attachments" | "purpose"> = {},
) {
  const key = letter.templateKey;
  const override = key ? await deliveryOverride(key, key.startsWith("event.") ? "website.aff.visitor" : undefined) : null;
  if (override?.enabled === false) {
    log.info({ event:"message_template_disabled", templateKey:key });
    return false;
  }
  if (key?.endsWith(".team") || (key?.startsWith("copy.am.") && key.endsWith(".staff.email"))) address = teamAddress(override,address);
  const { subject, spec } = applyEmail(letter,override?.values);
  const { html, text } = renderEmail(spec);
  return mail(config, address, subject, text, { ...extra, html, replyTo: letter.replyTo });
}
