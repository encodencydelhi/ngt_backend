import type { Letter } from "../emailTemplates.ts";
import type { Field } from "../emailLayout.ts";
import { visitorText } from "../messageTemplates/visitorText.ts";
import { join, plain } from "../whatsappMessages.ts";

export const SIGN = "Namo Gange Trust";
export const EVENT = "Shrimad Bhagwat Katha";

export type Message = { whatsapp: string; email: Letter };
export type Alert = { whatsapp: string; email: Letter };
export interface Announcement { eventDates: string; venueName: string; venueAddress: string; programmeUrl: string }

/** "Ananya" from "Ananya Sharma"; the name as given when it is a single word or empty */
export function firstName(name: string) {
  const clean = name.trim().replace(/\s+/g, " ");
  return clean.split(" ")[0] || clean;
}

const greet = (name: string) => "Namo Gange Namaskar, " + plain(firstName(name)) + " ji";

function letter(subject: string, name: string, o: { eyebrow: string; headline: string; accent: string; paragraphs: string[];
  reference: string; label?: string; fields?: Field[][]; buttons?: Array<{ label: string; href: string }>; }): Letter {
  return {
    subject,
    spec: {
      title: o.eyebrow + " | " + EVENT, preheader: o.paragraphs[0]?.slice(0, 140) ?? subject,
      department: EVENT, eyebrow: o.eyebrow, headline: o.headline, headlineAccent: o.accent,
      greeting: greet(name).replace(/ ji$/, " ji,"),
      intro: o.paragraphs,
      reference: { label: o.label ?? "Reference", value: o.reference, note: EVENT, ...(o.fields && { fields: o.fields }) },
      ...(o.buttons?.length && { buttons: o.buttons }),
      signoff: "Warm regards, " + SIGN,
    },
  };
}

/* ================= Visitor confirmations ================= */

/** Katha Updates: sent once, on the channel chosen in the form. Not attendance registration. */
export function updateReceived(row: { name: string; reference: string }): Message {
  return {
    whatsapp: join([
      greet(row.name) + ". We’ve received your request for updates on the Shrimad Bhagwat Katha planned for April 2027 in Ghaziabad. We’ll share the dates and venue once confirmed. If attendance registration opens, we’ll share those steps separately.",
      "", SIGN,
    ]),
    email: letter("We received your Bhagwat Katha update request", row.name, {
      eyebrow: "Katha updates", headline: "Your update request", accent: "is received.", reference: row.reference,
      paragraphs: [
        "Thank you for requesting updates from Namo Gange Trust. The Shrimad Bhagwat Katha is planned for April 2027 in Ghaziabad, Uttar Pradesh. We’ll use this email address to share the confirmed dates, venue and programme information. Any attendance registration will be announced separately.",
      ],
    }),
  };
}

/** Hosting Enquiry: the hosting form collects a phone number; the email version is for when an address was supplied. */
export function hostingReceived(row: { name: string; reference: string; cityOrDistrict: string }): Message {
  const place = visitorText(plain(row.cityOrDistrict));
  return {
    whatsapp: join([
      greet(row.name) + `. We’ve received your enquiry to host a Shrimad Bhagwat Katha in ${place}. Our team will review your request and may contact you to discuss dates, the venue and local arrangements. If your enquiry proceeds, we’ll confirm the booking separately.`,
      "", SIGN,
    ]),
    email: letter("We received your Bhagwat Katha hosting enquiry", row.name, {
      eyebrow: "Hosting enquiry", headline: "Your hosting enquiry", accent: "is received.", reference: row.reference,
      paragraphs: [
        `Thank you for enquiring about hosting a Shrimad Bhagwat Katha in ${place}. Our team will review your request and may get in touch about your preferred dates, the proposed venue and local arrangements. If arrangements are agreed, we’ll send a separate booking confirmation.`,
      ],
    }),
  };
}

