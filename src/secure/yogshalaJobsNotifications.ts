import type { ObjectId } from "mongodb";
import { type Config, websiteOrigin } from "./env.ts";
import { log } from "./log.ts";
import { sendLetter } from "./mail.ts";
import { sendManaged } from "./messageTemplates/delivery.ts";
import { fill } from "./messageTemplates/render.ts";
import { deliveryOverride, teamAddress } from "./messageTemplates/store.ts";
import { pushNotification } from "./notifications.ts";
import { siteSettings } from "./siteSettings.ts";
import { database } from "./store.ts";
import { whatsappConfigured } from "./whatsapp.ts";
import copy from "./yogshalaJobsMessageCopy.json" with { type: "json" };
import { yjCareerPath, yjDefinitions, yjForms, yjInbox, yjSupportEmail, yjTopic, type YjForm } from "./yogshalaJobsIntake.ts";

/**
 * The Yogshala Jobs messages (Yogshala_Jobs_Messages_EN.docx, 39 templates, all in the /message-templates catalog):
 * received: the acknowledgement to the visitor (email; WhatsApp only with the separate opt-in) and the team alert for
 * the flow's queue (email and WhatsApp, reference and secure link only, never personal details or the concern text).
 * status / info / close: the shared follow-ups staff send from the admin. A visitor channel that fails raises the
 * internal "notification retry required" email; staff then retry only the failed channel from the record.
 * Delivery never changes the saved request: the outcome of each channel is returned for the record and the admin.
 */
export type YjRecipient = { _id: ObjectId; reference: string; name: string; email: string; mobile?: string; createdAt: Date; data: Record<string, unknown> };
export type YjStage =
  | { stage: "received" }
  | { stage: "status"; status: string; caseUpdate: string; nextStep: string }
  | { stage: "info"; missingItems: string }
  | { stage: "close"; status: string; caseUpdate: string };
export const yjChannels = ["visitorEmail", "visitorWhatsApp", "staffEmail", "staffWhatsApp"] as const;
export type YjChannel = (typeof yjChannels)[number];
export type YjDeliveryState = "sent" | "failed" | "skipped";
export type YjDelivery = Partial<Record<YjChannel, YjDeliveryState>>;

type CopyId = keyof typeof copy;
type CopyEntry = { visitorEmailSubject?: string; visitorEmail?: string; visitorWhatsApp?: string; staffEmailSubject?: string; staffEmail?: string; staffWhatsApp?: string };
const entry = (id: CopyId) => copy[id] as CopyEntry;
const department = "The Yogshala Jobs";
const signoff = "Namo Gange Trust · The Yogshala Jobs";

function copyId(form: YjForm, stage: YjStage): CopyId {
  if (stage.stage === "received") return ("YJ-" + yjDefinitions[form].code) as CopyId;
  return stage.stage === "status" ? "YJ-STATUS" : stage.stage === "info" ? "YJ-INFO" : "YJ-CLOSE";
}

/** Access-controlled admin link for authorised staff (the admin origin; HTTPS in production) */
export function yjRecordUrl(config: Config, id: ObjectId) {
  const origin = config.ADMIN_ORIGIN.replace(/\/$/, "");
  const path = yjInbox + "?open=" + id.toHexString();
  return origin && (config.NODE_ENV !== "production" || origin.startsWith("https://")) ? origin + path : path;
}

/** Date and time with the time zone, as the template placeholder {submitted_at} asks */
const submittedAt = (at: Date) => at.toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }) + " IST";

export function yjVariables(config: Config, row: YjRecipient, stage: YjStage): Record<string, string> {
  const form = row.data.form as YjForm;
  return {
    // Post a Job names an organisation, not a person: the handoff's fallback greeting is "there"
    recipient_name: form === "job" ? "there" : row.name.trim() || "there",
    reference_number: row.reference,
    support_email: yjSupportEmail,
    portal_url: websiteOrigin(config) + yjCareerPath,
    submitted_at: submittedAt(row.createdAt),
    staff_record_url: yjRecordUrl(config, row._id),
    status: stage.stage === "status" || stage.stage === "close" ? stage.status : "",
    case_update: stage.stage === "status" || stage.stage === "close" ? stage.caseUpdate : "",
    next_step: stage.stage === "status" ? stage.nextStep : "",
    missing_items: stage.stage === "info" ? stage.missingItems : "",
  };
}

