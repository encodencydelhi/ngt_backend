import yogaCopy from "./yogaMessageCopy.json" with { type: "json" };
import type { Letter } from "./emailTemplates.ts";
import { HttpError } from "./http.ts";

type MessageCopy = {
  name: string;
  useWhen: string;
  subject: string;
  greeting: string;
  body: string[];
  signoff: string;
  whatsapp: string;
};

function festivalCopy(name: string, useWhen: string, body: string[], whatsapp: string): MessageCopy {
  return {
    name, useWhen, subject: "Arogya Film Festival 2027 | " + name,
    greeting: "Hello {{recipient_name}},", body, whatsapp,
    signoff: "Namo Gange Trust, Arogya Film Festival Team",
  };
}

const festivalMessages = {
  "AFF-01": festivalCopy("Film submission received", "Send after a film entry is stored.",
    [
      "We received your short film submission for the Arogya Film Festival 2027. Your reference is {{enquiry_id}}.",
      "The festival team will check the entry and filmmaker registration before review. Selection and screening decisions will be shared separately.",
      "For help with your entry, contact the Trust and quote your reference: {{support_link}}.",
    ],
    "Hello {{recipient_name}},\n\nWe received your Arogya Film Festival entry. Reference: {{enquiry_id}}. The team will verify your registration and contact you about next steps. Screening decisions are shared separately.\n\nNamo Gange Trust"),
  "AFF-02": festivalCopy("Screening request received", "Send after an attendee request is stored.",
    [
      "We received your request to attend a screening at the Arogya Film Festival 2027. Your reference is {{enquiry_id}}.",
      "Please wait for the festival team to confirm availability before planning your visit. The team will share the session and access details with confirmed attendees.",
      "For questions about your visit, contact the Trust and quote your reference: {{support_link}}.",
    ],
    "Hello {{recipient_name}},\n\nWe received your Arogya Film Festival screening request. Reference: {{enquiry_id}}. Please wait for the team to confirm availability before planning your visit.\n\nNamo Gange Trust"),
  "AFF-03": festivalCopy("Screening place confirmed", "Use after the organiser approves the attendee's place and shares final access instructions.",
    ["Your screening place has been confirmed for {{session_details}}.", "See the session, venue and entry instructions: {{updated_instructions_link}}."],
    "Hello {{recipient_name}}, your screening place is confirmed for {{session_details}}. Reference: {{enquiry_id}}. Entry instructions: {{updated_instructions_link}}."),
  "AFF-04": festivalCopy("Screening request waitlisted", "Use after the organiser explicitly puts the attendee on the waitlist.",
    ["Your request is on the waitlist for {{session_details}}. We'll contact you if a place becomes available.", "For questions, contact the Trust: {{support_link}}."],
    "Hello {{recipient_name}}, your request for {{session_details}} is on the waitlist. Reference: {{enquiry_id}}. We'll notify you if a place opens. Help: {{support_link}}."),
};

const messages = { ...yogaCopy, ...festivalMessages } satisfies Record<string, MessageCopy>;
export type EventMessageId = keyof typeof messages;
export type EventMessageValues = Record<string, string>;
const placeholders = /\{\{([a-z_]+)\}\}/g;

function fields(copy: MessageCopy) {
  const text = [copy.subject, copy.greeting, ...copy.body, copy.whatsapp].join("\n");
  return [...new Set([...text.matchAll(placeholders)].map(match => match[1]))];
}

export function isEventMessageId(value: string): value is EventMessageId {
  return Object.hasOwn(messages, value);
}

export function eventMessageList() {
  return Object.entries(messages).map(([id, copy]) => ({
    id, name: copy.name, useWhen: copy.useWhen, fields: fields(copy),
    automatic: ["TGMY-01", "TGMY-20", "TGMY-21", "TGMY-22", "TGMY-24", "AFF-01", "AFF-02"].includes(id),
  }));
}

export function buildEventMessage(id: EventMessageId, values: EventMessageValues): { letter: Letter; whatsapp: string } {
  const copy = messages[id];
  for (const key of fields(copy)) {
    const value = values[key]?.trim();
    if (!value || value.includes("{{")) throw new HttpError(400, "Missing template value: " + key);
    if (key.endsWith("_link")) {
      const url = URL.parse(value);
      if (url?.protocol !== "https:" || url.username || url.password || /[\\\s]/u.test(value)) {
        throw new HttpError(400, "Enter a valid HTTPS link for " + key);
      }
    }
  }
  const fill = (line: string) => line.replace(placeholders, (_, key: string) => values[key].trim());
  const subject = fill(copy.subject).replace(/[\r\n]/g, " ");
  const isYoga = id.startsWith("TGMY-");
  const department = isYoga ? "The Grand Master of Yoga" : "Arogya Film Festival";
  const reference = values.enquiry_id || values.application_id || values.order_reference;
  const linkKey = fields(copy).find(key => key.endsWith("_link") && copy.body.some(text => text.includes("{{" + key + "}}")));
  return {
    letter: {
      subject,
      spec: {
        title: subject,
        preheader: department + " · " + copy.name,
        department, eyebrow: department,
        headline: copy.name, headlineAccent: "2027",
        greeting: fill(copy.greeting),
        intro: copy.body.flatMap(text => fill(text).split("\n")),
        reference: reference ? { label: "Reference", value: reference } : { label: "Edition", value: "2027" },
        ...(linkKey && { buttons: [{ label: linkKey === "staff_case_link" ? "Open in Admin" : "View details", href: values[linkKey].trim() }] }),
        signoff: copy.signoff,
      },
    },
    whatsapp: fill(copy.whatsapp),
  };
}

const sampleValues: EventMessageValues = {
  recipient_name: "Sample Recipient", participant_name: "Sample Participant", track: "Adult",
  enquiry_role: "Participant", enquiry_id: "QA-ENQ-2027", application_id: "QA-APP-2027",
  order_reference: "QA-ORDER-2027", video_reference: "QA-VIDEO-2027", refund_reference: "QA-REFUND-2027",
  reporting_date: "16 July 2027", reporting_time_ist: "9:30 AM",
  video_deadline_ist: "10 July 2027, 5:00 PM IST",
  correction_deadline_ist: "12 July 2027, 5:00 PM IST",
  correction_reason: "The sample certificate is unreadable.",
  correction_instructions: "Upload a clearer copy using the test link.",
  award_title: "Sample Award", award_details: "Example award for template testing",
  refund_amount: "₹2,500", affected_stage: "Sample reporting slot", updated_schedule_ist: "17 July 2027, 10:00 AM IST",
  updated_venue: "Sample venue", session_details: "Sample screening, 20 August 2027, 11:00 AM IST",
  reply_summary: "This is an example reply for template testing.", next_step: "Review the sample instructions.",
  owner_queue: "TGMY Operations",
};

/** Sample links point to a reserved example domain. These previews never use personal or operational data. */
export function sampleEventMessage(id: EventMessageId) {
  const values = Object.fromEntries(fields(messages[id]).map(key =>
    [key, key.endsWith("_link") ? "https://example.com/" + key.replace(/_/g, "-") : sampleValues[key]],
  ));
  return buildEventMessage(id, values);
}
