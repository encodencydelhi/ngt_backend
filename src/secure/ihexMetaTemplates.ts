import { log } from "./log.ts";
import type { Config } from "./env.ts";
import { visitorText } from "./messageTemplates/visitorText.ts";
import {
  createMedia360Template,
  listMedia360Templates,
  sendMedia360TemplateMessage,
  toE164WhatsAppNumber,
  upsertMedia360Contact,
  resolveAppMedia360CampaignName,
} from "./whatsapp.ts";

export type IhexMessageId = "F01" | "F02" | "F03" | "F04" | "F05" | "F06" | "F07" | "F08" | "F09";
export type IhexWhatsAppChannel = "visitorWhatsApp" | "staffWhatsApp";

export interface Media360TemplateSpec {
  id: string;
  formId: IhexMessageId;
  channel: IhexWhatsAppChannel;
  name: string;
  category: "Utility";
  language: "English";
  parameterKeys: readonly string[];
  body: string;
  variables: Record<string, string>;
  submit: true;
}

const ADMIN_SAMPLE_RECORD = "https://admin.namogange.org/indo-himalayan-expo-submissions?open=675f1a2b3c4d5e6f7a8b9c0d";

/**
 * Media360 WhatsApp API template definitions for Indo Himalayan Expo 2027 (F01–F09).
 * Matches POST /whatsapp/templates schema and approved copy.
 */
