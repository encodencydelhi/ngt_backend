import type { Field, EmailSpec } from "./emailLayout.ts";
import { ayushWhen, formatInr, type Letter } from "./emailTemplates.ts";
import { closing, join, plain, row, type Line } from "./whatsappMessages.ts";

export interface AyushPerson { reference: string; name: string; email: string; mobile?: string; data: Record<string, unknown> }
export interface AyushPayment { amountPaise: number; transactionRef: string; paidOn: string; receiptNumber?: string; method: string }

const blessing = "May Maa Ganga’s grace guide our efforts to serve with compassion and dignity.";
const blessingTeam = "May Maa Ganga guide us in serving with care.";
const SIGN = "— Ayush Mitra, Namo Gange Trust";
const str = (value: unknown) => typeof value === "string" ? value.trim() : "";
const lower = (value: unknown) => str(value).toLowerCase();
const phone = (value: unknown) => { const digits = str(value).replace(/^\+91/, ""); return digits ? "+91 " + digits : ""; };
/** "yoga", "at-home yoga" (for subjects: "New Ayush Mitra enquiry · At-home yoga") */
const serviceLabel = (d: Record<string, unknown>) => (d.format === "Home visit" ? "at-home " : "") + (lower(d.service) || "wellness");
const capital = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
const inArea = (d: Record<string, unknown>) => str(d.area) ? " in " + str(d.area) : "";
/** "18 January 2027" from "2027-01-18" */
export const dayText = (iso: string) => {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return day ? new Date(Date.UTC(+day[1], +day[2] - 1, +day[3])).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : iso;
};

function personLetter(subject: string, to: AyushPerson, o: { eyebrow: string; headline: string; accent: string; intro: string; label?: string;
  fields?: Field[][]; sections?: EmailSpec["sections"]; next?: string; note?: string }): Letter {
  return {
    subject,
    spec: {
      title: o.eyebrow + " | Namo Gange Trust", preheader: o.intro.slice(0, 140),
      department: "Ayush Mitra", eyebrow: o.eyebrow, headline: o.headline, headlineAccent: o.accent,
      greeting: "Namo Gange Namaskar, " + (to.name.trim() || "Friend") + " ji.",
      intro: [blessing + " " + o.intro],
      reference: { label: o.label ?? "Your reference number", value: to.reference, note: "Keep for follow-up", fields: o.fields },
      sections: o.sections,
      next: o.next ? { title: "What happens next", text: o.next } : undefined,
      note: o.note, signoff: "Ayush Mitra Team",
    },
  };
}

function teamLetter(subject: string, reference: string, o: { eyebrow: string; summary: string; sections: EmailSpec["sections"]; note: string; link: string }): Letter {
  return {
    subject,
    spec: {
      title: o.eyebrow + " | Namo Gange Trust", preheader: o.summary,
      department: "Ayush Mitra", eyebrow: o.eyebrow, headline: "Ayush Mitra", headlineAccent: "registration payment.",
      greeting: "Namo Gange Namaskar, Accounts Team.",
      intro: [blessingTeam + " " + o.summary],
      reference: { label: "Application reference", value: reference },
      sections: o.sections,
      buttons: [{ label: "Open in Admin", href: o.link }],
      note: o.note,
    },
  };
}

function whatsapp(name: string, lines: Line[], contactPhone?: string) {
  return join(["*Namo Gange Namaskar, " + plain(name) + " ji*", "", ...lines, "", ...closing(contactPhone)]);
}

/* ---------------- customer (service request) ---------------- */

/** 1.4 Request shared with a provider */
export function sharedWithProvider(request: AyushPerson, provider: AyushPerson, contactPhone?: string) {
  const d = request.data, svc = lower(d.service) || "wellness";
  const text = "We’ve shared your " + svc + " request " + request.reference + " with " + provider.name + ", an independent Ayush Mitra provider. "
    + provider.name + " can now contact you to discuss the session, timing and fees.";
  return {
    email: personLetter("Your Ayush Mitra request has been shared with a provider | " + request.reference, request, {
      eyebrow: "Request shared with a provider", headline: "A provider", accent: "can now contact you.", intro: text,
      fields: [[["Service", str(d.service)], ["Provider", provider.name]], [["Preferred time", ayushWhen(d)], ["City or PIN code", str(d.area)]]],
      next: "The provider will discuss availability, timing and fees with you directly. Your booking is not yet confirmed. Please quote your reference number if you contact us.",
    }),
    whatsapp: whatsapp(request.name, [text + " Your booking is not yet confirmed.", "", "*Your Details*", row("Reference", request.reference), row("Provider", provider.name), row("Service", str(d.service))], contactPhone),
  };
}

