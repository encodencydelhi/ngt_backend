// Visitor (confirmation / receipt) and team (notification) emails for every public form and donations.
// Visitor emails never echo long free text back: anyone can type any address into a public form, so the
// confirmation must not become a way to send someone else arbitrary content. Team emails carry the details.
import type { Field, EmailSpec } from "./emailLayout.ts";

export type FormKind = "contact" | "csr" | "support" | "volunteer" | "member" | "campus" | "career" | "ayush" | "ayushProvider";
export interface FormRecord {
  kind: FormKind; reference: string; name: string; email: string; mobile?: string;
  data: Record<string, unknown>; createdAt: Date; fileIds?: unknown[]; adminPath?: string;
}
export interface Letter {
  subject: string;
  spec: EmailSpec;
  replyTo?: string;
  templateKey?: string;
  templateVars?: Record<string, string>;
  /** Set when the fee is another one than the usual: that usual amount, which staff wording may have typed in */
  writtenFee?: string;
}

const blessingVisitor = "May Maa Ganga’s grace guide our efforts to serve with compassion and dignity.";
const blessingTeam = "May Maa Ganga guide us in serving with care.";
const str = (value: unknown) => typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
const list = (value: unknown) => Array.isArray(value) ? value.map(str).filter(Boolean).join(", ") : str(value);
const yes = (value: unknown) => value === true ? "Yes" : "";
const phone = (value: unknown) => { const digits = str(value).replace(/^\+91/, ""); return digits ? "+91 " + digits : ""; };
export const formatDate = (date: Date) => date.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" });
export const formatInr = (paise: number) => "₹" + (paise / 100).toLocaleString("en-IN", { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 });
const reply = (email: string, subject: string) => "mailto:" + email + "?subject=" + encodeURIComponent(subject);
const memberships: Record<string, string> = { "1year": "1 year", "3year": "3 years", lifetime: "Lifetime" };
/** Student & Campus Engagement: the three ways to join, as the page names them */
export const campusTypes: Record<string, string> = { institution: "Institution registration", student: "Student interest", chapter: "Campus chapter enquiry" };
export const campusType = (d: Record<string, unknown>) => campusTypes[typeof d.formType === "string" ? d.formType : ""] ?? "Campus enquiry";

// Ayush Mitra: the booking form sends one of these two, or the name of a service from the page.
export const AYUSH_GENERAL = "General enquiry", AYUSH_GROUP = "Group session enquiry";
export const ayushVariant = (d: Record<string, unknown>) => str(d.service) === AYUSH_GENERAL ? "general" : str(d.service) === AYUSH_GROUP ? "group" : "booking";
// The form accepts any text as the service, so a visitor email only names it when it looks like a service name.
const serviceName = (d: Record<string, unknown>) => { const s = str(d.service); return /^[A-Za-z][A-Za-z &-]{1,40}$/.test(s) ? s.toLowerCase() : ""; };
/** "an at-home yoga session", "an online reiki session", "yoga" (wording of the Ayush Mitra message examples) */
export const ayushSession = (service: string, format: unknown) => {
  const name = service || "wellness";
  return format === "Home visit" ? "an at-home " + name + " session" : format === "Online" ? "an online " + name + " session"
    : format === "At a clinic or venue" ? "a " + name + " session at a clinic or venue" : name;
};
const inArea = (d: Record<string, unknown>) => str(d.area) ? " in " + str(d.area) : "";
/** "21 January 2027 at 10:00 a.m. IST" from the Ayush Mitra date ("2027-01-21") and slot ("10:00") */
export const ayushWhen = (d: Record<string, unknown>) => {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str(d.preferredDate));
  if (!day) return "";
  const date = new Date(Date.UTC(+day[1], +day[2] - 1, +day[3])).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const time = /^(\d{2}):(\d{2})$/.exec(str(d.preferredTime));
  if (!time) return date;
  const hour = +time[1];
  return date + " at " + (hour % 12 || 12) + ":" + time[2] + (hour < 12 ? " a.m." : " p.m.") + " IST";
};
const preferred = (d: Record<string, unknown>, lead: string) => ayushWhen(d) ? " " + lead + " " + ayushWhen(d) + "." : "";

