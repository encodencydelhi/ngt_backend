// TGMY 2027 WhatsApp and email messages, worded as approved in "TGMY-2027-WhatsApp-and-Email-Templates-EN.docx"
// (TGMY-01 … TGMY-26). Every {{placeholder}} is filled here from the record, the event settings or the staff input;
// nothing is sent with a placeholder left. Links in the WhatsApp text are written out; in the email they are buttons.
// Junior entries are addressed to the parent or guardian (template rule), so recipient ≠ participant there.
import type { EmailButton, Field } from "../emailLayout.ts";
import { formatInr, type Letter } from "../emailTemplates.ts";
import { join, plain } from "../whatsappMessages.ts";
import type { TgmySettings } from "./settings.ts";

export const SIGN = "Namo Gange Trust, TGMY Team";
export const PRACTICAL_DATES = "16–18 July 2027", PRACTICAL_VENUE = "Namo Gange Trust Head Office, Mohan Nagar, Ghaziabad";
export const FINALE_DATES = "19–21 August 2027", FINALE_VENUE = "Hall No. 12, Pragati Maidan, New Delhi";

export type Message = { whatsapp: string; email: Letter };
export type Links = { guide: string; register: string; support: string };
export interface Ctx { settings: TgmySettings; links: Links }
/** A registration as the messages need it */
export interface Entry { reference: string; recipient: string; participant: string; track: "adult" | "junior" }

const str = (value: unknown) => typeof value === "string" ? value.trim() : "";
export const trackWord = (track: string) => track === "junior" ? "Junior" : "Adult";
/** "1 June 2027" from "2027-06-01" or "2027-06-01T23:59" */
export function day(value: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : value;
}
/** "10:30 AM" from "10:30" */
export function clock(value: string) {
  const m = /^(\d{2}):(\d{2})$/.exec(value);
  if (!m) return value;
  const hour = +m[1];
  return (hour % 12 || 12) + ":" + m[2] + " " + (hour < 12 ? "AM" : "PM");
}
/** "1 June 2027, 11:59 PM" from "2027-06-01T23:59" */
export const dayTime = (value: string) => day(value) + ", " + clock(value.slice(11, 16));
const fee = (s: TgmySettings) => formatInr(s.feeRupees * 100);

function wa(name: string, ...body: string[]) {
  return join(["Hello " + plain(name) + ",", "", ...body.map(line => line.trim()), "", SIGN]);
}

function letter(subject: string, name: string, o: {
  eyebrow: string; headline: string; accent: string; paragraphs: string[];
  reference?: { label: string; value: string; note?: string; fields?: Field[][] }; buttons?: Array<EmailButton | false | null | undefined>; note?: string;
}): Letter {
  return {
    subject,
    spec: {
      title: o.eyebrow + " | TGMY 2027", preheader: o.paragraphs[0]?.slice(0, 140) ?? subject,
      department: "The Grand Master of Yoga", eyebrow: o.eyebrow, headline: o.headline, headlineAccent: o.accent,
      greeting: "Hello " + (name.trim() || "there") + ",",
      intro: o.paragraphs,
      reference: o.reference ?? { label: "Championship", value: "TGMY 2027", note: "3rd Edition" },
      buttons: o.buttons?.filter((button): button is EmailButton => Boolean(button && button.href)),
      note: o.note, signoff: SIGN,
    },
  };
}
const app = (e: Entry, fields?: Field[][]) => ({ label: "Application ID", value: e.reference, fields });
const button = (label: string, href: string, tone?: "outline"): EmailButton | null => href ? { label, href, ...(tone && { tone }) } : null;

/* ================= Registration, payment and audition ================= */

