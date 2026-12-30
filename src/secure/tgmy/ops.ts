import { sendManaged } from "../messageTemplates/delivery.ts";
import { log } from "../log.ts";
// The Grand Master of Yoga 2027 after the website forms (handoff tabs "Registration", "Enquiry", "QA and Launch").
//  • Registration (kind "tgmy"): the entry is saved unpaid, then the ₹ fee is paid online (Razorpay) from the same browser
//    with a signed token. Payment is confirmed on the server (captured, INR, the fee, the same order) once, with one
//    receipt. Then staff move the entry through the selection stages; each stage sends its approved message.
//  • Enquiry (kind "tgmyEnquiry"): acknowledged by role, an internal alert goes to the team, staff reply from the record.
//  • Update requests (kind "tgmyUpdate"): acknowledged at once; "registration open" and "deadline" go out as broadcasts.
// Every step is version-checked, audited and kept on the record's history with what was sent.
// Permissions: tgmy.* (registrations), tgmyFinance.* (payments, refunds), tgmyEnquiry.*, tgmyUpdate.*.
import { randomUUID } from "node:crypto";
import { Router, type Request } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { type Config, websiteOrigin } from "../env.ts";
import type { Permission, createAuth } from "../auth.ts";
import { compareSecret, readableReference } from "../crypto.ts";
import { hmac, razorpay, razorpayPayment } from "../razorpay.ts";
import { formatInr } from "../emailTemplates.ts";
import { renderEmail } from "../emailLayout.ts";
import { pushNotification } from "../notifications.ts";
import { ip, limit } from "../rate.ts";
import { HttpError, parse } from "../http.ts";
import { audit, auditAny, database, type Staff, type SystemAuditContext } from "../store.ts";
import { sendLetter } from "../mail.ts";
import { alertTeam } from "../whatsapp.ts";
import { siteSettings } from "../siteSettings.ts";
import { teamInbox } from "../teamInbox.ts";
import { objectId, text } from "../validation.ts";
import { mountFeeResume, pick, sameName, type FeeDetails, type FeeForm } from "../feeResume.ts";
import * as m from "./messages.ts";
import {
  TGMY_DEFAULTS, SETTINGS_ID, TRACKS, checkEntry, clearTgmySettingsCache, ensureOpen, istInstant, registrationState,
  tgmyEntrySchema, tgmySettings, tgmySettingsCollection, tgmySettingsSchema, type TgmySettings, type Track,
} from "./settings.ts";

export const PAGE_PATH = "/event/grand-master-of-yoga";
export const stages = ["PAYMENT_PENDING", "REGISTERED", "VIDEO_RECEIVED", "SHORTLISTED", "NOT_SHORTLISTED", "FINALIST", "NOT_SELECTED", "AWARDED", "REFUNDED"] as const;
type Stage = typeof stages[number];
const CLOSED: Stage[] = ["NOT_SHORTLISTED", "NOT_SELECTED", "AWARDED", "REFUNDED"];
type Step = { at: Date; by?: ObjectId; byName: string; action: string; note?: string; sent?: string[] };
type SlotRecord = { date: string; time: string; link: string };
type Workflow = { stage?: string; history?: Step[]; practical?: SlotRecord; finale?: SlotRecord; finaleLink?: string; videoReference?: string; award?: string; sent?: Record<string, Date> };
type Kind = "tgmy" | "tgmyEnquiry" | "tgmyUpdate";
type Row = {
  _id: ObjectId; kind: Kind; reference: string; name: string; email: string; mobile?: string;
  data: Record<string, unknown>; status: "NEW" | "IN_PROGRESS" | "CLOSED"; version: number; deletedAt: Date | null;
  createdAt: Date; updatedAt: Date; updatedBy?: ObjectId; tgmy?: Workflow;
};
type Payment = {
  _id: ObjectId; applicationId: ObjectId; applicationReference: string; status: "PENDING" | "VERIFIED" | "REFUNDED";
  amountPaise: number; method: string; transactionRef: string; paidOn: string; receiptNumber?: string; orderId?: string; gatewayPaymentId?: string;
  createdAt: Date; updatedAt: Date; verifiedAt?: Date; verifiedBy?: ObjectId; verifiedByName?: string; receiptEmailedAt?: Date;
  refund?: { amountPaise: number; reference: string; at: Date; byName: string };
  partialRefundPaise?: number;
};

// A new entry has no stage until its fee is paid. $nin also matches a missing field, so null must be in the list:
// without it unpaid entries counted as paid and their participants could not register again to pay.
const PAID_STAGE = { $nin: [null, "PAYMENT_PENDING", "REFUNDED"] };

const intake = () => database().collection<Row>("ngt_public_intake");
const payments = () => database().collection<Payment>("ngt_tgmy_payments");

export async function tgmyIndexes() {
  await Promise.all([
    payments().createIndex({ applicationId: 1 }, { unique: true }),
    payments().createIndex({ receiptNumber: 1 }, { unique: true, sparse: true }),
    payments().createIndex({ orderId: 1 }, { sparse: true }),
    intake().createIndex({ kind: 1, "tgmy.stage": 1, deletedAt: 1 }),
  ]);
}

const str = (value: unknown) => typeof value === "string" ? value.trim() : "";
const isHex = (value: unknown) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
/** Lets the browser that saved an entry pay its fee and see its status (also the receipt and payment links in messages) */
export const tgmyToken = (config: Pick<Config, "DATA_ENCRYPTION_KEY">, reference: string) => hmac(config.DATA_ENCRYPTION_KEY, "tgmy-pay:" + reference);
const stageOf = (row: Row): Stage => (row.tgmy?.stage as Stage) ?? "PAYMENT_PENDING";
const statusFor = (stage: Stage): Row["status"] => stage === "PAYMENT_PENDING" ? "NEW" : CLOSED.includes(stage) ? "CLOSED" : "IN_PROGRESS";
const india = (days = 0) => new Date(Date.now() + 330 * 60_000 + days * 86_400_000).toISOString().slice(0, 10);
const https = z.url({ protocol: /^https$/ }).max(500);
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const istDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);

export function siteLinks(config: Config, settings: TgmySettings) {
  const page = websiteOrigin(config) + PAGE_PATH;
  return {
    page,
    links: { guide: page + "?open=guide", register: page + "?open=register", support: settings.supportLink || page + "#enquiry" } satisfies m.Links,
    status: (reference: string) => page + "/application?ref=" + encodeURIComponent(reference) + "&t=" + tgmyToken(config, reference),
  };
}

