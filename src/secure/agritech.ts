import { Router, type RequestHandler } from "express";
import { ObjectId, type Filter } from "mongodb";
import multer from "multer";
import { z } from "zod";
import type { createAuth } from "./auth.ts";
import type { Config } from "./env.ts";
import { packSecret, sha256, unpackSecret } from "./crypto.ts";
import { csvCell, type createForms } from "./forms.ts";
import { HttpError, parse } from "./http.ts";
import { cleanIhweFile } from "./ihweIntake.ts";
import { log } from "./log.ts";
import { mail } from "./mail.ts";
import { pushNotification } from "./notifications.ts";
import { ip, limit } from "./rate.ts";
import { audit, database, live } from "./store.ts";
import type { PrivateContentType } from "./uploads.ts";
import { email, name, objectId, pagination, text, worldPhone } from "./validation.ts";
import definitions from "./agritechForms.json" with { type: "json" };
import { siteSettings } from "./siteSettings.ts";
import { sendManaged } from "./messageTemplates/delivery.ts";
import { alertTeam } from "./whatsapp.ts";
import { deliveryOverride, teamAddress } from "./messageTemplates/store.ts";
import { teamInbox } from "./teamInbox.ts";
import { renderEventEmail } from "./emailLayout.ts";
import { loadAgritechEvent } from "./agritechEvent.ts";
// @ts-expect-error Existing mail templates are shared with the legacy event.
import { buildStaffAgritechEmail, buildStaffAgritechWhatsApp, buildVisitorAgritechEmail, buildVisitorAgritechWhatsApp } from "../utils/agritechMailer.js";

const statuses = ["New", "In Review", "Contacted", "Closed"] as const;
type Status = typeof statuses[number];
const emailChannels = ["visitor", "staff"] as const;
type EmailChannel = typeof emailChannels[number];
type EmailJob = { state: "pending" | "sending" | "sent" | "review" | "skipped"; attempts: number; nextAt: Date };
const emailLeaseMs = 5 * 60_000;
const staffAddress = (config: Config) => teamInbox(config, "AGRITECH_TEAM_EMAIL") ?? config.SMTP_USER;
const canDeliver = (config: Config) => Boolean(config.SMTP_HOST && config.SMTP_FROM);
export type AgritechAttachment = { contentType: PrivateContentType; encrypted: string };
type Row = {
  _id: ObjectId; referenceNumber: string; formKey: string; enquiryType: string; templateId: string;
  assignedQueue: string; contactName: string; email: string; mobile: string; fields: Record<string, string>;
  consent: boolean; consentTimestamp: Date; whatsappOptIn: boolean; whatsappOptInTimestamp: Date | null;
  attachmentPath?: string;
  status: string; createdAt: Date; updatedAt: Date; deletedAt?: Date | null; deletedBy?: ObjectId | null;
  emailDelivery?: Partial<Record<EmailChannel, EmailJob>>;
  visitorEmailSent: boolean; staffEmailSent: boolean; ticketHash?: string; payloadHash?: string; attachment?: AgritechAttachment;
};
const rows = () => database().collection<Row>("agritechenquiries");

export async function sealAgritechAttachment(config: Config, id: ObjectId, file: { originalname: string; buffer: Buffer }): Promise<AgritechAttachment> {
  const cleaned = await cleanIhweFile(config, file, true);
  return { contentType: cleaned.contentType,
    encrypted: packSecret(cleaned.content.toString("base64"), config.DATA_ENCRYPTION_KEY, "agritech:" + id) };
}
const counters = () => database().collection<{ _id: string; number: number }>("ngt_sequences");
const empty = z.strictObject({});
const params = z.strictObject({ id: objectId });
const filterFields = {
  archived: z.enum(["true", "false"]).default("false"),
  status: z.enum(statuses).optional(),
  type: text(1, 100).optional(),
  q: text(0, 100).optional(),
};
const filters = z.strictObject(filterFields);
const listQuery = z.strictObject({ ...filterFields, ...pagination });
const forms = new Map(definitions.map(form => [form.key, form]));
const payload = z.strictObject({
  formKey: z.string().max(32), fields: z.record(z.string().max(60), z.string().max(4000)),
  consent: z.literal(true), whatsappOptIn: z.boolean().default(false),
  enquiryType: z.string().max(100).optional(), templateId: z.string().max(40).optional(), assignedQueue: z.string().max(100).optional(),
});
const multipart = multer({ storage: multer.memoryStorage(), limits: {
  files: 1, fields: 1, parts: 3, fileSize: 5 * 1024 * 1024, fieldSize: 32 * 1024,
} }).single("attachment");
const readMultipart: RequestHandler = (req, res, next) => {
  if (!req.is("multipart/form-data")) return next();
  multipart(req, res, error => next(error ? new HttpError(error.code === "LIMIT_FILE_SIZE" ? 413 : 400, "Invalid attachment") : undefined));
};