/** TGMY-01. Sent once an opted-in update request is stored. Not a competition entry. */
export function interestReceived(name: string, c: Ctx): Message {
  const s = c.settings;
  return {
    whatsapp: wa(name, `Thank you for your interest in The Grand Master of Yoga 2027. Registration opens on ${day(s.registrationOpensAt)}. We’ll share the registration link when it opens. Your competition entry has not been created.`),
    email: letter("TGMY 2027 | Your interest has been recorded", name, {
      eyebrow: "Registration updates", headline: "Your interest", accent: "has been recorded.",
      paragraphs: [
        `Thank you for asking to receive updates about the third edition of The Grand Master of Yoga. Registration runs from ${day(s.registrationOpensAt)} to ${day(s.registrationClosesAt)}. We’ll send the official entry link when registration opens.`,
        "For now, compare Adult and Junior eligibility in the Participation Guide. Your update request does not register you for the championship.",
      ],
      buttons: [button("Participation Guide", c.links.guide)],
    }),
  };
}

/** TGMY-02. Only after the live registration link is active, to people who asked for updates. */
export function registrationOpen(name: string, c: Ctx): Message {
  const s = c.settings;
  return {
    whatsapp: wa(name, `TGMY 2027 registration is open until ${day(s.registrationClosesAt)}. Fee: ${fee(s)} per participant. Check your track and eligibility, then apply: ${c.links.register}. There is no separate fee for the mandatory video audition.`),
    email: letter("TGMY 2027 | Registration is now open", name, {
      eyebrow: "Registration open", headline: "Registration", accent: "is now open.",
      paragraphs: [
        `Applications for The Grand Master of Yoga 2027 are open through ${day(s.registrationClosesAt)}. The fee is ${fee(s)} per participant in either track.`,
        `Age is measured on ${day(s.ageCutoff)}. Adult (18+) requires a yoga course completion certificate from a recognised organisation. Junior (8–17) requires parent or guardian consent, not a yoga course certificate.`,
        "Review eligibility and the video rules in the Participation Guide, then apply.",
      ],
      buttons: [button("Apply here", c.links.register), button("Participation Guide", c.links.guide, "outline")],
    }),
  };
}

/** TGMY-03. While registration is open, to opted-in contacts without an entry (payment-pending cases excluded). */
export function deadlineReminder(name: string, c: Ctx): Message {
  const s = c.settings;
  return {
    whatsapp: wa(name, `Reminder: TGMY 2027 registration closes on ${day(s.registrationClosesAt)}. If you still want to take part, check the eligibility rules and complete your entry here: ${c.links.register}.`),
    email: letter(`TGMY 2027 | Registration closes ${day(s.registrationClosesAt)}`, name, {
      eyebrow: "Registration reminder", headline: "Registration closes", accent: day(s.registrationClosesAt) + ".",
      paragraphs: [`If you plan to enter TGMY 2027, complete your application by ${day(s.registrationClosesAt)}. Review the age, certificate or guardian consent requirements before paying the ${fee(s)} fee.`],
      buttons: [button("Continue to registration", c.links.register), button("Participation Guide", c.links.guide, "outline")],
    }),
  };
}

/** TGMY-04. Once, after the payment is verified and the receipt exists. */
export function registrationConfirmed(e: Entry, p: { amountPaise: number; receiptNumber: string; paidOn: string; receiptLink: string }, c: Ctx): Message {
  const amount = formatInr(p.amountPaise);
  return {
    whatsapp: wa(e.recipient, `Your TGMY 2027 registration is confirmed. Application: ${e.reference}. Track: ${trackWord(e.track)}. Fee paid: ${amount}. Receipt: ${p.receiptLink}. Next step: prepare your mandatory video audition. Registration does not mean you are shortlisted.`),
    email: letter(`TGMY 2027 | Registration confirmed for ${e.reference}`, e.recipient, {
      eyebrow: "Registration confirmed", headline: "Registration", accent: "confirmed.",
      paragraphs: [
        `We have verified your ${amount} payment and registered ${e.participant} in the ${trackWord(e.track)} track.`,
        "Your next step is the mandatory video audition. Check the preparation rules in the Participation Guide. This confirmation is for registration only. The Jury will decide who is shortlisted after reviewing the audition videos.",
      ],
      reference: app(e, [[["Receipt number", p.receiptNumber], ["Fee paid", amount]], [["Track", trackWord(e.track)], ["Paid on", day(p.paidOn)]]]),
      buttons: [button("Download your receipt", p.receiptLink), button("Participation Guide", c.links.guide, "outline")],
    }),
  };
}