type Text = string | ((d: Record<string, unknown>, r: FormRecord) => string);
const text = (value: Text, d: Record<string, unknown>, r: FormRecord) => typeof value === "string" ? value : value(d, r);

interface Copy {
  department: string; signoff: string; noun: string;
  visitor: { eyebrow: string; headline: string; accent: string; received: Text; next: Text; subject?: (d: Record<string, unknown>, r: FormRecord) => string; fields: (d: Record<string, unknown>, r: FormRecord) => Field[][] };
  team: { eyebrow: string; headline: string; accent: string; summary: (d: Record<string, unknown>, r: FormRecord) => string; note: (d: Record<string, unknown>, r: FormRecord) => string;
    sections: (d: Record<string, unknown>, r: FormRecord) => EmailSpec["sections"]; subject: (d: Record<string, unknown>, r: FormRecord) => string };
}

const copy: Record<FormKind, Copy> = {
  contact: {
    department: "Contact & Enquiries", signoff: "Contact & Enquiries Team", noun: "enquiry",
    visitor: {
      eyebrow: "Message received", headline: "We have heard you,", accent: "with gratitude.",
      received: "Thank you for writing to us. We’ve received your message.",
      next: "Our team will read your message and reply by email. If you write to us again in the meantime, please mention your reference number.",
      fields: (d, r) => [[["Enquiry type", str(d.enquiryType)], ["Submitted on", formatDate(r.createdAt)]]],
    },
    team: {
      eyebrow: "New contact enquiry", headline: "A new message", accent: "awaits our care.",
      summary: (d, r) => r.name + " sent a message through the website contact form.",
      note: () => "Please read the message and reply to the sender with care.",
      subject: (d, r) => "New contact enquiry: " + str(d.enquiryType) + " | " + r.reference,
      sections: (d, r) => [
        { title: "Contact details", rows: [[["Name", r.name], ["Email", r.email]], [["Phone", phone(d.phone)], ["Submitted on", formatDate(r.createdAt)]]] },
        { title: "Message", rows: [], long: [["Message", str(d.message)]] },
      ],
    },
  },
  csr: {
    department: "CSR & Partnerships", signoff: "CSR & Partnerships", noun: "partnership enquiry",
    visitor: {
      eyebrow: "Partnership enquiry received", headline: "Together in", accent: "the spirit of sewa.",
      received: "Thank you for reaching out. We’ve received your partnership enquiry.",
      next: "Our team will review your enquiry and contact you by email about the next steps. If you write to us in the meantime, please mention your reference number.",
      fields: d => [[["Project or area of interest", project(d)], ["Enquiry purpose", str(d.purpose)]]],
    },
    team: {
      eyebrow: "New partnership enquiry", headline: "A new opportunity", accent: "for sewa.",
      summary: (d, r) => r.name + " sent a partnership enquiry on behalf of " + str(d.organisationName) + ".",
      note: () => "Please review the proposal and follow up with the enquirer with care.",
      subject: (d, r) => "New partnership enquiry: " + str(d.organisationName) + " | " + r.reference,
      sections: (d, r) => [
        { title: "Organisation & contact", rows: [
          [["Organisation", str(d.organisationName)], ["Contact name", r.name]],
          [["Organisation type", str(d.organisationType)], ["Work email", r.email]],
        ] },
        { title: "Proposal details", rows: [[["Project or area", project(d)], ["Support type", str(d.supportType)], ["Proposed location", str(d.location)]], [["Enquiry purpose", str(d.purpose)], ["Submitted on", formatDate(r.createdAt)]]],
          long: [["Project brief", str(d.brief)], ["Documents needed", str(d.documentsNeeded)]] },
      ],
    },
  },
  support: {
    department: "Supporter Relations", signoff: "Supporter Relations", noun: "supporter registration",
    visitor: {
      eyebrow: "Support registration received", headline: "Your support", accent: "strengthens our sewa.",
      received: "Thank you for offering your support to the Trust’s work. We’ve received your registration.",
      next: "Our team will contact you about how you can contribute. If you write to us in the meantime, please mention your reference number.",
      fields: (d, r) => [[["Preferred contribution", contribution(d)], ["Submitted on", formatDate(r.createdAt)]]],
    },
    team: {
      eyebrow: "New supporter registration", headline: "A new supporter", accent: "joins our sewa.",
      summary: (d, r) => r.name + " registered as an individual supporter and offered " + contribution(d).toLowerCase() + ".",
      note: () => "The supporter’s email and mobile number were verified with one-time codes.",
      subject: (d, r) => "New supporter registration: " + r.name + " | " + r.reference,
      sections: (d, r) => [
        { title: "Supporter details", rows: [
          [["Name", r.name], ["Gender", str(d.gender)]],
          [["Email", r.email], ["Mobile", phone(d.mobile)]],
          [["Date of birth", str(d.dob)], ["Preferred contribution", contribution(d)]],
        ] },
        { title: "Address", rows: [[["City", str(d.city)], ["State", str(d.state)]]], long: [["Full address", str(d.fullAddress)]] },
        { title: "Message", rows: [], long: [["Message", str(d.message)]] },
      ],
    },
  },
  volunteer: {
    department: "Volunteer Programme", signoff: "Volunteer Programme", noun: "volunteer application",
    visitor: {
      eyebrow: "Volunteer application received", headline: "Thank you for", accent: "offering your sewa.",
      received: "We’ve received your volunteer application.",
      next: "Our volunteer coordinators will review your application and contact you about orientation and the next suitable opportunity near you. Receiving an application does not by itself confirm a placement.",
      fields: (d, r) => [[["Location", [str(d.city), str(d.stateUt)].filter(Boolean).join(", ")], ["Submitted on", formatDate(r.createdAt)]], [["Availability", list(d.availability)]]],
    },
    team: {
      eyebrow: "New volunteer application", headline: "A new volunteer", accent: "ready for sewa.",
      summary: (d, r) => r.name + " applied to volunteer from " + [str(d.city), str(d.stateUt)].filter(Boolean).join(", ") + ".",
      note: () => "Please review the application and contact the volunteer about orientation.",
      subject: (d, r) => "New volunteer application: " + r.name + " | " + r.reference,
      sections: (d, r) => [
        { title: "Applicant", rows: [
          [["Name", r.name], ["Email", r.email]],
          [["Mobile", phone(d.mobile)], ["Preferred language", str(d.language)]],
          [["Best time to contact", str(d.contactTime)], ["Aged 18 or over", yes(d.isAdult)]],
        ] },
        { title: "Location", rows: [[["State / UT", str(d.stateUt)], ["District", str(d.district)]], [["City", str(d.city)], ["Locality", str(d.locality)], ["PIN code", str(d.pinCode)]]] },
        { title: "Sewa preferences", rows: [[["Preferred mission", str(d.preferredMission)], ["Preferred hours", str(d.preferredHours)]], [["Sewa interests", list(d.sewaInterests)]], [["Availability", list(d.availability)]]],
          long: [["Skills & experience", str(d.skillsExp)]] },
      ],
    },
  },
  campus: {
    department: "Student & Campus Engagement", signoff: "Campus Engagement Team", noun: "campus engagement request",
    visitor: {
      eyebrow: "Campus request received", headline: "Education, values", accent: "and sewa together.",
      received: "Thank you for reaching out to Namo Gange Trust. We’ve received your campus engagement request.",
      next: "Our campus engagement team will review the details and contact you by email about the next steps. If you write to us in the meantime, please mention your reference number.",
      fields: (d, r) => [[["Request", campusType(d)], ["Submitted on", formatDate(r.createdAt)]], [["Programme", str(d.programme)], ["City", str(d.city)]]],
    },
    team: {
      eyebrow: "New campus engagement request", headline: "A campus ready", accent: "to serve.",
      summary: (d, r) => r.name + " sent " + (/^[aeiou]/i.test(campusType(d)) ? "an " : "a ") + campusType(d).toLowerCase() + " from the Student & Campus Engagement page" + (str(d.institutionName) ? " for " + str(d.institutionName) : "") + ".",
      note: () => "Please contact them about the programme and the next steps.",
      subject: (d, r) => "New " + campusType(d).toLowerCase() + ": " + (str(d.institutionName) || r.name) + " | " + r.reference,
      sections: (d, r) => [
        { title: "Contact details", rows: [
          [["Name", r.name], ["Email", r.email]],
          [["Phone", phone(d.phone)], ["City", str(d.city)]],
        ] },
        { title: "Request", rows: [
          [["Request", campusType(d)], ["Programme", str(d.programme)]],
          [["Institution", str(d.institutionName)], ["Institution type", str(d.institutionType)]],
          [["Group / team size", str(d.groupSize)], ["Submitted on", formatDate(r.createdAt)]],
        ], long: [["Additional details", str(d.details)]] },
      ],
    },
  },
  career: {
    department: "Careers", signoff: "Careers Team", noun: "job application",
    visitor: {
      eyebrow: "Application received", headline: "Thank you for", accent: "applying to serve.",
      received: "Thank you for your interest in working with Namo Gange Trust. We’ve received your application.",
      next: "Our team will review your profile against the role. If it is a good match, we will contact you by email or phone about the next step. Receiving an application does not by itself confirm an interview.",
      fields: (d, r) => [[["Role", str(d.opening)], ["Submitted on", formatDate(r.createdAt)]], [["City", str(d.city)], ["Experience", str(d.experience)]]],
    },
    team: {
      eyebrow: "New job application", headline: "A new candidate", accent: "wants to serve.",
      summary: (d, r) => r.name + " applied for " + (str(d.opening) || "a role") + " from the Careers page.",
      note: () => "Please review the profile and reply to the candidate within five working days.",
      subject: (d, r) => "New job application: " + (str(d.opening) || "General profile") + " | " + r.name + " | " + r.reference,
      sections: (d, r) => [
        { title: "Candidate", rows: [
          [["Name", r.name], ["Email", r.email]],
          [["Mobile", phone(d.mobile)], ["City", str(d.city)]],
        ] },
        { title: "Application", rows: [
          [["Role", str(d.opening)], ["Experience", str(d.experience)]],
          [["Current role", str(d.currentRole)], ["Resume / profile link", str(d.resumeLink)]],
        ], long: [["Cover note", str(d.coverNote)]] },
      ],
    },
  },
  // Ayush Mitra page: a request for an AYUSH or wellness service, a general enquiry or a group session. The Trust
  // passes it to a suitable independent provider when one is available; the provider confirms timing and fees, so
  // nothing here promises an appointment. Wording from "Ayush Mitra - Final Page" (WhatsApp and Email Examples).
  ayush: {
    department: "Ayush Mitra", signoff: "Ayush Mitra Team", noun: "Ayush Mitra service request",
    visitor: {
      eyebrow: "Service request received", headline: "Wellness, closer", accent: "to you.",
      subject: (d, r) => ({
        general: "We received your Ayush Mitra enquiry",
        group: "We received your group wellness request",
        booking: "We received your " + (serviceName(d) || "Ayush Mitra") + " booking request",
      })[ayushVariant(d)] + " | " + r.reference,
      received: d => ({
        general: "Thank you for contacting Ayush Mitra. We’ve received your enquiry about wellness services" + inArea(d) + ". You don’t need to select a service to ask a general question.",
        group: "We’ve received your request for a group wellness session" + inArea(d) + "." + preferred(d, "Your preferred time is"),
        booking: "We’ve received your request for " + ayushSession(serviceName(d), d.format) + inArea(d) + "." + preferred(d, "Your preferred time is"),
      })[ayushVariant(d)],
      next: d => ({
        general: "Our team will review what you’ve shared and contact you if we need more information. Please quote your reference number if you’d like to add information or follow up. This enquiry does not create a booking.",
        group: "If a suitable provider is available, we’ll share your request with them. The provider will discuss the session format, venue, timing and fees with you directly before confirming the booking. Your session is not yet confirmed.",
        booking: "If a suitable provider is available, we’ll share your request with them. The provider will discuss availability, timing and fees with you directly. Your appointment is not yet confirmed.",
      })[ayushVariant(d)],
      fields: (d, r) => [[["Service", str(d.service)], ["Submitted on", formatDate(r.createdAt)]], [["City or PIN code", str(d.area)], ["Session format", str(d.format) || "Any available format"]], [["Preferred time", ayushWhen(d)]]],
    },
    team: {
      eyebrow: "New Ayush Mitra service request", headline: "Someone is looking", accent: "for wellness support.",
      summary: d => ({
        general: "A new general enquiry about wellness services has been received" + (str(d.area) ? " from " + str(d.area) : "") + ".",
        group: "A new request has been received for a group wellness session" + inArea(d) + "." + preferred(d, "Preferred time is"),
        booking: "A new request has been received for " + ayushSession(str(d.service).toLowerCase(), d.format) + inArea(d) + "." + preferred(d, "Preferred time is"),
      })[ayushVariant(d)],
      note: (d, r) => "Customer consent to share contact details is recorded. " + (ayushVariant(d) === "general"
        ? "Please review the enquiry, contact the customer if more information is needed and update " + r.reference + "."
        : "Please check provider availability, assign the enquiry if appropriate and update " + r.reference + "."),
      subject: (d, r) => "New service request · " + (str(d.format) === "Home visit" && ayushVariant(d) === "booking" ? "At-home " + str(d.service).toLowerCase() : str(d.service) || "Ayush Mitra") + " · " + r.reference,
      sections: (d, r) => [
        { title: "Contact details", rows: [
          [["Name", r.name], ["Mobile", phone(d.mobile)]],
          [["Email", r.email], ["City or PIN code", str(d.area)]],
        ] },
        { title: "Request", rows: [
          [["Service", str(d.service)], ["Session format", str(d.format) || "Any available format"]],
          [["Sharing with a provider", yes(d.consentShare)], ["WhatsApp updates", d.whatsappOptIn === true ? "Yes" : "No"]],
          [["Preferred time", ayushWhen(d)], ["Submitted on", formatDate(r.createdAt)]],
        ], long: [["Additional details", str(d.notes)]] },
      ],
    },
  },
  // Ayush Mitra page: a practitioner asking to join the provider network. Activation and the registration fee
  // are handled by the team after review, so the confirmation says the profile is not active yet.
  ayushProvider: {
    department: "Ayush Mitra", signoff: "Ayush Mitra Team", noun: "Ayush Mitra application",
    visitor: {
      eyebrow: "Application received", headline: "Thank you for", accent: "offering your care.",
      subject: (d, r) => "Your Ayush Mitra application has been received | " + r.reference,
      received: "Thank you for applying to join the Ayush Mitra provider network.",
      next: "We’ve received your provider details and will contact you if we need clarification. This email acknowledges your application. We’ll notify you separately once your profile is active.",
      fields: (d, r) => [[["Services", str(d.services)], ["Submitted on", formatDate(r.createdAt)]], [["Service area", str(d.area)]]],
    },
    team: {
      eyebrow: "New provider application", headline: "A new provider", accent: "wants to serve.",
      summary: (d, r) => r.name + " has applied to join Ayush Mitra as " + (str(d.services) ? "a " + str(d.services) + " provider" : "a provider") + (str(d.area) ? " serving " + str(d.area) : "") + ".",
      note: (d, r) => "Please review the qualifications and update the status of application " + r.reference + ".",
      subject: (d, r) => "New provider application · " + r.name + " · " + r.reference,
      sections: (d, r) => [
        { title: "Provider", rows: [
          [["Name", r.name], ["Mobile", phone(d.mobile)]],
          [["Email", r.email], ["Service area", str(d.area)]],
        ] },
        { title: "Services & qualifications", rows: [
          [["Services offered", str(d.services)]],
          [["Qualifications", str(d.qualifications)]],
          [["WhatsApp updates", d.whatsappOptIn === true ? "Yes" : "No"], ["Submitted on", formatDate(r.createdAt)]],
        ] },
      ],
    },
  },
  member: {
    department: "Membership", signoff: "Membership Team", noun: "membership application",
    visitor: {
      eyebrow: "Membership application received", headline: "Welcome to", accent: "the NGT family.",
      received: "Thank you for choosing to stand with the Trust. We’ve received your membership application.",
      next: "Our membership team will verify your details and contact you about the next steps. If you write to us in the meantime, please mention your reference number.",
      fields: (d, r) => [[["Membership", memberships[str(d.membership)] ?? str(d.membership)], ["Submitted on", formatDate(r.createdAt)]]],
    },
    team: {
      eyebrow: "New membership application", headline: "A new member", accent: "for our family.",
      summary: (d, r) => r.name + " applied for " + (memberships[str(d.membership)] ?? str(d.membership)).toLowerCase() + " membership.",
      note: (d, r) => "Please verify the details before approving the membership." + (r.fileIds?.length ? " The profile photo is stored with the record in the admin panel." : ""),
      subject: (d, r) => "New membership application: " + r.name + " | " + r.reference,
      sections: (d, r) => [
        { title: "Applicant", rows: [
          [["Name", [str(d.title), r.name].filter(Boolean).join(" ")], ["Parent or guardian", str(d.parentName)]],
          [["Email", r.email], ["Mobile", phone(d.mobile)]],
          [["Alternate mobile", phone(d.alternateMobile)], ["Gender", str(d.gender)]],
          [["Date of birth", str(d.dob)], ["Blood group", str(d.bloodGroup)]],
        ] },
        { title: "Profile", rows: [[["Qualification", str(d.qualification)], ["Occupation", str(d.occupation)]], [["Organisation type", str(d.organisationType)], ["Designation", str(d.designation)]]] },
        { title: "Address", rows: [[["City", str(d.city)], ["State", str(d.state)]], [["Country", str(d.country)], ["PIN code", str(d.pinCode)]]], long: [["Address", str(d.address)]] },
        { title: "Membership & interests", rows: [
          [["Membership", memberships[str(d.membership)] ?? str(d.membership)], ["Volunteering", str(d.volunteering)]],
          [["Networking", str(d.networking)], ["Interest", str(d.interest)], ["Monetary support", str(d.monetarySupport)]],
          [["Initiatives", list(d.initiatives)]],
        ] },
        { title: "Emergency contact", rows: [[["Relation", str(d.emergencyRelation)], ["Contact number", phone(d.emergencyContact)]]] },
        { title: "References", rows: [
          [["Reference 1", str(d.referenceOneName)], ["Mobile", phone(d.referenceOneMobile)], ["Email", str(d.referenceOneEmail)]],
          [["Reference 2", str(d.referenceTwoName)], ["Mobile", phone(d.referenceTwoMobile)], ["Email", str(d.referenceTwoEmail)]],
        ] },
      ],
    },
  },
};

