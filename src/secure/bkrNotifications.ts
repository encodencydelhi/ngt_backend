import type { ObjectId } from "mongodb";
import copy from "./bkrMessageCopy.json" with { type: "json" };
import type { Letter } from "./emailTemplates.ts";
import type { Config } from "./env.ts";
import { log } from "./log.ts";
import { sendLetter } from "./mail.ts";
import { sendManaged } from "./messageTemplates/delivery.ts";
import { fill } from "./messageTemplates/render.ts";
import { siteSettings } from "./siteSettings.ts";
import { teamInbox, teamNumbers } from "./teamInbox.ts";

/*
 * Bachchon Ki Rangshala enquiries: acknowledgement to the adult contact and an alert to the team (bkrMessageCopy.json,
 * editable in Admin → Message Templates). The forms arrive through the contact intake with one of the topics below.
 */
type Code = keyof typeof copy;
const topics: Record<string, Code> = {
  "Bachchon Ki Rangshala — Host a Competition": "host",
  "Bachchon Ki Rangshala — Student Participation": "participation",
  "Bachchon Ki Rangshala — Volunteer": "volunteer",
  "Bachchon Ki Rangshala — CSR Partnership": "csr",
  "Bachchon Ki Rangshala — Support Initiative": "support",
};
type Row = { _id: ObjectId; name: string; email: string; mobile?: string; reference: string; data: Record<string, unknown> };
const department = "Bachchon Ki Rangshala";

export const rangshalaCode = (topic: unknown): Code | undefined => typeof topic === "string" ? topics[topic] : undefined;

export function rangshalaLetter(config: Config, row: Row, code: Code, team: boolean): Letter {
  const vars = variables(config, row, team);
  const subject = fill(team ? copy[code].staffEmailSubject : copy[code].visitorEmailSubject, vars);
  // The greeting and the sign-off come from the shared layout
  const [, ...blocks] = fill(team ? copy[code].staffEmail : copy[code].visitorEmail, vars).split(/\n{2,}/);
  return {
    templateKey: `copy.bkr.${code}.${team ? "staff" : "visitor"}.email`, templateVars: vars, subject,
    spec: {
      title: subject, preheader: blocks[0], department, eyebrow: team ? "Internal · NGT Programme Desk" : department,
      headline: subject.split(" | ")[1].split(" — ")[0], headlineAccent: "", greeting: team ? "Programme team," : "Dear " + row.name + ",",
      intro: blocks.slice(0, -1), reference: { label: "Reference", value: row.reference },
      ...(team && { buttons: [{ label: "Open the enquiry", href: vars.secure_record_url }] }),
      signoff: "Namo Gange Trust · Bachchon Ki Rangshala",
    },
  };
}

/** Team copy carries no personal details: the reference and the admin link only */
function variables(config: Config, row: Row, team: boolean): Record<string, string> {
  return team
    ? { name: "Team", reference: row.reference, secure_record_url: config.ADMIN_ORIGIN.replace(/\/$/, "") + "/forms/contact?open=" + row._id.toHexString() }
    : { name: row.name, adult_contact_name: row.name, reference: row.reference };
}

/** Called once per saved enquiry. A failed message is logged and never fails the form. */
export async function notifyRangshala(config: Config, row: Row, code: Code) {
  const { notifications } = await siteSettings(config);
  const inbox = teamInbox(config, "BKR_STAFF_EMAIL");
  const whatsapp = (to: string, team: boolean) => {
    const vars = variables(config, row, team);
    return sendManaged(config, to, fill(team ? copy[code].staffWhatsApp : copy[code].visitorWhatsApp, vars), "bkr", `wa.bkr.${code}.${team ? "staff" : "visitor"}`, vars, undefined, { optedIn: true });
  };
  const jobs: Promise<unknown>[] = [];
  if (notifications.visitorEmail && row.email) jobs.push(sendLetter(config, row.email, rangshalaLetter(config, row, code, false)));
  if (notifications.teamEmail && inbox) jobs.push(sendLetter(config, inbox, rangshalaLetter(config, row, code, true)));
  // The form writes the visitor's WhatsApp choice into the message, before their own words; saving joins its lines
  if (notifications.visitorWhatsApp && row.mobile && /WhatsApp updates: (Yes|No)\b/.exec(String(row.data.message))?.[1] === "Yes") jobs.push(whatsapp(row.mobile, false));
  if (notifications.teamWhatsApp) {
    for (const number of teamNumbers(config, "BKR_STAFF_EMAIL")) jobs.push(whatsapp(number, true));
  }
  const results = await Promise.allSettled(jobs);
  if (results.some(result => result.status === "rejected" || result.value === false)) log.warn({ event: "bkr_delivery_incomplete", formId: row._id });
}