function fieldSchema(field: typeof definitions[number]["fields"][number]) {
  if (field.type === "email") return email;
  if (field.type === "tel") return worldPhone;
  if (["full_name", "coordinator_name", "founder_contact_name"].includes(field.key)) return name;
  const value = text(1, field.type === "textarea" ? 2000 : 250);
  switch (field.type) {
    case "number": return value.refine(v => /^\d{1,5}$/.test(v) && Number(v) >= 1 && Number(v) <= 10000);
    case "select": return value.refine(v => field.options.includes(v));
    case "url": return value.refine(v => {
      const url = URL.parse(v.startsWith("www.") ? "https://" + v : v);
      return Boolean(url && ["http:", "https:"].includes(url.protocol) && url.hostname.includes(".") && !url.username && !url.password);
    });
    default: return value;
  }
}
function readFields(form: typeof definitions[number], values: Record<string, string>) {
  const rules: Record<string, z.ZodType> = {};
  for (const field of form.fields) {
    if (field.type === "checkbox" || field.type === "file") continue;
    const schema = fieldSchema(field);
    rules[field.key] = field.required ? schema : z.union([schema, z.literal("")]).optional();
  }
  return parse(z.strictObject(rules), values) as Record<string, string>;
}
const filterStatus = (status: Status) => ({ $in: [status, status.toLowerCase().replace(" ", "_")] });
function queryFilter(query: z.infer<typeof filters>): Filter<Row> {
  const q = query.q?.replace(/[.*+?^$\x7b\x7d()|[\]\\]/g, "\\$&");
  return {
    deletedAt: query.archived === "true" ? { $ne: null } : null,
    ...(query.status && { status: filterStatus(query.status) }),
    ...(query.type && { enquiryType: query.type }),
    ...(q && { $or: (["referenceNumber", "contactName", "email", "mobile", "enquiryType"] as const)
      .map(field => ({ [field]: { $regex: q, $options: "i" } })) }),
  };
}
const publicReceipt = (row: Row) => ({
  referenceNumber: row.referenceNumber, enquiryType: row.enquiryType, whatsappOptIn: row.whatsappOptIn,
  visitorEmailSent: row.visitorEmailSent, staffEmailSent: row.staffEmailSent,
});
function adminRow(row: Row) {
  const { _id, referenceNumber, formKey, enquiryType, templateId, assignedQueue, contactName, email, mobile,
    fields, whatsappOptIn, status, createdAt, deletedAt, visitorEmailSent, staffEmailSent } = row;
  return { _id, referenceNumber, formKey, enquiryType, templateId, assignedQueue, contactName, email, mobile, fields,
    whatsappOptIn, status, createdAt, deletedAt, visitorEmailSent, staffEmailSent, hasAttachment: Boolean(row.attachment), legacyAttachmentPending: Boolean(row.attachmentPath && !row.attachment) };
}
const duplicate = (error: unknown) => typeof error === "object" && error !== null && "code" in error && error.code === 11000;
async function nextReference() {
  const year = new Date().getUTCFullYear();
  const prefix = "AGRI-ENQ-" + year + "-";
  const id = "agritech:" + year;
  if (!await counters().findOne({ _id: id })) {
    const [previous] = await rows().aggregate<{ last: number }>([
      { $match: { referenceNumber: { $regex: "^" + prefix + "\\d+$" } } },
      { $group: { _id: null, last: { $max: { $convert: {
        input: { $arrayElemAt: [{ $split: ["$referenceNumber", "-"] }, 3] }, to: "int", onError: 0, onNull: 0,
      } } } } },
    ]).toArray();
    try {
      await counters().updateOne({ _id: id }, { $setOnInsert: { number: previous?.last ?? 0 } }, { upsert: true });
    } catch (error) {
      if (!duplicate(error)) throw error;
    }
  }
  const counter = await counters().findOneAndUpdate({ _id: id }, { $inc: { number: 1 } }, { returnDocument: "after" });
  if (!counter) throw new HttpError(503, "Reference assignment unavailable");
  return prefix + String(counter.number).padStart(4, "0");
}

