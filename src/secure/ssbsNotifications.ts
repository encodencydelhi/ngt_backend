import { bindVariables, copyDelivery, type Delivery, sendConfigured } from "./messageTemplates/delivery.ts";
import { log } from "./log.ts";
import type { ObjectId } from "mongodb";
import type { Config } from "./env.ts";
import { ssbsDefinitions, ssbsForms, ssbsInbox, type SsbsForm } from "./ssbsIntake.ts";
import copy from "./ssbsMessageCopy.json" with { type: "json" };
import { database } from "./store.ts";
import { mail } from "./mail.ts";
import { renderEventEmailHtml } from "./emailLayout.ts";
import type { TemplateOverride } from "./messageTemplates/types.ts";
import { siteSettings } from "./siteSettings.ts";
import { intakeEmail } from "./formRules.ts";

/**
 * Swachh & Swasth Bharat Sankalp acknowledgements and team alerts (approved "WhatsApp & Email Templates", SSBS-01 to
 * SSBS-20). Sent only after the request is accepted and saved, by this worker, so a slow or failing channel never delays or
 * fails the submission. Each channel keeps its own state on the record: pending → sending → sent, or review after a failure
 * (skipped when staff switch the template off). A job is claimed atomically, so one event sends at most one message per
 * recipient: the retry-safe dispatch the handoff asks for.
 *
 * Visitor email needs an address (optional on the Green Sankalp form); visitor WhatsApp needs the separate opt-in, which
 * only forms with a mobile number offer, so the Green Sankalp never sends one. Team alerts need a configured recipient.
 */
const channels = ["visitorEmail", "visitorWhatsApp", "staffEmail", "staffWhatsApp"] as const;
type Channel = (typeof channels)[number];
type Job = { state: "pending" | "sending" | "sent" | "review" | "skipped"; attempts: number; nextAt: Date; sentAt?: Date };
export type SsbsDelivery = Partial<Record<Channel, Job>>;
type Settings = { visitorEmail: boolean; visitorWhatsApp: boolean; teamEmail: boolean; teamWhatsApp: boolean };
type Row = {
  _id: ObjectId;
  reference: string;
  name: string;
  email: string;
  mobile?: string;
  createdAt: Date;
  data: Record<string, unknown>;
  ssbsDelivery: SsbsDelivery;
  deletedAt: Date | null;
};
type Template = {
  visitorEmailSubject: string; visitorEmail: string; staffEmailSubject: string; staffEmail: string; staffWhatsApp: string;
  visitorWhatsApp?: string; visitorEmailId: string; staffEmailId: string; staffWhatsAppId: string; visitorWhatsAppId?: string;
};
const templates = copy as unknown as Record<SsbsForm, Template>;
const intake = () => database().collection<Row>("ngt_public_intake");

const staffEmail = (config: Config) => config.SSBS_STAFF_EMAIL || config.FORM_NOTIFY_EMAIL;
const staffWhatsApp = (config: Config) => config.SSBS_STAFF_WHATSAPP;

/** Message variables taken from the request (form field keys of the handoff). Mobile and email never go in a message. */
const requestFields = ["interest", "availability", "city", "organisation", "type", "role", "commitment"] as const;
/** Without these a message makes no sense, so it is not sent; any other blank variable drops its line instead */
const CORE = new Set(["reference", "name"]);

function enabled(config: Config, settings: Settings) {
  const mailReady = Boolean(config.SMTP_HOST && config.SMTP_FROM);
  return {
    visitorEmail: settings.visitorEmail && mailReady,
    visitorWhatsApp: settings.visitorWhatsApp && Boolean((config.OPUS_API_KEY || config.MEDIA360_API_KEY)),
    staffEmail: settings.teamEmail && mailReady && Boolean(staffEmail(config)),
    staffWhatsApp: settings.teamWhatsApp && Boolean((config.OPUS_API_KEY || config.MEDIA360_API_KEY)) && Boolean(staffWhatsApp(config)),
  };
}

/** Access-controlled admin link for authorised staff only (HTTPS in production): the template's {{staff_link}} */
function recordUrl(config: Config, id: ObjectId) {
  const originOk = config.NODE_ENV !== "production" || config.ADMIN_ORIGIN.startsWith("https://");
  return originOk && config.ADMIN_ORIGIN ? config.ADMIN_ORIGIN.replace(/\/$/, "") + ssbsInbox + "?open=" + id.toHexString() : "";
}

