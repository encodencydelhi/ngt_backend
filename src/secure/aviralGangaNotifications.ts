import { bindVariables, copyDelivery, type Delivery, sendConfigured } from "./messageTemplates/delivery.ts";
import { teamAddress } from "./messageTemplates/store.ts";
import { log } from "./log.ts";
import type { ObjectId } from "mongodb";
import { type Config, websiteOrigin } from "./env.ts";
import { aviralGangaInbox } from "./aviralGangaIntake.ts";
import copy from "./aviralGangaMessageCopy.json" with { type: "json" };
import { sendAviralGangaMedia360WhatsApp } from "./aviralGangaMetaTemplates.ts";
import { database } from "./store.ts";
import { mail } from "./mail.ts";
import { renderDelivery, type EmailSection, type EmailSpec, type Field } from "./emailLayout.ts";
import { formatDate } from "./emailTemplates.ts";
import { media360Configured } from "./whatsapp.ts";
import { siteSettings } from "./siteSettings.ts";

const channels = ["visitorEmail", "visitorWhatsApp", "staffEmail", "staffWhatsApp"] as const;
type Channel = (typeof channels)[number];
type Job = { state: "pending" | "sending" | "sent" | "review" | "skipped"; attempts: number; nextAt: Date; sentAt?: Date };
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
  const base = websiteOrigin(config);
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

const str = (value: unknown) => typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
const phone = (value: unknown) => { const digits = str(value).replace(/^\+91/, ""); return digits ? "+91 " + digits : ""; };
const inr = (value: unknown) => { const n = Number(value); return Number.isFinite(n) && n > 0 ? "₹" + n.toLocaleString("en-IN") : ""; };

type AgId = "AG-VOL" | "AG-DRV" | "AG-CSR" | "AG-DON" | "AG-PLG";
interface AgEmailMeta {
  label: string;
  visitorLabel: string;
  visitorEyebrow: string;
  visitorHeadline: string;
  visitorAccent: string;
  teamEyebrow: string;
  teamHeadline: string;
  teamAccent: string;
  visitorFields: (row: Row) => Field[][];
  teamSections: (row: Row) => EmailSection[];
}

