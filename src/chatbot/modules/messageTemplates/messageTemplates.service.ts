/*
 * The chatbot's WhatsApp templates: the wording in messageTemplates.definitions.ts, and the AiSensy campaign / fixed
 * recipient from .env (AISENSY_CAMPAIGN_*, ADMIN_WHATSAPP_NUMBERS). Without a campaign the message goes as plain text
 * through Opus (OPUS_API_KEY), as every other WhatsApp of this backend does.
 */
import { templateDef, type WhatsAppTemplateDef } from "./messageTemplates.definitions.ts";
import { variablesIn } from "./messageTemplates.render.ts";

export interface WhatsAppTemplate {
  enabled: boolean;
  campaignName: string;
  recipient: string;
  params: string[];
  body: string;
  opusBody: string;
}

/** The first team number from a comma-separated list (ADMIN_WHATSAPP_NUMBERS) */
const firstNumber = (value?: string) => (value || "").split(",").map((n) => n.trim()).find(Boolean) || "";

const whatsappOf = (def: WhatsAppTemplateDef): WhatsAppTemplate => {
  const body = def.body || "";
  return {
    enabled: true,
    campaignName: (process.env[def.campaignEnv] || "").trim(),
    recipient: def.recipientEnv ? firstNumber(process.env[def.recipientEnv] || process.env.ADMIN_WHATSAPP_NUMBERS) : "",
    params: body ? variablesIn(body) : def.defaultParams,
    body,
    opusBody: def.opusBody || body,
  };
};

/** The WhatsApp template for `key` */
export async function getWhatsAppTemplate(key: string): Promise<WhatsAppTemplate> {
  const def = templateDef(key);
  if (!def || def.channel !== "whatsapp") throw new Error(`Unknown WhatsApp template "${key}"`);
  return whatsappOf(def);
}
