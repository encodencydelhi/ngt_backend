import type { ObjectId } from "mongodb";
import copy from "./ajoMessageCopy.json" with { type: "json" };
import { ajoDefinitions, ajoFeeLink, ajoFeePaise, ajoInbox, ajoTopic, type AjoForm } from "./ajoIntake.ts";
import { formatInr } from "./emailTemplates.ts";
import type { Config } from "./env.ts";
import { currentFeePaise } from "./formSettings.ts";
import { log } from "./log.ts";
import { sendLetter } from "./mail.ts";
import { sendManaged } from "./messageTemplates/delivery.ts";
import { fill } from "./messageTemplates/render.ts";
import { teamInbox, teamNumbers } from "./teamInbox.ts";
import { pushNotification } from "./notifications.ts";
import { siteSettings } from "./siteSettings.ts";

export type AjoRecipient = { _id: ObjectId; reference: string; name: string; email: string; mobile?: string; data: Record<string, unknown>; ajoPaidPaise?: number };
type CopyId = keyof typeof copy;
type CopyEntry = { visitorEmailSubject: string; visitorEmail: string; visitorWhatsApp: string; staffEmailSubject?: string; staffEmail?: string; staffWhatsApp?: string };
/**
 * received: acknowledgement to the visitor and the team alert (WA/EM-01, WA/EM-02).
 * milestone: the "-03" message after staff record a mutual booking agreement, a provider review outcome or a support
 * update. paid: the verified registration fee receipt (FEE WA/EM-03), only after the gateway confirms the payment.
 */
export type AjoStage = { stage: "received" } | { stage: "milestone"; status?: string; note: string } | { stage: "paid" };
export type AjoSent = { email: boolean; whatsapp: boolean };

const str = (value: unknown) => typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";

function copyId(form: AjoForm, stage: AjoStage): CopyId {
  const base = ("AJO-" + ajoDefinitions[form].code) as CopyId;
  return stage.stage === "received" ? base : (base + "-03") as CopyId;
}

function variables(config: Config, row: AjoRecipient, stage: AjoStage, amount: string) {
  const staffLink = ajoInbox + "?open=" + row._id.toHexString();
  const adminOrigin = config.ADMIN_ORIGIN.replace(/\/$/, "");
  const form = row.data.form as AjoForm;
  return {
    staffLink,
    fullStaffLink: adminOrigin ? adminOrigin + staffLink : staffLink,
    vars: {
      name: row.name,
      reference: row.reference,
      city: str(row.data.city) || "Not given",
      // Booking forms carry "service", providers "category", support "subject": one variable for the template
      service: str(row.data.service) || str(row.data.category) || str(row.data.subject),
      vendor_ref: str(row.data.vendorRef),
      amount,
      receipt_number: str(row.data.receiptNumber),
      payment_reference: str(row.data.paymentReference),
      status_link: form === "fee" ? ajoFeeLink(config, row.reference) : "",
      staff_link: adminOrigin ? adminOrigin + staffLink : staffLink,
      milestone_status: stage.stage === "milestone" ? stage.status ?? "" : "",
      milestone_note: stage.stage === "milestone" ? stage.note : "",
    } as Record<string, string>,
  };
}

/**
 * Sends the AcharyaJiOnline.com messages for one record. Delivery never changes the saved record: a failed channel is
 * logged (event name and record id only) and reported back so staff can follow up by phone.
 */