/** Which channels this request is queued on, decided once when it is saved. */
export function initialSsbsDelivery(config: Config, settings: Settings, submission: { email: string; mobile: string; data: Record<string, unknown> }, now: Date): SsbsDelivery {
  if (!config.SSBS_NOTIFICATIONS_ENABLED || config.NODE_ENV === "test") return {};
  const available = enabled(config, settings);
  return Object.fromEntries(
    channels
      .filter(
        channel =>
          available[channel] &&
          (channel !== "visitorEmail" || (Boolean(submission.email) && submission.data.consent === true)) &&
          (channel !== "visitorWhatsApp" || (Boolean(submission.mobile) && submission.data.whatsappOptIn === true)),
      )
      .map(channel => [channel, { state: "pending", attempts: 0, nextAt: now }]),
  );
}

/** Admin → Message Templates key for the email templates of one form (listed there from ssbsMessageCopy.json) */
export function ssbsEmailTemplateKey(form: SsbsForm, channel: "visitorEmail" | "staffEmail") {
  return `copy.ssbs.${form}.${channel === "visitorEmail" ? "visitor" : "staff"}.email`;
}

const clean = (value: unknown) => (typeof value === "string" || typeof value === "number" ? String(value).replace(/\s+/g, " ").replace(/[{}]/g, "").trim() : "");

/**
 * Fills a template line by line. A line whose variable is blank is left out ("Optional values must be omitted when blank,
 * not displayed as empty tokens"); a blank reference or name means the message is not sent at all (null).
 */
export function fillSsbsTemplate(template: string, values: Record<string, string>) {
  const lines: string[] = [];
  for (const line of template.split("\n")) {
    const keys = [...line.matchAll(/\{\{([a-z_]+)\}\}/g)].map(match => match[1]);
    const blank = keys.filter(key => !values[key]);
    if (blank.some(key => CORE.has(key))) return null;
    if (blank.length) continue;
    lines.push(line.replace(/\{\{([a-z_]+)\}\}/g, (_, key: string) => values[key]));
  }
  return lines.join("\n");
}

/** The email as paragraphs for the shared HTML layout. The reference has its own box and the record link is the button. */
function emailBody(text: string, staff: boolean) {
  const lines = text.split("\n").map(line => line.trim()).filter(Boolean);
  const end = lines.findIndex(line => /^warm regards,?$/i.test(line));
  const body = (end === -1 ? lines : lines.slice(0, end))
    .filter(line => !/^reference:/i.test(line) && !/^review and update the secure record:/i.test(line) && !/^namo gange trust$/i.test(line));
  const contact = end === -1 ? [] : lines.slice(end + 1).filter(line => !/^namo gange trust$/i.test(line));
  return [...body, ...contact, staff ? "NGT Website Notifications" : "Swachh & Swasth Bharat Sankalp Team"].join("\n\n");
}

export function buildSsbsMessage(row: Pick<Row, "_id" | "name" | "reference" | "data">, channel: Channel, config: Config, override?: TemplateOverride | null, delivery?: Delivery) {
  const form = String(row.data.form) as SsbsForm;
  if (!ssbsForms.includes(form)) return null;
  const template = templates[form];
  const staff = channel.startsWith("staff");
  const amount = Number(row.data.amount);
  const isEmail = channel === "visitorEmail" || channel === "staffEmail";
  // Donation Interest above the PAN limit: emails show only the masked PAN, WhatsApp only that it was received.
  // The full PAN never leaves the encrypted field; staff reveal it in the secure record (audited).
  const panMask = typeof row.data.panMask === "string" && /^[A-Z]{5}\*{4}[A-Z]$/.test(row.data.panMask) ? row.data.panMask : "";
  const values: Record<string, string> = {
    name: clean(row.name),
    reference: clean(row.reference),
    staff_link: staff ? recordUrl(config, row._id) : "",
    amount: Number.isInteger(amount) && amount > 0 ? amount.toLocaleString("en-IN") : "",
    pan: isEmail ? panMask : "",
    pan_status: panMask ? "Received" : "",
    ...Object.fromEntries(requestFields.map(key => [key, clean(row.data[key])])),
  };
  bindVariables(delivery,values,template[channel] ?? "", channel === "staffEmail" ? template.staffEmailSubject : channel === "visitorEmail" ? template.visitorEmailSubject : "");
  const edited = isEmail ? override?.values : undefined;
  const body = edited?.intro?.trim() || template[channel];
  if (!body) return null;
  const subjectTemplate = channel === "visitorEmail" ? template.visitorEmailSubject : channel === "staffEmail" ? template.staffEmailSubject : "";
  const subject = isEmail ? fillSsbsTemplate(edited?.subject?.trim() || subjectTemplate, values) : "";
  const text = fillSsbsTemplate(body, values);
  if (text === null || subject === null || !text.trim()) return null;
  const filledSubject = subject.replace(/[\r\n]/g, " ");
  const id = template[(channel + "Id") as `${Channel}Id`] ?? channel;
  if (!isEmail) return { id, subject: "", text, html: undefined };
  const fill = (value: string) => fillSsbsTemplate(value, values) ?? "";
  const html = renderEventEmailHtml({
    subject: filledSubject,
    department: "Swachh & Swasth Bharat Sankalp",
    eyebrow: staff ? "Internal · " + ssbsDefinitions[form].queue : "Nature & Environment · Namo Gange Trust",
    headline: edited?.heading?.trim() ? fill(edited.heading.trim()) : filledSubject.split(" | ")[0] || "Swachh & Swasth Bharat Sankalp",
    headlineAccent: edited?.headlineAccent !== undefined ? fill(edited.headlineAccent) : staff ? row.reference : "Swachh & Swasth Bharat Sankalp",
    reference: row.reference,
    bodyText: emailBody(text, staff),
    note: edited?.outro?.trim() ? fill(edited.outro.trim()) : undefined,
    heroImageUrl: edited?.heroImage?.trim() || undefined,
    actionUrl: staff ? values.staff_link || undefined : undefined,
    actionLabel: staff ? "Open secure record" : undefined,
  }, delivery);
  return { id, subject: filledSubject, text, html };
}