export const entryOf = (row: Pick<Row, "reference" | "name" | "data">): m.Entry => ({
  reference: row.reference, participant: row.name, recipient: m.recipientOf(row.data, row.name), track: str(row.data.track) === "junior" ? "junior" : "adult",
});

/** What one channel did, for the history ("Email to participant (not delivered)") */
async function deliver(jobs: Array<[label: string, job: (() => Promise<unknown>) | false | null | undefined]>) {
  const sent: string[] = [];
  for (const [label, job] of jobs) {
    if (!job) continue;
    const ok = await job().then(result => result !== false, () => false);
    sent.push(label + (ok ? "" : " (not delivered)"));
  }
  return sent;
}

/**
 * Sends a message to the person on a record, by email (when there is an address) and WhatsApp (when there is a
 * mobile), each channel only if it is switched on in Settings → Notifications. Update requests send WhatsApp only to
 * people who ticked it.
 */
async function toPerson(config: Config, row: Pick<Row, "email" | "mobile" | "kind" | "data" | "name" | "reference">, message: m.Message, label: string, who: string, purpose: "transactional" | "optional" = "transactional") {
  const { notifications } = await siteSettings(config);
  const whatsappAllowed = row.kind !== "tgmyUpdate" || row.data.whatsappOptIn === true;
  if (label === "tgmy:registered") {
    message.email.templateKey = "website.tgmy.visitor";
    message.email.templateVars = {name:row.name,reference:row.reference};
  }
  return deliver([
    ["Email to " + who, notifications.visitorEmail && row.email ? () => sendLetter(config, row.email, message.email, { purpose }) : false],
    ["WhatsApp to " + who, notifications.visitorWhatsApp && row.mobile && whatsappAllowed ? () => sendManaged(config,row.mobile!,message.whatsapp,label,"wa.tgmy.visitor",message.email.templateVars ?? { name: row.name, reference: row.reference },undefined,{ optedIn: row.data.whatsappOptIn === true }) : false],
  ]);
}

const recordLink = (config: Config, row: Pick<Row, "_id" | "kind">) => config.ADMIN_ORIGIN.replace(/\/$/, "") + "/forms/" + row.kind + "?open=" + row._id.toHexString();

/** The team's alert by WhatsApp and email, each when Settings → Notifications allows it and a number or mailbox is set */
async function toTeam(config: Config, alert: m.Message, label: string) {
  const inbox = teamInbox(config, "TGMY_TEAM_EMAIL");
  const { notifications } = await siteSettings(config);
  if (notifications.teamWhatsApp) alertTeam(config, "TGMY_TEAM_EMAIL", alert.whatsapp, label);
  return deliver([["Internal alert to the team", notifications.teamEmail && inbox ? () => sendLetter(config, inbox, alert.email) : false]]);
}

/**
 * Called by the forms module right after a TGMY form is stored. Never throws: messages must not fail a submission.
 * Registrations send nothing here, because the entry is not confirmed until the fee is verified (TGMY-04).
 */
export async function tgmyAfterSubmit(config: Config, row: Row) {
  const settings = await tgmySettings();
  const { links } = siteLinks(config, settings);
  const ctx = { settings, links };
  if (row.kind === "tgmyUpdate") {
    const open = registrationState(settings) === "open";
    const sent = await toPerson(config, row, open ? m.registrationOpen(row.name, ctx) : m.interestReceived(row.name, ctx), "tgmy:interest", "contact");
    sent.push(...await toTeam(config, m.internalRecordAlert("New update request", row.reference, recordLink(config, row)), "tgmy:update-team"));
    await intake().updateOne({ _id: row._id }, { $set: { ["tgmy.sent." + (open ? "OPEN" : "INTEREST")]: new Date() },
      $push: { "tgmy.history": { at: new Date(), byName: "Website", action: open ? "REGISTRATION_OPEN_SENT" : "INTEREST_ACKNOWLEDGED", sent } } });
  }
  if (row.kind === "tgmyEnquiry") {
    const role = (str(row.data.role) || "Participant") as m.Role;
    const sent = await toPerson(config, row, m.enquiryReceived({ reference: row.reference, name: row.name, role }, ctx), "tgmy:enquiry", "enquirer");
    sent.push(...await toTeam(config, m.internalEnquiryAlert({ reference: row.reference, role }, recordLink(config, row)), "tgmy:enquiry-team"));
    await intake().updateOne({ _id: row._id }, { $set: { "tgmy.stage": "NEW" }, $push: { "tgmy.history": { at: new Date(), byName: "Website", action: "ENQUIRY_ACKNOWLEDGED", sent } } });
  }
}

/** Server-side rules for the TGMY forms, run after the fields are parsed and before the record is saved */
export async function tgmyBeforeSave(kind: string, data: Record<string, unknown>) {
  if (kind === "tgmyUpdate") {
    if (registrationState(await tgmySettings()) === "closed") throw new HttpError(403, "Registration has closed. Send an enquiry instead.");
    return;
  }
  if (kind !== "tgmy") return;
  const settings = await tgmySettings();
  ensureOpen(settings);
  data.ageOnCutoff = checkEntry(settings, data.track as Track, String(data.dob));
  data.ageCutoff = settings.ageCutoff;
  data.feeRupees = settings.feeRupees;
  await refusePaidTwice(String(data.participantName), data);
}

/** One paid entry per participant and track: the same name and date of birth cannot be charged twice */
async function refusePaidTwice(participant: string, data: Record<string, unknown>) {
  const paid = await intake().find({ kind: "tgmy", deletedAt: null, "data.track": data.track, "data.dob": data.dob, "tgmy.stage": PAID_STAGE })
    .project<{ name: string; reference: string }>({ name: 1, reference: 1 }).limit(50).toArray();
  const same = paid.find(item => sameName(item.name, participant));
  if (same) throw new HttpError(409, "This participant is already registered in this track and the fee is paid (application " + same.reference + ").");
}

export const tgmyDetails = (data: Record<string, unknown>): FeeDetails =>
  ({ name: String(data.participantName), email: String(data.email), mobile: String(data.mobile), data });