function project(d: Record<string, unknown>) {
  return str(d.project) === "Other mission" && str(d.missionName) ? str(d.missionName) : str(d.project);
}
function contribution(d: Record<string, unknown>) {
  return str(d.prefferedContribution) === "Time" ? "Time and volunteering" : str(d.prefferedContribution) === "Financial" ? "Financial support" : str(d.prefferedContribution);
}
function firstName(record: FormRecord) {
  return record.name.trim() || "Friend";
}

/** Confirmation for the person who submitted the form. Also used for the downloadable receipt. */
export function visitorLetter(record: FormRecord): Letter {
  const c = copy[record.kind], d = record.data;
  return {
    templateKey: record.kind === "ayushProvider" ? "website.ayush.visitor" : record.kind === "career" ? "careers.application.received" : `website.${record.kind}.visitor`,
    templateVars: { name: firstName(record), reference: record.reference, role: str(d.jobTitle) || str(d.role) },
    subject: c.visitor.subject?.(d, record) ?? "We’ve received your " + c.noun + " | " + record.reference,
    spec: {
      title: c.visitor.eyebrow + " | Namo Gange Trust",
      preheader: "Thank you for reaching out. Your reference is " + record.reference + ".",
      department: c.department, eyebrow: c.visitor.eyebrow, headline: c.visitor.headline, headlineAccent: c.visitor.accent,
      greeting: "Namo Gange Namaskar, " + firstName(record) + " ji.",
      intro: [blessingVisitor + " " + text(c.visitor.received, d, record)],
      reference: { label: "Your reference number", value: record.reference, note: "Keep for follow-up", fields: c.visitor.fields(d, record) },
      next: { title: "What happens next", text: text(c.visitor.next, d, record) },
      signoff: c.signoff,
    },
  };
}