export const IHEX_MEDIA360_TEMPLATES: readonly Media360TemplateSpec[] = [
  {
    id: "F01-VW",
    formId: "F01",
    channel: "visitorWhatsApp",
    name: "ihex_2027_f01_stall_enquiry_visitor",
    category: "Utility",
    language: "English",
    parameterKeys: ["full_name", "reference"],
    body:
      "Namo Gange Namaskar, {{1}}!\n\nStall enquiry received • Indo Himalayan Expo 2027\n\nOur team will review your space requirements. Stall allocation requires separate confirmation.\n\n19–21 October 2027 · Haridwar, Uttarakhand\nReference {{2}} · Help +91 96549 00525",
    variables: { "1": "Aarav Sharma", "2": "IHEX-2027-000128" },
    submit: true,
  },
  {
    id: "F01-SW",
    formId: "F01",
    channel: "staffWhatsApp",
    name: "ihex_2027_f01_stall_enquiry_staff",
    category: "Utility",
    language: "English",
    parameterKeys: ["reference", "record_url"],
    body:
      "Indo Himalayan Expo 2027 • Stall booking enquiry • {{1}}\n\nCheck space availability and send stall options. Do not allocate a stall automatically.\n\nOpen the assigned record at {{2}}",
    variables: { "1": "IHEX-2027-000128", "2": ADMIN_SAMPLE_RECORD },
    submit: true,
  },
  {
    id: "F02-VW",
    formId: "F02",
    channel: "visitorWhatsApp",
    name: "ihex_2027_f02_visitor_reg_visitor",
    category: "Utility",
    language: "English",
    parameterKeys: ["full_name", "reference"],
    body:
      "Namo Gange Namaskar, {{1}}!\n\nVisitor registration received • Indo Himalayan Expo 2027\n\nWe have recorded your registration for Haridwar. Venue and entry details will be shared separately.\n\n19–21 October 2027 · Haridwar, Uttarakhand\nReference {{2}} · Help +91 96549 00525",
    variables: { "1": "Aarav Sharma", "2": "IHEX-2027-000129" },
    submit: true,
  },
  {
    id: "F02-SW",
    formId: "F02",
    channel: "staffWhatsApp",
    name: "ihex_2027_f02_visitor_reg_staff",
    category: "Utility",
    language: "English",
    parameterKeys: ["reference", "record_url"],
    body:
      "Indo Himalayan Expo 2027 • Visitor registration • {{1}}\n\nCheck the visitor record and send entry instructions once available.\n\nOpen the assigned record at {{2}}",
    variables: { "1": "IHEX-2027-000129", "2": ADMIN_SAMPLE_RECORD },
    submit: true,
  },
  {
    id: "F03-VW",
    formId: "F03",
    channel: "visitorWhatsApp",
    name: "ihex_2027_f03_partnership_visitor",
    category: "Utility",
    language: "English",
    parameterKeys: ["full_name", "reference"],
    body:
      "Namo Gange Namaskar, {{1}}!\n\nPartnership enquiry received • Indo Himalayan Expo 2027\n\nOur team will review your proposal and contact you to discuss suitable partnership options.\n\n19–21 October 2027 · Haridwar, Uttarakhand\nReference {{2}} · Help +91 96549 00525",
    variables: { "1": "Aarav Sharma", "2": "IHEX-2027-000130" },
    submit: true,
  },
  {
    id: "F03-SW",
    formId: "F03",
    channel: "staffWhatsApp",
    name: "ihex_2027_f03_partnership_staff",
    category: "Utility",
    language: "English",
    parameterKeys: ["reference", "record_url"],
    body:
      "Indo Himalayan Expo 2027 • Partnership & sponsorship enquiry • {{1}}\n\nReview the proposed support and agree on a follow-up call.\n\nOpen the assigned record at {{2}}",
    variables: { "1": "IHEX-2027-000130", "2": ADMIN_SAMPLE_RECORD },
    submit: true,
  },
  {
    id: "F04-VW",
    formId: "F04",
    channel: "visitorWhatsApp",
    name: "ihex_2027_f04_buyer_seller_visitor",
    category: "Utility",
    language: "English",
    parameterKeys: ["full_name", "reference"],
    body:
      "Namo Gange Namaskar, {{1}}!\n\nMeeting request received • Indo Himalayan Expo 2027\n\nWe will check availability with potential buyers or suppliers. Please wait for a confirmed time and meeting point.\n\n19–21 October 2027 · Haridwar, Uttarakhand\nReference {{2}} · Help +91 96549 00525",
    variables: { "1": "Aarav Sharma", "2": "IHEX-2027-000131" },
    submit: true,
  },
  {
    id: "F04-SW",
    formId: "F04",
    channel: "staffWhatsApp",
    name: "ihex_2027_f04_buyer_seller_staff",
    category: "Utility",
    language: "English",
    parameterKeys: ["reference", "record_url"],
    body:
      "Indo Himalayan Expo 2027 • Buyer–seller meeting enquiry • {{1}}\n\nCheck both parties’ availability before offering a slot.\n\nOpen the assigned record at {{2}}",
    variables: { "1": "IHEX-2027-000131", "2": ADMIN_SAMPLE_RECORD },
    submit: true,
  },
  {
    id: "F05-VW",
    formId: "F05",
    channel: "visitorWhatsApp",
    name: "ihex_2027_f05_group_visit_visitor",
    category: "Utility",
    language: "English",
    parameterKeys: ["full_name", "reference"],
    body:
      "Namo Gange Namaskar, {{1}}!\n\nGroup visit enquiry received • Indo Himalayan Expo 2027\n\nWe will review your group size and preferred day. Please wait for confirmation before arranging your visit.\n\n19–21 October 2027 · Haridwar, Uttarakhand\nReference {{2}} · Help +91 96549 00525",
    variables: { "1": "Aarav Sharma", "2": "IHEX-2027-000132" },
    submit: true,
  },
  {
    id: "F05-SW",
    formId: "F05",
    channel: "staffWhatsApp",
    name: "ihex_2027_f05_group_visit_staff",
    category: "Utility",
    language: "English",
    parameterKeys: ["reference", "record_url"],
    body:
      "Indo Himalayan Expo 2027 • Group visit enquiry • {{1}}\n\nVerify group size and preferred day before confirming arrangements.\n\nOpen the assigned record at {{2}}",
    variables: { "1": "IHEX-2027-000132", "2": ADMIN_SAMPLE_RECORD },
    submit: true,
  },
  {
    id: "F06-VW",
    formId: "F06",
    channel: "visitorWhatsApp",
    name: "ihex_2027_f06_general_enquiry_visitor",
    category: "Utility",
    language: "English",
    parameterKeys: ["full_name", "reference"],
    body:
      "Namo Gange Namaskar, {{1}}!\n\nEnquiry received • Indo Himalayan Expo 2027\n\nThank you for contacting the Expo team. We will reply using the contact details you provided.\n\n19–21 October 2027 · Haridwar, Uttarakhand\nReference {{2}} · Help +91 96549 00525",
    variables: { "1": "Aarav Sharma", "2": "IHEX-2027-000133" },
    submit: true,
  },
  {
    id: "F06-SW",
    formId: "F06",
    channel: "staffWhatsApp",
    name: "ihex_2027_f06_general_enquiry_staff",
    category: "Utility",
    language: "English",
    parameterKeys: ["reference", "record_url"],
    body:
      "Indo Himalayan Expo 2027 • General enquiry • {{1}}\n\nRead the message, assign a handler and reply via the preferred channel.\n\nOpen the assigned record at {{2}}",
    variables: { "1": "IHEX-2027-000133", "2": ADMIN_SAMPLE_RECORD },
    submit: true,
  },
  {
    id: "F07-VW",
    formId: "F07",
    channel: "visitorWhatsApp",
    name: "ihex_2027_f07_forum_delegate_visitor",
    category: "Utility",
    language: "English",
    parameterKeys: ["full_name", "reference"],
    body:
      "Namo Gange Namaskar, {{1}}!\n\nForum interest recorded • Indo Himalayan Expo 2027\n\nWe will contact you if the proposed forum is confirmed. No seat has been reserved.\n\n19–21 October 2027 · Haridwar, Uttarakhand\nReference {{2}} · Help +91 96549 00525",
    variables: { "1": "Aarav Sharma", "2": "IHEX-2027-000134" },
    submit: true,
  },
  {
    id: "F07-SW",
    formId: "F07",
    channel: "staffWhatsApp",
    name: "ihex_2027_f07_forum_delegate_staff",
    category: "Utility",
    language: "English",
    parameterKeys: ["reference", "record_url"],
    body:
      "Indo Himalayan Expo 2027 • Forum delegate interest • {{1}}\n\nRecord interest only. Contact the delegate if the forum is approved.\n\nOpen the assigned record at {{2}}",
    variables: { "1": "IHEX-2027-000134", "2": ADMIN_SAMPLE_RECORD },
    submit: true,
  },
  {
    id: "F08-VW",
    formId: "F08",
    channel: "visitorWhatsApp",
    name: "ihex_2027_f08_session_proposal_visitor",
    category: "Utility",
    language: "English",
    parameterKeys: ["full_name", "reference"],
    body:
      "Namo Gange Namaskar, {{1}}!\n\nSession proposal received • Indo Himalayan Expo 2027\n\nYour topic has been submitted for review. The proposed forum and its speaker schedule are subject to confirmation.\n\n19–21 October 2027 · Haridwar, Uttarakhand\nReference {{2}} · Help +91 96549 00525",
    variables: { "1": "Aarav Sharma", "2": "IHEX-2027-000135" },
    submit: true,
  },
  {
    id: "F08-SW",
    formId: "F08",
    channel: "staffWhatsApp",
    name: "ihex_2027_f08_session_proposal_staff",
    category: "Utility",
    language: "English",
    parameterKeys: ["reference", "record_url"],
    body:
      "Indo Himalayan Expo 2027 • Session proposal • {{1}}\n\nReview the abstract and speaker details. Do not promise a programme slot.\n\nOpen the assigned record at {{2}}",
    variables: { "1": "IHEX-2027-000135", "2": ADMIN_SAMPLE_RECORD },
    submit: true,
  },
  {
    id: "F09-VW",
    formId: "F09",
    channel: "visitorWhatsApp",
    name: "ihex_2027_f09_enterprise_suggestion_visitor",
    category: "Utility",
    language: "English",
    parameterKeys: ["full_name", "reference"],
    body:
      "Namo Gange Namaskar, {{1}}!\n\nEnterprise suggestion received • Indo Himalayan Expo 2027\n\nThank you for recommending an enterprise. If the awards proceed, we will share the formal nomination process.\n\n19–21 October 2027 · Haridwar, Uttarakhand\nReference {{2}} · Help +91 96549 00525",
    variables: { "1": "Aarav Sharma", "2": "IHEX-2027-000136" },
    submit: true,
  },
  {
    id: "F09-SW",
    formId: "F09",
    channel: "staffWhatsApp",
    name: "ihex_2027_f09_enterprise_suggestion_staff",
    category: "Utility",
    language: "English",
    parameterKeys: ["reference", "record_url"],
    body:
      "Indo Himalayan Expo 2027 • Enterprise suggestion • {{1}}\n\nRecord the suggestion for review. Do not issue a nomination or award.\n\nOpen the assigned record at {{2}}",
    variables: { "1": "IHEX-2027-000136", "2": ADMIN_SAMPLE_RECORD },
    submit: true,
  },
];