/** TGMY-05. The provider has not returned a final status. Never a paid receipt. */
export function paymentPending(e: Entry, p: { orderReference: string; statusLink: string }, c: Ctx): Message {
  return {
    whatsapp: wa(e.recipient, `We’re checking your TGMY payment for reference ${p.orderReference}. Please don’t pay again while it is pending. Check the latest status: ${p.statusLink}.`),
    email: letter("TGMY 2027 | Payment verification pending", e.recipient, {
      eyebrow: "Payment pending", headline: "Payment verification", accent: "pending.",
      paragraphs: [
        `Your ${fee(c.settings)} payment for reference ${p.orderReference} is still being verified. Your registration and receipt are not yet confirmed. Please wait for a final status before attempting another payment.`,
        "If your account was debited and the status is unclear, contact us and quote the reference. Do not share card details, OTPs or PINs.",
      ],
      reference: { label: "Payment reference", value: p.orderReference, fields: [[["Application ID", e.reference]]] },
      buttons: [button("Check the status", p.statusLink), button("Contact the team", c.links.support, "outline")],
    }),
  };
}

/** TGMY-06. After a verified failed status. Retry is offered only while registration is open. */
export function paymentFailed(e: Entry, p: { orderReference: string; retryLink: string }, c: Ctx): Message {
  return {
    whatsapp: wa(e.recipient, `Payment for TGMY reference ${p.orderReference} was unsuccessful. Your registration is not confirmed. If no amount was debited and registration is still open, retry here: ${p.retryLink}. If money was debited, contact ${c.links.support} before retrying.`),
    email: letter("TGMY 2027 | Payment did not complete", e.recipient, {
      eyebrow: "Payment unsuccessful", headline: "Payment did", accent: "not complete.",
      paragraphs: [
        `We could not confirm payment against reference ${p.orderReference}, so your entry is not confirmed. If no money was debited and registration is still open, return to the official payment page.`,
        "If money was debited or the status is unclear, contact us first and quote the reference. Do not share card details, OTPs or PINs.",
      ],
      reference: { label: "Payment reference", value: p.orderReference, fields: [[["Application ID", e.reference]]] },
      buttons: [button("Official payment page", p.retryLink), button("Contact the team", c.links.support, "outline")],
    }),
  };
}

/** TGMY-07. Confirmed entrants, once the submission channel and deadline are approved and live. */
export function videoInstructions(e: Entry, c: Ctx): Message {
  const s = c.settings, deadline = dayTime(s.videoDeadline);
  return {
    whatsapp: wa(e.recipient, `TGMY application ${e.reference}: send one genuine 4–5 minute video of your best asanas, recorded in one take without cuts or edits. Submit by ${deadline} (IST): ${s.videoSubmissionLink}. The mandatory video audition has no separate fee.`),
    email: letter(`TGMY 2027 | Submit your audition video for ${e.reference}`, e.recipient, {
      eyebrow: "Video audition", headline: "Submit your", accent: "audition video.",
      paragraphs: [
        "The mandatory video audition is the first round for both tracks. Record yourself performing your best asanas in one continuous 4–5 minute take. The video must be genuine and must not contain cuts or edits. There is no separate video audition fee.",
        "Check the instructions on the submission page before uploading.",
      ],
      reference: app(e, [[["Deadline (IST)", deadline]]]),
      buttons: [button("Official submission link", s.videoSubmissionLink)],
    }),
  };
}

/** TGMY-08. A confirmed application without a valid submission, while the video window is open. */
export function videoReminder(e: Entry, c: Ctx): Message {
  const s = c.settings, deadline = dayTime(s.videoDeadline);
  return {
    whatsapp: wa(e.recipient, `Reminder for ${e.reference}: we haven’t recorded your audition video yet. Submit your unedited, one-take 4–5 minute video by ${deadline} (IST): ${s.videoSubmissionLink}.`),
    email: letter(`TGMY 2027 | Audition video reminder for ${e.reference}`, e.recipient, {
      eyebrow: "Video reminder", headline: "Audition video", accent: "reminder.",
      paragraphs: [
        `Videos are still being accepted for the first round, and we have not recorded an audition video for application ${e.reference}.`,
        `Submit by ${deadline} (IST). Use one genuine, unedited 4–5 minute video of your best asanas.`,
      ],
      reference: app(e, [[["Deadline (IST)", deadline]]]),
      buttons: [button("Submit your video", s.videoSubmissionLink)],
    }),
  };
}

