import { deliveryOverride, serviceCode } from "./store.ts";
import type { TemplateOverride } from "./types.ts";
import { fill } from "./render.ts";
import { safeVisitorMessage } from "./visitorText.ts";
import type { Config } from "../env.ts";
import { log } from "../log.ts";
import { listMedia360Templates, media360Configured, sendMedia360TemplateMessage, sendWhatsApp } from "../whatsapp.ts";

export type Delivery = {
  email?: { subject: string; text: string; html: string };
  key: string;
  override: TemplateOverride | null;
  vars: Record<string, string>;
  optedIn?: boolean;
  /** Set when the fee is another one than the approved wording has typed in: that usual amount. vars.amount is the real fee. */
  writtenFee?: string;
};

export async function copyDelivery(
  prefix: string,
  code: unknown,
  channel: string,
  name: string,
  reference: string,
  optedIn = false,
): Promise<Delivery> {
  const email = channel.endsWith("Email");
  const team = channel.startsWith("staff");
  const part = prefix + "." + String(code).toLowerCase() + "." + (team ? "staff" : "visitor");
  const key = email ? "copy." + part + ".email" : "wa." + part;
  const base = (email ? "website." : "wa.") + serviceCode(prefix) + (team ? ".team" : ".visitor");
  const override = await deliveryOverride(key, base);
  return { key, override, vars: { name: team ? "Team" : name, reference }, optedIn };
}

// Copy only values already used by this audience's approved wording.
export function bindVariables(context: Delivery | undefined, values: Record<string, unknown>, ...sources: string[]) {
  if (!context) return;
  for (const [, key] of sources.join(" ").matchAll(/\{\{\s*(\w+)\s*\}\}/g)) {
    if (Object.hasOwn(values, key) && values[key] != null) context.vars[key] = String(values[key]);
  }
}

export function whatsappText(d: Delivery, original: string) {
  const text = d.override?.opusBody?.trim() || d.override?.body?.trim();
  return text ? fill(text, d.vars) : original;
}

/** The saved provider campaign, or the built-in one of this message */
async function withCampaign(config: Config, key: string, override: TemplateOverride | null) {
  if (key === "wa.careers.otp" || !media360Configured(config) || (override?.campaignName !== undefined && override.params)) return override;
  const { campaignDefaults } = await import("../messageTemplates.ts");
  const defaults = campaignDefaults(key);
  if (!defaults) return override;
  return {
    enabled: true,
    ...override,
    campaignName: override?.campaignName ?? defaults.campaignName,
    params: override?.params ?? defaults.params,
  };
}

/** Whether a message may go out while another fee is charged than the usual one (`written`) typed in its approved wording */
export async function feeWordingReady(
  config: Config,
  key: string,
  saved: TemplateOverride | null,
  original: string,
  written: string,
) {
  const override = await withCampaign(config, key, saved);
  // a provider template has a fixed text: it states the fee where the built-in wording does
  if (override?.campaignName && media360Configured(config))
    return !original.includes(written) || Boolean(override.params?.some((param) => /\{\{\s*amount\s*\}\}/.test(param)));
  return !(saved?.opusBody?.trim() || saved?.body?.trim() || original).includes(written);
}

export async function sendConfigured(
  config: Config,
  to: string,
  message: string,
  delivery: Delivery,
  label: string,
  id: string,
) {
  const { vars, text: original } = safeVisitorMessage(delivery.key, delivery.vars, message);
  const d = { ...delivery, vars };
  let override = d.override;
  if (d.key.startsWith("wa.vcl.") && (override?.approvalStatus !== "approved" || !override.campaignName || !media360Configured(config))) return false;
  const mantra = d.key.startsWith("wa.am.");
  if (mantra && override?.approvalStatus !== "approved") return false;
  if (override?.enabled === false) return false;
  if (d.key.startsWith("wa.") && override?.approvalStatus && override.approvalStatus !== "approved") return false;
  if (d.key.startsWith("wa.") && override?.purpose === "marketing" && d.optedIn !== true) return false;
  if (d.writtenFee && !(await feeWordingReady(config, d.key, override, original, d.writtenFee))) {
    log.info({ event: "whatsapp_fee_wording_not_approved", key: d.key });
    return false;
  }
  override = await withCampaign(config, d.key, override);
  if (d.key !== "wa.careers.otp" && override?.campaignName && media360Configured(config)) {
    const campaign = override.campaignName.toLowerCase();
    const templates = await listMedia360Templates(config, label);
    const match = templates.find((t) => t.name?.toLowerCase() === campaign && t.status?.toLowerCase() === "approved");
      if (!match?.id) {
      if (mantra || d.override?.campaignName || !config.OPUS_API_KEY) return false;
      const fallback = whatsappText(d, original);
      if (d.writtenFee && fallback.includes(d.writtenFee)) return false;
      return Boolean(fallback && !fallback.includes("{{")) && sendWhatsApp(config, to, fallback, label);
    }
    const parameters = Object.fromEntries(
      (override.params ?? []).map((value, i) => [String(i + 1), fill(value, d.vars)]),
    );
    if (Object.values(parameters).some((v) => !v.trim() || v.includes("{{"))) return false;
    return (
      await sendMedia360TemplateMessage(
        config,
        { to, type: "template", templateId: match.id, parameters, idempotencyKey: id },
        label,
        d.key,
      )
    ).sent;
  }
  if (mantra && media360Configured(config)) return false;
  const text = whatsappText(d, original);
  if (!text || text.includes("{{")) return false;
  return sendWhatsApp(config, to, text, label);
}

export async function sendManaged(
  config: Config,
  to: string,
  text: string,
  label: string,
  key: string,
  vars: Record<string, string>,
  base?: string,
  options: { optedIn?: boolean; purpose?: "transactional" | "marketing"; writtenFee?: string } = {},
) {
  try {
    if (options.purpose === "marketing" && options.optedIn !== true) return false;
    const override = await deliveryOverride(key, base);
    return await sendConfigured(config, to, text, { key, vars, override, optedIn: options.optedIn, writtenFee: options.writtenFee }, label, label + ":" + crypto.randomUUID());
  } catch {
    return false;
  }
}
