import { log } from "./log.ts";
import type { Config } from "./env.ts";
import { visitorText } from "./messageTemplates/visitorText.ts";
import {
  listMedia360Templates,
  sendMedia360TemplateMessage,
  toE164WhatsAppNumber,
  upsertMedia360Contact,
  resolveAppMedia360CampaignName,
} from "./whatsapp.ts";

export type PhweMessageId = "F01" | "F02" | "F03" | "F04" | "F05" | "F06" | "F07" | "F08" | "F09";
export type PhweWhatsAppChannel = "visitorWhatsApp" | "staffWhatsApp";

export interface Media360TemplateSpec {
  id: string;
  formId: PhweMessageId;
  channel: PhweWhatsAppChannel;
  name: string;
  category: "Utility";
  language: "English";
  parameterKeys: readonly string[];
  body: string;
  variables: Record<string, string>;
  submit: true;
}

const ADMIN_SAMPLE_RECORD = "https://admin.namogange.org/punjab-health-wellness-expo-submissions?open=675f1a2b3c4d5e6f7a8b9c0d";
const SAMPLE_IST = "16 Dec 2026, 03:30 PM IST";

export const PHWE_MEDIA360_TEMPLATES: readonly Media360TemplateSpec[] = [
  {
    id: "F01-VW",
    formId: "F01",
    channel: "visitorWhatsApp",
    name: "phwe_2018_f01_exhibitor_archive_visitor",
    category: "Utility",
    language: "English",
    parameterKeys: ["full_name", "reference"],
    body: "Namo Gange Namaskar {{1}} Ji, thank you for your exhibitor archive enquiry regarding Punjab Health & Wellness Expo 2018. Your reference is {{2}}. Our exhibition archive team will review your request and check the relevant participation or exhibition information. Please quote this reference when contacting us. Namo Gange Trust | +91 96549 00525",
    variables: { "1": "Aarav Sharma", "2": "PHWE-2018-00128" },
    submit: true,
  },
  {
    id: "F01-SW",
    formId: "F01",
    channel: "staffWhatsApp",
    name: "phwe_2018_f01_exhibitor_archive_staff",
    category: "Utility",
    language: "English",
    parameterKeys: ["reference", "submitted_at_ist", "record_url"],
    body: "Namo Gange Namaskar Team, new Punjab Expo 2018 archive enquiry: Exhibitor Archive. Reference: {{1}}. Received: {{2}}. Assigned queue: Exhibition & Archive. Review the secure record: {{3}}. Check applicable exhibitor records, participation details or the future collaboration interest.",
    variables: { "1": "PHWE-2018-00128", "2": SAMPLE_IST, "3": ADMIN_SAMPLE_RECORD },
    submit: true,
  },
  {
    id: "F02-VW",
    formId: "F02",
    channel: "visitorWhatsApp",
    name: "phwe_2018_f02_visitor_archive_visitor",
    category: "Utility",
    language: "English",
    parameterKeys: ["full_name", "reference"],
    body: "Namo Gange Namaskar {{1}} Ji, thank you for your visitor archive enquiry regarding Punjab Health & Wellness Expo 2018. Your reference is {{2}}. Our visitor archive team will review your request and check the historical information available. Please quote this reference when contacting us. Namo Gange Trust | +91 96549 00525",
    variables: { "1": "Aarav Sharma", "2": "PHWE-2018-00129" },
    submit: true,
  },
  {
    id: "F02-SW",
    formId: "F02",
    channel: "staffWhatsApp",
    name: "phwe_2018_f02_visitor_archive_staff",
    category: "Utility",
    language: "English",
    parameterKeys: ["reference", "submitted_at_ist", "record_url"],
    body: "Namo Gange Namaskar Team, new Punjab Expo 2018 archive enquiry: Visitor Archive. Reference: {{1}}. Received: {{2}}. Assigned queue: Visitor Support / Archive. Review the secure record: {{3}}. Check the requested visitor participation or event information.",
    variables: { "1": "PHWE-2018-00129", "2": SAMPLE_IST, "3": ADMIN_SAMPLE_RECORD },
    submit: true,
  },
  {
    id: "F03-VW",
    formId: "F03",
    channel: "visitorWhatsApp",
    name: "phwe_2018_f03_partnership_visitor",
    category: "Utility",
    language: "English",
    parameterKeys: ["full_name", "reference"],
    body: "Namo Gange Namaskar {{1}} Ji, thank you for your partnership & sponsorship enquiry regarding Punjab Health & Wellness Expo 2018. Your reference is {{2}}. Our partnerships team will review your proposed collaboration and contact you if further details are needed. Please quote this reference when contacting us. Namo Gange Trust | +91 96549 00525",
    variables: { "1": "Aarav Sharma", "2": "PHWE-2018-00130" },
    submit: true,
  },
  {
    id: "F03-SW",
    formId: "F03",
    channel: "staffWhatsApp",
    name: "phwe_2018_f03_partnership_staff",
    category: "Utility",
    language: "English",
    parameterKeys: ["reference", "submitted_at_ist", "record_url"],
    body: "Namo Gange Namaskar Team, new Punjab Expo 2018 archive enquiry: Partnership & Sponsorship. Reference: {{1}}. Received: {{2}}. Assigned queue: Partnerships. Review the secure record: {{3}}. Evaluate the proposed partnership or sponsorship interest for future initiatives.",
    variables: { "1": "PHWE-2018-00130", "2": SAMPLE_IST, "3": ADMIN_SAMPLE_RECORD },
    submit: true,
  },
  {
    id: "F04-VW",
    formId: "F04",
    channel: "visitorWhatsApp",
    name: "phwe_2018_f04_media_photo_visitor",
    category: "Utility",
    language: "English",
    parameterKeys: ["full_name", "reference"],
    body: "Namo Gange Namaskar {{1}} Ji, thank you for your media & photo request regarding Punjab Health & Wellness Expo 2018. Your reference is {{2}}. Our media team will review the specific archive material and intended use. Availability and permission will be confirmed separately. Please quote this reference when contacting us. Namo Gange Trust | +91 96549 00525",
    variables: { "1": "Aarav Sharma", "2": "PHWE-2018-00131" },
    submit: true,
  },
  {
    id: "F04-SW",
    formId: "F04",
    channel: "staffWhatsApp",
    name: "phwe_2018_f04_media_photo_staff",
    category: "Utility",
    language: "English",
    parameterKeys: ["reference", "submitted_at_ist", "record_url"],
    body: "Namo Gange Namaskar Team, new Punjab Expo 2018 archive enquiry: Media & Photo Request. Reference: {{1}}. Received: {{2}}. Assigned queue: Media & Communications. Review the secure record: {{3}}. Check asset availability, ownership and intended use before issuing any media permission.",
    variables: { "1": "PHWE-2018-00131", "2": SAMPLE_IST, "3": ADMIN_SAMPLE_RECORD },
    submit: true,
  },
  {
    id: "F05-VW",
    formId: "F05",
    channel: "visitorWhatsApp",
    name: "phwe_2018_f05_academic_group_visitor",
    category: "Utility",
    language: "English",
    parameterKeys: ["full_name", "reference"],
    body: "Namo Gange Namaskar {{1}} Ji, thank you for your academic / group enquiry regarding Punjab Health & Wellness Expo 2018. Your reference is {{2}}. Our academic team will review your institution or group request and identify the relevant historical information. Please quote this reference when contacting us. Namo Gange Trust | +91 96549 00525",
    variables: { "1": "Aarav Sharma", "2": "PHWE-2018-00132" },
    submit: true,
  },
  {
    id: "F05-SW",
    formId: "F05",
    channel: "staffWhatsApp",
    name: "phwe_2018_f05_academic_group_staff",
    category: "Utility",
    language: "English",
    parameterKeys: ["reference", "submitted_at_ist", "record_url"],
    body: "Namo Gange Namaskar Team, new Punjab Expo 2018 archive enquiry: Academic / Group Enquiry. Reference: {{1}}. Received: {{2}}. Assigned queue: Academic Coordination. Review the secure record: {{3}}. Review the academic or group request and the relevant records or collaboration need.",
    variables: { "1": "PHWE-2018-00132", "2": SAMPLE_IST, "3": ADMIN_SAMPLE_RECORD },
    submit: true,
  },
  {
    id: "F06-VW",
    formId: "F06",
    channel: "visitorWhatsApp",
    name: "phwe_2018_f06_general_enquiry_visitor",
    category: "Utility",
    language: "English",
    parameterKeys: ["full_name", "reference"],
    body: "Namo Gange Namaskar {{1}} Ji, thank you for your general enquiry regarding Punjab Health & Wellness Expo 2018. Your reference is {{2}}. Our team will review your question and direct it to the appropriate archive contact. Please quote this reference when contacting us. Namo Gange Trust | +91 96549 00525",
    variables: { "1": "Aarav Sharma", "2": "PHWE-2018-00133" },
    submit: true,
  },
  {
    id: "F06-SW",
    formId: "F06",
    channel: "staffWhatsApp",
    name: "phwe_2018_f06_general_enquiry_staff",
    category: "Utility",
    language: "English",
    parameterKeys: ["reference", "submitted_at_ist", "record_url"],
    body: "Namo Gange Namaskar Team, new Punjab Expo 2018 archive enquiry: General Enquiry. Reference: {{1}}. Received: {{2}}. Assigned queue: General Enquiries. Review the secure record: {{3}}. Review the subject and route it to the appropriate team if necessary.",
    variables: { "1": "PHWE-2018-00133", "2": SAMPLE_IST, "3": ADMIN_SAMPLE_RECORD },
    submit: true,
  },
  {
    id: "F07-VW",
    formId: "F07",
    channel: "visitorWhatsApp",
    name: "phwe_2018_f07_conference_delegate_visitor",
    category: "Utility",
    language: "English",
    parameterKeys: ["full_name", "reference"],
    body: "Namo Gange Namaskar {{1}} Ji, thank you for your conference delegate record enquiry regarding Punjab Health & Wellness Expo 2018. Your reference is {{2}}. Our conference records team will check the available delegate or session information from the 6th Arogya Sangoshthi. Please quote this reference when contacting us. Namo Gange Trust | +91 96549 00525",
    variables: { "1": "Aarav Sharma", "2": "PHWE-2018-00134" },
    submit: true,
  },
  {
    id: "F07-SW",
    formId: "F07",
    channel: "staffWhatsApp",
    name: "phwe_2018_f07_conference_delegate_staff",
    category: "Utility",
    language: "English",
    parameterKeys: ["reference", "submitted_at_ist", "record_url"],
    body: "Namo Gange Namaskar Team, new Punjab Expo 2018 archive enquiry: Conference Delegate Record. Reference: {{1}}. Received: {{2}}. Assigned queue: Arogya Sangoshthi Records. Review the secure record: {{3}}. Check historical conference participation and session records before confirming details.",
    variables: { "1": "PHWE-2018-00134", "2": SAMPLE_IST, "3": ADMIN_SAMPLE_RECORD },
    submit: true,
  },
  {
    id: "F08-VW",
    formId: "F08",
    channel: "visitorWhatsApp",
    name: "phwe_2018_f08_abstract_publication_visitor",
    category: "Utility",
    language: "English",
    parameterKeys: ["full_name", "reference"],
    body: "Namo Gange Namaskar {{1}} Ji, thank you for your abstract / publication request enquiry regarding Punjab Health & Wellness Expo 2018. Your reference is {{2}}. Our publications team will check the availability of the requested abstract, proceedings or publication. Please quote this reference when contacting us. Namo Gange Trust | +91 96549 00525",
    variables: { "1": "Aarav Sharma", "2": "PHWE-2018-00135" },
    submit: true,
  },
  {
    id: "F08-SW",
    formId: "F08",
    channel: "staffWhatsApp",
    name: "phwe_2018_f08_abstract_publication_staff",
    category: "Utility",
    language: "English",
    parameterKeys: ["reference", "submitted_at_ist", "record_url"],
    body: "Namo Gange Namaskar Team, new Punjab Expo 2018 archive enquiry: Abstract / Publication Request. Reference: {{1}}. Received: {{2}}. Assigned queue: Conference Publications. Review the secure record: {{3}}. Review the title, author and track, then check publication availability and permissions.",
    variables: { "1": "PHWE-2018-00135", "2": SAMPLE_IST, "3": ADMIN_SAMPLE_RECORD },
    submit: true,
  },
  {
    id: "F09-VW",
    formId: "F09",
    channel: "visitorWhatsApp",
    name: "phwe_2018_f09_yoga_competition_visitor",
    category: "Utility",
    language: "English",
    parameterKeys: ["full_name", "reference"],
    body: "Namo Gange Namaskar {{1}} Ji, thank you for your yoga & competition archive enquiry regarding Punjab Health & Wellness Expo 2018. Your reference is {{2}}. Our yoga and competition team will review the audition or competition record requested. Please quote this reference when contacting us. Namo Gange Trust | +91 96549 00525",
    variables: { "1": "Aarav Sharma", "2": "PHWE-2018-00136" },
    submit: true,
  },
  {
    id: "F09-SW",
    formId: "F09",
    channel: "staffWhatsApp",
    name: "phwe_2018_f09_yoga_competition_staff",
    category: "Utility",
    language: "English",
    parameterKeys: ["reference", "submitted_at_ist", "record_url"],
    body: "Namo Gange Namaskar Team, new Punjab Expo 2018 archive enquiry: Yoga & Competition Archive. Reference: {{1}}. Received: {{2}}. Assigned queue: Yoga & Competition Records. Review the secure record: {{3}}. Check the relevant 2018 competition or audition record before confirming results or records.",
    variables: { "1": "PHWE-2018-00136", "2": SAMPLE_IST, "3": ADMIN_SAMPLE_RECORD },
    submit: true,
  },
];