/** TGMY-09. After the official submission is recorded. Receipt only, not acceptance or shortlisting. */
export function videoReceived(e: Entry, videoReference: string): Message {
  return {
    whatsapp: wa(e.recipient, `We received the audition video for ${e.reference}. Video reference: ${videoReference}. The Jury will review eligible submissions. This message confirms receipt only, not selection.`),
    email: letter("TGMY 2027 | Audition video received", e.recipient, {
      eyebrow: "Video received", headline: "Audition video", accent: "received.",
      paragraphs: [
        `We received the audition video for ${e.participant}.`,
        "This confirms receipt, not eligibility clearance or shortlisting. The Jury will review eligible submissions. We will share the decision through the official contact channel.",
      ],
      reference: app(e, [[["Video reference", videoReference]]]),
    }),
  };
}

/** TGMY-10. Only for the verified issue and when correction is permitted. Never promises an extension. */
export function correctionRequested(e: Entry, o: { reason: string; instructions: string; link: string; deadline: string }, c: Ctx): Message {
  const deadline = dayTime(o.deadline);
  return {
    whatsapp: wa(e.recipient, `Action needed for TGMY ${e.reference}. Issue: ${o.reason}. If correction is enabled for your entry, use ${o.link} by ${deadline} (IST).`),
    email: letter(`TGMY 2027 | Correction needed for ${e.reference}`, e.recipient, {
      eyebrow: "Correction requested", headline: "Correction", accent: "needed.",
      paragraphs: [
        `We identified this issue while checking your entry: ${o.reason}.`,
        `If the correction is permitted for your entry, follow these instructions: ${o.instructions}`,
        "If the correction link is unavailable, contact us. This notice does not extend the deadline.",
      ],
      reference: app(e, [[["Deadline (IST)", deadline]]]),
      buttons: [button("Official correction link", o.link), button("Contact the team", c.links.support, "outline")],
    }),
  };
}

export interface Slot { date: string; time: string; link: string }

/** TGMY-11. After the Jury approves the shortlist and the reporting details are set. */
export function shortlisted(e: Entry, slot: Slot): Message {
  return {
    whatsapp: wa(e.recipient, `${e.participant} has been shortlisted for the TGMY Practical & Viva. Report on ${day(slot.date)} at ${clock(slot.time)} (IST), ${PRACTICAL_VENUE}. Instructions: ${slot.link}. This is not Grand Finale selection.`),
    email: letter("TGMY 2027 | Shortlisted for Practical and Viva", e.recipient, {
      eyebrow: "Shortlisted", headline: "Shortlisted for", accent: "Practical and Viva.",
      paragraphs: [
        `The Jury has shortlisted ${e.participant} in the ${trackWord(e.track)} track for the in-person Practical and Viva, held from 16 to 18 July 2027.`,
        "Please arrange your own food and accommodation. Finalists will be announced after this round.",
      ],
      reference: app(e, [[["Report", day(slot.date) + " at " + clock(slot.time) + " (IST)"]], [["Venue", PRACTICAL_VENUE]]]),
      buttons: [button("Joining instructions and required documents", slot.link)],
    }),
  };
}

/** TGMY-12. After the video round decisions are approved and released. */
export function notShortlisted(e: Entry): Message {
  return {
    whatsapp: wa(e.recipient, `Thank you for sending your TGMY audition video. The Jury has not shortlisted ${e.participant} for the in-person round this year. We appreciate the time you gave to your practice and submission.`),
    email: letter("TGMY 2027 | Video audition outcome", e.recipient, {
      eyebrow: "Video audition outcome", headline: "Thank you for", accent: "sharing your practice.",
      paragraphs: [
        `Thank you for entering TGMY 2027 and sharing your yoga practice. The Jury has not shortlisted ${e.participant} for the in-person Practical and Viva.`,
        "We appreciate your effort and hope you continue practising and learning.",
      ],
      reference: app(e),
    }),
  };
}