export async function notifyAjo(config: Config, row: AjoRecipient, stage: AjoStage): Promise<AjoSent> {
  const form = row.data.form as AjoForm;
  const id = copyId(form, stage);
  const tpl = copy[id] as CopyEntry;
  const slug = id.toLowerCase();
  const sent: AjoSent = { email: false, whatsapp: false };
  try {
    const { notifications } = await siteSettings(config);
    // a receipt states what was paid, every other message the fee charged now
    const usualFee = formatInr(ajoFeePaise), amount = formatInr(stage.stage === "paid" ? row.ajoPaidPaise ?? ajoFeePaise : await currentFeePaise("ajoProvider"));
    const writtenFee = amount === usualFee ? undefined : usualFee;
    const { vars, staffLink, fullStaffLink } = variables(config, row, stage, amount);
    const pending: Promise<unknown>[] = [];
    const subject = fill(tpl.visitorEmailSubject, vars);
    const blocks = fill(tpl.visitorEmail, vars).split(/\n\s*\n/).map(block => block.trim()).filter(Boolean);
    const intro = blocks.length > 2 ? blocks.slice(1, -1) : [subject];

    if (row.email && notifications.visitorEmail && config.SMTP_HOST && config.SMTP_FROM) {
      pending.push(sendLetter(config, row.email, {
        templateKey: `copy.ajo.${slug}.visitor.email`, templateVars: vars, writtenFee, subject,
        spec: {
          title: subject, preheader: intro[0] ?? subject, department: ajoTopic, eyebrow: "AcharyaJiOnline.com",
          headline: subject.split(" | ")[0], headlineAccent: "", greeting: "Dear " + row.name + ",", intro,
          reference: { label: stage.stage === "paid" ? "Receipt number" : "Reference", value: stage.stage === "paid" ? vars.receipt_number : row.reference },
          ...(stage.stage === "paid" && { buttons: [{ label: "View receipt", href: vars.status_link }] }),
          signoff: "Namo Gange Trust · AcharyaJiOnline.com",
        },
      }).then(result => { sent.email = result !== false; }));
    }

    if (row.mobile && row.data.whatsappOptIn === true && notifications.visitorWhatsApp) {
      pending.push(sendManaged(config, row.mobile, fill(tpl.visitorWhatsApp, vars), "ajo:visitor", `wa.ajo.${slug}.visitor`, vars, undefined, { optedIn: true, writtenFee })
        .then(result => { sent.whatsapp = result !== false; }));
    }

    if (stage.stage === "received") {
      pending.push(pushNotification({
        type: "ENQUIRY", title: "New AcharyaJiOnline.com " + ajoDefinitions[form].title, team: ajoTopic, message: row.reference,
        link: staffLink, permission: "contact.read", entity: { collection: "forms", id: row._id },
      }));
      const inbox = teamInbox(config, "AJO_TEAM_EMAIL");
      if (tpl.staffEmail && tpl.staffEmailSubject && notifications.teamEmail && inbox && config.SMTP_HOST && config.SMTP_FROM) {
        pending.push(sendLetter(config, inbox, {
          templateKey: `copy.ajo.${slug}.staff.email`, templateVars: vars, writtenFee, subject: fill(tpl.staffEmailSubject, vars),
          spec: {
            title: ajoDefinitions[form].title, preheader: "Review in NGT Admin", department: ajoTopic, eyebrow: "Internal · AcharyaJiOnline.com",
            headline: "New " + ajoDefinitions[form].title, headlineAccent: "", greeting: "AcharyaJiOnline.com team,",
            intro: [fill(tpl.staffEmail, vars)], reference: { label: "Reference", value: row.reference },
            buttons: [{ label: "Open submission", href: fullStaffLink }],
          },
        }));
      }
      // Team WhatsApp carries no personal data: form, reference and the secure admin link only
      if (tpl.staffWhatsApp && notifications.teamWhatsApp) {
        for (const number of teamNumbers(config, "AJO_TEAM_EMAIL")) {
          pending.push(sendManaged(config, number, fill(tpl.staffWhatsApp, vars), "ajo:team", `wa.ajo.${slug}.staff`, vars, undefined, { optedIn: true, writtenFee }));
        }
      }
    }

    const results = await Promise.allSettled(pending);
    if (results.some(result => result.status === "rejected" || (result.status === "fulfilled" && result.value === false))) {
      log.warn({ event: "ajo_delivery_incomplete", formId: row._id });
    }
  } catch {
    log.warn({ event: "ajo_delivery_unavailable", formId: row._id });
  }
  return sent;
}
