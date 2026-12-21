import copy from "./arogyaMantraMessageCopy.json" with { type: "json" };
import type { Config } from "./env.ts";
import type { Letter } from "./emailTemplates.ts";
import { sendLetter } from "./mail.ts";
import { siteSettings } from "./siteSettings.ts";
import { copyDelivery, sendConfigured } from "./messageTemplates/delivery.ts";
import { fill } from "./messageTemplates/render.ts";
import { deliveryOverride, teamAddress } from "./messageTemplates/store.ts";
import { log } from "./log.ts";

type Code = keyof typeof copy;
type RequestRecord = {
  name: string;
  email: string;
  mobile?: string;
  reference: string;
  data: Record<string, unknown>;
};

export function mantraLetter(code: Code, staff: boolean, vars: Record<string, string>): Letter {
  const entry = copy[code];
  const subject = fill(staff ? entry.staffEmailSubject : entry.visitorEmailSubject, vars);
  const body = fill(staff ? entry.staffEmail : entry.visitorEmail, vars);
  const heading = "Arogya Mantra (" + code + ")";
  return {
    templateKey: "copy.am." + code.toLowerCase() + (staff ? ".staff.email" : ".visitor.email"),
    templateVars: vars,
    subject,
    spec: {
      title: subject, preheader: subject, department: "Arogya Mantra", eyebrow: "Arogya Mantra",
      headline: heading, headlineAccent: "", greeting: "", intro: body.split(/\n{2,}/),
      reference: { label: "Reference", value: vars.reference },
      note: staff ? undefined : "Namo Gange Trust \u2014 Arogya Mantra", signoff: "Namo Gange Trust",
    },
  };
}

// Called only for the winning contact insert. Duplicate submissions return the original reference.
export async function notifyArogyaMantra(config: Config, row: RequestRecord, code: Code) {
  const flags = (await siteSettings(config)).notifications;
  const staffEmail = (code === "REG" ? config.AM_REG_STAFF_EMAIL : config.AM_ENQ_STAFF_EMAIL) ?? config.FORM_NOTIFY_EMAIL;
  const staffPhone = code === "REG" ? config.AM_REG_STAFF_WHATSAPP : config.AM_ENQ_STAFF_WHATSAPP;
  const vars: Record<string, string> = { reference: row.reference };
  for (const key of code === "REG" ? ["interest", "mode"] : ["subject"]) {
    if (typeof row.data[key] === "string") vars[key] = row.data[key];
  }

  async function email(staff: boolean) {
    const letter = mantraLetter(code, staff, staff ? vars : { ...vars, name: row.name });
    const to = staff && letter.templateKey ? teamAddress(await deliveryOverride(letter.templateKey), staffEmail ?? "") : row.email;
    if (to) await sendLetter(config, to, letter);
  }

  async function whatsapp(staff: boolean, phone: string, index = 0) {
    const channel = staff ? "staffWhatsApp" : "visitorWhatsApp";
    const delivery = await copyDelivery("am", code, channel, row.name, row.reference, !staff && row.data.whatsappConsent === true);
    delivery.vars = staff ? vars : { ...vars, name: row.name };
    await sendConfigured(config, phone, fill(copy[code][channel], delivery.vars), delivery, "arogya-mantra", row.reference + ":" + channel + ":" + index);
  }

  const jobs: Promise<void>[] = [];
  if (flags.visitorEmail) jobs.push(email(false));
  if (flags.teamEmail) jobs.push(email(true));
  if (flags.teamWhatsApp) {
    const numbers = staffPhone ? [staffPhone] : [...new Set(config.ADMIN_WHATSAPP_NUMBERS.map(n => n.slice(-10)))];
    numbers.forEach((number, index) => jobs.push(whatsapp(true, number, index)));
  }
  if (flags.visitorWhatsApp && row.mobile && row.data.whatsappConsent === true) jobs.push(whatsapp(false, row.mobile));
  for (const result of await Promise.allSettled(jobs)) {
    if (result.status === "rejected") log.warn({ event: "arogya_mantra_delivery_failed", code });
  }
}