/** Team recipients: the addresses saved on the team template in Admin → Message Templates, else the configured mailbox */
function teamRecipients(config: Config, override: TemplateOverride | null) {
  const listed = (override?.values?.notifyEmails ?? "").split(/[,;\s]+/).map(value => value.trim().toLowerCase()).filter(value => value && intakeEmail(value));
  return listed.length ? listed : staffEmail(config) ? [staffEmail(config)!] : [];
}

const lease = 5 * 60_000;

async function work(config: Config) {
  const available = enabled(config, (await siteSettings(config)).notifications);
  await Promise.all(
    channels.map(async channel => {
      const path = "ssbsDelivery." + channel;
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

      const delivery = await copyDelivery("ssbs", row.data.form, channel, row.name, row.reference, channel !== "visitorWhatsApp" || row.data.whatsappOptIn === true);
      if (delivery.override?.enabled === false) {
        await intake().updateOne({ _id:row._id, [path+".state"]:"sending" }, { $set:{[path+".state"]:"skipped"} });
        return;
      }
      const original = buildSsbsMessage(row, channel, config, null, delivery);
      const message = original && delivery.email && delivery.override?.values ? { ...original,...delivery.email } : original;
      const isEmail = channel === "visitorEmail" || channel === "staffEmail";
      let state: Job["state"] = "review";
      {
        try {
          if (message) {
            if (isEmail) {
              const to = channel === "visitorEmail" ? [row.email] : teamRecipients(config, delivery.override);
              if (to.length) {
                await mail(config, to, message.subject, message.text, { html: message.html, replyTo: "info@namogange.org" });
                state = "sent";
              }
            } else {
              const recipient = channel === "visitorWhatsApp" ? row.mobile : staffWhatsApp(config);
              if (recipient && (await sendConfigured(config, recipient, message.text, delivery, "ssbs:" + message.id, delivery.key+":"+row._id.toHexString()))) state = "sent";
              else if (row.ssbsDelivery[channel]!.attempts < 3) state = "pending";
            }
          }
        } catch (error) {
          // Temporary mail rejections are retried (at most three attempts); anything else waits for staff review
          const code = error && typeof error === "object" && "responseCode" in error ? Number(error.responseCode) : 0;
          if ((code === 0 || (code >= 400 && code < 500)) && row.ssbsDelivery[channel]!.attempts < 3) state = "pending";
        }
      }
      if (state === "review") log.warn({ event: "ssbs_delivery_review", channel, formId: row._id });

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

export async function ssbsDeliveryIndexes() {
  await Promise.all(
    channels.map(channel => {
      const path = "ssbsDelivery." + channel;
      return intake().createIndex({ [path + ".state"]: 1, [path + ".nextAt"]: 1 }, { sparse: true });
    }),
  );
}

export function startSsbsNotifications(config: Config) {
  if (!config.SSBS_NOTIFICATIONS_ENABLED || config.NODE_ENV === "test") return () => {};
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await work(config);
    } catch {
      log.warn({ event: "ssbs_delivery_worker_unavailable" });
    } finally {
      running = false;
    }
  }, 3000);
  timer.unref();
  return () => clearInterval(timer);
}
