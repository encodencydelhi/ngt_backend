import nodemailer from "nodemailer";
import { sha256 } from "./crypto.ts";
import { emailSuppressions, unsubscribeSignature } from "./deliveryWebhooks.ts";
import type { Config } from "./env.ts";
import { HttpError } from "./http.ts";
import { log } from "./log.ts";
import { resolveMessageTemplateOverride } from "./messageTemplates.ts";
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
  purpose?: "transactional" | "optional";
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
  await getTransport(config).sendMail({ from: config.SMTP_FROM, to: typeof address === "string" ? allowed.join(",") : allowed, cc: allowedCopies, bcc: allowedBlindCopies,
    subject, text, headers: unsubHeaders, ...message });
}

function interpolateTemplate(text: string, vars: Record<string, string>): string {
  return text.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, key: string) => vars[key] ?? match);
}

/** Renders the branded email. Artwork is loaded by the HTML body, so it adds no message attachments. */
export async function sendLetter(
  config: Config,
  address: string | string[],
  letter: Letter,
  extra: Pick<Extra, "cc" | "bcc" | "attachments" | "purpose"> = {},
) {
  let subject = letter.subject;
  let spec = letter.spec;
  if (letter.templateKey) {
    try {
      const override = await resolveMessageTemplateOverride(letter.templateKey);
      if (override) {
        if (!override.enabled) {
          log.info({ event: "message_template_disabled", templateKey: letter.templateKey });
          return;
        }
        const vals = override.values;
        if (vals) {
          const vars = letter.templateVars ?? {};
          const fill = (v: string) => interpolateTemplate(v, vars);
        if (vals.subject?.trim()) subject = fill(vals.subject.trim());
        const paragraphs = vals.intro?.trim()
          ? fill(vals.intro).split(/\n{2,}/).map(p => p.trim()).filter(Boolean)
          : undefined;
        spec = {
          ...spec,
          ...(vals.heading?.trim() ? { headline: fill(vals.heading.trim()) } : {}),
          ...(vals.headlineAccent !== undefined ? { headlineAccent: fill(vals.headlineAccent) } : {}),
          ...(paragraphs?.length ? { intro: paragraphs } : {}),
          ...(vals.outro?.trim() ? { note: fill(vals.outro.trim()) } : {}),
          ...(vals.heroImage?.trim() ? { heroImageUrl: vals.heroImage.trim() } : {}),
          ...(vals.logoUrl?.trim() ? { logoUrl: vals.logoUrl.trim() } : {}),
          ...(vals.accentColor?.trim() ? { accentColor: vals.accentColor.trim() } : {}),
          ...(vals.bgColor?.trim() ? { bgColor: vals.bgColor.trim() } : {}),
          ...(vals.cardBg?.trim() ? { cardBg: vals.cardBg.trim() } : {}),
          ...(vals.heroBg?.trim() ? { heroBg: vals.heroBg.trim() } : {}),
          ...(vals.footerBg?.trim() ? { footerBg: vals.footerBg.trim() } : {}),
          ...(vals.borderColor?.trim() ? { borderColor: vals.borderColor.trim() } : {}),
          ...(vals.accentBorderColor?.trim() ? { accentBorderColor: vals.accentBorderColor.trim() } : {}),
          ...(vals.textColor?.trim() ? { textColor: vals.textColor.trim() } : {}),
          ...(vals.mutedColor?.trim() ? { mutedColor: vals.mutedColor.trim() } : {}),
          ...(vals.headingColor?.trim() ? { headingColor: vals.headingColor.trim() } : {}),
          ...(vals.eyebrowColor?.trim() ? { eyebrowColor: vals.eyebrowColor.trim() } : {}),
          ...(vals.footerTextColor?.trim() ? { footerTextColor: vals.footerTextColor.trim() } : {}),
        };
        }
      }
    } catch (err) {
      log.warn({ event: "message_template_apply_failed", templateKey: letter.templateKey, err: err instanceof Error ? err.message : String(err) });
    }
  }
  const { html, text } = renderEmail(spec);
  return mail(config, address, subject, text, { ...extra, html, replyTo: letter.replyTo });
}
