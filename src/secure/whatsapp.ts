import { log } from "./log.ts";
import { messageTemplatesCollection } from "./messageTemplates/store.ts";
// WhatsApp delivery through Opus (plain text), the same API Moksha Sewa and IHWE use.
// Sending never throws: a WhatsApp failure must not fail the form, the payment or the caller.
// The API key travels in the URL (that is how Opus takes it), so the URL is never logged.
import type { Config } from "./env.ts";
import { type TeamInboxKey, teamNumbers } from "./teamInbox.ts";

export const OPUS_SEND_URL = "https://api.opustechnology.in/wapp/v2/api/send";
const TIMEOUT_MS = 20_000;

/** Indian 10-digit numbers get the 91 country code (a stray leading 0 is dropped first). */
export function toWhatsAppNumber(phone: string) {
  let digits = phone.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return digits.length === 10 ? "91" + digits : digits;
}

/** Last four digits only, for logs. */
const masked = (number: string) => "******" + number.slice(-4);

export const whatsappConfigured = (config: Config) =>
  Boolean(config.OPUS_API_KEY || config.MEDIA360_API_KEY);

export const media360Configured = (config: Config) => Boolean(config.MEDIA360_API_KEY);

/** The last answer each provider gave this process (none until its first call since start), shown in Message Templates */
export type ProviderHealth = { ok: boolean; at: string; reason: "invalid_key" | "rejected" | "unreachable" | null };
const providerHealth: { opus?: ProviderHealth; media360?: ProviderHealth } = {};
export const whatsappProviderHealth = () => ({ opus: providerHealth.opus ?? null, media360: providerHealth.media360 ?? null });
function recordHealth(provider: "opus" | "media360", reason: ProviderHealth["reason"]) {
  providerHealth[provider] = { ok: reason === null, at: new Date().toISOString(), reason };
}
/** A refused key, by HTTP status or by the provider's own message (Opus answers 200 with {"msg":"Invalid API Key"}) */
const keyRefused = (status: number, message: unknown) => status === 401 || status === 403 || /invalid\s*api\s*key|unauthori[sz]ed/i.test(String(message ?? ""));

/** Formats a phone string to Media360 E.164 format (+919876543210). */
export function toE164WhatsAppNumber(phone: string) {
  const digits = toWhatsAppNumber(phone);
  return /^\d{11,15}$/.test(digits) ? "+" + digits : "";
}

async function media360Request<T>(
  config: Config,
  path: string,
  options: { method?: "GET" | "POST"; body?: unknown; label: string },
): Promise<{ ok: boolean; status: number; data: T | null }> {
  if (!config.MEDIA360_API_KEY) return { ok: false, status: 0, data: null };
  try {
    const url = new URL(config.MEDIA360_API_BASE_URL.replace(/\/$/, "") + path);
    if (url.protocol !== "https:") throw new Error("HTTPS required");
    const response = await fetch(url, {
      method: options.method ?? "GET",
      headers: {
        Authorization: `Bearer ${config.MEDIA360_API_KEY}`,
        "Content-Type": "application/json",
        "ngrok-skip-browser-warning": "true",
      },
      ...(options.body !== undefined && { body: JSON.stringify(options.body) }),
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const data = (await response.json().catch(() => null)) as T | null;
    if (!response.ok) {
      log.warn({ event: "media360_http_error", label: options.label, httpStatus: response.status });
      recordHealth("media360", keyRefused(response.status, null) ? "invalid_key" : "rejected");
      return { ok: false, status: response.status, data };
    }
    recordHealth("media360", null);
    return { ok: true, status: response.status, data };
  } catch {
    log.warn({ event: "media360_unreachable", label: options.label });
    recordHealth("media360", "unreachable");
    return { ok: false, status: 0, data: null };
  }
}

export async function upsertMedia360Contact(
  config: Config,
  contact: { phone: string; name: string; consent: boolean; tags?: string[]; attributes?: Record<string, string> },
  label: string,
): Promise<boolean> {
  const phone = toE164WhatsAppNumber(contact.phone);
  if (!phone) return false;
  const res = await media360Request<{ contact?: { id?: string } }>(config, "/whatsapp/contacts", {
    method: "POST",
    body: { ...contact, phone },
    label: label + ":contact",
  });
  return res.ok;
}

export interface Media360TemplateRecord {
  id: string;
  name: string;
  status: string;
  language?: string;
  category?: string;
  rejectedReason?: string;
  rejectionReason?: string;
}

export async function resolveAppMedia360CampaignName(templateKey: string, defaultName: string): Promise<string | null> {
  const doc = await messageTemplatesCollection().findOne({ _id: templateKey, channel: "whatsapp", deletedAt: null });
  if (doc?.approvalStatus && doc.approvalStatus !== "approved") return null;
  return doc?.campaignName || defaultName;
}

export async function listMedia360Templates(config: Config, label = "templates"): Promise<Media360TemplateRecord[]> {
  const res = await media360Request<{ items?: Media360TemplateRecord[]; templates?: Media360TemplateRecord[]; data?: Media360TemplateRecord[] }>(
    config,
    "/whatsapp/templates",
    { method: "GET", label },
  );
  const items = res.data?.items ?? res.data?.templates ?? res.data?.data ?? (Array.isArray(res.data) ? res.data : []);
  return Array.isArray(items) ? items : [];
}

export async function createMedia360Template(
  config: Config,
  payload: {
    name: string;
    category: "Marketing" | "Utility" | "Authentication";
    language: string;
    body: string;
    variables: Record<string, string>;
    submit: boolean;
  },
  label = "template:create",
) {
  return media360Request<{ id?: string; status?: string }>(config, "/whatsapp/templates", {
    method: "POST",
    body: payload,
    label,
  });
}

export async function sendMedia360TemplateMessage(
  config: Config,
  payload: {
    to: string;
    type: "template";
    templateId: string;
    parameters: Record<string, string>;
    idempotencyKey: string;
  },
  label: string,
  appTemplateKey?: string,
  variableValues?: Record<string, string>,
): Promise<{ sent: boolean; retryable: boolean }> {
  let parameters = payload.parameters;
  if (appTemplateKey) {
    const appTemplate = await messageTemplatesCollection().findOne({ _id: appTemplateKey, channel: "whatsapp", deletedAt: null });
    if (appTemplateKey.startsWith("wa.am.") && !appTemplate) return { sent: false, retryable: false };
    if (appTemplate && appTemplate.approvalStatus !== "approved") return { sent: false, retryable: false };
    if (appTemplate?.params?.length && variableValues) {
      const mapped: Record<string, string> = {};
      for (const [index, raw] of appTemplate.params.entries()) {
        const value = raw.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key: string) => variableValues[key] ?? "{{" + key + "}}");
        if (!value.trim() || /\{\{\s*[a-zA-Z0-9_]+\s*\}\}/.test(value)) return { sent: false, retryable: false };
        mapped[String(index + 1)] = value;
      }
      parameters = mapped;
    }
  }
  const to = toE164WhatsAppNumber(payload.to);
  if (!to) {
    log.warn({ event: "media360_invalid_number", label });
    return { sent: false, retryable: false };
  }
  if (!config.MEDIA360_API_KEY) {
    if (config.NODE_ENV === "development") {
      log.info({ event: "media360_preview", label, to: masked(to), templateId: payload.templateId });
    }
    return { sent: false, retryable: false };
  }
  const res = await media360Request<{ id?: string; status?: string }>(config, "/whatsapp/messages", {
    method: "POST",
    body: { ...payload, parameters, to },
    label,
  });
  if (res.ok && res.data?.id) {
    log.info({ event: "media360_sent", label, to: masked(to), id: res.data.id });
    return { sent: true, retryable: false };
  }
  return { sent: false, retryable: res.status === 429 || res.status >= 500 || res.status === 0 };
}

