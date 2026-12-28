import { bindVariables, copyDelivery, type Delivery, sendConfigured } from "./messageTemplates/delivery.ts";
import { teamAddress } from "./messageTemplates/store.ts";
import { log } from "./log.ts";
import type { ObjectId } from "mongodb";
import type { Config } from "./env.ts";
import { type BoeEvent, boeOriginalEvent } from "./boeEvent.ts";
import { boeInbox, boeMap, boePath } from "./boeIntake.ts";
import copy from "./boeMessageCopy.json" with { type: "json" };
import { database } from "./store.ts";
import { mail } from "./mail.ts";
import { renderEventEmailHtml } from "./emailLayout.ts";
import { siteSettings } from "./siteSettings.ts";
import { teamInbox, teamNumbers, toTeamNumbers } from "./teamInbox.ts";

const channels = ["visitorEmail", "visitorWhatsApp", "staffEmail", "staffWhatsApp"] as const;
type Channel = typeof channels[number];
type Job = { state: "pending" | "sending" | "sent" | "review" | "skipped"; attempts: number; nextAt: Date; sentAt?: Date };
export type BoeDelivery = Partial<Record<Channel, Job>>;
type Settings = { visitorEmail: boolean; visitorWhatsApp: boolean; teamEmail: boolean; teamWhatsApp: boolean };
type Row = {
  _id: ObjectId; reference: string; name: string; email: string; mobile?: string; createdAt: Date;
  data: Record<string, unknown>; boeDelivery: BoeDelivery; deletedAt: Date | null;
};
const intake = () => database().collection<Row>("ngt_public_intake");

function enabled(config: Config, settings: Settings) {
  return {
    visitorEmail: settings.visitorEmail && Boolean(config.SMTP_HOST && config.SMTP_FROM),
    visitorWhatsApp: settings.visitorWhatsApp && Boolean((config.OPUS_API_KEY || config.MEDIA360_API_KEY)),
    staffEmail: settings.teamEmail && Boolean(config.SMTP_HOST && config.SMTP_FROM && teamInbox(config, "BOE_STAFF_EMAIL")),
    staffWhatsApp: settings.teamWhatsApp && Boolean((config.OPUS_API_KEY || config.MEDIA360_API_KEY) && teamNumbers(config, "BOE_STAFF_EMAIL").length),
  };
}

export function initialBoeDelivery(
  config: Config, settings: Settings, submission: { email: string; mobile: string; data: Record<string, unknown> }, now: Date,
): BoeDelivery {
  if (!config.BOE_NOTIFICATIONS_ENABLED || config.NODE_ENV === "test") return {};
  const available = enabled(config, settings);
  return Object.fromEntries(channels.filter(channel => available[channel] &&
    (channel !== "visitorEmail" || Boolean(submission.email)) &&
    (channel !== "visitorWhatsApp" || submission.data.whatsappOptIn === true))
    .map(channel => [channel, { state: "pending", attempts: 0, nextAt: now }]));
}

/** Links in production must be HTTPS; a local setup (http://localhost) also gets its links, or the message would never be sent */
const usable = (config: Config, origin: string | undefined) => origin && (config.NODE_ENV !== "production" || origin.startsWith("https://")) ? origin : undefined;

/** The expo details saved with the submission; older submissions have none and keep the original ones. */
function eventOf(data: Row["data"]): BoeEvent {
  const pick = (key: string, original: string) => typeof data[key] === "string" && data[key] ? data[key] : original;
  return { dates: pick("expoDates", boeOriginalEvent.dates), venue: pick("expoVenue", boeOriginalEvent.venue),
    phone: pick("expoPhone", boeOriginalEvent.phone), email: pick("expoEmail", boeOriginalEvent.email) };
}

/** The built-in wording names the original date, venue and contacts: use the ones staff have saved since. */
const withEvent = (text: string, event: BoeEvent) => (Object.keys(boeOriginalEvent) as (keyof BoeEvent)[])
  .reduce((copy, key) => copy.replaceAll(boeOriginalEvent[key], () => event[key].replace(/[{}]/g, "")), text);

