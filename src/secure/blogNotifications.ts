import { ObjectId } from "mongodb";
import copy from "./blogMessageCopy.json" with { type: "json" };
import { randomToken, sha256 } from "./crypto.ts";
import type { Config } from "./env.ts";
import { log } from "./log.ts";
import { sendLetter } from "./mail.ts";
import { sendManaged } from "./messageTemplates/delivery.ts";
import { fill } from "./messageTemplates/render.ts";
import { deliveryOverride, teamAddress } from "./messageTemplates/store.ts";
import { siteSettings } from "./siteSettings.ts";
import { teamNumbers, toTeamNumbers } from "./teamInbox.ts";
import { whatsappConfigured } from "./whatsapp.ts";
import { database } from "./store.ts";

/**
 * Blog emails (NGT_Blog_Page_WhatsApp_and_Email_Templates_EN.docx, every one listed at /message-templates under "Blog"):
 * the four intakes (comment, newsletter, contributor, article) send a visitor acknowledgement and an editorial alert, and
 * staff decisions send the lifecycle messages (clarification, contributor verified, revision, decision, comment status,
 * newsletter confirmed). The forms collect no phone number, so WhatsApp goes to the team only.
 *
 * A message is queued in blog_message_outbox only after its record is saved, and a worker sends it, so a slow or failing
 * mail server never delays or fails the submission or the staff action. Each queued message has a unique dedupe key, so a
 * retried request or a repeated click sends at most one email. A job is claimed atomically: pending → sending → sent, or
 * review after repeated failure (or a missing variable: an incomplete email is never sent).
 */
export type BlogCode = keyof typeof copy;
export type BlogTarget = "comment" | "contributor" | "submission" | "newsletter";
export type BlogChannel = "visitorEmail" | "staffEmail" | "staffWhatsApp";
type JobState = "pending" | "sending" | "sent" | "review" | "skipped";
type Outbox = {
  _id: ObjectId; dedupeKey: string; target: BlogTarget; recordId: ObjectId; code: BlogCode; channel: BlogChannel;
  values: { status?: string; reason?: string }; state: JobState; attempts: number; nextAt: Date; createdAt: Date; sentAt?: Date;
};
type Entry = { visitorEmailSubject?: string; visitorEmail?: string; staffEmailSubject?: string; staffEmail?: string; staffWhatsApp?: string };
type Row = { _id: ObjectId; [key: string]: unknown };

export const blogCollections: Record<BlogTarget, string> = {
  comment: "blog_comments", contributor: "blog_contributors", submission: "blog_submissions", newsletter: "blog_newsletter_subscribers",
};
/** The admin tab that opens each record (/blogs?tab=…&open=<id>) */
export const blogAdminTabs: Record<BlogTarget, string> = {
  comment: "comments", contributor: "contributors", submission: "submissions", newsletter: "newsletter",
};
export const blogSupportEmail = "info@namogange.org";
const outbox = () => database().collection<Outbox>("blog_message_outbox");
const records = (target: BlogTarget) => database().collection<Row>(blogCollections[target]);
const entry = (code: BlogCode) => copy[code] as Entry;
const lease = 5 * 60_000;
const day = 24 * 60 * 60_000;
export const newsletterConfirmDays = 7;

const staffEmail = (config: Config) => config.BLOG_STAFF_EMAIL || config.FORM_NOTIFY_EMAIL;
const str = (value: unknown) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "");

export async function blogNotificationIndexes() {
  await Promise.all([
    outbox().createIndex({ dedupeKey: 1 }, { unique: true }),
    outbox().createIndex({ state: 1, nextAt: 1 }),
    outbox().createIndex({ target: 1, recordId: 1, createdAt: -1 }),
  ]);
}

/**
 * Queues messages for a saved record. Never throws: a failure is logged and the caller's result stands.
 * `key` makes the queue idempotent (e.g. the record id for an intake, or the status change for a lifecycle message).
 */
