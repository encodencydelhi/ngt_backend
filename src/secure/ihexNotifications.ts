import { bindVariables, copyDelivery, type Delivery, sendConfigured } from "./messageTemplates/delivery.ts";
import { teamAddress } from "./messageTemplates/store.ts";
import { log } from "./log.ts";
import type { ObjectId } from "mongodb";
import type { Config } from "./env.ts";
import { ihexInbox } from "./ihexIntake.ts";
import copy from "./ihexMessageCopy.json" with { type: "json" };
import { database } from "./store.ts";
import { mail } from "./mail.ts";
import { renderEventEmailHtml } from "./emailLayout.ts";
import { media360Configured } from "./whatsapp.ts";
import { sendIhexMedia360WhatsApp } from "./ihexMetaTemplates.ts";
import { siteSettings } from "./siteSettings.ts";

const channels = ["visitorEmail", "visitorWhatsApp", "staffEmail", "staffWhatsApp"] as const;
type Channel = typeof channels[number];
type Job = { state: "pending" | "sending" | "sent" | "review" | "skipped"; attempts: number; nextAt: Date; sentAt?: Date };
export type IhexDelivery = Partial<Record<Channel, Job>>;
type Settings = { visitorEmail: boolean; visitorWhatsApp: boolean; teamEmail: boolean; teamWhatsApp: boolean };
type Row = {
  _id: ObjectId; reference: string; name: string; email: string; mobile?: string; createdAt: Date;
  data: Record<string, unknown>; ihexDelivery: IhexDelivery; deletedAt: Date | null;
};
const intake = () => database().collection<Row>("ngt_public_intake");

function staffEmail(config: Config) {
  return config.IHEX_STAFF_EMAIL || config.BOE_STAFF_EMAIL || config.FORM_NOTIFY_EMAIL;
}

function staffWhatsApp(config: Config) {
  return config.IHEX_STAFF_WHATSAPP || config.BOE_STAFF_WHATSAPP;
}

function enabled(config: Config, settings: Settings) {
  const waReady = Boolean(config.OPUS_API_KEY) || media360Configured(config);
  return {
    visitorEmail: settings.visitorEmail && Boolean(config.SMTP_HOST && config.SMTP_FROM),
    visitorWhatsApp: settings.visitorWhatsApp && waReady,
    staffEmail: settings.teamEmail && Boolean(config.SMTP_HOST && config.SMTP_FROM && staffEmail(config)),
    staffWhatsApp: settings.teamWhatsApp && waReady && Boolean(staffWhatsApp(config)),
  };
}

function staffRecordUrl(config: Config, id: ObjectId) {
  const originOk = config.NODE_ENV !== "production" || config.ADMIN_ORIGIN.startsWith("https://");
  return originOk && config.ADMIN_ORIGIN ? config.ADMIN_ORIGIN + ihexInbox + "?open=" + id.toHexString() : "";
}

export function initialIhexDelivery(
  config: Config, settings: Settings, submission: { email: string; data: Record<string, unknown> }, now: Date,
): IhexDelivery {
  if (!config.IHEX_NOTIFICATIONS_ENABLED || config.NODE_ENV === "test") return {};
  const available = enabled(config, settings);
  return Object.fromEntries(
    channels
      .filter(channel =>
        available[channel] &&
        (channel !== "visitorEmail" || Boolean(submission.email)) &&
        (channel !== "visitorWhatsApp" || submission.data.whatsappOptIn === true),
      )
      .map(channel => [channel, { state: "pending", attempts: 0, nextAt: now }]),
  );
}

export function buildIhexMessage(row: Row, channel: Channel, config: Config, delivery?: Delivery) {
  const id = String(row.data.messageId);
  if (!/^F0[1-9]$/.test(id) || !Object.hasOwn(copy, id)) return null;
  const template = copy[id as keyof typeof copy];
  const values: Record<string, unknown> = {
    full_name: row.name,
    reference: row.reference,
    record_url: channel.startsWith("staff") ? staffRecordUrl(config, row._id) : "",
  };
  bindVariables(delivery,values,template[channel] ?? "", channel === "staffEmail" ? template.staffEmailSubject : channel === "visitorEmail" ? template.visitorEmailSubject : "");
  const source = template[channel];
  const subject = channel === "staffEmail" ? template.staffEmailSubject : channel === "visitorEmail" ? template.visitorEmailSubject : "";
  const tokens = [...(subject + "\n" + source).matchAll(/\{\{([a-z_]+)\}\}/g)];
  if (tokens.some(([, key]) => !String(values[key] ?? "").trim() || /\{\{|\}\}/.test(String(values[key])))) return null;
  const fill = (value: string) => value.replace(/\{\{([a-z_]+)\}\}/g, (_, key: string) => String(values[key]));
  const filledSubject = fill(subject).replace(/[\r\n]/g, " ");
  const text = fill(source);
  const isEmail = channel === "visitorEmail" || channel === "staffEmail";
  const headline = (channel === "visitorEmail" ? filledSubject.split(" • ")[0] : filledSubject.replace(/^\[[^\]]+\]\s*/, "").split(" • ")[0]) || "Indo Himalayan Expo 2027";
  const html = isEmail
    ? renderEventEmailHtml({
        subject: filledSubject,
        department: "Indo Himalayan Expo 2027",
        eyebrow: channel === "staffEmail" ? "Internal · Expo Desk" : "Indo Himalayan Expo 2027",
        headline,
        headlineAccent: channel === "staffEmail" ? row.reference : "Indo Himalayan Expo 2027",
        reference: row.reference,
        bodyText: text,
        actionUrl: channel === "staffEmail" ? String(values.record_url || "") : undefined,
      }, delivery)
    : undefined;
  return { subject: filledSubject, text, html };
}

