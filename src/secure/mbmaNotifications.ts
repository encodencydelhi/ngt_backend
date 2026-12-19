import { bindVariables, copyDelivery, type Delivery, sendConfigured } from "./messageTemplates/delivery.ts";
import { teamAddress } from "./messageTemplates/store.ts";
import { log } from "./log.ts";
import type { ObjectId } from "mongodb";
import type { Config } from "./env.ts";
import { mbmaForms, mbmaInbox, type MbmaForm } from "./mbmaIntake.ts";
import copy from "./mbmaMessageCopy.json" with { type: "json" };
import { database } from "./store.ts";
import { mail } from "./mail.ts";
import { renderEventEmailHtml } from "./emailLayout.ts";
import { siteSettings } from "./siteSettings.ts";

/**
 * Meri Beti Mera Abhiman acknowledgements and team alerts (WhatsApp & Email Templates, 7 forms × 4 = 28).
 * Sent only after the request is accepted and saved, by this worker, so a slow or failing channel never
 * delays or fails the submission. Each channel keeps its own state on the record: pending → sending → sent,
 * or review after a failure. A job is claimed atomically, so one event sends at most one message per recipient.
 */
const channels = ["visitorEmail", "visitorWhatsApp", "staffEmail", "staffWhatsApp"] as const;
type Channel = typeof channels[number];
type Job = { state: "pending" | "sending" | "sent" | "review" | "skipped"; attempts: number; nextAt: Date; sentAt?: Date };
export type MbmaDelivery = Partial<Record<Channel, Job>>;
type Settings = { visitorEmail: boolean; visitorWhatsApp: boolean; teamEmail: boolean; teamWhatsApp: boolean };
type Row = {
  _id: ObjectId; reference: string; name: string; email: string; mobile?: string; createdAt: Date;
  data: Record<string, unknown>; mbmaDelivery: MbmaDelivery; deletedAt: Date | null;
};
const intake = () => database().collection<Row>("ngt_public_intake");

const staffEmail = (config: Config) => config.MBMA_STAFF_EMAIL || config.FORM_NOTIFY_EMAIL;
const staffWhatsApp = (config: Config) => config.MBMA_STAFF_WHATSAPP;

function enabled(config: Config, settings: Settings) {
  const mailReady = Boolean(config.SMTP_HOST && config.SMTP_FROM);
  return {
    visitorEmail: settings.visitorEmail && mailReady,
    visitorWhatsApp: settings.visitorWhatsApp && Boolean((config.OPUS_API_KEY || config.MEDIA360_API_KEY)),
    staffEmail: settings.teamEmail && mailReady && Boolean(staffEmail(config)),
    staffWhatsApp: settings.teamWhatsApp && Boolean((config.OPUS_API_KEY || config.MEDIA360_API_KEY)) && Boolean(staffWhatsApp(config)),
  };
}

/** Access-controlled admin link for authorised staff only (HTTPS in production) */
function recordUrl(config: Config, id: ObjectId) {
  const originOk = config.NODE_ENV !== "production" || config.ADMIN_ORIGIN.startsWith("https://");
  return originOk && config.ADMIN_ORIGIN ? config.ADMIN_ORIGIN.replace(/\/$/, "") + mbmaInbox + "?open=" + id.toHexString() : "";
}

/**
 * Which channels this event is queued on. Visitor email needs the submitted email and contact consent (always
 * present: the form requires both); visitor WhatsApp needs the separate documented opt-in; team alerts need a
 * configured, verified staff recipient.
 */
export function initialMbmaDelivery(config: Config, settings: Settings, submission: { email: string; data: Record<string, unknown> }, now: Date): MbmaDelivery {
  if (!config.MBMA_NOTIFICATIONS_ENABLED || config.NODE_ENV === "test") return {};
  const available = enabled(config, settings);
  return Object.fromEntries(channels
    .filter(channel => available[channel]
      && (channel !== "visitorEmail" || (Boolean(submission.email) && submission.data.consent === true))
      && (channel !== "visitorWhatsApp" || submission.data.whatsappOptIn === true))
    .map(channel => [channel, { state: "pending", attempts: 0, nextAt: now }]));
}

