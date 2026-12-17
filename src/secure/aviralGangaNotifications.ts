import { log } from "./log.ts";
import type { ObjectId } from "mongodb";
import type { Config } from "./env.ts";
import { aviralGangaInbox } from "./aviralGangaIntake.ts";
import copy from "./aviralGangaMessageCopy.json" with { type: "json" };
import { sendAviralGangaMedia360WhatsApp } from "./aviralGangaMetaTemplates.ts";
import { database } from "./store.ts";
import { mail } from "./mail.ts";
import { renderEventEmailHtml } from "./emailLayout.ts";
import { media360Configured, sendWhatsApp } from "./whatsapp.ts";
import { siteSettings } from "./siteSettings.ts";

const channels = ["visitorEmail", "visitorWhatsApp", "staffEmail", "staffWhatsApp"] as const;
type Channel = (typeof channels)[number];
type Job = { state: "pending" | "sending" | "sent" | "review"; attempts: number; nextAt: Date; sentAt?: Date };
export type AgDelivery = Partial<Record<Channel, Job>>;
type Settings = { visitorEmail: boolean; visitorWhatsApp: boolean; teamEmail: boolean; teamWhatsApp: boolean };
type Row = {
  _id: ObjectId; reference: string; name: string; email: string; mobile?: string; createdAt: Date;
  data: Record<string, unknown>; agDelivery: AgDelivery; deletedAt: Date | null;
};
const intake = () => database().collection<Row>("ngt_public_intake");

const staffEmail = (config: Config) => config.AG_STAFF_EMAIL || config.IHEX_STAFF_EMAIL || config.BOE_STAFF_EMAIL || config.FORM_NOTIFY_EMAIL;
const staffWhatsApp = (config: Config) => config.AG_STAFF_WHATSAPP || config.IHEX_STAFF_WHATSAPP || config.BOE_STAFF_WHATSAPP;

function enabled(config: Config, settings: Settings) {
  const waReady = Boolean(config.OPUS_API_KEY) || media360Configured(config);
  return {
    visitorEmail: settings.visitorEmail && Boolean(config.SMTP_HOST && config.SMTP_FROM),
    visitorWhatsApp: settings.visitorWhatsApp && waReady,
    staffEmail: settings.teamEmail && Boolean(config.SMTP_HOST && config.SMTP_FROM && staffEmail(config)),
    staffWhatsApp: settings.teamWhatsApp && waReady && Boolean(staffWhatsApp(config)),
  };
}

function officialUrl(config: Config, pathValue: string) {
  const base = config.WEBSITE_URL?.startsWith("https://") ? config.WEBSITE_URL.replace(/\/$/, "") : "https://www.namogange.org";
  return base + (pathValue.startsWith("/") ? pathValue : "/activities/missions/aviral-ganga");
}

function staffRecordUrl(config: Config, id: ObjectId) {
  const originOk = config.NODE_ENV !== "production" || config.ADMIN_ORIGIN.startsWith("https://");
  return originOk && config.ADMIN_ORIGIN ? config.ADMIN_ORIGIN + aviralGangaInbox + "?open=" + id.toHexString() : "";
}

export function initialAgDelivery(
  config: Config, settings: Settings, submission: { formKey: string; email: string; data: Record<string, unknown> }, now: Date,
): AgDelivery {
  if (!config.AG_NOTIFICATIONS_ENABLED || config.NODE_ENV === "test") return {};
  const available = enabled(config, settings);
  return Object.fromEntries(
    channels
      .filter((channel) =>
        available[channel] &&
        (channel !== "visitorEmail" || Boolean(submission.email)) &&
        (channel !== "visitorWhatsApp" || (submission.formKey !== "pledge" && submission.data.whatsappOptIn === true)),
      )
      .map((channel) => [channel, { state: "pending", attempts: 0, nextAt: now }]),
  );
}