export async function agritechIndexes() {
  await Promise.all([
    rows().createIndex({ referenceNumber: 1 }, { unique: true }),
    rows().createIndex({ ticketHash: 1 }, { unique: true, sparse: true }),
    rows().createIndex({ deletedAt: 1, createdAt: -1, _id: -1 }),
    ...emailChannels.map(channel => rows().createIndex({
      ["emailDelivery." + channel + ".state"]: 1, ["emailDelivery." + channel + ".nextAt"]: 1,
    }, { sparse: true })),
  ]);
}

// A saved enquiry carries its delivery jobs, so a restart before email delivery leaves the jobs available.
export async function processAgritechEmail(config: Config) {
  if (!canDeliver(config)) return;
  await Promise.all(emailChannels.map(async channel => {
    const job = "emailDelivery." + channel;
    const stateKey = job + ".state";
    const nextAt = job + ".nextAt";
    const now = new Date();
    // An expired lease may have reached the provider. Do not automatically resend it.
    await rows().updateMany({ [stateKey]: "sending", [nextAt]: { $lte: now } }, { $set: { [stateKey]: "review" } });
    const team = staffAddress(config);
    if (channel === "staff" && !team) return;
    const record = await rows().findOneAndUpdate({ ...live, [stateKey]: "pending", [nextAt]: { $lte: now } }, {
      $set: { [stateKey]: "sending", [nextAt]: new Date(now.getTime() + emailLeaseMs) },
      $inc: { [job + ".attempts"]: 1 },
    }, { sort: { createdAt: 1 }, returnDocument: "after", projection: {
      email: 1, contactName: 1, formKey: 1, referenceNumber: 1, assignedQueue: 1, emailDelivery: 1,
    } });
    if (!record) return;

    let state: EmailJob["state"] = "review";
    try {
      const key = "website.agritech."+(channel==="visitor"?"visitor":"team");
      const override=await deliveryOverride(key);
      if (override?.enabled===false) state="skipped";
      else {
        const event = await loadAgritechEvent();
        const base = channel === "visitor" ? buildVisitorAgritechEmail(record, event) : buildStaffAgritechEmail(record, config.ADMIN_ORIGIN, event);
        const vars={name:record.contactName,reference:record.referenceNumber};
        const message=override?.values ? renderEventEmail({subject:base.subject,department:"Agritech Innovate India",eyebrow:["Agritech",event.year].filter(Boolean).join(" "),
          headline:base.subject,headlineAccent:"",reference:record.referenceNumber,bodyText:base.text}, {key,vars,override}) : base;
        await mail(config, channel === "visitor" ? record.email : teamAddress(override,team!), message.subject, message.text, { html: message.html });
        state = "sent";
      }
    } catch (error) {
      // An explicit temporary SMTP rejection confirms the recipient did not accept the message.
      const code = error && typeof error === "object" && "responseCode" in error ? Number(error.responseCode) : 0;
      if (code >= 400 && code < 500 && (record.emailDelivery?.[channel]?.attempts ?? 3) < 3) state = "pending";
    }
    if (state === "review") log.warn({ event: "agritech_delivery_review", enquiryId: record._id, channel });
    const sentKey = channel === "visitor" ? "visitorEmailSent" : "staffEmailSent";
    await rows().updateOne({ _id: record._id, [stateKey]: "sending" }, {
      $set: { [stateKey]: state, [sentKey]: state === "sent",
        ...(state === "pending" && { [nextAt]: new Date(Date.now() + emailLeaseMs) }) },
    });
  }));
}

export function startAgritechNotifications(config: Config) {
  if (!canDeliver(config)) return () => {};
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try { await processAgritechEmail(config); }
    catch { log.warn({ event: "agritech_delivery_worker_unavailable" }); }
    finally { running = false; }
  }, 3000);
  timer.unref();
  return () => clearInterval(timer);
}