/** TGMY-13. Still-active shortlisted entrants with confirmed reporting details. */
export function vivaReminder(e: Entry, slot: Slot): Message {
  return {
    whatsapp: wa(e.recipient, `TGMY Practical & Viva reminder: ${day(slot.date)}, ${clock(slot.time)} (IST), ${PRACTICAL_VENUE}. Bring the documents listed here: ${slot.link}.`),
    email: letter("TGMY 2027 | Practical and Viva reporting reminder", e.recipient, {
      eyebrow: "Reporting reminder", headline: "Practical and Viva", accent: "reporting reminder.",
      paragraphs: [
        `Your Practical and Viva reporting slot is ${day(slot.date)} at ${clock(slot.time)} (IST) at ${PRACTICAL_VENUE}.`,
        "Please check the required documents and reporting instructions. Arrange your own food and accommodation.",
      ],
      reference: app(e),
      buttons: [button("Reporting instructions", slot.link)],
    }),
  };
}

/** TGMY-14. After the Jury approves the 10 finalists per track and the joining instructions are ready. */
export function finalist(e: Entry, link: string): Message {
  return {
    whatsapp: wa(e.recipient, `Congratulations! The Jury has selected ${e.participant} for the TGMY Grand Finale, ${FINALE_DATES}, ${FINALE_VENUE}. Please review the joining instructions: ${link}. Arrange your own food and accommodation.`),
    email: letter("TGMY 2027 | Selected for the Grand Finale", e.recipient, {
      eyebrow: "Grand Finale", headline: "Selected for", accent: "the Grand Finale.",
      paragraphs: [
        `The Jury has selected ${e.participant} as one of the 10 finalists in the ${trackWord(e.track)} track.`,
        "Please arrange your own food and accommodation. If the joining instructions ask you to confirm attendance, use the official link provided there.",
      ],
      reference: app(e, [[["Grand Finale", FINALE_DATES]], [["Venue", FINALE_VENUE]]]),
      buttons: [button("Reporting and joining instructions", link)],
    }),
  };
}

/** TGMY-15. Practical and Viva entrants not selected by the Jury. */
export function notSelected(e: Entry): Message {
  return {
    whatsapp: wa(e.recipient, `Thank you for joining the TGMY Practical & Viva. The Jury has not selected ${e.participant} for the Grand Finale this year. We appreciate your preparation and participation.`),
    email: letter("TGMY 2027 | Practical and Viva outcome", e.recipient, {
      eyebrow: "Practical and Viva outcome", headline: "Thank you for", accent: "taking part.",
      paragraphs: [
        `Thank you for taking part in the TGMY 2027 in-person selection round. The Jury has not selected ${e.participant} for the Grand Finale.`,
        "We appreciate the work you put into preparing, and the care with which you shared your yoga practice.",
      ],
      reference: app(e),
    }),
  };
}

/** TGMY-16. Confirmed finalists, once date, time, entry gate and venue instructions are set. */
export function finaleReminder(e: Entry, slot: Slot, c: Ctx): Message {
  return {
    whatsapp: wa(e.recipient, `TGMY Grand Finale: report on ${day(slot.date)} at ${clock(slot.time)} (IST), ${FINALE_VENUE}. Check entry and document instructions before travelling: ${slot.link}.`),
    email: letter("TGMY 2027 | Grand Finale reporting and entry details", e.recipient, {
      eyebrow: "Grand Finale reporting", headline: "Grand Finale", accent: "reporting and entry.",
      paragraphs: [
        `The Grand Finale is on ${FINALE_DATES} at ${FINALE_VENUE}.`,
        "Please arrange your own food and accommodation. For a reporting question, contact the team.",
      ],
      reference: app(e, [[["Your reporting slot", day(slot.date) + " at " + clock(slot.time) + " (IST)"]]]),
      buttons: [button("Entry gate and documents", slot.link), button("Contact the team", c.links.support, "outline")],
    }),
  };
}

