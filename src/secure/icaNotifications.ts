import { bindVariables, copyDelivery, type Delivery, sendConfigured } from "./messageTemplates/delivery.ts";
import { teamAddress } from "./messageTemplates/store.ts";
import type { ObjectId } from "mongodb";
import type { Config } from "./env.ts";
import { renderEventEmailHtml } from "./emailLayout.ts";
import { icaInbox } from "./icaIntake.ts";
import copy from "./icaMessageCopy.json" with { type: "json" };
import { log } from "./log.ts";
import { mail } from "./mail.ts";
import { siteSettings } from "./siteSettings.ts";
import { database } from "./store.ts";
import { teamNumbers, toTeamNumbers } from "./teamInbox.ts";
import { whatsappConfigured } from "./whatsapp.ts";

/**
 * Indian Folk & Tribal Art (ICA) acknowledgements and team alerts: 6 forms × 2 emails = 12 (ICA-01 to ICA-12), in the same
 * shared email layout as NGT Farms. Sent only after the request is accepted and saved, by this worker, so a slow or failing
 * mail server never delays or fails the submission. Each channel keeps its own state on the record: pending → sending →
 * sent, or review after a failure. A job is claimed atomically, so one request sends at most one email per recipient.
 */
const channels = ["visitorEmail", "visitorWhatsApp", "staffEmail", "staffWhatsApp"] as const;
type Channel = (typeof channels)[number];
type Job = { state: "pending" | "sending" | "sent" | "review" | "skipped"; attempts: number; nextAt: Date; sentAt?: Date };
export type IcaDelivery = Partial<Record<Channel, Job>>;
type Settings = { visitorEmail: boolean; visitorWhatsApp: boolean; teamEmail: boolean; teamWhatsApp: boolean };
type Row = {
  _id: ObjectId;
  reference: string;
  name: string;
  email: string;
  mobile?: string;
  createdAt: Date;
  data: Record<string, unknown>;
  icaDelivery: IcaDelivery;
  deletedAt: Date | null;
};
const intake = () => database().collection<Row>("ngt_public_intake");
const forms = Object.keys(copy) as (keyof typeof copy)[];

const staffEmail = (config: Config) => config.ICA_STAFF_EMAIL || config.FORM_NOTIFY_EMAIL;

/** Request details the templates may name. Contact details (mobile, email) are never placed in a message. */
const requestFields = ["art", "experience", "support", "group", "members", "org", "kind", "interest", "availability", "state", "district"] as const;

function enabled(config: Config, settings: Settings) {
  const mailReady = Boolean(config.SMTP_HOST && config.SMTP_FROM);
  return {
    visitorEmail: settings.visitorEmail && mailReady,
    visitorWhatsApp: settings.visitorWhatsApp && whatsappConfigured(config),
    staffEmail: settings.teamEmail && mailReady && Boolean(staffEmail(config)),
    staffWhatsApp: settings.teamWhatsApp && whatsappConfigured(config) && teamNumbers(config, "ICA_STAFF_EMAIL").length > 0,
  };
}

/** Access-controlled admin link for authorised staff only (HTTPS in production) */
function recordUrl(config: Config, id: ObjectId) {
  const originOk = config.NODE_ENV !== "production" || config.ADMIN_ORIGIN.startsWith("https://");
  return originOk && config.ADMIN_ORIGIN ? config.ADMIN_ORIGIN.replace(/\/$/, "") + icaInbox + "?open=" + id.toHexString() : "";
}

/**
 * Which messages this request is queued for. WhatsApp to the visitor uses the mobile number of the form. The visitor email needs a submitted address (optional on every ICA form) and
 * contact consent (always present: every form requires it); the team alert needs a configured staff recipient.
 */
export function initialIcaDelivery(config: Config, settings: Settings, submission: { email: string; mobile: string; data: Record<string, unknown> }, now: Date): IcaDelivery {
  if (!config.ICA_NOTIFICATIONS_ENABLED || config.NODE_ENV === "test") return {};
  const available = enabled(config, settings);
  return Object.fromEntries(
    channels
      .filter(channel => available[channel] && (!channel.startsWith("visitor") || (Boolean(channel === "visitorEmail" ? submission.email : submission.mobile) && submission.data.consent === true)))
      .map(channel => [channel, { state: "pending", attempts: 0, nextAt: now }]),
  );
}

/** The email body as paragraphs for the HTML layout: greeting, one paragraph per line, then the sign-off. */
function emailBlocks(text: string, staff: boolean) {
  const lines = text
    .split("\n")
    .map(line => line.trim())
    .filter(Boolean);
  const end = lines.findIndex(line => /^warm regards,?$/i.test(line));
  const body = (end === -1 ? lines : lines.slice(0, end))
    // The record link is the email's button, so it is not repeated as text in the HTML version
    .filter(line => !(staff && /^open secure record:/i.test(line)));
  const signoff = end === -1 ? (staff ? "NGT Website Notifications" : "Team ICA") : lines.slice(end + 1).join("\n");
  return [...body, signoff].join("\n\n");
}