export function getPhweMedia360Template(formId: string, channel: PhweWhatsAppChannel): Media360TemplateSpec | undefined {
  return PHWE_MEDIA360_TEMPLATES.find((item) => item.formId === formId && item.channel === channel);
}

function sanitizeParam(value: string | undefined): string {
  return (value ?? "").replace(/[\r\n\t]+/g, " ").replace(/ {2,}/g, " ").trim().slice(0, 1000);
}

const templateIdCache = new Map<string, { id: string; fetchedAt: number }>();
const TEMPLATE_CACHE_TTL_MS = 5 * 60_000;

async function resolveApprovedTemplateId(config: Config, templateName: string): Promise<string | null> {
  const cached = templateIdCache.get(templateName);
  if (cached && Date.now() - cached.fetchedAt < TEMPLATE_CACHE_TTL_MS) return cached.id;

  const list = await listMedia360Templates(config);
  const found = list.find((t) => t.name === templateName && t.status.toUpperCase() === "APPROVED");
  if (!found) return null;

  templateIdCache.set(templateName, { id: found.id, fetchedAt: Date.now() });
  return found.id;
}

export async function sendPhweMedia360WhatsApp(
  config: Config,
  params: {
    formId: string;
    channel: PhweWhatsAppChannel;
    recipientPhone: string;
    recipientName: string;
    reference: string;
    submittedAtIst: string;
    recordUrl?: string;
  },
): Promise<{ sent: boolean; retryable: boolean }> {
  const spec = getPhweMedia360Template(params.formId, params.channel);
  if (!spec) return { sent: false, retryable: false };

  const to = toE164WhatsAppNumber(params.recipientPhone);
  if (!to) return { sent: false, retryable: false };

  const values: Record<string, string> = {
    full_name: visitorText(sanitizeParam(params.recipientName)),
    reference: sanitizeParam(params.reference),
    submitted_at_ist: sanitizeParam(params.submittedAtIst),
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
      tags: ["punjab-health-wellness-expo-2018", params.channel === "staffWhatsApp" ? "staff" : "visitor"],
    },
    `phwe:${params.channel}`,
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
      idempotencyKey: `phwe-${params.reference}-${params.channel}-${to.slice(-10)}`.slice(0, 100),
    },
    `phwe:${params.channel}`,
    appTemplateKey,
    values,
  );
}