export async function queueBlogMessages(config: Config, target: BlogTarget, recordId: ObjectId, code: BlogCode,
  channels: readonly BlogChannel[], key: string, values: Outbox["values"] = {}) {
  if (!config.BLOG_NOTIFICATIONS_ENABLED) return;
  const tpl = entry(code);
  const now = new Date();
  const wanted: readonly BlogChannel[] = channels.includes("staffEmail") ? [...channels, "staffWhatsApp"] : channels;
  const jobs = wanted.filter(channel => tpl[channel]).map((channel): Outbox => ({
    _id: new ObjectId(), dedupeKey: [target, recordId.toHexString(), code, channel, key].join(":"), target, recordId, code, channel,
    values, state: "pending", attempts: 0, nextAt: now, createdAt: now,
  }));
  for (const job of jobs) {
    try { await outbox().insertOne(job); }
    catch (error) {
      if (!(error && typeof error === "object" && "code" in error && error.code === 11000)) {
        log.warn({ event: "blog_message_not_queued", target, recordId, code });
      }
    }
  }
}

/** Delivery state of every message queued for one record, for the admin record view */
export async function blogDeliveryStates(target: BlogTarget, recordIds: ObjectId[]) {
  if (!recordIds.length) return new Map<string, { code: string; channel: BlogChannel; state: JobState; at: Date }[]>();
  const rows = await outbox().find({ target, recordId: { $in: recordIds } }, { projection: { recordId: 1, code: 1, channel: 1, state: 1, createdAt: 1, sentAt: 1 } })
    .sort({ createdAt: 1 }).limit(recordIds.length * 20).toArray();
  const map = new Map<string, { code: string; channel: BlogChannel; state: JobState; at: Date }[]>();
  for (const row of rows) {
    const id = row.recordId.toHexString();
    map.set(id, [...(map.get(id) ?? []), { code: row.code, channel: row.channel, state: row.state, at: row.sentAt ?? row.createdAt }]);
  }
  return map;
}

/** Date and time with the time zone, as {{received_at}} asks */
export const receivedAt = (at: Date) => at.toLocaleString("en-IN", {
  day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata",
}) + " IST";

function origin(value: string, config: Config) {
  const clean = value.replace(/\/$/, "");
  return clean && (config.NODE_ENV !== "production" || clean.startsWith("https://")) ? clean : "";
}

/** Access-controlled admin link for authorised staff only */
export function blogRecordUrl(config: Config, target: BlogTarget, id: ObjectId) {
  const base = origin(config.ADMIN_ORIGIN, config);
  return base ? base + "/blogs?tab=" + blogAdminTabs[target] + "&open=" + id.toHexString() : "";
}

/**
 * The visitor link for a message. Newsletter links carry a fresh single-use token in the URL fragment, so it never reaches
 * a server log or a Referer header; only its hash is stored, on the subscriber, when the email is built.
 */
async function actionUrl(config: Config, job: Outbox, row: Row): Promise<string> {
  const site = origin(config.WEBSITE_URL ?? "", config);
  if (!site) return "";
  if (job.code === "newsletter" || job.code === "newsletter-confirmed") {
    const confirm = job.code === "newsletter";
    const token = randomToken();
    const set = confirm
      ? { confirmTokenHash: sha256(token), confirmExpiresAt: new Date(Date.now() + newsletterConfirmDays * day) }
      : { unsubscribeTokenHash: sha256(token) };
    const saved = await records("newsletter").updateOne({ _id: row._id, status: confirm ? "Pending" : "Active" }, { $set: set });
    if (!saved.matchedCount) return "";
    return site + (confirm ? "/blog/newsletter/confirm#token=" : "/blog/newsletter/unsubscribe#token=") + token;
  }
  if (job.code === "comment" || job.code === "comment-moderation") {
    const slug = str(row.blogSlug);
    return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) ? site + "/blog/" + slug : site + "/blog";
  }
  if (job.code === "contributor-verified" || job.code === "article-revision") return site + "/blog/submit";
  if (job.code === "clarification") return site + "/contact";
  return site + "/blog";
}