/** TGMY-17. Once the Jury’s results and award details are approved. */
export function award(e: Entry, o: { title: string; details: string; link: string }, c: Ctx): Message {
  return {
    whatsapp: wa(e.recipient, `Congratulations to ${e.participant}! TGMY 2027 · ${trackWord(e.track)} · ${o.title}. Award: ${o.details}. Collection instructions: ${o.link}. For queries, use ${c.links.support}.`),
    email: letter("TGMY 2027 | Your Grand Finale award", e.recipient, {
      eyebrow: "Grand Finale award", headline: "Congratulations,", accent: e.participant + ".",
      paragraphs: [
        `Congratulations to ${e.participant} on receiving ${o.title} in the ${trackWord(e.track)} track.`,
        "Thank you for the care you put into your yoga practice. If you need help with the award process, contact the team.",
      ],
      reference: app(e, [[["Award", o.title]], [["Award details", o.details]]]),
      buttons: [button("Award collection instructions", o.link), button("Contact the team", c.links.support, "outline")],
    }),
  };
}

/** TGMY-18. After the event. Never promises a participation certificate. */
export function thankYou(name: string, feedbackLink: string): Message {
  return {
    whatsapp: wa(name, `Thank you for being part of TGMY 2027. We’re grateful to our participants and families for sharing their practice. If you’d like to share feedback, use ${feedbackLink}.`),
    email: letter("Thank you for taking part in TGMY 2027", name, {
      eyebrow: "Thank you", headline: "Thank you for", accent: "taking part.",
      paragraphs: [
        "Thank you for being part of The Grand Master of Yoga 2027. Your participation helped bring children, adults and families together to practise and learn.",
        "We would welcome your feedback on what worked well and what we can improve. Sharing feedback is optional.",
      ],
      buttons: [button("Share feedback", feedbackLink)],
    }),
  };
}

/** TGMY-19. Optional, about 30 days after the event, to consenting contacts (guardians for Junior). */
export function impactFollowUp(name: string, followupLink: string): Message {
  return {
    whatsapp: wa(name, `A month after TGMY, we’d like to know whether you’ve continued your yoga practice or shared it with your family or community. If you’d like to tell us, use ${followupLink}.`),
    email: letter("TGMY 2027 | A follow-up on your yoga practice", name, {
      eyebrow: "30-day follow-up", headline: "A follow-up on", accent: "your yoga practice.",
      paragraphs: ["We want to understand what stayed with participants after the championship. If you’re comfortable sharing, tell us whether you still practise yoga, how often, or whether you’ve shared something you learned with your family, school or local group."],
      buttons: [button("Optional follow-up", followupLink)],
    }),
  };
}

/* ================= Enquiries ================= */

export type Role = "Participant" | "Partner" | "Coordinator";
export interface Enquiry { reference: string; name: string; role: Role }

/** TGMY-20, 21, 22. After the enquiry is stored and has a reference. It never opens an application. */
export function enquiryReceived(q: Enquiry, c: Ctx): Message {
  const ref = q.reference;
  if (q.role === "Partner") return {
    whatsapp: wa(q.name, `Thank you for your interest in partnering with TGMY 2027. Reference: ${ref}. We’ll review the support you proposed. If useful, share your organisation name, city and the type of support through ${c.links.support}.`),
    email: letter("TGMY 2027 | Partnership enquiry received", q.name, {
      eyebrow: "Partnership enquiry", headline: "Partnership enquiry", accent: "received.",
      paragraphs: [
        `Thank you for offering to support TGMY 2027. We’ve received your partnership enquiry under reference ${ref}.`,
        "If not already included, share your organisation’s name, city and what you would like to contribute. This acknowledgement does not confirm a partnership.",
      ],
      reference: { label: "Enquiry reference", value: ref, note: "Keep for follow-up" },
      buttons: [button("Share more details", c.links.support)],
    }),
  };
  if (q.role === "Coordinator") return {
    whatsapp: wa(q.name, `We received your interest in TGMY community outreach or coordination. Reference: ${ref}. If you haven’t already, tell us your city and the groups you work with: ${c.links.support}.`),
    email: letter("TGMY 2027 | Coordinator enquiry received", q.name, {
      eyebrow: "Coordinator enquiry", headline: "Coordinator enquiry", accent: "received.",
      paragraphs: [
        `Thank you for offering to help bring TGMY 2027 to your community. Your enquiry reference is ${ref}.`,
        "If you have not already shared your city, networks and how you can help with local outreach, please do so. We’ll review the details. This is not a coordinator appointment or approval to host an audition.",
      ],
      reference: { label: "Enquiry reference", value: ref, note: "Keep for follow-up" },
      buttons: [button("Share your details", c.links.support)],
    }),
  };
  return {
    whatsapp: wa(q.name, `We received your TGMY participation enquiry. Reference: ${ref}. This is not competition registration. You can check the entry rules here: ${c.links.guide}.`),
    email: letter("TGMY 2027 | Participation enquiry received", q.name, {
      eyebrow: "Participation enquiry", headline: "Participation enquiry", accent: "received.",
      paragraphs: [
        `Thank you for contacting the championship team. Your participation enquiry has been received. Reference: ${ref}.`,
        "This enquiry does not register you for the championship. If your enquiry is about a Junior participant, please continue using the parent or guardian’s contact details.",
      ],
      reference: { label: "Enquiry reference", value: ref, note: "Keep for follow-up" },
      buttons: [button("Participation Guide", c.links.guide)],
    }),
  };
}