/** Notification for the Trust team, with every submitted detail and quick actions. */
export function teamLetter(record: FormRecord, adminOrigin: string): Letter {
  const c = copy[record.kind], d = record.data;
  const teamKeys: Record<FormKind, string> = {
    contact: "website.contact.team",
    volunteer: "website.volunteer.team",
    csr: "website.csr.team",
    support: "website.support.team",
    member: "website.member.team",
    campus: "website.campus.team",
    career: "website.career.team",
    ayush: "website.ayush.team",
    ayushProvider: "website.ayushProvider.team",
  };
  return {
    templateKey: teamKeys[record.kind],
    templateVars: { name: firstName(record), reference: record.reference },
    subject: c.team.subject(d, record),
    // Ayush Mitra forms make email optional: without one, the team calls the mobile number instead
    replyTo: record.email || undefined,
    spec: {
      title: c.team.eyebrow + " | Namo Gange Trust",
      preheader: c.team.summary(d, record),
      department: c.department, eyebrow: c.team.eyebrow, headline: c.team.headline, headlineAccent: c.team.accent,
      greeting: "Namo Gange Namaskar, Team.",
      intro: [blessingTeam + " " + c.team.summary(d, record)],
      reference: { label: "Reference number", value: record.reference, note: formatDate(record.createdAt) },
      sections: c.team.sections(d, record),
      buttons: [
        !record.email && record.mobile ? { label: "Call " + phone(record.mobile), href: "tel:" + record.mobile } :
        { label: "Reply to " + (record.kind === "csr" ? "Enquirer" : record.kind === "volunteer" ? "Volunteer" : record.kind === "member" ? "Applicant" : record.kind === "support" ? "Supporter" : record.kind === "campus" ? "Requester" : record.kind === "career" ? "Candidate" : record.kind === "ayush" ? "Requester" : record.kind === "ayushProvider" ? "Provider" : "Sender"),
          href: reply(record.email, "Re: Namo Gange Trust " + c.noun + " | " + record.reference) },
        { label: "Open in Admin", href: adminOrigin.replace(/\/$/, "") + (record.adminPath ?? "/forms/" + record.kind), tone: "outline" },
      ],
      note: c.team.note(d, record),
    },
  };
}

