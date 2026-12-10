// WhatsApp delivery through Opus (plain text), the same API Moksha Sewa and IHWE use.
// Sending never throws: a WhatsApp failure must not fail the form, the payment or the caller.
// The API key travels in the URL (that is how Opus takes it), so the URL is never logged.
import type { Config } from "./env.ts";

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

export const whatsappConfigured = (config: Config) => Boolean(config.OPUS_API_KEY);

/**
 * Sends one plain-text WhatsApp message. Resolves to true when Opus accepted it.
 * Without OPUS_API_KEY it sends nothing; in development the message is printed instead, so it can be checked locally.
 */
export async function sendWhatsApp(config: Config, phone: string, text: string, label: string): Promise<boolean> {
  const number = toWhatsAppNumber(phone);
  if (!/^\d{11,15}$/.test(number)) {
    console.warn(JSON.stringify({ event: "whatsapp_invalid_number", label }));
    return false;
  }
  if (!config.OPUS_API_KEY) {
    if (config.NODE_ENV === "development") console.info(JSON.stringify({ event: "whatsapp_preview", label, to: masked(number) }) + "\n" + text);
    return false;
  }
  try {
    const url = new URL(config.PUBLIC_OTP_WHATSAPP_URL ?? OPUS_SEND_URL);
    if (url.protocol !== "https:") throw new Error("HTTPS required");
    url.searchParams.set("apikey", config.OPUS_API_KEY);
    url.searchParams.set("mobile", number);
    url.searchParams.set("msg", text);
    const response = await fetch(url, { method: "GET", redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
    const body = await response.text();
    let data: Record<string, unknown> | null = null;
    try { data = JSON.parse(body); } catch { /* handled below */ }
    // Opus answers with JSON; HTTP 200 with a status of false, failed, error or 0 still means nothing was sent.
    const status = String(data?.status ?? data?.Status ?? data?.success ?? "").toLowerCase();
    if (!response.ok || !data || ["false", "failed", "fail", "error", "0"].includes(status)) {
      console.warn(JSON.stringify({ event: "whatsapp_not_sent", label, to: masked(number), httpStatus: response.status }));
      return false;
    }
    console.info(JSON.stringify({ event: "whatsapp_sent", label, to: masked(number) }));
    return true;
  } catch {
    console.warn(JSON.stringify({ event: "whatsapp_unreachable", label, to: masked(number) }));
    return false;
  }
}

/** One alert to every team number (ADMIN_WHATSAPP_NUMBERS). Logs once when no team number is configured. */
export function alertTeam(config: Config, text: string, label: string) {
  const numbers = config.ADMIN_WHATSAPP_NUMBERS;
  if (!numbers.length) {
    console.info(JSON.stringify({ event: "whatsapp_team_skipped", label, reason: "ADMIN_WHATSAPP_NUMBERS is not set" }));
    if (config.NODE_ENV === "development" && !config.OPUS_API_KEY) console.info(text);
    return;
  }
  for (const number of numbers) void sendWhatsApp(config, number, text, label + ":team");
}