export function createAgritech(config: Config, auth: ReturnType<typeof createAuth>, intake: ReturnType<typeof createForms>) {
  const router = Router();
  const path = "/agritech-enquiries";
  router.post(path + "/create", async (req, res, next) => {
    parse(empty, req.query);
    if (!req.is(["application/json", "multipart/form-data"])) throw new HttpError(415, "Invalid submission format");
    await limit(req, "agritech-submit", ip(req), 15, 60 * 60_000);
    const ticket = req.get("X-Form-Ticket") ?? "";
    if (!intake.timed(req, "contact", ticket, req.get("X-Form-Honeypot"))) { res.sendStatus(204); return; }
    res.locals.ticketHash = sha256(ticket);
    if (!await rows().findOne({ ticketHash: res.locals.ticketHash }, { projection: { _id: 1 } })) {
      await intake.ensureOpen("contact");
      await intake.captcha(req, "contact", req.get("X-Turnstile-Token"));
    }
    next();
  }, readMultipart, async (req, res) => {
    let raw: unknown = req.body;
    if (req.is("multipart/form-data")) {
      const fields = parse(z.strictObject({ payload: z.string().max(32 * 1024) }), req.body);
      try { raw = JSON.parse(fields.payload); } catch { throw new HttpError(400, "Invalid form fields"); }
    }
    const input = parse(payload, raw);
    const form = forms.get(input.formKey);
    if (!form) throw new HttpError(400, "Unknown Agritech form");
    const fields = readFields(form, input.fields);
    const fileField = form.fields.find(field => field.type === "file");
    if ((req.file && !fileField) || (!req.file && fileField?.required)) throw new HttpError(400, "Unexpected or missing attachment");
    if (req.file && !/\.(pdf|docx|jpe?g|png)$/i.test(req.file.originalname)) throw new HttpError(400, "Use PDF, DOCX, JPG or PNG");
    const _id = new ObjectId();
    const ticketHash = res.locals.ticketHash as string;
    const payloadHash = sha256(JSON.stringify([input.formKey, fields, input.whatsappOptIn, req.file && sha256(req.file.buffer.toString("base64"))]));
    const replay = async () => {
      const existing = await rows().findOne({ ticketHash });
      if (!existing) return false;
      if (existing.payloadHash !== payloadHash) throw new HttpError(409, "Start a new form before changing the submission");
      res.json({ success: true, data: publicReceipt(existing) });
      return true;
    };
    if (await replay()) return;
    const attachment = req.file ? await sealAgritechAttachment(config, _id, req.file) : undefined;
    const now = new Date();
    const job: EmailJob = { state: "pending", attempts: 0, nextAt: now };
    const emailDelivery = canDeliver(config) ? { visitor: job, ...(staffAddress(config) && { staff: job }) } : undefined;
    const row: Row = {
      _id, referenceNumber: await nextReference(), formKey: form.key, enquiryType: form.name, templateId: form.template,
      assignedQueue: form.team, contactName: fields.full_name ?? fields.coordinator_name ?? fields.founder_contact_name,
      email: fields.email_address, mobile: fields.mobile_number, fields, consent: true, consentTimestamp: now,
      whatsappOptIn: input.whatsappOptIn, whatsappOptInTimestamp: input.whatsappOptIn ? now : null,
      status: "New", visitorEmailSent: false, staffEmailSent: false, ticketHash, payloadHash,
      createdAt: now, updatedAt: now, deletedAt: null, ...(attachment && { attachment }),
      ...(emailDelivery && { emailDelivery }),
    };
    try { await rows().insertOne(row); }
    catch (error) { if (duplicate(error) && await replay()) return; throw error; }
    await audit(req, "AGRITECH_SUBMITTED", "agritech", _id.toHexString(), undefined, { reference: row.referenceNumber }).catch(() => {
      log.warn({ event: "agritech_submission_audit_unavailable", enquiryId: _id });
    });
    // Bell and menu alert for staff who can read contact enquiries: form and reference only, no contact details
    void pushNotification({
      type: "ENQUIRY", title: "New Agritech Innovate India enquiry: " + form.name, team: "Agritech Innovate India", message: row.referenceNumber,
      link: "/agritech-innovate-india-submissions?ref=" + encodeURIComponent(row.referenceNumber), permission: "contact.read",
    });
    void siteSettings(config).then(({ notifications }) => {
      if (notifications.teamWhatsApp) alertTeam(config, "AGRITECH_TEAM_EMAIL", buildStaffAgritechWhatsApp(row).text, "agritech");
      if (notifications.visitorWhatsApp && row.whatsappOptIn && row.mobile) return sendManaged(config, row.mobile,
        buildVisitorAgritechWhatsApp(row).text, "agritech:visitor", "wa.agritech.visitor", { name: row.contactName, reference: row.referenceNumber }, undefined, { optedIn: true });
    }).catch(() => log.warn({ event: "agritech_whatsapp_unavailable", enquiryId: _id }));
    res.status(201).json({ success: true, data: publicReceipt(row) });
  });

  router.get(path, ...auth.requirePermission("contact.read"), async (req, res) => {
    const query = parse(listQuery, req.query);
    const filter = queryFilter(query);
    const base = queryFilter({ ...query, status: undefined, q: undefined, type: undefined });
    const [data, total, counts, types] = await Promise.all([
      rows().find(filter, { projection: { "attachment.encrypted": 0, ticketHash: 0, payloadHash: 0 } })
        .sort({ createdAt: -1, _id: -1 }).skip((query.page - 1) * query.limit).limit(query.limit).toArray(),
      rows().countDocuments(filter),
      Promise.all(statuses.map(status => rows().countDocuments({ ...base, status: filterStatus(status) }))),
      rows().aggregate<{ _id: string }>([{ $match: base }, { $group: { _id: "$enquiryType" } }, { $sort: { _id: 1 } }, { $limit: 100 }]).toArray(),
    ]);
    res.json({ success: true, data: data.map(adminRow), counts: Object.fromEntries(statuses.map((status, index) => [status, counts[index]])),
      types: types.map(type => type._id), total, page: query.page, limit: query.limit });
  });

  router.get(path + "/export", ...auth.requirePermission("contact.export", "exportData"), async (req, res) => {
    const query = parse(filters, req.query);
    const records = await rows().find(queryFilter(query), { projection: { attachment: 0, fields: 0 } })
      .sort({ createdAt: -1, _id: -1 }).limit(5001).toArray();
    if (records.length > 5000) throw new HttpError(400, "Filter the results before exporting more than 5,000 records");
    await audit(req, "AGRITECH_EXPORTED", "agritech", undefined, undefined, { count: records.length });
    res.attachment("agritech-enquiries.csv").type("text/csv").send([
      "Reference,Enquiry Type,Name,Email,Phone,Queue,Status,Received",
      ...records.map(row => [row.referenceNumber, row.enquiryType, row.contactName, row.email, row.mobile, row.assignedQueue,
        row.status, row.createdAt.toISOString()].map(csvCell).join(",")),
    ].join("\r\n"));
  });

  router.put(path + "/:id", ...auth.requirePermission("contact.update"), async (req, res) => {
    parse(empty, req.query);
    const { id } = parse(params, req.params);
    const { status } = parse(z.strictObject({ status: z.enum(statuses) }), req.body);
    const result = await rows().findOneAndUpdate({ _id: new ObjectId(id), ...live },
      { $set: { status, updatedAt: new Date() } }, { projection: { status: 1 } });
    if (!result) throw new HttpError(404, "Enquiry not found");
    await audit(req, "AGRITECH_STATUS_UPDATED", "agritech", id, { status: result.status }, { status });
    res.json({ success: true, data: { status } });
  });

  for (const action of ["archive", "restore"] as const) {
    const restore = action === "restore";
    router.post(path + "/:id/" + action, ...auth.requirePermission(restore ? "contact.restore" : "contact.archive", restore ? "restoreForms" : false), async (req, res) => {
      parse(empty, req.query);
      parse(empty.optional(), req.body);
      const { id } = parse(params, req.params);
      const now = new Date();
      const result = await rows().updateOne({ _id: new ObjectId(id), deletedAt: restore ? { $ne: null } : null },
        { $set: { deletedAt: restore ? null : now, deletedBy: restore ? null : res.locals.actor._id, updatedAt: now } });
      if (!result.matchedCount) throw new HttpError(404, "Enquiry not found");
      await audit(req, restore ? "AGRITECH_RESTORED" : "AGRITECH_ARCHIVED", "agritech", id);
      res.sendStatus(204);
    });
  }

  router.post(path + "/:id/attachment", ...auth.requirePermission("contact.read"), async (req, res) => {
    parse(empty, req.query);
    parse(empty.optional(), req.body);
    const { id } = parse(params, req.params);
    const row = await rows().findOne({ _id: new ObjectId(id), ...live }, { projection: { attachment: 1 } });
    if (!row?.attachment) throw new HttpError(404, "Attachment not found");
    const { encrypted, contentType } = row.attachment;
    const extension = contentType === "application/pdf" ? "pdf" : contentType === "image/webp" ? "webp" : "docx";
    await audit(req, "AGRITECH_ATTACHMENT_DOWNLOADED", "agritech", id);
    res.attachment("agritech-attachment." + extension).type(contentType)
      .send(Buffer.from(unpackSecret(encrypted, config.DATA_ENCRYPTION_KEY, "agritech:" + id), "base64"));
  });
  return router;
}