const agEmailMeta: Record<AgId, AgEmailMeta> = {
  "AG-VOL": {
    label: "Volunteer registration",
    visitorLabel: "Volunteer",
    visitorEyebrow: "Volunteer interest received",
    visitorHeadline: "Thank you for",
    visitorAccent: "offering your sewa.",
    teamEyebrow: "New volunteer registration",
    teamHeadline: "A new volunteer",
    teamAccent: "wants to serve.",
    visitorFields: (row) => [
      [["Request", "Volunteer registration"], ["Submitted on", formatDate(row.createdAt)]],
      [["City / State", str(row.data.city_state)], ["Volunteer interest", str(row.data.volunteer_interest)]],
      [["Availability", str(row.data.availability)]],
    ],
    teamSections: (row) => [
      { title: "Applicant details", rows: [
        [["Name", row.name], ["Mobile", phone(row.mobile)]],
        [["Email", row.email], ["City / State", str(row.data.city_state)]],
      ] },
      { title: "Volunteer preferences", rows: [
        [["Volunteer interest", str(row.data.volunteer_interest)], ["Availability", str(row.data.availability)]],
        [["WhatsApp updates", row.data.whatsappOptIn === true ? "Yes" : "No"], ["Submitted on", formatDate(row.createdAt)]],
      ], long: [["Relevant skills / message", str(row.data.message)]] },
    ],
  },
  "AG-DRV": {
    label: "Community activity enquiry",
    visitorLabel: "Enquirer",
    visitorEyebrow: "Community activity enquiry received",
    visitorHeadline: "Together for",
    visitorAccent: "a cleaner Ganga.",
    teamEyebrow: "New community activity enquiry",
    teamHeadline: "A community drive",
    teamAccent: "awaits review.",
    visitorFields: (row) => [
      [["Request", "Community activity enquiry"], ["Submitted on", formatDate(row.createdAt)]],
      [["Organisation / group", str(row.data.organisation)], ["Proposed location", str(row.data.city_state)]],
      [["Activity type", str(row.data.activity_type)], ["Preferred date", str(row.data.preferred_date)]],
    ],
    teamSections: (row) => [
      { title: "Contact details", rows: [
        [["Contact person", row.name], ["Organisation / group", str(row.data.organisation)]],
        [["Email", row.email], ["Mobile", phone(row.mobile)]],
        [["Proposed location", str(row.data.city_state)], ["WhatsApp updates", row.data.whatsappOptIn === true ? "Yes" : "No"]],
      ] },
      { title: "Activity details", rows: [
        [["Activity type", str(row.data.activity_type)], ["Preferred date", str(row.data.preferred_date)]],
        [["Estimated participants", str(row.data.estimated_participants)], ["Submitted on", formatDate(row.createdAt)]],
      ], long: [["Activity details", str(row.data.message)]] },
    ],
  },
  "AG-CSR": {
    label: "CSR & partnership enquiry",
    visitorLabel: "Enquirer",
    visitorEyebrow: "CSR & partnership enquiry received",
    visitorHeadline: "Together in",
    visitorAccent: "the spirit of sewa.",
    teamEyebrow: "New CSR & partnership enquiry",
    teamHeadline: "A new partnership",
    teamAccent: "for Aviral Ganga.",
    visitorFields: (row) => [
      [["Request", "CSR & partnership enquiry"], ["Submitted on", formatDate(row.createdAt)]],
      [["Organisation", str(row.data.organisation)], ["Designation", str(row.data.designation)]],
      [["Partnership interest", str(row.data.partnership_interest)], ["City / State", str(row.data.city_state)]],
    ],
    teamSections: (row) => [
      { title: "Organisation & contact", rows: [
        [["Contact person", row.name], ["Designation", str(row.data.designation)]],
        [["Organisation", str(row.data.organisation)], ["City / State", str(row.data.city_state)]],
        [["Work email", row.email], ["Mobile", phone(row.mobile)]],
      ] },
      { title: "Proposal details", rows: [
        [["Partnership interest", str(row.data.partnership_interest)], ["Indicative budget", str(row.data.indicative_budget)]],
        [["WhatsApp updates", row.data.whatsappOptIn === true ? "Yes" : "No"], ["Submitted on", formatDate(row.createdAt)]],
      ], long: [["Proposed scope / message", str(row.data.message)]] },
    ],
  },
  "AG-DON": {
    label: "Donation interest",
    visitorLabel: "Donor",
    visitorEyebrow: "Donation interest received",
    visitorHeadline: "Your support",
    visitorAccent: "strengthens our sewa.",
    teamEyebrow: "New donation interest",
    teamHeadline: "A new donation",
    teamAccent: "interest received.",
    visitorFields: (row) => [
      [["Request", "Donation interest"], ["Submitted on", formatDate(row.createdAt)]],
      [["Indicative amount", inr(row.data.indicative_amount)], ["City / State", str(row.data.city_state)]],
    ],
    teamSections: (row) => [
      { title: "Donor details", rows: [
        [["Name", row.name], ["Mobile", phone(row.mobile)]],
        [["Email", row.email], ["City / State", str(row.data.city_state)]],
      ] },
      { title: "Contribution interest", rows: [
        [["Indicative amount", inr(row.data.indicative_amount)], ["WhatsApp updates", row.data.whatsappOptIn === true ? "Yes" : "No"]],
        [["Submitted on", formatDate(row.createdAt)]],
      ], long: [["Message or designation preference", str(row.data.message)]] },
    ],
  },
  "AG-PLG": {
    label: "Ganga pledge",
    visitorLabel: "Pledger",
    visitorEyebrow: "Ganga pledge recorded",
    visitorHeadline: "Thank you for",
    visitorAccent: "taking the pledge.",
    teamEyebrow: "New Ganga pledge",
    teamHeadline: "A new pledge",
    teamAccent: "for Maa Ganga.",
    visitorFields: (row) => [
      [["Request", "Ganga pledge"], ["Submitted on", formatDate(row.createdAt)]],
      [["City / State", str(row.data.city_state)]],
    ],
    teamSections: (row) => [
      { title: "Pledge details", rows: [
        [["Name", row.name], ["City / State", str(row.data.city_state)]],
        [["Email", row.email], ["Submitted on", formatDate(row.createdAt)]],
      ] },
    ],
  },
};