/** Who a visitor message goes to: the address saved with the request (an article uses its matched contributor's address) */
function visitorAddress(target: BlogTarget, row: Row) {
  return str(target === "submission" ? row.contactEmail : row.email);
}

function visitorName(target: BlogTarget, row: Row) {
  return str(target === "contributor" ? row.fullName : target === "submission" ? row.contactName : row.name);
}

export async function blogVariables(config: Config, job: Outbox, row: Row): Promise<Record<string, string>> {
  const created = row.createdAt instanceof Date ? row.createdAt : new Date();
  return {
    name: visitorName(job.target, row),
    reference_no: str(row.referenceNumber),
    received_at: receivedAt(created),
    support_email: blogSupportEmail,
    secure_record_url: job.channel !== "visitorEmail" ? blogRecordUrl(config, job.target, row._id) : "",
    action_url: job.channel === "visitorEmail" ? await actionUrl(config, job, row) : "",
    status: job.values.status ?? "",
    reason: job.values.reason ?? "",
    article_title: str(row.title),
  };
}

/** Fills one template into the shared email layout. Returns null when a variable is missing, so an incomplete email is never sent. */
export function buildBlogLetter(code: BlogCode, channel: BlogChannel, vars: Record<string, string>) {
  const tpl = entry(code);
  const staff = channel === "staffEmail";
  const subjectTemplate = staff ? tpl.staffEmailSubject : tpl.visitorEmailSubject;
  const bodyTemplate = staff ? tpl.staffEmail : tpl.visitorEmail;
  if (!subjectTemplate || !bodyTemplate) return null;
  const tokens = [...(subjectTemplate + "\n" + bodyTemplate).matchAll(/\{\{\s*([a-z_]+)\s*\}\}/g)].map(([, key]) => key);
  if (tokens.some(key => !vars[key]?.trim() || /\{\{|\}\}/.test(vars[key]))) return null;
  const subject = fill(subjectTemplate, vars).replace(/[\r\n]/g, " ");
  const blocks = fill(bodyTemplate, vars).split(/\n\s*\n/).map(block => block.trim()).filter(Boolean);
  // The shared layout adds its own sign-off, and the secure record is the email's button, not a line of text
  const signoffAt = blocks.findIndex(block => /^warm regards,?/i.test(block));
  const body = (signoffAt === -1 ? blocks : blocks.slice(0, signoffAt))
    .filter(block => !(staff && /^secure record:/i.test(block)))
    // "Reference / Received / link" lines become their own paragraphs; the reference itself is the layout's reference box
    .flatMap(block => block.split("\n").map(line => line.trim()).filter(line => line && !/^reference:/i.test(line)));
  const [greeting = "Hello,", ...intro] = body;
  return {
    subject,
    spec: {
      title: subject, preheader: subject, department: "Blog",
      eyebrow: staff ? "Internal · Blog Editorial" : "Namo Gange Trust Blog",
      headline: subject.split(" — ")[0] || "Namo Gange Trust Blog", headlineAccent: "",
      greeting, intro: intro.length ? intro : [subject],
      reference: { label: "Reference", value: vars.reference_no || "—" },
      ...(staff && vars.secure_record_url
        ? { buttons: [{ label: "Open secure record", href: vars.secure_record_url }] }
        : !staff && /^https:\/\//.test(vars.action_url ?? "") ? { buttons: [{ label: code === "newsletter" ? "Confirm subscription" : "Open the blog", href: vars.action_url }] } : {}),
      ...(!staff && { note: "Questions? Write to " + blogSupportEmail + "." }),
      signoff: "Namo Gange Trust Editorial Team",
    },
  };
}

async function deliver(config: Config, job: Outbox): Promise<JobState> {
  const row = await records(job.target).findOne({ _id: job.recordId, deletedAt: null });
  if (!row) return "skipped";
  // A newsletter that was unsubscribed (or already confirmed) before the email went out needs no confirmation link
  if (job.code === "newsletter" && row.status !== "Pending") return "skipped";
  if (job.code === "newsletter-confirmed" && row.status !== "Active") return "skipped";
  if (job.channel === "staffWhatsApp") {
    const vars = await blogVariables(config, job, row);
    const text = fill(entry(job.code).staffWhatsApp ?? "", vars);
    if (!text || text.includes("{{") || !vars.secure_record_url) return "review";
    if (!teamNumbers(config, "BLOG_STAFF_EMAIL").length) return "skipped";
    const sent = await toTeamNumbers(config, "BLOG_STAFF_EMAIL", number =>
      sendManaged(config, number, text, "blog:team", "wa.blog." + job.code + ".staff", vars, undefined, { optedIn: true }));
    return sent ? "sent" : job.attempts < 3 ? "pending" : "review";
  }
  const staff = job.channel === "staffEmail";
  const address = staff ? staffEmail(config) : visitorAddress(job.target, row);
  if (!address) return "skipped";
  const vars = await blogVariables(config, job, row);
  const letter = buildBlogLetter(job.code, job.channel, vars);
  if (!letter) {
    log.warn({ event: "blog_message_incomplete", code: job.code, channel: job.channel, recordId: job.recordId });
    return "review";
  }
  const templateKey = "copy.blog." + job.code + "." + (staff ? "staff" : "visitor") + ".email";
  const recipients = staff ? teamAddress(await deliveryOverride(templateKey), address) : address;
  const sent = await sendLetter(config, recipients, { ...letter, templateKey, templateVars: vars, replyTo: blogSupportEmail });
  return sent === false ? "skipped" : "sent";
}

export async function processBlogOutbox(config: Config, batch = 10) {
  const { notifications } = await siteSettings(config);
  const mailReady = Boolean(config.SMTP_HOST && config.SMTP_FROM);
  const now = new Date();
  // A send that never reported back (crash mid-send) goes to review instead of being repeated
  await outbox().updateMany({ state: "sending", nextAt: { $lte: now } }, { $set: { state: "review" } });
  for (let index = 0; index < batch; index++) {
    const job = await outbox().findOneAndUpdate(
      { state: "pending", nextAt: { $lte: new Date() } },
      { $set: { state: "sending", nextAt: new Date(Date.now() + lease) }, $inc: { attempts: 1 } },
      { sort: { createdAt: 1 }, returnDocument: "after" },
    );
    if (!job) return;
    const allowed = job.channel === "staffWhatsApp" ? notifications.teamWhatsApp && whatsappConfigured(config)
      : mailReady && (job.channel === "staffEmail" ? notifications.teamEmail : notifications.visitorEmail);
    let state: JobState = "skipped";
    if (allowed) {
      try { state = await deliver(config, job); }
      catch (error) {
        // Temporary mail rejections are retried (at most three attempts); anything else waits for staff review
        const code = error && typeof error === "object" && "responseCode" in error ? Number(error.responseCode) : 0;
        state = (code === 0 || (code >= 400 && code < 500)) && job.attempts < 3 ? "pending" : "review";
      }
    }
    if (state === "review") log.warn({ event: "blog_delivery_review", code: job.code, channel: job.channel, recordId: job.recordId });
    await outbox().updateOne({ _id: job._id, state: "sending" }, {
      $set: {
        state,
        ...(state === "sent" && { sentAt: new Date() }),
        ...(state === "pending" && { nextAt: new Date(Date.now() + lease) }),
      },
    });
  }
}

export function startBlogNotifications(config: Config) {
  if (!config.BLOG_NOTIFICATIONS_ENABLED || config.NODE_ENV === "test") return () => {};
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try { await processBlogOutbox(config); }
    catch { log.warn({ event: "blog_delivery_worker_unavailable" }); }
    finally { running = false; }
  }, 3000);
  timer.unref();
  return () => clearInterval(timer);
}