export function buildAgMessage(row: Row, channel: Channel, config: Config) {
  const id = String(row.data.messageId);
  if (!/^AG-(VOL|DRV|CSR|DON|PLG)$/.test(id) || !Object.hasOwn(copy, id)) return null;
  if (id === "AG-PLG" && channel === "visitorWhatsApp") return null;
  const template = copy[id as keyof typeof copy];
  const values: Record<string, unknown> = {
    full_name: row.name,
    reference: row.reference,
    official_url: officialUrl(config, String(row.data.officialPath || "/activities/missions/aviral-ganga")),
    record_url: channel.startsWith("staff") ? staffRecordUrl(config, row._id) : "",
  };
  const source = template[channel];
  if (!source) return null;
  const subject = channel === "staffEmail" ? template.staffEmailSubject : channel === "visitorEmail" ? template.visitorEmailSubject : "";
  const tokens = [...(subject + "\n" + source).matchAll(/\{\{([a-z_]+)\}\}/g)];
  if (tokens.some(([, key]) => !String(values[key] ?? "").trim() || /\{\{|\}\}/.test(String(values[key])))) return null;
  const fill = (value: string) => value.replace(/\{\{([a-z_]+)\}\}/g, (_, key: string) => String(values[key]));
  const filledSubject = fill(subject).replace(/[\r\n]/g, " ");
  const text = fill(source);
  const isEmail = channel === "visitorEmail" || channel === "staffEmail";
  const headline = filledSubject.split(" | ")[0] || "Aviral Ganga";
  const html = isEmail
    ? renderEventEmailHtml({
        subject: filledSubject,
        department: "Aviral Ganga",
        eyebrow: channel === "staffEmail" ? "Internal · Aviral Ganga" : "Aviral Ganga",
        headline,
        headlineAccent: channel === "staffEmail" ? row.reference : "Aviral Ganga",
        reference: row.reference,
        bodyText: text,
        actionUrl: channel === "staffEmail" ? String(values.record_url || "") : String(values.official_url || ""),
        actionLabel: channel === "staffEmail" ? "Open submission" : "Visit Aviral Ganga",
      })
    : undefined;
  return { subject: filledSubject, text, html, officialUrl: String(values.official_url), recordUrl: String(values.record_url) };
}

const lease = 5 * 60_000;

async function work(config: Config) {
  const available = enabled(config, (await siteSettings(config)).notifications);
  await Promise.all(channels.map(async (channel) => {
    const path = "agDelivery." + channel;
    const now = new Date();
    await intake().updateMany({ [path + ".state"]: "sending", [path + ".nextAt"]: { $lte: now } }, { $set: { [path + ".state"]: "review" } });
    if (!available[channel]) return;
    const row = await intake().findOneAndUpdate(
      { deletedAt: null, [path + ".state"]: "pending", [path + ".nextAt"]: { $lte: now } },
      { $set: { [path + ".state"]: "sending", [path + ".nextAt"]: new Date(now.getTime() + lease) }, $inc: { [path + ".attempts"]: 1 } },
      { sort: { createdAt: 1 }, returnDocument: "after" },
    );
    if (!row) return;

    const message = buildAgMessage(row, channel, config);
    let state: Job["state"] = "review";
    try {
      if (message) {
        if (channel === "visitorEmail" || channel === "staffEmail") {
          await mail(config, channel === "visitorEmail" ? row.email : staffEmail(config)!, message.subject, message.text, { html: message.html, replyTo: "info@namogange.org" });
          state = "sent";
        } else {
          const recipient = channel === "visitorWhatsApp" ? row.mobile : staffWhatsApp(config);
          if (recipient) {
            if (media360Configured(config)) {
              const res = await sendAviralGangaMedia360WhatsApp(config, {
                formId: String(row.data.messageId),
                channel: channel === "visitorWhatsApp" ? "visitorWhatsApp" : "staffWhatsApp",
                recipientPhone: recipient,
                recipientName: channel === "visitorWhatsApp" ? row.name : "Aviral Ganga Team",
                reference: row.reference,
                officialUrl: message.officialUrl,
                recordUrl: message.recordUrl,
              });
              if (res.sent) state = "sent";
              else if (res.retryable && row.agDelivery[channel]!.attempts < 3) state = "pending";
            } else if (await sendWhatsApp(config, recipient, message.text, "ag:" + channel)) {
              state = "sent";
            }
          }
        }
      }
    } catch (error) {
      const code = error && typeof error === "object" && "responseCode" in error ? Number(error.responseCode) : 0;
      if (code >= 400 && code < 500 && row.agDelivery[channel]!.attempts < 3) state = "pending";
    }

    await intake().updateOne(
      { _id: row._id, [path + ".state"]: "sending" },
      { $set: { [path + ".state"]: state, [path + ".nextAt"]: new Date(now.getTime() + 5 * 60_000), ...(state === "sent" && { [path + ".sentAt"]: new Date() }) } },
    );
  }));
}

export async function agDeliveryIndexes() {
  await Promise.all(channels.map((channel) => {
    const path = "agDelivery." + channel;
    return intake().createIndex({ deletedAt: 1, [path + ".state"]: 1, [path + ".nextAt"]: 1 }, { sparse: true });
  }));
}

export function startAviralGangaNotifications(config: Config) {
  if (!config.AG_NOTIFICATIONS_ENABLED || config.NODE_ENV === "test") return () => {};
  const run = async () => {
    try { await work(config); } catch { log.warn({ event: "ag_delivery_worker_unavailable" }); }
  };
  const timer = setInterval(run, 30_000);
  timer.unref();
  void run();
  return () => clearInterval(timer);
}