/** Fills one template. Returns null when a variable is missing, so an incomplete email is never sent. */
export function buildIcaMessage(row: Pick<Row, "_id" | "name" | "reference" | "data">, channel: Channel, config: Config, delivery?: Delivery) {
  const form = String(row.data.form) as keyof typeof copy;
  if (!forms.includes(form)) return null;
  const template = copy[form];
  const staff = channel.startsWith("staff"), whatsapp = channel.endsWith("WhatsApp");
  const field = (value: unknown) => (typeof value === "string" || typeof value === "number" ? String(value).replace(/\s+/g, " ").trim() : "");
  const values: Record<string, string> = {
    // Visitor copy only: staff alerts address the team and never name the applicant
    name: staff ? "" : row.name,
    reference_no: row.reference,
    record_url: staff ? recordUrl(config, row._id) : "",
    ...Object.fromEntries(requestFields.map(key => [key, field(row.data[key])])),
  };
  const body = template[channel];
  const subject = whatsapp ? "" : staff ? template.staffEmailSubject : template.visitorEmailSubject;
  bindVariables(delivery, values, body, subject);
  const tokens = [...(subject + "\n" + body).matchAll(/\{\{([a-z_]+)\}\}/g)];
  if (tokens.some(([, key]) => !values[key]?.trim() || /\{\{|\}\}/.test(values[key]))) return null;
  const fill = (value: string) => value.replace(/\{\{([a-z_]+)\}\}/g, (_, key: string) => values[key]);
  const filledSubject = fill(subject).replace(/[\r\n]/g, " ");
  const text = fill(body);
  if (whatsapp) return { id: "ica:" + form, subject: "", text, html: undefined };
  const html = renderEventEmailHtml({
    subject: filledSubject,
    department: "Indian Folk & Tribal Art",
    eyebrow: staff ? "Internal · ICA Desk" : "Indian Folk & Tribal Art (ICA)",
    headline: filledSubject.split(" – ")[0] || "Indian Folk & Tribal Art",
    headlineAccent: staff ? row.reference : "Kala & Sanskriti",
    reference: row.reference,
    bodyText: emailBlocks(text, staff),
    actionUrl: staff ? values.record_url || undefined : undefined,
    actionLabel: staff ? "Open secure record" : undefined,
  }, delivery);
  return { id: staff ? template.staffEmailId : template.visitorEmailId, subject: filledSubject, text, html };
}

const lease = 5 * 60_000;

async function work(config: Config) {
  const available = enabled(config, (await siteSettings(config)).notifications);
  await Promise.all(
    channels.map(async channel => {
      const path = "icaDelivery." + channel;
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

      const delivery = await copyDelivery("ica", row.data.form, channel, row.name, row.reference, channel === "staffWhatsApp");
      if (delivery.override?.enabled === false) {
        await intake().updateOne({ _id:row._id, [path+".state"]:"sending" }, { $set:{[path+".state"]:"skipped"} });
        return;
      }
      const original = buildIcaMessage(row, channel, config, delivery);
      const message = original && delivery.email && delivery.override?.values ? { ...original,...delivery.email } : original;
      let state: Job["state"] = "review";
      try {
        if (message && (channel === "visitorEmail" || channel === "staffEmail")) {
          await mail(config, channel === "visitorEmail" ? row.email : teamAddress(delivery.override,staffEmail(config)!), message.subject, message.text, { html: message.html, replyTo: "info@namogange.org" });
          state = "sent";
        } else if (message) {
          const send = (to: string, index = 0) => sendConfigured(config, to, message.text, delivery, message.id, delivery.key + ":" + row._id.toHexString() + (index ? ":" + index : ""));
          if (channel === "staffWhatsApp" ? await toTeamNumbers(config, "ICA_STAFF_EMAIL", send) : row.mobile && await send(row.mobile)) state = "sent";
          else if (row.icaDelivery[channel]!.attempts < 3) state = "pending";
        }
      } catch (error) {
        // Temporary mail rejections are retried (at most three attempts); anything else waits for staff review
        const code = error && typeof error === "object" && "responseCode" in error ? Number(error.responseCode) : 0;
        if ((code === 0 || (code >= 400 && code < 500)) && row.icaDelivery[channel]!.attempts < 3) state = "pending";
      }
      if (state === "review") log.warn({ event: "ica_delivery_review", channel, formId: row._id });

      await intake().updateOne(
        { _id: row._id, [path + ".state"]: "sending" },
        {
          $set: {
            [path + ".state"]: state,
            ...(state === "sent" && { [path + ".sentAt"]: new Date() }),
            ...(state === "pending" && { [path + ".nextAt"]: new Date(Date.now() + lease) }),
          },
        },
      );
    }),
  );
}

export function startIcaNotifications(config: Config) {
  if (!config.ICA_NOTIFICATIONS_ENABLED || config.NODE_ENV === "test") return () => {};
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await work(config);
    } catch {
      log.warn({ event: "ica_delivery_worker_unavailable" });
    } finally {
      running = false;
    }
  }, 3000);
  timer.unref();
  return () => clearInterval(timer);
}
