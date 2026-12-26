import type { Config } from "./env.ts";
import { visitorText } from "./messageTemplates/visitorText.ts";
import {
  listMedia360Templates,
  sendMedia360TemplateMessage,
  toE164WhatsAppNumber,
  upsertMedia360Contact,
  resolveAppMedia360CampaignName,
} from "./whatsapp.ts";

export type AgMessageId = "AG-VOL" | "AG-DRV" | "AG-CSR" | "AG-DON" | "AG-PLG";
export type AgWhatsAppChannel = "visitorWhatsApp" | "staffWhatsApp";

export interface AgMetaTemplateSpec {
  id: string;
  formId: AgMessageId;
  channel: AgWhatsAppChannel;
  name: string;
  category: "Utility";
  language: "English";
  parameterKeys: readonly string[];
  body: string;
  variables: Record<string, string>;
  submit: true;
}

const ADMIN_SAMPLE_RECORD = "https://admin.namogange.org/aviral-ganga-submissions?open=675f1a2b3c4d5e6f7a8b9c0d";
const OFFICIAL_SAMPLE_URL = "https://www.namogange.org/activities/missions/aviral-ganga";

export const AVIRAL_GANGA_MEDIA360_TEMPLATES: readonly AgMetaTemplateSpec[] = [
  {
    id: "AG-VOL-WA-VIS",
    formId: "AG-VOL",
    channel: "visitorWhatsApp",
    name: "ag_2026_vol_visitor",
    category: "Utility",
    language: "English",
    parameterKeys: ["full_name", "reference", "official_url"],
    body: "Namo Gange Namaskar, {{1}}. Thank you for offering your time to Aviral Ganga. We have received your volunteer interest.\nReference: {{2}}\nOur team will review your interest and availability before confirming a suitable activity.\nMore information: {{3}}\nAviral Ganga | Namo Gange Trust",
    variables: { "1": "Aarav Sharma", "2": "AG-VOL-2026-000101", "3": "https://www.namogange.org/join/volunteer" },
    submit: true,
  },
  {
    id: "AG-VOL-WA-TEAM",
    formId: "AG-VOL",
    channel: "staffWhatsApp",
    name: "ag_2026_vol_staff",
    category: "Utility",
    language: "English",
    parameterKeys: ["reference", "record_url"],
    body: "Namo Gange Namaskar. A new volunteer registration has been recorded.\nReference: {{1}}\nReview volunteer interest and availability; coordinate the next step.\nSecure record: {{2}}\nAviral Ganga | Namo Gange Trust",
    variables: { "1": "AG-VOL-2026-000101", "2": ADMIN_SAMPLE_RECORD },
    submit: true,
  },
  {
    id: "AG-DRV-WA-VIS",
    formId: "AG-DRV",
    channel: "visitorWhatsApp",
    name: "ag_2026_drv_visitor",
    category: "Utility",
    language: "English",
    parameterKeys: ["full_name", "reference", "official_url"],
    body: "Namo Gange Namaskar, {{1}}. Thank you for proposing a community activity for Aviral Ganga. We have received your enquiry.\nReference: {{2}}\nOur team will review your proposal. Activities are subject to approval and local coordination.\nMore information: {{3}}\nAviral Ganga | Namo Gange Trust",
    variables: { "1": "Aarav Sharma", "2": "AG-DRV-2026-000102", "3": "https://www.namogange.org/contact" },
    submit: true,
  },
  {
    id: "AG-DRV-WA-TEAM",
    formId: "AG-DRV",
    channel: "staffWhatsApp",
    name: "ag_2026_drv_staff",
    category: "Utility",
    language: "English",
    parameterKeys: ["reference", "record_url"],
    body: "Namo Gange Namaskar. A new community activity enquiry has been recorded.\nReference: {{1}}\nReview proposed activity, location, permissions and capacity; coordinate follow-up.\nSecure record: {{2}}\nAviral Ganga | Namo Gange Trust",
    variables: { "1": "AG-DRV-2026-000102", "2": ADMIN_SAMPLE_RECORD },
    submit: true,
  },
  {
    id: "AG-CSR-WA-VIS",
    formId: "AG-CSR",
    channel: "visitorWhatsApp",
    name: "ag_2026_csr_visitor",
    category: "Utility",
    language: "English",
    parameterKeys: ["full_name", "reference", "official_url"],
    body: "Namo Gange Namaskar, {{1}}. Thank you for considering a partnership with Namo Gange Trust through Aviral Ganga. We have received your CSR enquiry.\nReference: {{2}}\nOur partnerships team will review your proposal to explore suitable opportunities.\nMore information: {{3}}\nAviral Ganga | Namo Gange Trust",
    variables: { "1": "Aarav Sharma", "2": "AG-CSR-2026-000103", "3": "https://www.namogange.org/csr-partnerships" },
    submit: true,
  },
  {
    id: "AG-CSR-WA-TEAM",
    formId: "AG-CSR",
    channel: "staffWhatsApp",
    name: "ag_2026_csr_staff",
    category: "Utility",
    language: "English",
    parameterKeys: ["reference", "record_url"],
    body: "Namo Gange Namaskar. A new CSR & partnership enquiry has been recorded.\nReference: {{1}}\nReview the partnership scope and coordinate a CSR discussion; no eligibility commitment.\nSecure record: {{2}}\nAviral Ganga | Namo Gange Trust",
    variables: { "1": "AG-CSR-2026-000103", "2": ADMIN_SAMPLE_RECORD },
    submit: true,
  },
  {
    id: "AG-DON-WA-VIS",
    formId: "AG-DON",
    channel: "visitorWhatsApp",
    name: "ag_2026_don_visitor",
    category: "Utility",
    language: "English",
    parameterKeys: ["full_name", "reference", "official_url"],
    body: "Namo Gange Namaskar, {{1}}. Thank you for expressing your interest in supporting Aviral Ganga. We have received your indicative contribution preference.\nReference: {{2}}\nThis is not a payment or donation receipt. Please use the Trust's approved donation process.\nMore information: {{3}}\nAviral Ganga | Namo Gange Trust",
    variables: { "1": "Aarav Sharma", "2": "AG-DON-2026-000104", "3": "https://www.namogange.org/donate/aviral-ganga" },
    submit: true,
  },
  {
    id: "AG-DON-WA-TEAM",
    formId: "AG-DON",
    channel: "staffWhatsApp",
    name: "ag_2026_don_staff",
    category: "Utility",
    language: "English",
    parameterKeys: ["reference", "record_url"],
    body: "Namo Gange Namaskar. A new donation interest has been recorded.\nReference: {{1}}\nReview contribution interest; direct to approved donation process. No payment received.\nSecure record: {{2}}\nAviral Ganga | Namo Gange Trust",
    variables: { "1": "AG-DON-2026-000104", "2": ADMIN_SAMPLE_RECORD },
    submit: true,
  },
  {
    id: "AG-PLG-WA-TEAM",
    formId: "AG-PLG",
    channel: "staffWhatsApp",
    name: "ag_2026_plg_staff",
    category: "Utility",
    language: "English",
    parameterKeys: ["reference", "record_url"],
    body: "Namo Gange Namaskar. A new Ganga pledge has been recorded.\nReference: {{1}}\nRecord the pledge; send email acknowledgement only when eligible.\nSecure record: {{2}}\nAviral Ganga | Namo Gange Trust",
    variables: { "1": "AG-PLG-2026-000105", "2": OFFICIAL_SAMPLE_URL },
    submit: true,
  },
];