const templateMap = new Map(IHEX_MEDIA360_TEMPLATES.map((t) => [`${t.formId}:${t.channel}`, t]));
const CACHE_TTL_MS = 5 * 60_000;
let cachedApproved: { expiresAt: number; ids: Map<string, string> } | null = null;

export function getIhexMedia360Template(formId: string, channel: IhexWhatsAppChannel): Media360TemplateSpec | null {
  return templateMap.get(`${formId}:${channel}`) ?? null;
}

function sanitizeParam(value: unknown): string {
  return String(value ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

async function resolveApprovedTemplateId(config: Config, templateName: string): Promise<string | null> {
  const now = Date.now();
  if (!cachedApproved || now > cachedApproved.expiresAt) {
    const items = await listMedia360Templates(config, "ihex:templates");
    const ids = new Map<string, string>();
    for (const item of items) {
      if (item.status === "APPROVED" && item.name && item.id) ids.set(item.name, item.id);
    }
    cachedApproved = { expiresAt: now + CACHE_TTL_MS, ids };
  }
  return cachedApproved.ids.get(templateName) ?? null;
}

/** Creates any missing IHEX templates on Media360 and submits them to Meta for approval. */
export async function syncIhexMedia360Templates(config: Config) {
  const existing = await listMedia360Templates(config, "ihex:templates:sync");
  const known = new Set(existing.map((item) => item.name));
  const results: Array<{ name: string; status: string }> = [];
  for (const spec of IHEX_MEDIA360_TEMPLATES) {
    if (known.has(spec.name)) {
      results.push({ name: spec.name, status: "exists" });
      continue;
    }
    const created = await createMedia360Template(
      config,
      {
        name: spec.name,
        category: spec.category,
        language: spec.language,
        body: spec.body,
        variables: spec.variables,
        submit: spec.submit,
      },
      `ihex:template:${spec.id}`,
    );
    results.push({ name: spec.name, status: created.ok ? "submitted" : "failed" });
  }
  cachedApproved = null;
  return results;
}

export async function sendIhexMedia360WhatsApp(
  config: Config,
  params: {
    formId: string;
    channel: IhexWhatsAppChannel;
    recipientPhone: string;
    recipientName: string;
    reference: string;
    recordUrl: string;
    city?: string;
    state?: string;
  },
): Promise<{ sent: boolean; retryable: boolean }> {
  const spec = getIhexMedia360Template(params.formId, params.channel);
  if (!spec) return { sent: false, retryable: false };

  const to = toE164WhatsAppNumber(params.recipientPhone);
  if (!to) return { sent: false, retryable: false };

  const values: Record<string, string> = {
    full_name: visitorText(sanitizeParam(params.recipientName)),
    reference: sanitizeParam(params.reference),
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
    {
      phone: to,
      name: params.recipientName || "Expo Contact",
      consent: true,
      tags: ["indo-himalayan-expo-2027", params.channel === "staffWhatsApp" ? "staff" : "visitor"],
    },
    `ihex:${params.channel}`,
  );
  if (!contactOk) return { sent: false, retryable: true };

  const appTemplateKey = `wa.provider.${spec.name}`;
  const campaignName = await resolveAppMedia360CampaignName(appTemplateKey, spec.name);
  if (!campaignName) return { sent: false, retryable: false };
  const templateId = await resolveApprovedTemplateId(config, campaignName);
  if (!templateId) {
    log.warn({ event: "media360_template_not_approved", template: spec.name });
    return { sent: false, retryable: true };
  }

  return sendMedia360TemplateMessage(
    config,
    {
      to,
      type: "template",
      templateId,
      parameters,
      idempotencyKey: `ihex-${params.reference}-${params.channel}-${to.slice(-10)}`.slice(0, 100),
    },
    `ihex:${params.channel}`,
    appTemplateKey,
    values,
  );
}
