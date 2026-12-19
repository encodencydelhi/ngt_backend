import type { Letter } from "./emailTemplates.ts";
import { HttpError } from "./http.ts";
import type { EmailSection, Field } from "./emailLayout.ts";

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

export const festivalMessages = {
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
  "AFF-05": festivalCopy("Filmmaker registration received", "Send after a filmmaker registration is stored, before the fee is paid.",
    [
      "We received your filmmaker registration for the Arogya Film Festival 2027. Your reference is {{enquiry_id}}.",
      "Your registration is confirmed once the {{fee_amount}} registration fee is paid. If your payment did not finish, complete it here: {{payment_link}}.",
      "Submitting your film is a separate step after registration.",
    ],
    "Hello {{recipient_name}},\n\nWe received your Arogya Film Festival filmmaker registration. Reference: {{enquiry_id}}. It is confirmed once the {{fee_amount}} fee is paid. Complete the payment: {{payment_link}}\n\nNamo Gange Trust"),
  "AFF-06": festivalCopy("Filmmaker registration confirmed", "Send once the registration fee is confirmed by the payment provider.",
    [
      "Your filmmaker registration for the Arogya Film Festival 2027 is confirmed. We received {{fee_amount}} (receipt {{receipt_number}}).",
      "Your registration reference is {{enquiry_id}}. Use it with this email address in the Film Submission form: {{submission_link}}.",
      "Registration does not mean selection. Selection and screening decisions are shared separately.",
    ],
    "Hello {{recipient_name}},\n\nYour Arogya Film Festival filmmaker registration is confirmed. Fee received: {{fee_amount}}, receipt {{receipt_number}}. Registration reference: {{enquiry_id}}. Use it with your email to submit your film: {{submission_link}}\n\nNamo Gange Trust"),
};

// The Grand Master of Yoga sends its own approved messages from src/secure/tgmy/messages.ts; these are the festival's.
const messages = festivalMessages satisfies Record<string, MessageCopy>;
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
    automatic: ["AFF-01", "AFF-02", "AFF-05", "AFF-06"].includes(id),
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
  const department = "Arogya Film Festival";
  const reference = values.enquiry_id;
  const linkKey = fields(copy).find(key => key.endsWith("_link") && copy.body.some(text => text.includes("{{" + key + "}}")));
  return {
    letter: {
      subject,
      templateKey: `event.${id.toLowerCase()}.email`,
      templateVars: { ...values, name: values.recipient_name, reference: values.enquiry_id },
      spec: {
        title: subject,
        preheader: department + " · " + copy.name,
        department, eyebrow: department,
        headline: copy.name, headlineAccent: "2027",
        greeting: fill(copy.greeting),
        intro: copy.body.flatMap(text => fill(text).split("\n")),
        reference: reference ? { label: "Reference", value: reference } : { label: "Edition", value: "2027" },
        ...(linkKey && { buttons: [{ label: "View details", href: values[linkKey].trim() }] }),
        signoff: copy.signoff,
      },
    },
    whatsapp: fill(copy.whatsapp),
  };
}

const sampleValues: EventMessageValues = {
  recipient_name: "Sample Recipient", enquiry_id: "QA-ENQ-2027",
  session_details: "Sample screening, 20 August 2027, 11:00 AM IST",
  fee_amount: "₹2,500", receipt_number: "QA-AFR-2027",
};

/** Sample links point to a reserved example domain. These previews never use personal or operational data. */
export function sampleEventMessage(id: EventMessageId) {
  const values = Object.fromEntries(fields(messages[id]).map(key =>
    [key, key.endsWith("_link") ? "https://example.com/" + key.replace(/_/g, "-") : sampleValues[key]],
  ));
  return buildEventMessage(id, values);
}

/** The two follow-ups staff send from Admin → Film Festival Submissions after deciding on an attendee request. */
export const attendeeDecisions = { confirmed: "AFF-03", waitlisted: "AFF-04" } as const satisfies Record<string, EventMessageId>;

