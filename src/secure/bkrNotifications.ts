import type { ObjectId } from "mongodb";
import { log } from "./log.ts";
import type { Config } from "./env.ts";
import copy from "./bkrMessageCopy.json" with { type: "json" };
import { database } from "./store.ts";
import { mail } from "./mail.ts";
import { renderEventEmailHtml } from "./emailLayout.ts";
import { sendWhatsApp } from "./whatsapp.ts";
import { siteSettings } from "./siteSettings.ts";

/**
 * Bachchon Ki Rangshala acknowledgements and team alerts (5 forms × 4 channels = 20 English templates,
 * BKR-HST/PAR/VOL/CSR/DON-VW/VE/SW/SE).
 * Dispatch rules:
 * - Send only after the production server has accepted and saved a valid enquiry.
 * - Visitor email uses the supplied adult contact email; visitor WhatsApp requires separate opt-in.
 * - Staff alerts route to approved internal recipients and omit minors' personal information.
 * - Atomic claim prevents duplicate dispatches per enquiry reference + channel + template ID.
 */
export const bkrForms = ["host", "participation", "volunteer", "csr", "support"] as const;
export type BkrForm = (typeof bkrForms)[number];
export const bkrInbox = "/bachchon-ki-rangshala-submissions";

const channels = ["visitorEmail", "visitorWhatsApp", "staffEmail", "staffWhatsApp"] as const;
type Channel = (typeof channels)[number];
type Job = { state: "pending" | "sending" | "sent" | "review"; attempts: number; nextAt: Date; sentAt?: Date };
export type BkrDelivery = Partial<Record<Channel, Job>>;
type Settings = { visitorEmail: boolean; visitorWhatsApp: boolean; teamEmail: boolean; teamWhatsApp: boolean };
type Row = {
  _id: ObjectId;
  reference: string;
  name: string;
  email: string;
  mobile?: string;
  createdAt: Date;
  data: Record<string, unknown>;
  bkrDelivery: BkrDelivery;
  deletedAt: Date | null;
};

const intake = () => database().collection<Row>("ngt_public_intake");

const staffEmail = (config: Config) => config.BKR_STAFF_EMAIL || config.FORM_NOTIFY_EMAIL;
const staffWhatsApp = (config: Config) => config.BKR_STAFF_WHATSAPP;

function enabled(config: Config, settings: Settings) {
  const mailReady = Boolean(config.SMTP_HOST && config.SMTP_FROM);
  return {
    visitorEmail: settings.visitorEmail && mailReady,
    visitorWhatsApp: settings.visitorWhatsApp && Boolean(config.OPUS_API_KEY),
    staffEmail: settings.teamEmail && mailReady && Boolean(staffEmail(config)),
    staffWhatsApp: settings.teamWhatsApp && Boolean(config.OPUS_API_KEY) && Boolean(staffWhatsApp(config)),
  };
}

function recordUrl(config: Config, id: ObjectId) {
  const originOk = config.NODE_ENV !== "production" || config.ADMIN_ORIGIN.startsWith("https://");
  return originOk && config.ADMIN_ORIGIN
    ? config.ADMIN_ORIGIN.replace(/\/$/, "") + bkrInbox + "?open=" + id.toHexString()
    : "";
}

export function initialBkrDelivery(
  config: Config,
  settings: Settings,
  submission: { email: string; data: Record<string, unknown> },
  now: Date
): BkrDelivery {
  if (!config.BKR_NOTIFICATIONS_ENABLED || config.NODE_ENV === "test") return {};
  const available = enabled(config, settings);
  return Object.fromEntries(
    channels
      .filter(
        (channel) =>
          available[channel] &&
          (channel !== "visitorEmail" || (Boolean(submission.email) && submission.data.consent === true)) &&
          (channel !== "visitorWhatsApp" || submission.data.whatsappOptIn === true)
      )
      .map((channel) => [channel, { state: "pending", attempts: 0, nextAt: now }])
  );
}

/**
 * Renders one Bachchon Ki Rangshala template. Returns null when any required placeholder is missing
 * so an incomplete message is never sent.
 */