/** 1.5 No suitable provider available */
export function noProvider(request: AyushPerson, contactPhone?: string) {
  const d = request.data, svc = lower(d.service) || "wellness";
  return {
    email: personLetter("An update on your " + svc + " request | " + request.reference, request, {
      eyebrow: "An update on your request", headline: "We looked for", accent: "a provider for you.",
      intro: "We checked your request for " + svc + inArea(d) + ", but couldn’t find a suitable provider for your preferred time. No appointment has been booked.",
      fields: [[["Service", str(d.service)], ["Preferred time", ayushWhen(d)]]],
      next: "If you’d like us to check a different time or location, please contact us and quote " + request.reference + ".",
    }),
    whatsapp: whatsapp(request.name, [
      "We couldn’t find a suitable " + svc + " provider" + inArea(d) + " for your preferred time. No booking was made.",
      "", "If your timing or location changes, please contact us and quote *" + request.reference + "*.",
    ], contactPhone),
  };
}

/* ---------------- provider ---------------- */

/** 2.6 New client enquiry assigned. The email carries the customer's contact details (they agreed to sharing). */
export function enquiryForProvider(provider: AyushPerson, request: AyushPerson) {
  const d = request.data, when = ayushWhen(d);
  const lead = "We’ve shared a new enquiry for " + serviceLabel(d) + inArea(d) + "." + (when ? " The client’s preferred time is " + when + "." : "");
  return {
    email: personLetter("New Ayush Mitra enquiry · " + capital(serviceLabel(d)) + " · " + request.reference, provider, {
      eyebrow: "New client enquiry", headline: "A client is", accent: "looking for your care.", label: "Enquiry reference",
      intro: "We’re sharing an enquiry that matches the services and area listed in your provider profile.",
      fields: [[["Service", capital(serviceLabel(d))], ["Area", str(d.area)]], [["Preferred time", when], ["Session format", str(d.format) || "Any available format"]]],
      sections: [
        { title: "Client contact (shared with the client’s consent)", rows: [[["Name", request.name], ["Mobile", phone(request.mobile)]], [["Email", request.email]]],
          long: [["Client’s note", str(d.notes)]] },
      ],
      next: "Please contact the client directly. Agree the service, timing and fees with the client before confirming the booking. If you’re unavailable, please let our team know so we can update the request.",
      note: "Use these contact details only for this enquiry.",
    }),
    // the client's phone number stays out of WhatsApp; the provider has it in the email
    whatsapp: join([
      "*Namo Gange Namaskar, " + plain(provider.name) + " ji*", "", lead + " Reference " + request.reference + ".",
      "", "Please check your email for the enquiry record and contact the client directly. This is not a confirmed booking.", "", SIGN,
    ]),
  };
}

/** 2.2 Additional information required. The question is written by the Registration team. */
export function infoRequest(provider: AyushPerson, question: string, contactPhone?: string) {
  return {
    email: personLetter("Additional information needed for your application | " + provider.reference, provider, {
      eyebrow: "Additional information needed", headline: "One more step", accent: "for your application.", label: "Application reference",
      intro: "To continue reviewing application " + provider.reference + ", please send us the following.",
      sections: [{ title: "What we need", rows: [], long: [["Details", question]] }],
      next: "You can provide these details by replying to this email. We’ll continue the review once we receive your response.",
    }),
    whatsapp: whatsapp(provider.name, ["We need a clarification about your Ayush Mitra application *" + provider.reference + "*. Please check our email for the details."], contactPhone),
  };
}