export interface DonationLetterData {
  donorName: string; email: string; phone?: string; amountPaise: number; receipt: string; paidAt: Date;
  missionTitle: string; activityTitle: string; activityDesc?: string; frequency: "one-time" | "monthly";
  method: string; paymentId?: string; panMask?: string; taxReceipt?: boolean; donationId: string;
}

/** Donor receipt: emailed after a confirmed payment and offered as the PDF download. */
export function donationVisitorLetter(data: DonationLetterData): Letter {
  return {
    templateKey: "website.donation.receipt",
    templateVars: {
      name: data.donorName.trim() || "Friend",
      amount: formatInr(data.amountPaise),
      receiptNumber: data.receipt, reference: data.receipt,
    },
    subject: "Your donation receipt | " + data.receipt,
    spec: {
      title: "Donation receipt | Namo Gange Trust",
      preheader: "Thank you for your sewa. Receipt " + data.receipt + " for " + formatInr(data.amountPaise) + ".",
      department: "Donation Receipt", eyebrow: "Donation receipt", headline: "Thank you for", headlineAccent: "your sewa.",
      greeting: "Namo Gange Namaskar, " + (data.donorName.trim() || "Friend") + " ji.",
      intro: [blessingVisitor + " Thank you for supporting " + data.activityTitle + " under " + data.missionTitle + "."],
      reference: { label: "Receipt number", value: data.receipt, note: "Keep for your records", fields: [
        [["Donation amount", formatInr(data.amountPaise)], ["Date", formatDate(data.paidAt)]],
        [["Mission", data.missionTitle], ["Activity", data.activityTitle]],
        [["Payment", data.frequency === "monthly" ? "Monthly (" + data.method + ")" : data.method], ["PAN", data.panMask]],
      ] },
      next: data.activityDesc ? { title: "What your donation supports", text: data.activityDesc } : undefined,
      note: data.taxReceipt ? "You asked for 80G details. Our team will share the 80G certificate separately once it is issued." : undefined,
      signoff: "Donations Team",
    },
  };
}