/** The visitor email body becomes the letter's paragraphs: greeting and sign-off come from the shared layout */
function paragraphs(text: string, fallback: string) {
  const blocks = text.split(/\n\s*\n/).map(block => block.trim()).filter(Boolean);
  return blocks.length > 2 ? blocks.slice(1, -1) : [fallback];
}

async function emailTo(send: () => Promise<unknown>): Promise<YjDeliveryState> {
  try { return await send() === false ? "skipped" : "sent"; }
  catch { return "failed"; }
}

/** A WhatsApp switched off or awaiting Superadmin approval in the catalog is skipped, not reported as a failure */
async function whatsappTo(config: Config, key: string, send: () => Promise<boolean>): Promise<YjDeliveryState> {
  if (!whatsappConfigured(config)) return "skipped";
  if ((await deliveryOverride(key))?.enabled === false) return "skipped";
  return await send() ? "sent" : "failed";
}

/**
 * Sends one stage's messages. `only` limits a retry to the channels that failed before; the bell and the failure
 * alert go out once, with the first attempt. Returns the outcome of every channel it was asked about.
 */
export async function notifyYj(config: Config, row: YjRecipient, stage: YjStage, only?: readonly YjChannel[]): Promise<YjDelivery> {
  const form = row.data.form as YjForm;
  const delivery: YjDelivery = {};
  if (!yjForms.includes(form)) return delivery;
  const wanted = (channel: YjChannel) => !only || only.includes(channel);
  const id = copyId(form, stage);
  const tpl = entry(id);
  const slug = id.toLowerCase();
  const vars = yjVariables(config, row, stage);
  const definition = yjDefinitions[form];
  const mailReady = Boolean(config.SMTP_HOST && config.SMTP_FROM);
  try {
    const { notifications } = await siteSettings(config);
    const jobs: Promise<void>[] = [];

    if (wanted("visitorEmail") && tpl.visitorEmail && tpl.visitorEmailSubject) {
      const subject = fill(tpl.visitorEmailSubject, vars);
      if (!row.email || !notifications.visitorEmail || !mailReady) delivery.visitorEmail = "skipped";
      else jobs.push(emailTo(() => sendLetter(config, row.email, {
        templateKey: `copy.yj.${slug}.visitor.email`, templateVars: vars, subject,
        spec: {
          title: subject, preheader: subject, department, eyebrow: "The Yogshala Jobs · Namo Gange Trust",
          headline: subject.split(" – ")[0], headlineAccent: "", greeting: "Dear " + vars.recipient_name + ",",
          intro: paragraphs(fill(tpl.visitorEmail ?? "", vars), subject),
          reference: { label: "Reference", value: row.reference }, signoff,
        },
      })).then(state => { delivery.visitorEmail = state; }));
    }

    if (wanted("visitorWhatsApp") && tpl.visitorWhatsApp) {
      const key = `wa.yj.${slug}.visitor`;
      if (!row.mobile || row.data.whatsappOptIn !== true || !notifications.visitorWhatsApp) delivery.visitorWhatsApp = "skipped";
      else jobs.push(whatsappTo(config, key, () => sendManaged(config, row.mobile!, fill(tpl.visitorWhatsApp ?? "", vars), "yj:visitor", key, vars, undefined, { optedIn: true }))
        .then(state => { delivery.visitorWhatsApp = state; }));
    }

    if (stage.stage === "received") {
      if (wanted("staffEmail") && tpl.staffEmail && tpl.staffEmailSubject) {
        const staffKey = `copy.yj.${slug}.staff.email`;
        if (!notifications.teamEmail || !config.FORM_NOTIFY_EMAIL || !mailReady) delivery.staffEmail = "skipped";
        else {
          const recipients = teamAddress(await deliveryOverride(staffKey), config.FORM_NOTIFY_EMAIL);
          jobs.push(emailTo(() => sendLetter(config, recipients, {
            templateKey: staffKey, templateVars: vars, subject: fill(tpl.staffEmailSubject ?? "", vars),
            spec: {
              title: definition.title, preheader: "Review in NGT Admin", department, eyebrow: "Internal · " + definition.queue,
              headline: "New " + definition.title, headlineAccent: "", greeting: "The Yogshala Jobs team,",
              intro: [fill(tpl.staffEmail ?? "", vars)], reference: { label: "Reference", value: row.reference },
              buttons: [{ label: "Open the record", href: vars.staff_record_url }],
            },
          })).then(state => { delivery.staffEmail = state; }));
        }
      }
      // Team WhatsApp carries no personal data: flow, queue, reference, time and the secure admin link only
      if (wanted("staffWhatsApp") && tpl.staffWhatsApp) {
        const key = `wa.yj.${slug}.staff`;
        if (!notifications.teamWhatsApp || !config.ADMIN_WHATSAPP_NUMBERS.length) delivery.staffWhatsApp = "skipped";
        else jobs.push(whatsappTo(config, key, async () => {
          const results = await Promise.all(config.ADMIN_WHATSAPP_NUMBERS.map(number =>
            sendManaged(config, number, fill(tpl.staffWhatsApp ?? "", vars), "yj:team", key, vars, undefined, { optedIn: true })));
          return results.some(Boolean);
        }).then(state => { delivery.staffWhatsApp = state; }));
      }
      if (!only) {
        jobs.push(pushNotification({
          type: "ENQUIRY", title: "New Yogshala Jobs " + definition.title, team: yjTopic, message: row.reference,
          link: yjInbox + "?open=" + row._id.toHexString(), permission: "contact.read", entity: { collection: "forms", id: row._id },
        }));
      }
    }
    await Promise.all(jobs);

    if (delivery.visitorEmail === "failed" || delivery.visitorWhatsApp === "failed") {
      log.warn({ event: "yj_delivery_failed", formId: row._id, stage: stage.stage });
      await alertOperations(config, row, vars, notifications.teamEmail && mailReady);
    }
  } catch {
    log.warn({ event: "yj_delivery_unavailable", formId: row._id, stage: stage.stage });
  }
  return delivery;
}