/** Coming back to an unpaid entry (src/secure/feeResume.ts) */
export const tgmyFeeForm: FeeForm = {
  path: "/tgmy/registrations", entity: "tgmy", reference: /^NGT-TGM-\d{4}-[A-Z0-9]{8}$/, history: "tgmy.history",
  match: { kind: "tgmy" }, unpaid: { "tgmy.stage": { $in: [null, "PAYMENT_PENDING"] } },
  payToken: tgmyToken,
  // a parent can enter several children with one email
  same: (a, b) => sameName(a.name, b.name) && a.data.dob === b.data.dob && a.data.track === b.data.track,
  fields: ({ data }) => pick(data, ["track", "dob", "certificate", "guardianConsent", "guardianName", "participantName", "email", "mobile", "cityState"]),
  detail: ({ data }) => TRACKS[data.track === "junior" ? "junior" : "adult"],
  async parse(input) {
    const data: Record<string, unknown> = parse(tgmyEntrySchema, input);
    await tgmyBeforeSave("tgmy", data);
    return tgmyDetails(data);
  },
};

export function createTgmyOps(config: Config, auth: ReturnType<typeof createAuth>) {
  const router = Router();
  const can = (permission: Permission, fresh: Parameters<typeof auth.requirePermission>[1] = false) => auth.requirePermission(permission, fresh);
  const id = (req: Request) => new ObjectId(parse(z.strictObject({ id: objectId }), req.params).id);
  const gateway = razorpay(config);
  const actorOf = (req: Request | SystemAuditContext) => { const actor = "systemActor" in req ? undefined : req.res?.locals.actor as Staff | undefined;
    return actor ? { by: actor._id, byName: (actor.first_name + " " + actor.last_name).trim() } : { byName: "systemActor" in req ? req.systemActor : "Online payment (Razorpay)" }; };
  async function context() {
    const settings = await tgmySettings();
    const site = siteLinks(config, settings);
    return { settings, ...site, ctx: { settings, links: site.links } };
  }

  async function load(kind: Kind, _id: ObjectId) {
    const row = await intake().findOne({ _id, kind, deletedAt: null });
    if (!row) throw new HttpError(404, "Record not found");
    return row;
  }

  /** Moves a record to a stage (or keeps it) and logs the step. With a version the save fails if the record changed. */
  async function advance(req: Request | SystemAuditContext, row: Row, version: number | undefined, change: { stage?: string; set?: Record<string, unknown>; action: string; note?: string; status?: Row["status"] }) {
    const step: Step = { at: new Date(), ...actorOf(req), action: change.action, ...(change.note && { note: change.note }) };
    const stage = change.stage ?? row.tgmy?.stage;
    const set: Record<string, unknown> = { updatedAt: step.at, ...(step.by && { updatedBy: step.by }), ...(stage && { "tgmy.stage": stage }),
      ...(change.status ? { status: change.status } : row.kind === "tgmy" && stage ? { status: statusFor(stage as Stage) } : {}) };
    for (const [key, value] of Object.entries(change.set ?? {})) set["tgmy." + key] = value;
    const updated = await intake().findOneAndUpdate({ _id: row._id, kind: row.kind, deletedAt: null, ...(version !== undefined && { version }) },
      { $set: set, $push: { "tgmy.history": step }, $inc: { version: 1 } }, { returnDocument: "after" });
    if (!updated) throw new HttpError(409, "Record changed. Reload before saving.");
    await auditAny(req, "TGMY_" + change.action, row.kind, row._id.toHexString(), { stage: row.tgmy?.stage }, { stage, ...(change.note && { note: change.note }) });
    return updated;
  }
  /** Writes "who got what" on the last step of the history */
  async function recordSent(row: Row, sent: string[]) {
    const last = (row.tgmy?.history?.length ?? 0) - 1;
    if (sent.length && last >= 0) await intake().updateOne({ _id: row._id }, { $set: { ["tgmy.history." + last + ".sent"]: sent } });
  }
  const reply = (row: Row, sent: string[]) => ({ version: row.version, status: row.status, stage: row.tgmy?.stage, sent });

  function showWorkflow(row: Row) {
    const w = row.tgmy ?? {};
    return {
      stage: row.kind === "tgmy" ? stageOf(row) : w.stage ?? "NEW", practical: w.practical, finale: w.finale, finaleLink: w.finaleLink, videoReference: w.videoReference, award: w.award,
      sent: Object.fromEntries(Object.entries(w.sent ?? {})),
      history: (w.history ?? []).map(step => ({ at: step.at, byName: step.byName, action: step.action, note: step.note, sent: step.sent ?? [] })),
    };
  }
  const showPayment = (payment: Payment | null) => payment && {
    status: payment.status, amountPaise: payment.amountPaise, method: payment.method, transactionRef: payment.transactionRef, paidOn: payment.paidOn,
    receiptNumber: payment.receiptNumber, orderId: payment.orderId, verifiedAt: payment.verifiedAt, verifiedByName: payment.verifiedByName,
    receiptEmailedAt: payment.receiptEmailedAt, refund: payment.refund && { amountPaise: payment.refund.amountPaise, reference: payment.refund.reference, at: payment.refund.at, byName: payment.refund.byName },
  };

  /* ================= Event settings ================= */

  router.get("/tgmy/status", async (req, res) => {
    parse(z.strictObject({}), req.query);
    const s = await tgmySettings();
    res.set("Cache-Control", "public, max-age=30").json({
      state: registrationState(s), opensAt: s.registrationOpensAt, closesAt: s.registrationClosesAt, ageCutoff: s.ageCutoff,
      feeRupees: s.feeRupees, onlinePayment: gateway.configured, certificatePolicy: s.certificatePolicy, paymentTerms: s.paymentTerms,
      videoDeadline: s.videoDeadline, videoSubmissionLink: s.videoSubmissionLink,
    });
  });

  router.get("/tgmy/admin/settings", ...can("tgmy.read"), async (req, res) => {
    parse(z.strictObject({}), req.query);
    const s = await tgmySettings();
    res.json({ ...s, state: registrationState(s), onlinePayment: gateway.configured, defaults: TGMY_DEFAULTS });
  });

  router.put("/tgmy/admin/settings", ...can("tgmy.manage", true), async (req, res) => {
    parse(z.strictObject({}), req.query);
    const { version, ...fields } = parse(tgmySettingsSchema, req.body);
    clearTgmySettingsCache();
    const before = await tgmySettings();
    try {
      const result = await tgmySettingsCollection().updateOne({ _id: SETTINGS_ID, version },
        { $set: { ...fields, version: version + 1, updatedAt: new Date(), updatedBy: res.locals.actor._id } }, { upsert: version === 0 });
      if (!result.modifiedCount && !result.upsertedCount) throw new HttpError(409, "Settings changed. Reload before saving.");
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === 11000) throw new HttpError(409, "Settings changed. Reload before saving.");
      throw error;
    }
    clearTgmySettingsCache();
    const { version: _v, ...previous } = before;
    await audit(req, "TGMY_SETTINGS_UPDATED", "tgmy_settings", SETTINGS_ID, previous, fields);
    const s = await tgmySettings();
    res.json({ ...s, state: registrationState(s), onlinePayment: gateway.configured, defaults: TGMY_DEFAULTS });
  });

  /* ================= Online payment of the registration fee (website) ================= */

  const publicReference = z.strictObject({ reference: z.string().regex(/^NGT-TGM-\d{4}-[A-Z0-9]{8}$/) });

  async function applicant(req: Request, token: unknown) {
    await limit(req, "tgmy-pay-ip", ip(req), 60, 15 * 60_000);
    const { reference } = parse(publicReference, req.params);
    if (!isHex(token) || !compareSecret(tgmyToken(config, reference), token as string)) throw new HttpError(403, "This link is not valid");
    const row = await intake().findOne({ kind: "tgmy", reference, deletedAt: null });
    if (!row) throw new HttpError(404, "Application not found");
    return row;
  }

  /**
   * Marks the entry's payment verified, once: one receipt number per application (unique applicationId and a
   * "not yet verified" filter). Used by Finance (admin), by the website after checkout, and by the webhook.
   */
  async function settle(req: Request | SystemAuditContext, row: Row, input: { amountPaise: number; method: string; transactionRef: string; paidOn: string; gatewayPaymentId?: string }) {
    const now = new Date(), actor = actorOf(req);
    const baseReceipt = readableReference("TGR", row._id.toHexString() + ":receipt");
    let receiptNumber = baseReceipt;
    let payment: Payment | null = null;
    for (let attempt = 0; ; attempt++) {
      try {
        payment = await payments().findOneAndUpdate({ applicationId: row._id, status: "PENDING" }, {
          $set: { status: "VERIFIED", amountPaise: input.amountPaise, method: input.method, transactionRef: input.transactionRef, paidOn: input.paidOn,
            receiptNumber, verifiedAt: now, ...(actor.by && { verifiedBy: actor.by }), verifiedByName: actor.byName, updatedAt: now,
            ...(input.gatewayPaymentId && { gatewayPaymentId: input.gatewayPaymentId }) },
          $setOnInsert: { _id: new ObjectId(), applicationId: row._id, applicationReference: row.reference, createdAt: now },
        }, { upsert: true, returnDocument: "after" });
        break;
      } catch (error) {
        if (!error || typeof error !== "object" || !("code" in error) || error.code !== 11000) throw error;
        const receiptDup = ("keyPattern" in error && Boolean((error.keyPattern as Record<string, unknown> | undefined)?.receiptNumber))
          || ("message" in error && String(error.message ?? "").includes("receiptNumber"));
        if (!receiptDup) return null;
        if (attempt >= 3) throw error;
        receiptNumber = `${baseReceipt}-${randomUUID().slice(0, 4).toUpperCase()}`;
      }
    }
    if (!payment) return null;
    return finishVerifiedPayment(req, row, payment);
  }

  async function finishVerifiedPayment(req: Request | SystemAuditContext, original: Row, payment: Payment) {
    const row = await intake().findOne({ _id: original._id, kind: original.kind, deletedAt: null });
    if (!row) throw new HttpError(503, "Payment confirmation pending");
    if (stageOf(row) !== "PAYMENT_PENDING") return null;
    const receiptNumber = payment.receiptNumber;
    if (!receiptNumber) throw new HttpError(503, "Payment receipt pending");
    const updated = await advance(req, row, row.version, { stage: "REGISTERED", action: "PAYMENT_VERIFIED", note: "Receipt " + receiptNumber + " · " + payment.method + " · " + payment.transactionRef });
    const { ctx, status } = await context();
    const entry = entryOf(row);
    const out = m.registrationConfirmed(entry, { amountPaise: payment.amountPaise, receiptNumber, paidOn: payment.paidOn, receiptLink: status(row.reference) }, ctx);
    const sent = await toPerson(config, row, out, "tgmy:registered", row.data.track === "junior" ? "guardian" : "participant");
    if (sent.some(item => item.startsWith("Email") && !item.endsWith("(not delivered)"))) await payments().updateOne({ _id: payment._id }, { $set: { receiptEmailedAt: new Date() } });
    sent.push(...await toTeam(config, m.internalRecordAlert("Registration fee paid", row.reference, recordLink(config, row)), "tgmy:paid-team"));
    await recordSent(updated, sent);
    void pushNotification({ type: "TGMY", title: "TGMY 2027 registration paid", team: "TGMY 2027",
      message: [row.name, m.trackWord(entry.track), formatInr(payment.amountPaise), receiptNumber].join(" · "), link: "/forms/tgmy?open=" + row._id.toHexString(),
      permission: "tgmy.read", entity: { collection: "forms", id: row._id } });
    return { updated, sent };
  }

  /** Confirms a Razorpay payment against the entry's order: captured, INR, the fee amount and the same order. */
  async function confirmGateway(req: Request | SystemAuditContext, row: Row, paymentId: string) {
    const record = await payments().findOne({ applicationId: row._id });
    if (record?.status === "REFUNDED") return true;
    if (record?.status === "VERIFIED") {
      if (record.gatewayPaymentId && record.gatewayPaymentId !== paymentId) throw new HttpError(400, "Payment does not match this application");
      await finishVerifiedPayment(req, row, record);
      return true;
    }
    if (!record?.orderId) return false;
    const paid = await gateway.call("/payments/" + encodeURIComponent(paymentId), razorpayPayment);
    if (paid.order_id !== record.orderId || paid.currency !== "INR" || paid.amount !== record.amountPaise) throw new HttpError(400, "Payment does not match this application");
    if (paid.status !== "captured") return false;
    await settle(req, row, { amountPaise: paid.amount, method: "Online (Razorpay" + (paid.method ? " · " + paid.method.toUpperCase() : "") + ")", transactionRef: paid.id,
      paidOn: new Date(paid.created_at * 1000 + 330 * 60_000).toISOString().slice(0, 10), gatewayPaymentId: paid.id });
    return true;
  }

  async function paymentState(req: Request, row: Row) {
    let record = await payments().findOne({ applicationId: row._id });
    let failed = false;
    // a payment that went through while the browser closed (or before the webhook arrived) is picked up here
    if (record?.status === "PENDING" && record.orderId && gateway.configured) {
      const list = await gateway.call("/orders/" + encodeURIComponent(record.orderId) + "/payments", z.object({ items: z.array(razorpayPayment) })).catch(() => null);
      const captured = list?.items.find(item => item.status === "captured");
      if (captured) {
        await confirmGateway(req, row, captured.id).catch(() => false);
        record = await payments().findOne({ applicationId: row._id });
      }
      failed = Boolean(list?.items.length && list.items.every(item => item.status === "failed"));
    }
    const s = await tgmySettings(), fresh = await intake().findOne({ _id: row._id }) ?? row;
    const paid = record?.status === "VERIFIED";
    return {
      status: record?.status === "REFUNDED" ? "REFUNDED" as const : paid ? "PAID" as const : failed ? "FAILED" as const : record?.orderId ? "PENDING" as const : "NOT_STARTED" as const,
      reference: row.reference, participant: row.name, track: str(row.data.track), stage: stageOf(fresh),
      amountPaise: record?.amountPaise ?? s.feeRupees * 100, orderReference: record?.orderId,
      receiptNumber: paid || record?.status === "REFUNDED" ? record?.receiptNumber : undefined, paidOn: paid ? record?.paidOn : undefined,
      method: paid ? record?.method : undefined, transactionRef: paid ? record?.transactionRef : undefined,
      receiptEmailed: Boolean(record?.receiptEmailedAt), canPay: !paid && record?.status !== "REFUNDED" && registrationState(s) === "open" && gateway.configured,
      registrationState: registrationState(s), onlinePayment: gateway.configured,
    };
  }

  router.post("/tgmy/registrations/:reference/payment/order", async (req, res) => {
    const body = parse(z.strictObject({ token: z.string().max(80) }), req.body);
    const row = await applicant(req, body.token);
    const settings = await tgmySettings();
    const record = await payments().findOne({ applicationId: row._id });
    if (record?.status === "VERIFIED" || record?.status === "REFUNDED") { res.json(await paymentState(req, row)); return; }
    // coming back after a payment that went through but was never confirmed here: settle it, never charge again
    if (record?.orderId) {
      const state = await paymentState(req, row);
      if (state.status === "PAID" || state.status === "REFUNDED") { res.json(state); return; }
    }
    // closure is enforced on payment too, and the age, the track and a second fee are checked again before charging
    ensureOpen(settings);
    checkEntry(settings, row.data.track as Track, str(row.data.dob));
    await refusePaidTwice(row.name, row.data);
    if (!gateway.configured) throw new HttpError(503, "Online payment is not available right now. Please contact the championship team.");
    const feePaise = settings.feeRupees * 100;
    // a retry reuses the same order, so one entry never has two open orders for the fee
    let orderId = record?.orderId && record.amountPaise === feePaise ? record.orderId : undefined;
    if (!orderId) {
      const order = await gateway.call("/orders", z.object({ id: z.string(), amount: z.number(), currency: z.string() }),
        { amount: feePaise, currency: "INR", receipt: "tgm_" + row._id.toHexString(), notes: { application: row.reference, purpose: "TGMY 2027 registration fee" } });
      if (order.amount !== feePaise || order.currency !== "INR") throw new HttpError(503, "Payment provider temporarily unavailable");
      orderId = order.id;
      const now = new Date();
      await payments().updateOne({ applicationId: row._id, status: "PENDING" }, {
        $set: { orderId, amountPaise: feePaise, method: "Online (Razorpay)", updatedAt: now },
        $setOnInsert: { _id: new ObjectId(), applicationId: row._id, applicationReference: row.reference, status: "PENDING", transactionRef: "", paidOn: "", createdAt: now },
      }, { upsert: true });
      await audit(req, "TGMY_PAYMENT_ORDER", "tgmy", row._id.toHexString(), undefined, { orderId });
    }
    res.json({ ...await paymentState(req, row), checkout: { key: config.RAZORPAY_KEY_ID, orderId, amountPaise: feePaise,
      name: m.recipientOf(row.data, row.name), email: row.email, contact: row.mobile } });
  });

  mountFeeResume(router, config, tgmyFeeForm, async (req, _id) => (await paymentState(req, await load("tgmy", _id))).status);

  router.post("/tgmy/registrations/:reference/payment/verify", async (req, res) => {
    const body = parse(z.strictObject({ token: z.string().max(80), orderId: z.string().regex(/^order_[A-Za-z0-9]+$/).max(64),
      paymentId: z.string().regex(/^pay_[A-Za-z0-9]+$/).max(64), signature: z.string().regex(/^[\da-f]{64}$/i) }), req.body);
    const row = await applicant(req, body.token);
    const record = await payments().findOne({ applicationId: row._id });
    if (record?.orderId !== body.orderId) throw new HttpError(400, "Payment does not match this application");
    if (!config.RAZORPAY_KEY_SECRET || !compareSecret(hmac(config.RAZORPAY_KEY_SECRET, body.orderId + "|" + body.paymentId), body.signature.toLowerCase())) {
      throw new HttpError(400, "Invalid payment confirmation");
    }
    await confirmGateway(req, row, body.paymentId);
    res.json(await paymentState(req, row));
  });

  router.get("/tgmy/registrations/:reference", async (req, res) => {
    const query = parse(z.strictObject({ token: z.string().max(80) }), req.query);
    res.json(await paymentState(req, await applicant(req, query.token)));
  });

  // Printable receipt (the "Download your receipt" link of TGMY-04 opens the website page, which links here)
  router.get("/tgmy/registrations/:reference/receipt", async (req, res) => {
    const query = parse(z.strictObject({ token: z.string().max(80) }), req.query);
    const row = await applicant(req, query.token);
    const record = await payments().findOne({ applicationId: row._id });
    if (!record?.receiptNumber || record.status === "PENDING") throw new HttpError(404, "No receipt yet: the fee has not been verified");
    const html = renderEmail(m.receiptLetter(entryOf(row), { amountPaise: record.amountPaise, receiptNumber: record.receiptNumber, paidOn: record.paidOn,
      method: record.method, transactionRef: record.transactionRef }).spec, "download").html;
    res.set("Content-Security-Policy", "default-src 'none'; img-src data:; style-src 'unsafe-inline'; frame-ancestors 'none'").type("html").send(html);
  });

  // One Razorpay webhook serves the whole account (…/api/v1/payments/webhooks/razorpay, in donations.ts): it hands every
  // paid order here. Returns false when the order is not a TGMY fee. Settling is idempotent.
  async function onPayment(req: Request | SystemAuditContext, payment: { id: string; order_id: string }) {
    const record = await payments().findOne({ orderId: payment.order_id });
    const row = record && await intake().findOne({ _id: record.applicationId, kind: "tgmy" });
    if (!record) return false;
    if (!row) throw new HttpError(503, "Payment confirmation pending");
    try { if (!await confirmGateway(req, row, payment.id)) throw new HttpError(503, "Payment confirmation pending"); } catch (error) {
      if (!(error instanceof HttpError) || error.status !== 400) throw error;
      await auditAny(req, "TGMY_WEBHOOK_MISMATCH", "tgmy", undefined, undefined, { orderId: payment.order_id });
    }
    return true;
  }

  /* ================= Registrations: selection stages (admin) ================= */

  router.get("/tgmy/admin/registrations/:id", ...can("tgmy.read"), async (req, res) => {
    const row = await load("tgmy", id(req));
    const s = await tgmySettings();
    const finalists = await intake().countDocuments({ kind: "tgmy", deletedAt: null, "data.track": row.data.track, "tgmy.stage": { $in: ["FINALIST", "AWARDED"] } });
    res.json({ workflow: showWorkflow(row), payment: showPayment(await payments().findOne({ applicationId: row._id })),
      video: { ready: Boolean(s.videoDeadline && s.videoSubmissionLink), deadline: s.videoDeadline, link: s.videoSubmissionLink, open: Boolean(s.videoDeadline) && new Date() < istInstant(s.videoDeadline || "2000-01-01T00:00") },
      finalists, status: siteLinks(config, s).status(row.reference) });
  });

  const slot = { date: z.iso.date(), time, link: https };
  const stepInput = z.discriminatedUnion("action", [
    z.strictObject({ action: z.literal("VIDEO_INSTRUCTIONS") }),
    z.strictObject({ action: z.literal("VIDEO_REMINDER") }),
    z.strictObject({ action: z.literal("VIDEO_RECEIVED"), videoReference: text(2, 80) }),
    z.strictObject({ action: z.literal("CORRECTION"), reason: text(3, 300), instructions: text(3, 600), link: https, deadline: istDateTime }),
    z.strictObject({ action: z.literal("SHORTLISTED"), ...slot }),
    z.strictObject({ action: z.literal("NOT_SHORTLISTED") }),
    z.strictObject({ action: z.literal("VIVA_REMINDER"), ...slot }),
    z.strictObject({ action: z.literal("FINALIST"), link: https }),
    z.strictObject({ action: z.literal("NOT_SELECTED") }),
    z.strictObject({ action: z.literal("FINALE_REMINDER"), ...slot }),
    z.strictObject({ action: z.literal("AWARD"), title: text(2, 120), details: text(2, 300), link: https }),
    z.strictObject({ action: z.literal("SCHEDULE_CHANGE"), stage: z.enum(["Practical and Viva", "Grand Finale"]), schedule: text(3, 120), venue: text(3, 200), link: https }),
    z.strictObject({ action: z.literal("NOTE"), note: text(2, 500) }),
  ]);
  /** Stages an action may start from, the stage it moves to (if any) and the label kept on the history */
  const rules: Record<z.infer<typeof stepInput>["action"], { from: Stage[]; to?: Stage }> = {
    VIDEO_INSTRUCTIONS: { from: ["REGISTERED"] }, VIDEO_REMINDER: { from: ["REGISTERED"] }, VIDEO_RECEIVED: { from: ["REGISTERED"], to: "VIDEO_RECEIVED" },
    CORRECTION: { from: ["REGISTERED", "VIDEO_RECEIVED", "SHORTLISTED", "FINALIST"] },
    SHORTLISTED: { from: ["VIDEO_RECEIVED"], to: "SHORTLISTED" }, NOT_SHORTLISTED: { from: ["REGISTERED", "VIDEO_RECEIVED"], to: "NOT_SHORTLISTED" },
    VIVA_REMINDER: { from: ["SHORTLISTED"] }, FINALIST: { from: ["SHORTLISTED"], to: "FINALIST" }, NOT_SELECTED: { from: ["SHORTLISTED"], to: "NOT_SELECTED" },
    FINALE_REMINDER: { from: ["FINALIST"] }, AWARD: { from: ["FINALIST"], to: "AWARDED" },
    SCHEDULE_CHANGE: { from: ["SHORTLISTED", "FINALIST", "AWARDED"] }, NOTE: { from: [...stages] },
  };

  router.post("/tgmy/admin/registrations/:id/step", ...can("tgmy.update"), async (req, res) => {
    const { version, ...input } = parse(z.object({ version: z.number().int().min(0) }).and(stepInput), req.body) as z.infer<typeof stepInput> & { version: number };
    const row = await load("tgmy", id(req));
    const stage = stageOf(row), rule = rules[input.action];
    if (!rule.from.includes(stage)) throw new HttpError(409, stage === "PAYMENT_PENDING" ? "This entry is not paid yet" : "This step does not apply at the current stage");
    const { ctx, settings } = await context();
    const entry = entryOf(row);
    let message: m.Message | null = null, note: string | undefined, set: Record<string, unknown> = {};
    switch (input.action) {
      case "VIDEO_INSTRUCTIONS":
      case "VIDEO_REMINDER":
        if (!settings.videoDeadline || !settings.videoSubmissionLink) throw new HttpError(409, "Set the approved video deadline and submission link in Event Settings first");
        if (new Date() >= istInstant(settings.videoDeadline)) throw new HttpError(409, "The video deadline has passed");
        message = input.action === "VIDEO_INSTRUCTIONS" ? m.videoInstructions(entry, ctx) : m.videoReminder(entry, ctx);
        set = { ["sent." + input.action]: new Date() };
        break;
      case "VIDEO_RECEIVED": message = m.videoReceived(entry, input.videoReference); set = { videoReference: input.videoReference }; note = "Video reference " + input.videoReference; break;
      case "CORRECTION": message = m.correctionRequested(entry, input, ctx); note = input.reason; break;
      case "SHORTLISTED": message = m.shortlisted(entry, input); set = { practical: { date: input.date, time: input.time, link: input.link } }; note = "Reporting " + input.date + " " + input.time; break;
      case "NOT_SHORTLISTED": message = m.notShortlisted(entry); break;
      case "VIVA_REMINDER": message = m.vivaReminder(entry, input); set = { practical: { date: input.date, time: input.time, link: input.link } }; break;
      case "FINALIST": {
        const count = await intake().countDocuments({ kind: "tgmy", deletedAt: null, "data.track": row.data.track, "tgmy.stage": { $in: ["FINALIST", "AWARDED"] } });
        if (count >= 10) throw new HttpError(409, "The Jury selects 10 finalists per track. This track already has 10.");
        message = m.finalist(entry, input.link); set = { finaleLink: input.link }; break;
      }
      case "NOT_SELECTED": message = m.notSelected(entry); break;
      case "FINALE_REMINDER": message = m.finaleReminder(entry, input, ctx); set = { finale: { date: input.date, time: input.time, link: input.link } }; break;
      case "AWARD": message = m.award(entry, input, ctx); set = { award: input.title }; note = input.title + " · " + input.details; break;
      case "SCHEDULE_CHANGE":
        if (input.stage === "Practical and Viva" && stage !== "SHORTLISTED") throw new HttpError(409, "Only shortlisted entrants attend the Practical and Viva");
        if (input.stage === "Grand Finale" && stage === "SHORTLISTED") throw new HttpError(409, "Only finalists attend the Grand Finale");
        message = m.scheduleChange(entry, input, ctx); note = input.stage + " · " + input.schedule + " · " + input.venue; break;
      case "NOTE": note = input.note; break;
    }
    const updated = await advance(req, row, version, { stage: rule.to, action: input.action, note, set });
    const sent = message ? await toPerson(config, row, message, "tgmy:" + input.action.toLowerCase(), row.data.track === "junior" ? "guardian" : "participant") : [];
    await recordSent(updated, sent);
    res.json(reply(updated, sent));
  });

  /* ================= Finance: fee record, notices and refunds ================= */

  const PAYMENT_METHODS = ["UPI", "Bank transfer", "Card", "Cheque", "Cash", "Other"] as const;
  router.post("/tgmy/admin/registrations/:id/payment/verify", ...can("tgmyFinance.update"), async (req, res) => {
    const input = parse(z.strictObject({ amountRupees: z.number().int().min(1).max(100_000), method: z.enum(PAYMENT_METHODS), transactionRef: text(3, 80),
      paidOn: z.iso.date().refine(day => day <= india() && day >= india(-366), "Choose a payment date within the last year") }), req.body);
    const row = await load("tgmy", id(req));
    if (stageOf(row) !== "PAYMENT_PENDING") throw new HttpError(409, "This entry is already paid");
    const done = await settle(req, row, { amountPaise: input.amountRupees * 100, method: input.method, transactionRef: input.transactionRef, paidOn: input.paidOn });
    if (!done) throw new HttpError(409, "This payment is already verified. The receipt was issued once.");
    res.json(reply(done.updated, done.sent));
  });

  // TGMY-05 / TGMY-06: only after Finance checked the provider status (the templates' sending rules)
  router.post("/tgmy/admin/registrations/:id/payment/notice", ...can("tgmyFinance.update"), async (req, res) => {
    const input = parse(z.strictObject({ notice: z.enum(["PENDING", "FAILED"]) }), req.body);
    const row = await load("tgmy", id(req));
    if (stageOf(row) !== "PAYMENT_PENDING") throw new HttpError(409, "This entry is already paid");
    const record = await payments().findOne({ applicationId: row._id });
    if (!record?.orderId) throw new HttpError(409, "No online payment was started for this entry");
    const { ctx, status, settings } = await context();
    if (input.notice === "FAILED" && registrationState(settings) !== "open") throw new HttpError(409, "Registration is closed, so a retry cannot be offered");
    const entry = entryOf(row);
    const message = input.notice === "PENDING" ? m.paymentPending(entry, { orderReference: record.orderId, statusLink: status(row.reference) }, ctx)
      : m.paymentFailed(entry, { orderReference: record.orderId, retryLink: status(row.reference) }, ctx);
    const updated = await advance(req, row, undefined, { action: input.notice === "PENDING" ? "PAYMENT_PENDING_NOTICE" : "PAYMENT_FAILED_NOTICE", note: record.orderId });
    const sent = await toPerson(config, row, message, "tgmy:payment-" + input.notice.toLowerCase(), row.data.track === "junior" ? "guardian" : "participant");
    await recordSent(updated, sent);
    res.json(reply(updated, sent));
  });

  // TGMY-26: recorded once the provider confirms the refund (the refund itself is made in the Razorpay dashboard)
  router.post("/tgmy/admin/registrations/:id/refund", ...can("tgmyFinance.update", "refund"), async (req, res) => {
    const input = parse(z.strictObject({ version: z.number().int().min(0), amountRupees: z.number().int().min(1).max(100_000), refundReference: text(3, 80) }), req.body);
    const row = await load("tgmy", id(req));
    const record = await payments().findOne({ applicationId: row._id, status: "VERIFIED" });
    if (!record) throw new HttpError(409, "Only a verified payment can be refunded");
    if (input.amountRupees * 100 > record.amountPaise) throw new HttpError(400, "The refund cannot be more than the fee paid");
    const actor = actorOf(req);
    const refund = { amountPaise: input.amountRupees * 100, reference: input.refundReference, at: new Date(), byName: actor.byName };
    const changed = await payments().updateOne({ _id: record._id, status: "VERIFIED" }, { $set: { status: "REFUNDED", refund, updatedAt: new Date() } });
    if (!changed.modifiedCount) throw new HttpError(409, "This payment changed. Reload before saving.");
    const updated = await advance(req, row, input.version, { stage: "REFUNDED", action: "REFUNDED", note: formatInr(refund.amountPaise) + " · " + refund.reference });
    const { ctx, status } = await context();
    const sent = await toPerson(config, row, m.refundProcessed(entryOf(row), { amountPaise: refund.amountPaise, refundReference: refund.reference, statusLink: status(row.reference) }, ctx),
      "tgmy:refund", row.data.track === "junior" ? "guardian" : "participant");
    await recordSent(updated, sent);
    res.json(reply(updated, sent));
  });

  /* ================= Enquiries ================= */

  router.get("/tgmy/admin/enquiries/:id", ...can("tgmyEnquiry.read"), async (req, res) => {
    res.json({ workflow: showWorkflow(await load("tgmyEnquiry", id(req))) });
  });

  // TGMY-23: the assigned member's reviewed answer or next action
  router.post("/tgmy/admin/enquiries/:id/reply", ...can("tgmyEnquiry.update"), async (req, res) => {
    const input = parse(z.strictObject({ version: z.number().int().min(0), summary: text(5, 1000), nextStep: text(0, 500).optional() }), req.body);
    const row = await load("tgmyEnquiry", id(req));
    const updated = await advance(req, row, input.version, { stage: "REPLIED", status: "IN_PROGRESS", action: "ENQUIRY_REPLIED", note: input.summary });
    const { ctx } = await context();
    const sent = await toPerson(config, row, m.enquiryReply({ reference: row.reference, name: row.name, role: (str(row.data.role) || "Participant") as m.Role },
      { summary: input.summary, nextStep: input.nextStep ?? "" }, ctx), "tgmy:enquiry-reply", "enquirer");
    await recordSent(updated, sent);
    res.json(reply(updated, sent));
  });

  /* ================= Broadcasts ================= */
  // One message to a whole list, in the background. Each record keeps the date it got the message, so a broadcast that
  // is started twice (or stopped by a restart) never sends anyone the same message twice.

  let running: string | null = null;
  async function broadcast(req: Request, label: string, rows: Row[], key: string, build: (row: Row) => m.Message | null) {
    if (running) throw new HttpError(409, "Another TGMY broadcast is still sending (" + running + ")");
    running = label;
    const actor = actorOf(req);
    await audit(req, "TGMY_BROADCAST_STARTED", "tgmy", undefined, undefined, { message: key, recipients: rows.length });
    void (async () => {
      let delivered = 0;
      try {
        for (const row of rows) {
          const message = build(row);
          if (!message) continue;
          const claimed = await intake().updateOne({ _id: row._id, ["tgmy.sent." + key]: { $exists: false } }, { $set: { ["tgmy.sent." + key]: new Date() } });
          if (!claimed.modifiedCount) continue;
          const sent = await toPerson(config, row, message, "tgmy:" + key.toLowerCase(), row.kind === "tgmy" && row.data.track === "junior" ? "guardian" : "contact", "optional");
          await intake().updateOne({ _id: row._id }, { $push: { "tgmy.history": { at: new Date(), ...actor, action: key + "_SENT", sent } } });
          if (sent.some(item => !item.endsWith("(not delivered)"))) delivered++;
        }
      } finally {
        running = null;
        log.info({ event: "tgmy_broadcast_finished", message: key, recipients: rows.length, delivered });
      }
    })();
    return rows.length;
  }

  router.get("/tgmy/admin/broadcasts", ...can("tgmyUpdate.read"), async (req, res) => {
    parse(z.strictObject({}), req.query);
    const count = (filter: Record<string, unknown>) => intake().countDocuments({ deletedAt: null, ...filter });
    const [updates, open, reminder, paid, thanks, followUp] = await Promise.all([
      count({ kind: "tgmyUpdate" }), count({ kind: "tgmyUpdate", "tgmy.sent.OPEN": { $exists: true } }), count({ kind: "tgmyUpdate", "tgmy.sent.REMINDER": { $exists: true } }),
      count({ kind: "tgmy", "tgmy.stage": PAID_STAGE }),
      count({ kind: "tgmy", "tgmy.sent.THANK_YOU": { $exists: true } }), count({ kind: "tgmy", "tgmy.sent.FOLLOW_UP": { $exists: true } }),
    ]);
    res.json({ running, state: registrationState(await tgmySettings()), updates, sent: { OPEN: open, REMINDER: reminder, THANK_YOU: thanks, FOLLOW_UP: followUp }, paidEntries: paid });
  });

  router.post("/tgmy/admin/broadcasts", ...can("tgmyUpdate.manage", true), async (req, res) => {
    const input = parse(z.discriminatedUnion("message", [
      z.strictObject({ message: z.literal("OPEN") }),
      z.strictObject({ message: z.literal("REMINDER") }),
      z.strictObject({ message: z.literal("THANK_YOU"), link: https, audience: z.enum(["ALL_PAID", "ATTENDED"]) }),
      z.strictObject({ message: z.literal("FOLLOW_UP"), link: https, audience: z.enum(["ALL_PAID", "ATTENDED"]) }),
    ]), req.body);
    const { ctx, settings } = await context();
    const state = registrationState(settings);
    let rows: Row[];
    let build: (row: Row) => m.Message | null;
    if (input.message === "OPEN" || input.message === "REMINDER") {
      // TGMY-02 only once the live link is active; TGMY-03 only while open, never to anyone who already has an entry
      if (state !== "open") throw new HttpError(409, "Registration is not open");
      rows = await intake().find({ kind: "tgmyUpdate", deletedAt: null, ["tgmy.sent." + input.message]: { $exists: false } }).limit(5000).toArray();
      if (input.message === "REMINDER") {
        const entered = new Set((await intake().find({ kind: "tgmy", deletedAt: null }).project<{ email: string }>({ email: 1 }).toArray()).map(item => item.email));
        rows = rows.filter(row => !entered.has(row.email));
      }
      build = row => input.message === "OPEN" ? m.registrationOpen(row.name, ctx) : m.deadlineReminder(row.name, ctx);
    } else {
      const attended: Stage[] = ["SHORTLISTED", "NOT_SELECTED", "FINALIST", "AWARDED"];
      rows = await intake().find({ kind: "tgmy", deletedAt: null, ["tgmy.sent." + input.message]: { $exists: false },
        "tgmy.stage": input.audience === "ATTENDED" ? { $in: attended } : PAID_STAGE }).limit(5000).toArray();
      // Junior messages go to the parent or guardian (template rule): the contact details on a Junior entry are theirs
      build = row => input.message === "THANK_YOU" ? m.thankYou(m.recipientOf(row.data, row.name), input.link) : m.impactFollowUp(m.recipientOf(row.data, row.name), input.link);
    }
    const queued = await broadcast(req, input.message, rows, input.message, build);
    res.status(202).json({ queued });
  });

  async function onRefund(ctx: Request | SystemAuditContext, refund: { id: string; payment_id: string; amount?: number }) {
    const record = await payments().findOne({ $or: [{ gatewayPaymentId: refund.payment_id }, { transactionRef: refund.payment_id }] });
    if (!record) return false;
    const paid = await gateway.call("/payments/" + encodeURIComponent(refund.payment_id), razorpayPayment.extend({ amount_refunded: z.number().int() }));
    const full = paid.amount_refunded >= record.amountPaise;
    const refundInfo = { amountPaise: paid.amount_refunded, reference: refund.id, at: new Date(), byName: "Razorpay Webhook" };
    const changed = await payments().updateOne({ _id: record._id, ...(full ? { status: "VERIFIED" } : {
      status: "VERIFIED", $or: [{ partialRefundPaise: { $exists: false } }, { partialRefundPaise: { $lt: paid.amount_refunded } }]
    }) }, { $set: {
      ...(full ? { status: "REFUNDED", refund: refundInfo } : { partialRefundPaise: paid.amount_refunded }), updatedAt: new Date()
    } });
    if (full && changed.modifiedCount) {
      await auditAny(ctx, "TGMY_REFUNDED", "tgmy", record.applicationId.toHexString(), undefined, { paymentId: refund.payment_id, refundId: refund.id });
    }
    return true;
  }

  return { router, onPayment, onRefund };
}