/** Sewa Interest: by the optional email address and the authorised WhatsApp number. No role is assigned. */
export function sewaReceived(row: { name: string; reference: string }): Message {
  return {
    whatsapp: join([
      greet(row.name) + ". Thank you for offering to support Shrimad Bhagwat Katha through sewa. We’ve received your details. Our team may contact you if an opportunity matches the support you offered. We’ll confirm any sewa role separately.",
      "", SIGN,
    ]),
    email: letter("We received your Bhagwat Katha sewa interest", row.name, {
      eyebrow: "Sewa interest", headline: "Your sewa interest", accent: "is received.", reference: row.reference,
      paragraphs: [
        "Thank you for offering your time or support for the Shrimad Bhagwat Katha. We’ve received the details you shared. If we identify a suitable opportunity, our Sewa team may contact you to discuss your availability and how you can help. We’ll confirm any role separately.",
      ],
    }),
  };
}

/** Confirmed Date and Venue: only once the Trust has approved the dates, venue and event page; on the subscriber's channel. */
export function announcement(name: string, reference: string, a: Announcement): Message {
  const venue = plain(a.venueName) + ", " + plain(a.venueAddress);
  return {
    whatsapp: join([
      greet(name) + ". The dates and venue for the Shrimad Bhagwat Katha in Ghaziabad are confirmed.",
      "",
      "Dates — " + plain(a.eventDates),
      "Venue — " + venue,
      "Programme and attendance details — " + a.programmeUrl,
      "",
      "We look forward to welcoming you.",
      SIGN,
    ]),
    email: letter("Bhagwat Katha dates and venue confirmed for Ghaziabad", name, {
      eyebrow: "Dates and venue confirmed", headline: "Shrimad Bhagwat Katha", accent: "Ghaziabad, Uttar Pradesh", reference,
      label: "Update request",
      paragraphs: [
        "You asked us to keep you updated about the Shrimad Bhagwat Katha. We’re pleased to share the confirmed details for Ghaziabad, Uttar Pradesh.",
        "We look forward to welcoming you.",
      ],
      fields: [[["Dates", a.eventDates]], [["Venue", a.venueName + ", " + a.venueAddress]]],
      buttons: [{ label: "Programme and attendance details", href: a.programmeUrl }],
    }),
  };
}

/* ================= Internal team alerts ================= */

function teamLetter(subject: string, paragraphs: string[], reference: string, link: string): Letter {
  return {
    subject,
    spec: {
      title: subject, preheader: paragraphs[0]?.slice(0, 140) ?? subject, department: EVENT, eyebrow: "New request",
      headline: subject, headlineAccent: "", greeting: "Hello team,", intro: paragraphs,
      reference: { label: "Reference", value: reference, note: EVENT },
      buttons: [{ label: "Open the request", href: link }], signoff: SIGN,
    },
  };
}

export function updateAlert(row: { reference: string; channel: string }, link: string): Alert {
  return {
    whatsapp: join(["New Bhagwat Katha update request.", "Preferred channel — " + plain(row.channel), "Open the request — " + link]),
    email: teamLetter("New Bhagwat Katha update request", [
      "A visitor asked for updates about the April 2027 Ghaziabad Katha.",
      "Preferred channel — " + row.channel,
      "Review the request and its communication preference with the button below.",
    ], row.reference, link),
  };
}

export function hostingAlert(row: { reference: string; cityOrDistrict: string }, link: string): Alert {
  const place = plain(row.cityOrDistrict);
  return {
    whatsapp: join([`New Bhagwat Katha hosting enquiry for ${place}.`, "Review the request — " + link]),
    email: teamLetter(`New Bhagwat Katha hosting enquiry for ${place}`, [
      `A visitor asked about hosting a Shrimad Bhagwat Katha in ${place}.`,
      "Open the request to review the proposed dates, venue and local arrangements.",
    ], row.reference, link),
  };
}

export function sewaAlert(row: { reference: string; city: string; support: string }, link: string): Alert {
  const city = plain(row.city), support = plain(row.support);
  return {
    whatsapp: join([`New Bhagwat Katha sewa offer in ${city}.`, "Support offered — " + support, "Review the request — " + link]),
    email: teamLetter(`New Bhagwat Katha sewa offer in ${city}`, [
      "A visitor offered to support the Shrimad Bhagwat Katha.",
      "City — " + city,
      "Support offered — " + support,
      "Review the offer and any availability shared with the button below.",
    ], row.reference, link),
  };
}