/** Fills one template. Returns null when a variable is missing, so an incomplete message is never sent. */
export function buildMbmaMessage(row: Pick<Row, "_id" | "name" | "reference" | "data">, channel: Channel, config: Config, delivery?: Delivery) {
  const form = String(row.data.form) as MbmaForm;
  if (!mbmaForms.includes(form)) return null;
  const template = copy[form];
  const values: Record<string, string> = {
    // Visitor copy only: staff alerts intentionally omit personal details
    name: channel.startsWith("visitor") ? row.name : "",
    reference: row.reference,
    record_url: channel.startsWith("staff") ? recordUrl(config, row._id) : "",
  };
  bindVariables(delivery,values,template[channel] ?? "", channel === "staffEmail" ? template.staffEmailSubject : channel === "visitorEmail" ? template.visitorEmailSubject : "");
  const body = template[channel];
  const subject = channel === "visitorEmail" ? template.visitorEmailSubject : channel === "staffEmail" ? template.staffEmailSubject : "";
  const tokens = [...(subject + "\n" + body).matchAll(/\{\{([a-z_]+)\}\}/g)];
  if (tokens.some(([, key]) => !values[key]?.trim() || /\{\{|\}\}/.test(values[key]))) return null;
  const fill = (value: string) => value.replace(/\{\{([a-z_]+)\}\}/g, (_, key: string) => values[key]);
  const filledSubject = fill(subject).replace(/[\r\n]/g, " ");
  const text = fill(body);
  const isEmail = channel === "visitorEmail" || channel === "staffEmail";
  const headline = filledSubject.replace(/^Meri Beti Mera Abhiman:\s*/i, "").split(" – ")[0] || "Meri Beti Mera Abhiman";
  const html = isEmail
    ? renderEventEmailHtml({
        subject: filledSubject,
        department: "Meri Beti Mera Abhiman",
        eyebrow: channel === "staffEmail" ? "Internal · MBMA Desk" : "Meri Beti Mera Abhiman",
        headline,
        headlineAccent: channel === "staffEmail" ? row.reference : "Meri Beti Mera Abhiman",
        reference: row.reference,
        bodyText: text,
        actionUrl: channel === "staffEmail" ? values.record_url || undefined : undefined,
      }, delivery)
    : undefined;
  return { id: template[(channel + "Id") as `${Channel}Id`], subject: filledSubject, text, html };
}

const lease = 5 * 60_000;

async function work(config: Config) {
  const available = enabled(config, (await siteSettings(config)).notifications);
  await Promise.all(channels.map(async channel => {
    const path = "mbmaDelivery." + channel;
    const now = new Date();
    // A send that never reported back (crash mid-send) goes to review instead of being repeated
    await intake().updateMany({ [path + ".state"]: "sending", [path + ".nextAt"]: { $lte: now } }, { $set: { [path + ".state"]: "review" } });
    if (!available[channel]) return;
    const row = await intake().findOneAndUpdate(
      { deletedAt: null, [path + ".state"]: "pending", [path + ".nextAt"]: { $lte: now } },
      { $set: { [path + ".state"]: "sending", [path + ".nextAt"]: new Date(now.getTime() + lease) }, $inc: { [path + ".attempts"]: 1 } },
      { sort: { createdAt: 1 }, returnDocument: "after" },
    );
    if (!row) return;

    const delivery = await copyDelivery("mbma", row.data.form, channel, row.name, row.reference, channel !== "visitorWhatsApp" || row.data.whatsappOptIn === true);
    if (delivery.override?.enabled === false) {
      await intake().updateOne({ _id:row._id, [path+".state"]:"sending" }, { $set:{[path+".state"]:"skipped"} });
      return;
    }
    const original = buildMbmaMessage(row, channel, config, delivery);
    const message = original && delivery.email && delivery.override?.values ? { ...original,...delivery.email } : original;
    let state: Job["state"] = "review";
    try {
      if (message) {
        if (channel === "visitorEmail" || channel === "staffEmail") {
          await mail(config, channel === "visitorEmail" ? row.email : teamAddress(delivery.override,staffEmail(config)!), message.subject, message.text, { html: message.html, replyTo: "info@namogange.org" });
          state = "sent";
        } else {
          const recipient = channel === "visitorWhatsApp" ? row.mobile : staffWhatsApp(config);
          if (recipient && await sendConfigured(config, recipient, message.text, delivery, "mbma:" + message.id, delivery.key+":"+row._id.toHexString())) state = "sent";
          else if (row.mbmaDelivery[channel]!.attempts < 3) state = "pending";
        }
      }
    } catch (error) {
      // Temporary mail rejections are retried (at most three attempts); anything else waits for staff review
      const code = error && typeof error === "object" && "responseCode" in error ? Number(error.responseCode) : 0;
      if ((code === 0 || (code >= 400 && code < 500)) && row.mbmaDelivery[channel]!.attempts < 3) state = "pending";
    }
    if (state === "review") log.warn({ event: "mbma_delivery_review", channel, formId: row._id });

    await intake().updateOne({ _id: row._id, [path + ".state"]: "sending" }, { $set: {
      [path + ".state"]: state,
      ...(state === "sent" && { [path + ".sentAt"]: new Date() }),
      ...(state === "pending" && { [path + ".nextAt"]: new Date(Date.now() + lease) }),
    } });
  }));
}

export async function mbmaDeliveryIndexes() {
  await Promise.all(channels.map(channel => {
    const path = "mbmaDelivery." + channel;
    return intake().createIndex({ [path + ".state"]: 1, [path + ".nextAt"]: 1 }, { sparse: true });
  }));
}

export function startMbmaNotifications(config: Config) {
  if (!config.MBMA_NOTIFICATIONS_ENABLED || config.NODE_ENV === "test") return () => {};
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try { await work(config); }
    catch { log.warn({ event: "mbma_delivery_worker_unavailable" }); }
    finally { running = false; }
  }, 3000);
  timer.unref();
  return () => clearInterval(timer);
}