/** 2.4 Payment not yet confirmed */
export function paymentPending(provider: AyushPerson, contactPhone?: string) {
  const text = "We haven’t yet received payment confirmation for your Ayush Mitra application " + provider.reference
    + ". If your account was debited, please check the payment status before attempting another payment.";
  return {
    email: personLetter("Payment status for your Ayush Mitra application | " + provider.reference, provider, {
      eyebrow: "Payment status", headline: "We are checking", accent: "your payment.", label: "Application reference", intro: text,
      next: "If you contact our team, quote your application reference and share the payment reference if you have one.",
    }),
    whatsapp: whatsapp(provider.name, [text, "", "If you contact our team, quote your application reference and share the payment reference if you have one."], contactPhone),
  };
}

/** 2.3 Registration payment received: the email is the receipt; the WhatsApp says it was emailed. */
export function paymentReceipt(provider: AyushPerson, payment: AyushPayment, contactPhone?: string) {
  return {
    email: personLetter("Receipt for your Ayush Mitra registration payment | " + provider.reference, { ...provider, reference: payment.receiptNumber ?? provider.reference }, {
      eyebrow: "Payment receipt", headline: "Thank you,", accent: "payment received.", label: "Receipt number",
      intro: "We’ve received your provider registration payment.",
      fields: [[["Application reference", provider.reference], ["Payment reference", payment.transactionRef]],
        [["Payment date", dayText(payment.paidOn)], ["Amount received", formatInr(payment.amountPaise)]], [["Payment method", payment.method]]],
      next: "This email is your receipt and confirms payment only. You’ll receive a separate notification when your profile is active.",
    }),
    whatsapp: whatsapp(provider.name, [
      "We’ve received your Ayush Mitra registration payment for application *" + provider.reference + "*. Payment reference " + plain(payment.transactionRef) + ". Your receipt has been emailed.",
      "", "We’ll notify you separately when your profile is active.",
    ], contactPhone),
  };
}

/** 2.5 Provider profile activated */
export function profileActive(provider: AyushPerson, providerReference: string, contactPhone?: string) {
  return {
    email: personLetter("Your Ayush Mitra profile is active | " + providerReference, { ...provider, reference: providerReference }, {
      eyebrow: "Profile active", headline: "Welcome to", accent: "Ayush Mitra.", label: "Provider reference",
      intro: "Welcome to the Ayush Mitra provider network. Your profile is now active and your provider reference is " + providerReference + ".",
      fields: [[["Application reference", provider.reference], ["Services", str(provider.data.services)]], [["Service area", str(provider.data.area)]]],
      next: "Namo Gange Trust will share relevant enquiries when available. When you receive one, please contact the client directly, agree the service, timing and fees, and confirm the booking with them. Registration does not guarantee a minimum number of enquiries or bookings.",
    }),
    whatsapp: whatsapp(provider.name, [
      "Your Ayush Mitra profile *" + providerReference + "* is now active. We’ll share relevant enquiries when available. You’ll contact clients directly to agree the service, timing and fees.",
      "", "Registration does not guarantee enquiries or bookings.",
    ], contactPhone),
  };
}

/* ---------------- accounts team ---------------- */

export function accountsVerified(provider: AyushPerson, payment: AyushPayment, link: string) {
  return teamLetter("Provider registration payment received · " + provider.reference, provider.reference, {
    eyebrow: "Verified payment", link,
    summary: "A registration payment has been verified for " + provider.name + ". Application " + provider.reference + ", payment reference "
      + payment.transactionRef + ", received " + dayText(payment.paidOn) + ".",
    sections: [{ title: "Payment", rows: [[["Amount", formatInr(payment.amountPaise)], ["Method", payment.method]], [["Receipt number", payment.receiptNumber], ["Paid on", dayText(payment.paidOn)]]] }],
    note: "Please reconcile it against the application and check that the receipt has been issued.",
  });
}

export function accountsPending(provider: AyushPerson, link: string) {
  return teamLetter("Payment reconciliation required · " + provider.reference, provider.reference, {
    eyebrow: "Payment pending", link,
    summary: "Payment confirmation is pending for " + provider.name + "’s application " + provider.reference + ". No verified transaction reference is available yet.",
    sections: [],
    note: "Please check the payment status before sending a receipt or asking the applicant to try again.",
  });
}