export function donationTeamLetter(data: DonationLetterData, adminOrigin: string): Letter {
  return {
    templateKey: "website.donation.team",
    templateVars: { name: data.donorName.trim() || "Friend", amount: formatInr(data.amountPaise), receiptNumber: data.receipt, reference:data.receipt },
    subject: "Donation received: " + formatInr(data.amountPaise) + " from " + data.donorName + " | " + data.receipt,
    replyTo: data.email,
    spec: {
      title: "Donation received | Namo Gange Trust",
      preheader: data.donorName + " donated " + formatInr(data.amountPaise) + " for " + data.activityTitle + ".",
      department: "Donations", eyebrow: "Donation received", headline: "A new offering", headlineAccent: "for sewa.",
      greeting: "Namo Gange Namaskar, Team.",
      intro: [blessingTeam + " " + data.donorName + " donated " + formatInr(data.amountPaise) + " for " + data.activityTitle + " under " + data.missionTitle + "."],
      reference: { label: "Receipt number", value: data.receipt, note: formatInr(data.amountPaise) },
      sections: [
        { title: "Donor", rows: [[["Name", data.donorName], ["Email", data.email]], [["Phone", phone(data.phone)], ["PAN", data.panMask]], [["80G details requested", data.taxReceipt ? "Yes" : "No"]]] },
        { title: "Payment", rows: [
          [["Amount", formatInr(data.amountPaise)], ["Schedule", data.frequency === "monthly" ? "Monthly" : "One-time"], ["Method", data.method]],
          [["Mission", data.missionTitle], ["Activity", data.activityTitle]],
          [["Paid on", formatDate(data.paidAt)], ["Payment ID", data.paymentId]],
        ] },
      ],
      buttons: [
        { label: "Thank the Donor", href: reply(data.email, "Thank you for your donation | " + data.receipt) },
        { label: "Open in Admin", href: adminOrigin.replace(/\/$/, "") + "/donations", tone: "outline" },
      ],
      note: "Please confirm the payment in the Razorpay dashboard before issuing any 80G certificate.",
    },
  };
}