type FestivalEntry = { reference: string; createdAt: Date; data: Record<string, unknown> };
const str = (value: unknown) => typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";

/**
 * Alert for the festival desk. Like the TGMY and Katha alerts it carries no name, email, mobile, screener link or
 * password: those stay in the protected record that the admin link opens.
 */
export function festivalTeamAlert(entry: FestivalEntry, adminLink: string): { letter: Letter; whatsapp: string } {
  const d = entry.data, film = d.submissionType === "film", registration = d.submissionType === "registration";
  const kind = film ? "Film submission" : registration ? "Paid filmmaker registration" : "Screening request";
  const details: Field[] = film
    ? [["Film title", str(d.title)], ["Category", str(d.category)], ["Duration", str(d.duration) && str(d.duration) + " minutes"],
      ["Language", str(d.language)], ["Registration reference", str(d.registrationReference)], ["City / State", str(d.city)]]
    : registration ? [["Receipt", str(d.receiptNumber)], ["Amount", str(d.feeAmount)], ["City / State", str(d.city)]]
    : [["Preferred session", str(d.session) || "No preference"], ["City / State", str(d.city)]];
  const sections: EmailSection[] = [{ title: kind + " details", rows: details.map(field => [field]) }];
  const when = entry.createdAt.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) + " IST";
  const subject = "New Arogya Film Festival " + kind.toLowerCase() + " | " + entry.reference;
  return {
    letter: {
      subject,
      spec: {
        title: subject, preheader: "Arogya Film Festival · " + kind + " · " + entry.reference,
        department: "Arogya Film Festival", eyebrow: "Festival desk", headline: "New " + kind.toLowerCase(), headlineAccent: "received.",
        greeting: "Hello Festival Team,",
        intro: [film
          ? "A filmmaker has submitted a film. Check the registration, open the screener from the admin record and start the review."
          : registration ? "A filmmaker paid the registration fee online. The registration is now active, so they can submit a film."
          : "A visitor has asked to attend a screening. No place is reserved until you confirm or waitlist the request in the admin."],
        reference: { label: "Reference", value: entry.reference, fields: [[["Submitted", when]]] },
        sections,
        buttons: [{ label: "Open in Admin", href: adminLink }],
        note: "Contact details, the screener link and any password are only in the admin record. Do not forward this alert outside the festival team.",
        signoff: "Namo Gange Trust website",
      },
    },
    whatsapp: [
      "*NEW AROGYA FILM FESTIVAL " + kind.toUpperCase() + "*",
      "Reference: " + entry.reference,
      ...details.filter(([, value]) => str(value)).map(([label, value]) => label + ": " + str(value)),
      "Submitted: " + when,
      "",
      "Open in admin panel: " + adminLink,
      "",
      "_Internal notification for the authorised team only._",
    ].join("\n"),
  };
}

/** Printable receipt for the filmmaker registration fee (opened from the website with the entrant's signed link). */
export function festivalReceiptLetter(p: { reference: string; name: string; amount: string; receiptNumber: string; paidOn: string; method: string; transactionRef: string }): Letter {
  const subject = "Arogya Film Festival 2027 | Receipt " + p.receiptNumber;
  return {
    subject,
    spec: {
      title: subject, preheader: "Filmmaker registration fee receipt " + p.receiptNumber,
      department: "Arogya Film Festival", eyebrow: "Registration fee receipt", headline: "Registration fee", headlineAccent: "receipt.",
      greeting: "Hello " + (p.name.trim() || "there") + ",",
      intro: ["Received with thanks " + p.amount + " towards the Arogya Film Festival 2027 filmmaker registration fee."],
      reference: { label: "Receipt number", value: p.receiptNumber, fields: [
        [["Registration reference", p.reference], ["Amount", p.amount]],
        [["Paid on", p.paidOn], ["Payment method", p.method]],
        [["Payment reference", p.transactionRef]],
      ] },
      note: "This receipt is for the festival registration fee. It is not a donation receipt and does not carry a tax exemption.",
      signoff: "Namo Gange Trust, Arogya Film Festival Team",
    },
  };
}