/** TGMY-23. The assigned member’s reviewed answer or next action. */
export function enquiryReply(q: Enquiry, o: { summary: string; nextStep: string }, c: Ctx): Message {
  return {
    whatsapp: wa(q.name, `Following up on TGMY enquiry ${q.reference}. ${o.summary} For details or next steps: ${c.links.support}.`),
    email: letter(`TGMY 2027 | Reply to enquiry ${q.reference}`, q.name, {
      eyebrow: "Enquiry reply", headline: "Reply to", accent: "your enquiry.",
      paragraphs: [
        `We’re following up on your ${q.role.toLowerCase()} enquiry, reference ${q.reference}.`,
        o.summary,
        ...(o.nextStep ? [o.nextStep] : []),
        "If you need anything else about this enquiry, contact us and quote your reference.",
      ],
      reference: { label: "Enquiry reference", value: q.reference },
      buttons: [button("Contact the team", c.links.support)],
    }),
  };
}

export const QUEUES: Record<Role, string> = { Participant: "Championship help desk", Partner: "Partnerships", Coordinator: "Community coordination" };

/** TGMY-24. Internal only: no personal details in the alert, only the case link. */
export function internalEnquiryAlert(q: Pick<Enquiry, "reference" | "role">, caseLink: string): Message {
  const queue = QUEUES[q.role];
  return {
    whatsapp: join(["TGMY Team,", "", `TGMY team: new ${q.role} enquiry ${q.reference} is assigned to ${queue}. View and respond via the authorised case record: ${caseLink}.`, "", "TGMY Operations"]),
    email: {
      subject: `[Internal] TGMY | ${q.role} enquiry ${q.reference}`,
      spec: {
        title: "Internal enquiry alert | TGMY 2027", preheader: `New ${q.role} enquiry ${q.reference}`,
        department: "The Grand Master of Yoga", eyebrow: "Internal enquiry alert", headline: "A new TGMY enquiry",
        headlineAccent: "is ready for review.", greeting: "TGMY Team,",
        intro: ["A new TGMY enquiry is ready for review.", "Review the details in the authorised record and respond from that record. Do not forward personal information through group messages."],
        reference: { label: "Reference", value: q.reference, fields: [[["Role", q.role], ["Assigned queue", queue]]] },
        buttons: [{ label: "Open the case record", href: caseLink }],
        signoff: "TGMY Operations",
      },
    },
  };
}

/** Internal only: an update request or a paid entry. No personal details, only the record link. */
export function internalRecordAlert(event: string, reference: string, recordLink: string): Message {
  return {
    whatsapp: join(["TGMY Team,", "", `TGMY team: ${event}, reference ${reference}. Review the details in the authorised record: ${recordLink}.`, "", "TGMY Operations"]),
    email: internalRecordLetter(event, reference, recordLink),
  };
}