const lease = 5 * 60_000;

async function work(config: Config) {
  const available = enabled(config, (await siteSettings(config)).notifications);
  await Promise.all(channels.map(async channel => {
    const path = "ihexDelivery." + channel;
    const now = new Date();
    await intake().updateMany({ [path + ".state"]: "sending", [path + ".nextAt"]: { $lte: now } }, { $set: { [path + ".state"]: "review" } });
    if (!available[channel]) return;
    const row = await intake().findOneAndUpdate(
      { deletedAt: null, [path + ".state"]: "pending", [path + ".nextAt"]: { $lte: now } },
      { $set: { [path + ".state"]: "sending", [path + ".nextAt"]: new Date(now.getTime() + lease) }, $inc: { [path + ".attempts"]: 1 } },
      { sort: { createdAt: 1 }, returnDocument: "after" },
    );
    if (!row) return;

    const delivery = await copyDelivery("ihex", row.data.messageId, channel, row.name, row.reference, channel !== "visitorWhatsApp" || row.data.whatsappOptIn === true);
    if (delivery.override?.enabled === false) {
      await intake().updateOne({ _id:row._id, [path+".state"]:"sending" }, { $set:{[path+".state"]:"skipped"} });
      return;
    }
    const original = buildIhexMessage(row, channel, config, delivery);
    const message = original && delivery.email && delivery.override?.values ? { ...original,...delivery.email } : original;
    let state: Job["state"] = "review";
    try {
      if (message) {
        if (channel === "visitorEmail" || channel === "staffEmail") {
          await mail(config, channel === "visitorEmail" ? row.email : teamAddress(delivery.override,staffEmail(config)!), message.subject, message.text, {
            html: message.html,
            replyTo: "info@namogange.org",
          });
          state = "sent";
        } else {
          const recipient = channel === "visitorWhatsApp" ? row.mobile : staffWhatsApp(config);
          if (recipient) {
            if (media360Configured(config) && delivery.override?.campaignName===undefined) {
              const recordUrl = channel === "staffWhatsApp" ? staffRecordUrl(config, row._id) : "";
              const res = await sendIhexMedia360WhatsApp(config, {
                formId: String(row.data.messageId),
                channel,
                recipientPhone: recipient,
                recipientName: channel === "staffWhatsApp" ? "Indo Himalayan Expo Team" : row.name,
                reference: row.reference,
                recordUrl,
                city: typeof row.data.city === "string" ? row.data.city : undefined,
                state: typeof row.data.state_ut === "string" ? row.data.state_ut : undefined,
              });
              if (res.sent) state = "sent";
              else if (res.retryable && row.ihexDelivery[channel]!.attempts < 3) state = "pending";
            } else if (await sendConfigured(config, recipient, message.text, delivery, "ihex:" + channel, delivery.key+":"+row._id.toHexString())) {
              state = "sent";
            }
          }
        }
      }
    } catch (error) {
      const code = error && typeof error === "object" && "responseCode" in error ? Number(error.responseCode) : 0;
      if (code >= 400 && code < 500 && row.ihexDelivery[channel]!.attempts < 3) state = "pending";
    }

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
  }));
}

export async function ihexDeliveryIndexes() {
  await Promise.all(channels.map(channel => {
    const path = "ihexDelivery." + channel;
    return intake().createIndex({ [path + ".state"]: 1, [path + ".nextAt"]: 1 }, { sparse: true });
  }));
}

export function startIhexNotifications(config: Config) {
  if (!config.IHEX_NOTIFICATIONS_ENABLED || config.NODE_ENV === "test") return () => {};
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try { await work(config); }
    catch { log.warn({ event: "ihex_delivery_worker_unavailable" }); }
    finally { running = false; }
  }, 3000);
  timer.unref();
  return () => clearInterval(timer);
}