export function buildAgMessage(row: Row, channel: Channel, config: Config, delivery?: Delivery) {
  const id = String(row.data.messageId);
  if (!/^AG-(VOL|DRV|CSR|DON|PLG)$/.test(id) || !Object.hasOwn(copy, id)) return null;
  if (id === "AG-PLG" && channel === "visitorWhatsApp") return null;
  const agId = id as AgId;
  const template = copy[agId];
  const values: Record<string, unknown> = {
    full_name: row.name,
    reference: row.reference,
    official_url: officialUrl(config, String(row.data.officialPath || "/activities/missions/aviral-ganga")),
    record_url: channel.startsWith("staff") ? staffRecordUrl(config, row._id) : "",
  };
  bindVariables(delivery,values,template[channel] ?? "", channel === "staffEmail" ? template.staffEmailSubject : channel === "visitorEmail" ? template.visitorEmailSubject : "");
  const source = template[channel];
  if (!source) return null;
  const subject = channel === "staffEmail" ? template.staffEmailSubject : channel === "visitorEmail" ? template.visitorEmailSubject : "";
  const tokens = [...(subject + "\n" + source).matchAll(/\{\{([a-z_]+)\}\}/g)];
  if (tokens.some(([, key]) => !String(values[key] ?? "").trim() || /\{\{|\}\}/.test(String(values[key])))) return null;
  const fill = (value: string) => value.replace(/\{\{([a-z_]+)\}\}/g, (_, key: string) => String(values[key]));
  const filledSubject = fill(subject).replace(/[\r\n]/g, " ");
  const rawText = fill(source);

  if (channel !== "visitorEmail" && channel !== "staffEmail") {
    return { subject: filledSubject, text: rawText, html: undefined, officialUrl: String(values.official_url), recordUrl: String(values.record_url) };
  }

  const meta = agEmailMeta[agId];
  const blocks = rawText.trim().split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
  const officialHref = String(values.official_url || "");
  const recordHref = String(values.record_url || "");

  const spec: EmailSpec = channel === "visitorEmail"
    ? {
        title: filledSubject,
        preheader: blocks[1] ?? meta.visitorEyebrow,
        department: "Aviral Ganga",
        eyebrow: meta.visitorEyebrow,
        headline: meta.visitorHeadline,
        headlineAccent: meta.visitorAccent,
        greeting: blocks[0] ?? `Dear ${row.name},`,
        intro: blocks[1] ? [blocks[1]] : [],
        reference: { label: "Reference number", value: row.reference, note: "Keep for your records", fields: meta.visitorFields(row) },
        ...(blocks[3] ? { next: { title: "What happens next", text: blocks[3] } } : {}),
        ...(officialHref ? { buttons: [{ label: "Visit Aviral Ganga", href: officialHref }] } : {}),
        signoff: "Aviral Ganga Team",
      }
    : {
        title: filledSubject,
        preheader: `${meta.label} · ${row.name} · ${row.reference}`,
        department: "Aviral Ganga",
        eyebrow: meta.teamEyebrow,
        headline: meta.teamHeadline,
        headlineAccent: meta.teamAccent,
        greeting: blocks[0] ?? "Dear Aviral Ganga Team,",
        intro: blocks[1] ? [blocks[1]] : [],
        reference: { label: "Reference number", value: row.reference, note: formatDate(row.createdAt) },
        sections: meta.teamSections(row),
        buttons: [
          ...(row.email
            ? [{ label: "Reply to " + meta.visitorLabel, href: "mailto:" + row.email + "?subject=" + encodeURIComponent("Re: " + meta.label + " | " + row.reference) }]
            : row.mobile ? [{ label: "Call " + phone(row.mobile), href: "tel:" + row.mobile }] : []),
          ...(recordHref ? [{ label: "Open in Admin", href: recordHref, tone: "outline" as const }] : []),
        ],
        note: blocks[3] ?? "Please update the record after appropriate follow-up.",
        signoff: "Aviral Ganga Team",
      };

  const rendered = renderDelivery(spec,delivery);
  return { subject: filledSubject, text: rendered.text, html: rendered.html, officialUrl: officialHref, recordUrl: recordHref };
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

    const delivery = await copyDelivery("ag", row.data.messageId, channel, row.name, row.reference, channel !== "visitorWhatsApp" || row.data.whatsappOptIn === true);
    if (delivery.override?.enabled === false) {
      await intake().updateOne({ _id:row._id, [path+".state"]:"sending" }, { $set:{[path+".state"]:"skipped"} });
      return;
    }
    const original = buildAgMessage(row, channel, config, delivery);
    const message = original && delivery.email && delivery.override?.values ? { ...original,...delivery.email } : original;
    let state: Job["state"] = "review";
    try {
      if (message) {
        if (channel === "visitorEmail" || channel === "staffEmail") {
          await mail(config, channel === "visitorEmail" ? row.email : teamAddress(delivery.override,staffEmail(config)!), message.subject, message.text, { html: message.html, replyTo: "info@namogange.org" });
          state = "sent";
        } else {
          const recipient = channel === "visitorWhatsApp" ? row.mobile : staffWhatsApp(config);
          if (recipient) {
            if (media360Configured(config) && delivery.override?.campaignName===undefined) {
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
            } else if (await sendConfigured(config, recipient, message.text, delivery, "ag:" + channel, delivery.key+":"+row._id.toHexString())) {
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

export async function dispatchAviralGangaNotifications(config: Config) {
  if (!config.AG_NOTIFICATIONS_ENABLED || config.NODE_ENV === "test") return;
  try { await work(config); } catch { log.warn({ event: "ag_delivery_worker_unavailable" }); }
}

export function startAviralGangaNotifications(config: Config) {
  if (!config.AG_NOTIFICATIONS_ENABLED || config.NODE_ENV === "test") return () => {};
  const run = () => dispatchAviralGangaNotifications(config);
  const timer = setInterval(run, 30_000);
  timer.unref();
  void run();
  return () => clearInterval(timer);
}