export function buildBoeMessage(row: Row, channel: Channel, config: Config, delivery?: Delivery) {
  const id = String(row.data.messageId);
  if (!/^BOE-0[1-9]$/.test(id) || !Object.hasOwn(copy, id)) return null;
  const template = copy[id as keyof typeof copy];
  const event = eventOf(row.data);
  const website = usable(config, config.WEBSITE_URL), admin = usable(config, config.ADMIN_ORIGIN);
  const values: Record<string, unknown> = {
    ...row.data,
    name: row.name, reference: row.reference, visitor_id: row.reference,
    organisation: row.data.organisation,
    institution: row.data.institution_group,
    visitor_count: row.data.number_of_visitors,
    visit_date: row.data.visit_date || row.data.preferred_visit_date,
    submitted_at: row.createdAt.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }),
    registration_url: website ? website + boePath + "?register=1" : "",
    map_url: event.venue === boeOriginalEvent.venue ? boeMap : "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(event.venue),
    crm_url: channel.startsWith("staff") && admin ? admin + boeInbox + "?open=" + row._id.toHexString() : "",
  };
  bindVariables(delivery,values,template[channel] ?? "", channel === "staffEmail" ? template.staffEmailSubject : channel === "visitorEmail" ? template.visitorEmailSubject : "");
  const source = withEvent(template[channel], event);
  const subject = channel === "staffEmail" ? template.staffEmailSubject : channel === "visitorEmail" ? template.visitorEmailSubject : "";
  const tokens = [...(subject + "\n" + source).matchAll(/\{\{([a-z_]+)\}\}/g)];
  if (tokens.some(([, key]) => !String(values[key] ?? "").trim() || /\{\{|\}\}/.test(String(values[key])))) return null;
  const fill = (value: string) => value.replace(/\{\{([a-z_]+)\}\}/g, (_, key: string) => String(values[key]));
  const filledSubject = fill(subject).replace(/[\r\n]/g, " ");
  const text = fill(source);
  const isEmail = channel === "visitorEmail" || channel === "staffEmail";
  const html = isEmail
    ? renderEventEmailHtml({
        subject: filledSubject,
        department: "Bharat Organic Expo 2027",
        eyebrow: channel === "staffEmail" ? "Internal · BOE Operations" : "Bharat Organic Expo 2027",
        headline: template.topic,
        headlineAccent: channel === "staffEmail" ? row.reference : "Bharat Organic Expo 2027",
        reference: row.reference,
        bodyText: text,
        actionUrl: channel === "staffEmail" ? String(values.crm_url || "") : undefined,
      }, delivery)
    : undefined;
  return { subject: filledSubject, text, html };
}

const lease = 5 * 60_000;

async function work(config: Config) {
  const available = enabled(config, (await siteSettings(config)).notifications);
  await Promise.all(channels.map(async channel => {
    const path = "boeDelivery." + channel;
    const now = new Date();
    // A crash after the provider accepted the message leaves its delivery uncertain.
    await intake().updateMany({ [path + ".state"]: "sending", [path + ".nextAt"]: { $lte: now } }, { $set: { [path + ".state"]: "review" } });
    if (!available[channel]) return;
    const row = await intake().findOneAndUpdate({ deletedAt: null, [path + ".state"]: "pending", [path + ".nextAt"]: { $lte: now } },
      { $set: { [path + ".state"]: "sending", [path + ".nextAt"]: new Date(now.getTime() + lease) }, $inc: { [path + ".attempts"]: 1 } },
      { sort: { createdAt: 1 }, returnDocument: "after" });
    if (!row) return;

    const delivery = await copyDelivery("boe", row.data.messageId, channel, row.name, row.reference, channel !== "visitorWhatsApp" || row.data.whatsappOptIn === true);
    if (delivery.override?.enabled === false) {
      await intake().updateOne({ _id:row._id, [path+".state"]:"sending" }, { $set:{[path+".state"]:"skipped"} });
      return;
    }
    const original = buildBoeMessage(row, channel, config, delivery);
    const message = original && delivery.email && delivery.override?.values ? { ...original,...delivery.email } : original;
    let state: Job["state"] = "review";
    try {
      if (message) {
        if (channel === "visitorEmail" || channel === "staffEmail") {
          await mail(config, channel === "visitorEmail" ? row.email : teamAddress(delivery.override,teamInbox(config, "BOE_STAFF_EMAIL")!), message.subject, message.text,
            { html: message.html, replyTo: eventOf(row.data).email });
          state = "sent";
        } else {
          const send = (to: string, index = 0) => sendConfigured(config, to, message.text, delivery, "boe:" + channel, delivery.key+":"+row._id.toHexString()+(index ? ":"+index : ""));
          if (channel === "staffWhatsApp" ? await toTeamNumbers(config, "BOE_STAFF_EMAIL", send) : row.mobile && await send(row.mobile)) state = "sent";
        }
      }
    } catch (error) {
      // An explicit SMTP 4xx response means the message was rejected and can be retried.
      const code = error && typeof error === "object" && "responseCode" in error ? Number(error.responseCode) : 0;
      if (code >= 400 && code < 500 && row.boeDelivery[channel]!.attempts < 3) state = "pending";
    }

    await intake().updateOne({ _id: row._id, [path + ".state"]: "sending" }, {
      $set: { [path + ".state"]: state, ...(state === "sent" && { [path + ".sentAt"]: new Date() }),
        ...(state === "pending" && { [path + ".nextAt"]: new Date(Date.now() + lease) }) },
    });
  }));
}

export function startBoeNotifications(config: Config) {
  if (!config.BOE_NOTIFICATIONS_ENABLED || config.NODE_ENV === "test") return () => {};
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try { await work(config); }
    catch { log.warn({ event: "boe_delivery_worker_unavailable" }); }
    finally { running = false; }
  }, 3000);
  timer.unref();
  return () => clearInterval(timer);
}