function internalRecordLetter(event: string, reference: string, recordLink: string): Letter {
  return {
    subject: `[Internal] TGMY | ${event} | ${reference}`,
    templateKey: "website.tgmy.team", templateVars: { event, reference },
    spec: {
      title: "Internal alert | TGMY 2027", preheader: event + " · " + reference,
      department: "The Grand Master of Yoga", eyebrow: "Internal alert", headline: event, headlineAccent: "", greeting: "TGMY Team,",
      intro: ["Review the details in the authorised record. Do not forward personal information through group messages."],
      reference: { label: "Reference", value: reference }, buttons: [{ label: "Open the record", href: recordLink }],
      signoff: "TGMY Operations",
    },
  };
}

/* ================= Exceptions ================= */

/** TGMY-25. An approved change that affects the recipient; the website and instructions are updated first. */
export function scheduleChange(e: Entry, o: { stage: string; schedule: string; venue: string; link: string }, c: Ctx): Message {
  return {
    whatsapp: wa(e.recipient, `Important TGMY update for ${e.reference}: ${o.stage} has changed. New details: ${o.schedule}, ${o.venue}. Follow the updated instructions: ${o.link}.`),
    email: letter(`TGMY 2027 | Updated details for ${o.stage}`, e.recipient, {
      eyebrow: "Schedule change", headline: "Updated details", accent: "for " + o.stage + ".",
      paragraphs: [
        `Please use the updated arrangements for ${o.stage}. This notice replaces earlier reporting instructions for that stage.`,
        "If you need help with the change, contact the team.",
      ],
      reference: app(e, [[["Revised date and time (IST)", o.schedule]], [["Revised venue or mode", o.venue]]]),
      buttons: [button("Updated instructions", o.link), button("Contact the team", c.links.support, "outline")],
    }),
  };
}

/** TGMY-26. Once the provider confirms the refund under the approved policy. No bank credit date is promised. */
export function refundProcessed(e: Entry, o: { amountPaise: number; refundReference: string; statusLink: string }, c: Ctx): Message {
  const amount = formatInr(o.amountPaise);
  return {
    whatsapp: wa(e.recipient, `Refund update for TGMY ${e.reference}: ${amount} was processed to the original payment method. Refund reference: ${o.refundReference}. Check the status: ${o.statusLink}.`),
    email: letter(`TGMY 2027 | Refund processed for ${e.reference}`, e.recipient, {
      eyebrow: "Refund processed", headline: "Refund", accent: "processed.",
      paragraphs: [
        `The payment provider has confirmed processing a refund of ${amount} for application ${e.reference} to the original payment method.`,
        "Your bank or payment provider controls when the credit appears. For assistance, contact the team and quote the refund reference.",
      ],
      reference: app(e, [[["Refund reference", o.refundReference], ["Amount", amount]]]),
      buttons: [button("Check the status", o.statusLink), button("Contact the team", c.links.support, "outline")],
    }),
  };
}

/** The applicant’s receipt (website "download receipt" and the confirmation email share the details). */
export function receiptLetter(e: Entry, p: { amountPaise: number; receiptNumber: string; paidOn: string; method: string; transactionRef: string }): Letter {
  return letter(`TGMY 2027 | Receipt ${p.receiptNumber}`, e.recipient, {
    eyebrow: "Registration fee receipt", headline: "Registration fee", accent: "receipt.",
    paragraphs: [`Received with thanks ${formatInr(p.amountPaise)} towards the TGMY 2027 registration fee for ${e.participant} (${trackWord(e.track)} track).`],
    reference: { label: "Receipt number", value: p.receiptNumber, fields: [[["Application ID", e.reference], ["Amount", formatInr(p.amountPaise)]], [["Paid on", day(p.paidOn)], ["Payment method", p.method]], [["Payment reference", p.transactionRef]]] },
    note: "This receipt is for the championship registration fee. It is not a donation receipt and does not carry a tax exemption.",
  });
}

export const recipientOf = (data: Record<string, unknown>, fallback: string) => str(data.track) === "junior" && str(data.guardianName) ? str(data.guardianName) : fallback;