const records = () => database().collection<{ _id: ObjectId; data: Record<string, unknown> }>("ngt_public_intake");

/**
 * Writes each channel's outcome onto the record (data.visitorEmailDelivery …) so the admin shows what was sent and
 * what to retry. Only the delivery fields change; the request itself and its version stay as they are.
 */
export async function yjRecordDelivery(id: ObjectId, delivery: YjDelivery) {
  const set = Object.fromEntries(Object.entries(delivery).map(([channel, state]) => ["data." + channel + "Delivery", state]));
  if (!Object.keys(set).length) return;
  try { await records().updateOne({ _id: id }, { $set: { ...set, "data.deliveryRecordedAt": new Date().toISOString() } }); }
  catch { log.warn({ event: "yj_delivery_not_recorded", formId: id }); }
}

/** YJ_NOTIFY_FAIL_EMAIL: operations retry the failed channel from the record; the form is never resubmitted */
async function alertOperations(config: Config, row: YjRecipient, vars: Record<string, string>, allowed: boolean) {
  const tpl = entry("YJ-NOTIFY-FAIL");
  if (!allowed || !config.FORM_NOTIFY_EMAIL || !tpl.staffEmail || !tpl.staffEmailSubject) return;
  const key = "copy.yj.yj-notify-fail.staff.email";
  try {
    await sendLetter(config, teamAddress(await deliveryOverride(key), config.FORM_NOTIFY_EMAIL), {
      templateKey: key, templateVars: vars, subject: fill(tpl.staffEmailSubject, vars),
      spec: {
        title: "Notification retry required", preheader: "Retry the failed channel from the record", department, eyebrow: "Internal · Operations",
        headline: "Notification retry required", headlineAccent: "", greeting: "Operations team,",
        intro: [fill(tpl.staffEmail, vars)], reference: { label: "Reference", value: row.reference },
        buttons: [{ label: "Open the record", href: vars.staff_record_url }],
      },
    });
  } catch {
    log.warn({ event: "yj_failure_alert_unavailable", formId: row._id });
  }
}
