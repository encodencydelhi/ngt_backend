// WhatsApp text for the website forms and donations, in the Moksha Sewa house style:
// *bold* headings, • bullets, no emoji, and a line is left out when its value was not filled in.
//
// Visitor messages go to the mobile entered in the form (donors: only after a confirmed payment) and use fixed text.
// Team alerts go to the Trust's own numbers (ADMIN_WHATSAPP_NUMBERS) and carry the details.
import { visitorText } from "./messageTemplates/visitorText.ts";
import { ayushVariant, ayushWhen, campusType, formatInr, type DonationLetterData, type FormKind, type FormRecord } from "./emailTemplates.ts";

export type Line = string | false | null | undefined;

const SITE = "www.namogange.org";
const MAIL = "info@namogange.org";

export const join = (lines: Line[]) => lines.filter((line): line is string => typeof line === "string").join("\n").replace(/\n{3,}/g, "\n\n").trim();
const str = (value: unknown) => typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
const list = (value: unknown) => Array.isArray(value) ? value.map(str).filter(Boolean).join(", ") : str(value);
// WhatsApp formatting characters inside user text would change the look of the message. An underscore inside a
// word (pay_Qx12, first_last@example.com) never formats, so only underscores at the edge of a word are removed.
export const plain = (value: string) => value.replace(/[*~`]/g, "").replace(/(^|\s)_+|_+(?=\s|$)/g, "$1").replace(/\s+/g, " ").trim();
const short = (value: string, max: number) => value.length > max ? value.slice(0, max - 1).trimEnd() + "…" : value;
export const row = (label: string, value: string | undefined, bold = false) => value ? "• " + (bold ? "*" + label + ":*" : label + ":") + " " + plain(value) : undefined;

/** 10-digit Indian numbers as "+91 98765 43210". */
export function phoneText(value: unknown) {
  const digits = str(value).replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "");
  return digits.length === 10 ? "+91 " + digits.slice(0, 5) + " " + digits.slice(5) : str(value);
}
const date = (at: Date) => at.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
const dateTime = (at: Date) => at.toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" })
  .replace(/\b(am|pm)\b/, match => match.toUpperCase());
const project = (d: Record<string, unknown>) => str(d.project) === "Other mission" && str(d.missionName) ? str(d.missionName) : str(d.project);
const contribution = (d: Record<string, unknown>) =>
  str(d.prefferedContribution) === "Time" ? "Time and volunteering" : str(d.prefferedContribution) === "Financial" ? "Financial support" : str(d.prefferedContribution);
const memberships: Record<string, string> = { "1year": "1 year", "3year": "3 years", lifetime: "Lifetime" };

export function closing(contactPhone?: string) {
  return [
    "For any help, call or WhatsApp us:",
    contactPhone ? "*" + phoneText(contactPhone) + "*" : undefined,
    "Email: " + MAIL,
    "Website: " + SITE,
    "",
    "Namo Gange Namaste",
    "*Team Namo Gange Trust*",
  ];
}

/* ---------------- to the person ---------------- */

interface VisitorCopy { intro: string | ((d: Record<string, unknown>) => string); details: (d: Record<string, unknown>) => Line[]; next: string | ((d: Record<string, unknown>) => string) }

// CSR has no mobile field on the form, so it has no visitor WhatsApp message (the team alert still goes out).
const visitor: Partial<Record<FormKind, VisitorCopy>> = {
  contact: {
    intro: "Thank you for writing to Namo Gange Trust. We have *received your message*.",
    details: d => [row("Enquiry type", str(d.enquiryType))],
    next: "Our team will read your message and reply within one working day. Please mention your reference number whenever you write to us.",
  },
  support: {
    intro: "Thank you for offering your support to Namo Gange Trust. We have *received your supporter registration*.",
    details: d => [row("Preferred contribution", contribution(d)), row("City", str(d.city))],
    next: "Our team will contact you about how you can contribute. Please mention your reference number whenever you write to us.",
  },
  volunteer: {
    intro: "Thank you for offering your sewa to Namo Gange Trust. Your *volunteer application has been received*.",
    details: d => [row("City", [str(d.city), str(d.stateUt)].filter(Boolean).join(", ")), row("Preferred mission", str(d.preferredMission)), row("Availability", list(d.availability))],
    next: "Our volunteer coordinators will review your application and contact you about orientation and the next suitable opportunity near you.",
  },
  campus: {
    intro: "Thank you for reaching out to Namo Gange Trust. Your *campus engagement request has been received*.",
    details: d => [row("Request", campusType(d)), row("Programme", str(d.programme)), row("City", str(d.city))],
    next: "Our campus engagement team will review the details and contact you about the next steps.",
  },
  career: {
    intro: "Thank you for your interest in working with Namo Gange Trust. Your *job application has been received*.",
    details: d => [row("Role", str(d.opening)), row("City", str(d.city))],
    next: "Our team will review your profile and contact you if it matches the role.",
  },
  // Ayush Mitra: sent only when the visitor ticked "updates on WhatsApp" (see forms.ts notify).
  // Wording from "Ayush Mitra - Final Page" (WhatsApp and Email Examples), in this file's layout.
  ayush: {
    intro: d => ({
      general: "We’ve received your *Ayush Mitra enquiry* about wellness services.",
      group: "We’ve received your *group wellness session request*.",
      booking: "We’ve received your *service request*.",
    })[ayushVariant(d)],
    details: d => [row("Service", str(d.service)), row("City or PIN code", str(d.area)), ayushVariant(d) !== "general" && row("Session format", str(d.format) || "Any available format"), row("Preferred time", ayushWhen(d))],
    next: d => ({
      general: "Our team will review what you’ve shared and contact you if we need more information. No appointment has been booked.",
      group: "We’ll check whether a suitable provider is available. Your session is not yet confirmed.",
      booking: "We’ll share your request with a suitable provider if one is available. This is not a confirmed booking.",
    })[ayushVariant(d)],
  },
  ayushProvider: {
    intro: "We’ve received your *Ayush Mitra application*.",
    details: d => [row("Services", str(d.services)), row("Service area", str(d.area))],
    next: "We’ll contact you if we need more information. Your profile is not active yet.",
  },
  member: {
    intro: "Thank you for choosing to stand with Namo Gange Trust. Your *membership application has been received*.",
    details: d => [row("Membership", memberships[str(d.membership)] ?? str(d.membership)), row("City", str(d.city))],
    next: "Our membership team will verify your details and documents and contact you about the next steps.",
  },
};

/**
 * Confirmation for the person who filled the form, on the mobile number they entered (as on Moksha Sewa).
 * The form is protected by Turnstile and the bot ticket, a number can receive at most three confirmations a day per
 * form, the wording is fixed, and web addresses in the few words repeated from the form (name, city) are never links,
 * so it cannot be used to send a stranger content.
 */
export function formVisitorWhatsApp(record: FormRecord, contactPhone?: string) {
  const c = visitor[record.kind];
  if (!c) return null;
  return join([
    "*Namo Gange Namaskar, " + visitorText(plain(record.name)) + " ji*",
    "",
    typeof c.intro === "string" ? c.intro : c.intro(record.data),
    "",
    "*Your Details*",
    row("Reference", record.reference),
    ...c.details(record.data).map(line => line && visitorText(line)),
    row("Date", date(record.createdAt)),
    "",
    typeof c.next === "string" ? c.next : c.next(record.data),
    "",
    ...closing(contactPhone),
  ]);
}

/** Thank-you for a confirmed donation. Sent only after the payment is captured. */
export function donationVisitorWhatsApp(data: DonationLetterData, contactPhone?: string) {
  return join([
    "*Namo Gange Namaskar, " + plain(data.donorName) + " ji*",
    "",
    "Thank you for your generous donation of *" + formatInr(data.amountPaise) + "* to Namo Gange Trust. Your sewa supports *" + plain(data.activityTitle) + "* under " + plain(data.missionTitle) + ".",
    "",
    "*Donation Details*",
    row("Receipt No.", data.receipt),
    row("Amount", formatInr(data.amountPaise)),
    row("Mission", data.missionTitle),
    row("Activity", data.activityTitle),
    row("Schedule", data.frequency === "monthly" ? "Monthly" : "One-time"),
    row("Date", date(data.paidAt)),
    "",
    "Your receipt has been sent to " + data.email + ". Please keep the receipt number for your records.",
    data.taxReceipt ? "You asked for 80G details. Our team will share the 80G certificate separately once it is issued." : undefined,
    "",
    ...closing(contactPhone),
  ]);
}

/* ---------------- to the team ---------------- */

interface TeamCopy { title: string; location: (d: Record<string, unknown>) => string; details: (d: Record<string, unknown>, r: FormRecord) => Line[]; messageLabel: string; message: (d: Record<string, unknown>) => string; action: string }

const team: Record<FormKind, TeamCopy> = {
  contact: {
    title: "New Contact Enquiry",
    location: () => "",
    details: d => [row("Enquiry Type", str(d.enquiryType), true)],
    messageLabel: "Message", message: d => str(d.message),
    action: "Reply to the sender by email or phone within one working day.",
  },
  csr: {
    title: "New CSR Partnership Enquiry",
    location: d => str(d.location),
    details: d => [
      row("Organisation", str(d.organisationName), true), row("Organisation Type", str(d.organisationType), true),
      row("Purpose", str(d.purpose), true), row("Project", project(d), true), row("Support Type", str(d.supportType), true),
      row("Documents Needed", str(d.documentsNeeded), true),
    ],
    messageLabel: "Project Brief", message: d => str(d.brief),
    action: "Schedule an introductory call within two working days and share the Trust's CSR programme details.",
  },
  support: {
    title: "New Supporter Registration",
    location: d => [str(d.city), str(d.state)].filter(Boolean).join(", "),
    details: d => [row("Contribution", contribution(d), true), row("Supporter Type", str(d.supportType), true), row("Gender", str(d.gender), true), row("Verified", "Email and mobile (OTP)", true)],
    messageLabel: "Message", message: d => str(d.message),
    action: "Call the supporter within two working days to discuss how they would like to contribute.",
  },
  volunteer: {
    title: "New Volunteer Application",
    location: d => [str(d.locality), str(d.city), str(d.district), str(d.stateUt)].filter(Boolean).join(", "),
    details: d => [
      row("Preferred Mission", str(d.preferredMission), true), row("Sewa Interests", list(d.sewaInterests), true),
      row("Availability", list(d.availability), true), row("Preferred Hours", str(d.preferredHours), true),
      row("Language", str(d.language), true), row("Best Time to Call", str(d.contactTime), true),
    ],
    messageLabel: "Skills and Experience", message: d => str(d.skillsExp),
    action: "Complete a screening call and share orientation details with the volunteer.",
  },
  campus: {
    title: "New Campus Engagement Request",
    location: d => str(d.city),
    details: d => [
      row("Request", campusType(d), true), row("Institution", str(d.institutionName), true), row("Institution Type", str(d.institutionType), true),
      row("Programme", str(d.programme), true), row("Group / Team Size", str(d.groupSize), true),
    ],
    messageLabel: "Additional Details", message: d => str(d.details),
    action: "Contact them within two working days about the programme and a suitable date.",
  },
  career: {
    title: "New Job Application",
    location: d => str(d.city),
    details: d => [
      row("Role", str(d.opening), true), row("Experience", str(d.experience), true),
      row("Current Role", str(d.currentRole), true), row("Resume / Profile", str(d.resumeLink), true),
    ],
    messageLabel: "Cover Note", message: d => str(d.coverNote),
    action: "Review the profile and reply to the candidate within five working days.",
  },
  ayush: {
    title: "New Ayush Mitra Service Request",
    location: d => str(d.area),
    details: d => [
      row("Service", str(d.service), true), row("Session Format", str(d.format) || "Any available format", true), row("Preferred Time", ayushWhen(d), true),
      row("Consent to Share Contact", d.consentShare === true ? "Recorded" : "", true), row("WhatsApp Updates", d.whatsappOptIn === true ? "Yes" : "No", true),
    ],
    messageLabel: "Additional Details", message: d => str(d.notes),
    action: "Check provider availability, assign the enquiry if appropriate and update the reference. The customer's mobile number is in the admin panel.",
  },
  ayushProvider: {
    title: "New Ayush Mitra Provider Registration",
    location: d => str(d.area),
    details: d => [
      row("Services Offered", str(d.services), true), row("Qualifications", str(d.qualifications), true),
      row("WhatsApp Updates", d.whatsappOptIn === true ? "Yes" : "No", true),
    ],
    messageLabel: "Message", message: () => "",
    action: "Review the qualifications and update the status of the application.",
  },
  member: {
    title: "New Membership Application",
    location: d => [str(d.city), str(d.state), str(d.country)].filter(Boolean).join(", "),
    details: (d, r) => [
      row("Membership", memberships[str(d.membership)] ?? str(d.membership), true), row("Occupation", str(d.occupation), true),
      row("Qualification", str(d.qualification), true), row("Initiatives", list(d.initiatives), true),
      row("Documents", r.fileIds?.length ? "Photo and ID proof attached in the admin panel" : "", true),
    ],
    messageLabel: "Message", message: () => "",
    action: "Verify the photograph and ID proof in the admin panel before approving the membership.",
  },
};

/** Alert for the Trust team about a new form submission. */
export function formTeamWhatsApp(record: FormRecord, adminOrigin: string) {
  const c = team[record.kind], d = record.data;
  const details = c.details(d, record).filter(Boolean);
  const message = c.message(d);
  return join([
    "*" + c.title.toUpperCase() + "*",
    "_Website form | Namo Gange Trust_",
    "",
    "*Contact Details*",
    row("Name", [record.kind === "member" ? str(d.title) : "", record.name].filter(Boolean).join(" "), true),
    // Ayush Mitra: customer phone numbers stay out of routine WhatsApp alerts (sending rules of the message examples)
    record.kind !== "ayush" && row("Mobile", record.mobile ? phoneText(record.mobile) : str(d.phone) ? phoneText(d.phone) : "", true),
    row("Email", record.email, true),
    row("Location", c.location(d), true),
    row("Reference", record.reference, true),
    details.length ? "" : undefined,
    details.length ? "*Submission Details*" : undefined,
    ...details,
    message && "",
    message && "*" + c.messageLabel + "*",
    message && short(plain(message), 600),
    "",
    "Submitted on: " + dateTime(record.createdAt),
    "Open in admin panel: " + adminOrigin.replace(/\/$/, "") + (record.adminPath ?? "/forms/" + record.kind),
    "",
    "*Action Required*",
    c.action,
    "",
    "_Internal notification for the authorised team only._",
  ]);
}

/** Alert for the Trust team about a confirmed online donation. */
export function donationTeamWhatsApp(data: DonationLetterData, adminOrigin: string) {
  return join([
    "*NEW DONATION RECEIVED*",
    "_Website donation | Namo Gange Trust_",
    "",
    "*Donor Details*",
    row("Name", data.donorName, true),
    row("Mobile", data.phone ? phoneText(data.phone) : "", true),
    row("Email", data.email, true),
    row("Receipt No.", data.receipt, true),
    "",
    "*Donation Details*",
    row("Amount", formatInr(data.amountPaise), true),
    row("Schedule", data.frequency === "monthly" ? "Monthly" : "One-time", true),
    row("Mission", data.missionTitle, true),
    row("Activity", data.activityTitle, true),
    row("Method", data.method, true),
    row("Payment ID", data.paymentId, true),
    row("80G Requested", data.taxReceipt ? "Yes" : "", true),
    "",
    "Paid on: " + dateTime(data.paidAt),
    "Open in admin panel: " + adminOrigin.replace(/\/$/, "") + "/donations",
    "",
    "*Action Required*",
    "Confirm the payment on the Razorpay dashboard and consider a personal thank-you call to the donor.",
    "",
    "_Internal notification for the authorised team only._",
  ]);
}

/** One-time code for the Support form's mobile verification. */
export function otpWhatsApp(code: string) {
  return "*" + code + "* is your verification code for Namo Gange Trust. It is valid for 5 minutes. Please do not share this code with anyone.";
}