/**
 * Sends one plain-text WhatsApp message. Resolves to true when Opus accepted it.
 * Without OPUS_API_KEY it sends nothing; development logs a delivery preview event without the message body.
 */
export async function sendWhatsApp(config: Config, phone: string, text: string, label: string): Promise<boolean> {
  const number = toWhatsAppNumber(phone);
  if (!/^\d{11,15}$/.test(number)) {
    log.warn({ event: "whatsapp_invalid_number", label });
    return false;
  }
  if (!config.OPUS_API_KEY) {
    if (config.NODE_ENV === "development") log.info({ event: "whatsapp_preview", label, to: masked(number) });
    return false;
  }
  try {
    const url = new URL(config.PUBLIC_OTP_WHATSAPP_URL ?? OPUS_SEND_URL);
    if (url.protocol !== "https:") throw new Error("HTTPS required");
    url.searchParams.set("apikey", config.OPUS_API_KEY);
    url.searchParams.set("mobile", number);
    url.searchParams.set("msg", text);
    for (let attempt = 0; attempt < 3; attempt++) {
      const response = await fetch(url, { method: "GET", redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (response.status === 429 && attempt < 2) {
        const retryAfter = Number(response.headers.get("retry-after"));
        const delayMs = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 10_000) : 1000 * 2 ** attempt;
        await new Promise(resolve => setTimeout(resolve, delayMs));
        continue;
      }
      const body = await response.text();
      let data: Record<string, unknown> | null = null;
      try { data = JSON.parse(body); } catch { /* handled below */ }
      // Opus answers with JSON; HTTP 200 with a status of false, failed, error or 0 still means nothing was sent.
      const status = String(data?.status ?? data?.Status ?? data?.success ?? "").toLowerCase();
      if (!response.ok || !data || ["false", "failed", "fail", "error", "0"].includes(status)) {
        const refused = keyRefused(response.status, data?.msg ?? data?.message);
        log.warn({ event: "whatsapp_not_sent", label, to: masked(number), httpStatus: response.status, ...(refused && { reason: "invalid_key" }) });
        recordHealth("opus", refused ? "invalid_key" : "rejected");
        return false;
      }
      log.info({ event: "whatsapp_sent", label, to: masked(number) });
      recordHealth("opus", null);
      return true;
    }
    recordHealth("opus", "rejected");
    return false;
  } catch {
    log.warn({ event: "whatsapp_unreachable", label, to: masked(number) });
    recordHealth("opus", "unreachable");
    return false;
  }
}

/** One alert to the numbers of the team that owns the form (teamInbox.ts). Logs once when no number is configured. */
export function alertTeam(config: Config, team: TeamInboxKey, text: string, label: string) {
  const numbers = teamNumbers(config, team);
  if (!numbers.length) {
    log.info({ event: "whatsapp_team_skipped", label, reason: "No team number is set" });
    return;
  }
  for (const number of numbers) void import("./messageTemplates/delivery.ts").then(({ sendManaged }) =>
    sendManaged(config, number, text, label + ":team", "wa.admin.alert", { message: text }),
  );
}