export function buildBkrMessage(
  row: Pick<Row, "_id" | "name" | "reference" | "data">,
  channel: Channel,
  config: Config
) {
  const form = String(row.data.form) as BkrForm;
  if (!bkrForms.includes(form)) return null;
  const template = copy[form];
  const isStaff = channel.startsWith("staff");

  const values: Record<string, string> = {
    // Visitor copy only: staff alerts omit personal names and use an authenticated record link
    adult_contact_name: isStaff ? "" : row.name,
    reference: row.reference,
    secure_record_url: isStaff ? recordUrl(config, row._id) : "",
  };

  const body = template[channel];
  const subject =
    channel === "visitorEmail"
      ? template.visitorEmailSubject
      : channel === "staffEmail"
        ? template.staffEmailSubject
        : "";

  const tokens = [...(subject + "\n" + body).matchAll(/\{\{([a-z_]+)\}\}/g)];
  if (tokens.some(([, key]) => !values[key]?.trim() || /\{\{|\}\}/.test(values[key]))) return null;

  const fill = (value: string) => value.replace(/\{\{([a-z_]+)\}\}/g, (_, key: string) => values[key]);
  const filledSubject = fill(subject).replace(/[\r\n]/g, " ");
  const text = fill(body);
  const isEmail = channel === "visitorEmail" || channel === "staffEmail";
  const headline =
    filledSubject.split(" | ")[1]?.split(" — ")[0]?.trim() || "Bachchon Ki Rangshala";

  const html = isEmail
    ? renderEventEmailHtml({
        subject: filledSubject,
        department: "Bachchon Ki Rangshala",
        eyebrow: isStaff ? "Internal · NGT Programme Desk" : "Bachchon Ki Rangshala",
        headline,
        headlineAccent: isStaff ? row.reference : "Bachchon Ki Rangshala",
        reference: row.reference,
        bodyText: text,
        actionUrl: isStaff ? values.secure_record_url || undefined : undefined,
      })
    : undefined;

  return { id: template[(channel + "Id") as `${Channel}Id`], subject: filledSubject, text, html };
}

const lease = 5 * 60_000;

async function work(config: Config) {
  const available = enabled(config, (await siteSettings(config)).notifications);
  await Promise.all(
    channels.map(async (channel) => {
      const path = "bkrDelivery." + channel;
      const now = new Date();
      await intake().updateMany(
        { [path + ".state"]: "sending", [path + ".nextAt"]: { $lte: now } },
        { $set: { [path + ".state"]: "review" } }
      );
      if (!available[channel]) return;
      const row = await intake().findOneAndUpdate(
        { deletedAt: null, [path + ".state"]: "pending", [path + ".nextAt"]: { $lte: now } },
        {
          $set: { [path + ".state"]: "sending", [path + ".nextAt"]: new Date(now.getTime() + lease) },
          $inc: { [path + ".attempts"]: 1 },
        },
        { sort: { createdAt: 1 }, returnDocument: "after" }
      );
      if (!row) return;

      const message = buildBkrMessage(row, channel, config);
      let state: Job["state"] = "review";
      try {
        if (message) {
          if (channel === "visitorEmail" || channel === "staffEmail") {
            await mail(
              config,
              channel === "visitorEmail" ? row.email : staffEmail(config)!,
              message.subject,
              message.text,
              { html: message.html, replyTo: "info@namogange.org" }
            );
            state = "sent";
          } else {
            const recipient = channel === "visitorWhatsApp" ? row.mobile : staffWhatsApp(config);
            if (recipient && (await sendWhatsApp(config, recipient, message.text, "bkr:" + message.id))) {
              state = "sent";
            } else if (row.bkrDelivery[channel]!.attempts < 3) {
              state = "pending";
            }
          }
        }
      } catch (error) {
        const code =
          error && typeof error === "object" && "responseCode" in error ? Number(error.responseCode) : 0;
        if ((code === 0 || (code >= 400 && code < 500)) && row.bkrDelivery[channel]!.attempts < 3) {
          state = "pending";
        }
      }
      if (state === "review") log.warn({ event: "bkr_delivery_review", channel, formId: row._id });

      await intake().updateOne(
        { _id: row._id, [path + ".state"]: "sending" },
        {
          $set: {
            [path + ".state"]: state,
            ...(state === "sent" && { [path + ".sentAt"]: new Date() }),
            ...(state === "pending" && { [path + ".nextAt"]: new Date(Date.now() + lease) }),
          },
        }
      );
    })
  );
}

export async function bkrDeliveryIndexes() {
  await Promise.all(
    channels.map((channel) => {
      const path = "bkrDelivery." + channel;
      return intake().createIndex({ [path + ".state"]: 1, [path + ".nextAt"]: 1 }, { sparse: true });
    })
  );
}

export function startBkrNotifications(config: Config) {
  if (!config.BKR_NOTIFICATIONS_ENABLED || config.NODE_ENV === "test") return () => {};
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await work(config);
    } catch {
      log.warn({ event: "bkr_delivery_worker_unavailable" });
    } finally {
      running = false;
    }
  }, 3000);
  timer.unref();
  return () => clearInterval(timer);
}