function sanitizeParam(value: string | undefined): string {
  return (value ?? "").replace(/[\r\n\t]+/g, " ").replace(/ {2,}/g, " ").trim().slice(0, 1000);
}

const templateIdCache = new Map<string, { id: string; fetchedAt: number }>();

async function resolveApprovedTemplateId(config: Config, templateName: string): Promise<string | null> {
  const cached = templateIdCache.get(templateName);
  if (cached && Date.now() - cached.fetchedAt < 5 * 60_000) return cached.id;
  const list = await listMedia360Templates(config);
  const found = list.find((t) => t.name === templateName && t.status.toUpperCase() === "APPROVED");
  if (!found) return null;
  templateIdCache.set(templateName, { id: found.id, fetchedAt: Date.now() });
  return found.id;
}

export async function sendAviralGangaMedia360WhatsApp(
  config: Config,
  params: {
    formId: string;
    channel: AgWhatsAppChannel;
    recipientPhone: string;
    recipientName: string;
    reference: string;
    officialUrl: string;
    recordUrl?: string;
  },
): Promise<{ sent: boolean; retryable: boolean }> {
  const spec = AVIRAL_GANGA_MEDIA360_TEMPLATES.find((item) => item.formId === params.formId && item.channel === params.channel);
  if (!spec) return { sent: false, retryable: false };
  const to = toE164WhatsAppNumber(params.recipientPhone);
  if (!to) return { sent: false, retryable: false };

  const values: Record<string, string> = {
    full_name: visitorText(sanitizeParam(params.recipientName)),
    reference: sanitizeParam(params.reference),
    official_url: sanitizeParam(params.officialUrl),
    record_url: sanitizeParam(params.recordUrl),
  };
  const parameters: Record<string, string> = {};
  for (let i = 0; i < spec.parameterKeys.length; i++) {
    const val = values[spec.parameterKeys[i]];
    if (!val) return { sent: false, retryable: false };
    parameters[String(i + 1)] = val;
  }

  const contactOk = await upsertMedia360Contact(
    config,
    { phone: to, name: params.recipientName || "Aviral Ganga Contact", consent: true, tags: ["aviral-ganga", params.channel === "staffWhatsApp" ? "staff" : "visitor"] },
    `ag:${params.channel}`,
  );
  if (!contactOk) return { sent: false, retryable: true };

  const appTemplateKey = `wa.provider.${spec.name}`;
  const campaignName = await resolveAppMedia360CampaignName(appTemplateKey, spec.name);
  if (!campaignName) return { sent: false, retryable: false };
  const templateId = await resolveApprovedTemplateId(config, campaignName);
  if (!templateId) return { sent: false, retryable: true };

  return sendMedia360TemplateMessage(
    config,
    { to, type: "template", templateId, parameters, idempotencyKey: `ag-${params.reference}-${params.channel}-${to.slice(-10)}`.slice(0, 100) },
    `ag:${params.channel}`,
    appTemplateKey,
    values,
  );
}
