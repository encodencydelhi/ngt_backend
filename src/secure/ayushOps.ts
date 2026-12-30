// Ayush Mitra operations after the website form (handoff workbook, stages 1 and 2):
//  • a service request is shared with one active provider chosen by service, area and availability, only when the
//    customer agreed to share their contact details; or closed as "no provider"; then the outcome is recorded.
//    NGT never confirms a booking itself: the provider does, and Ops records what the provider reports.
//  • a provider application can get a question from Registration, a payment record from Finance (kept separately,
//    one per application, verified once with one receipt), and is activated by Registration only after that.
// Every step is version-checked, audited and added to the record's history, so one reference can be traced from the
// form to the provider follow-up. Permissions: ayush.* (Booking), ayushProvider.* (Registration), ayushFinance.*.
import { randomUUID } from "node:crypto";
import { Router, type Request } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import type { Config } from "./env.ts";
import type { Permission, createAuth } from "./auth.ts";
import { compareSecret, readableReference } from "./crypto.ts";
import { hmac, razorpay, razorpayPayment as gatewayPayment } from "./razorpay.ts";
import { formatInr, type Letter } from "./emailTemplates.ts";
import { pushNotification } from "./notifications.ts";
import { ip, limit } from "./rate.ts";
import { HttpError, parse } from "./http.ts";
import { audit, auditAny, database, type Staff, type SystemAuditContext } from "./store.ts";
import { sendLetter } from "./mail.ts";
import { contactPhone, siteSettings } from "./siteSettings.ts";
import { teamInbox } from "./teamInbox.ts";
import { sendManaged } from "./messageTemplates/delivery.ts";
import { alertTeam } from "./whatsapp.ts";
import { email as emailAddress, mobile, name, objectId, text } from "./validation.ts";
import { mountFeeResume, pick, sameName, type FeeDetails, type FeeForm } from "./feeResume.ts";
import { ensureFormOpen, formStatus } from "./formSettings.ts";
import * as message from "./ayushMessages.ts";

export const requestStages = ["NEW", "SHARED", "NO_PROVIDER", "CONFIRMED", "NOT_BOOKED"] as const;
export const providerStages = ["SUBMITTED", "INFO_REQUESTED", "PAYMENT_PENDING", "PAYMENT_VERIFIED", "ACTIVE"] as const;
type Step = { at: Date; by?: ObjectId; byName: string; action: string; note?: string; sent?: string[] };
type Workflow = { stage: string; providerId?: ObjectId; providerName?: string; providerReference?: string; activatedAt?: Date; history?: Step[] };
type Row = {
  _id: ObjectId; kind: "ayush" | "ayushProvider"; reference: string; name: string; email: string; mobile?: string;
  data: Record<string, unknown>; status: "NEW" | "IN_PROGRESS" | "CLOSED"; version: number; deletedAt: Date | null;
  updatedAt: Date; updatedBy?: ObjectId; ayush?: Workflow;
};
type Payment = {
  _id: ObjectId; applicationId: ObjectId; applicationReference: string; status: "PENDING" | "VERIFIED";
  amountPaise: number; method: string; transactionRef: string; paidOn: string; receiptNumber?: string;
  createdAt: Date; createdBy: ObjectId; updatedAt: Date; updatedBy: ObjectId; verifiedAt?: Date; verifiedBy?: ObjectId; verifiedByName?: string;
  receiptEmailedAt?: Date; orderId?: string; gatewayPaymentId?: string; partialRefundPaise?: number; refundedAt?: Date; refundReference?: string;
};

const intake = () => database().collection<Row>("ngt_public_intake");
const payments = () => database().collection<Payment>("ngt_ayush_payments");

export async function ayushIndexes() {
  await Promise.all([
    payments().createIndex({ applicationId: 1 }, { unique: true }),
    payments().createIndex({ receiptNumber: 1 }, { unique: true, sparse: true }),
    payments().createIndex({ orderId: 1 }, { sparse: true }),
    intake().createIndex({ kind: 1, "ayush.stage": 1, deletedAt: 1 }),
  ]);
}

/** The provider registration fee charged now (Admin → Ayush Mitra Form Settings) */
const providerFeePaise = async () => (await formStatus("ayushProvider")).feeRupees * 100;
/** Lets the browser that submitted an application pay its fee and see the payment status. */
export const ayushPayToken = (config: Pick<Config, "DATA_ENCRYPTION_KEY">, reference: string) => hmac(config.DATA_ENCRYPTION_KEY, "ayush-pay:" + reference);
const PAID_STAGES = ["PAYMENT_VERIFIED", "ACTIVE"];

/** The provider application on the Ayush Mitra page. The registration fee is paid right after it. */
export const ayushProviderSchema = z.strictObject({
  fullName: name, mobile, email: emailAddress, area: text(2, 90), services: text(2, 160),
  qualifications: text(2, 160), whatsappOptIn: z.boolean().optional(), consent: z.literal(true)
});

/** A provider pays the registration fee once: refuses the same name and email when an application is paid and not refunded */
async function refusePaidTwice(provider: string, address: string) {
  const paid = (await intake().find({ kind: "ayushProvider", email: address, deletedAt: null, "ayush.stage": { $in: PAID_STAGES } }).limit(20).toArray())
    .filter(row => sameName(row.name, provider));
  if (!paid.length) return;
  const refunded = await payments().find({ applicationId: { $in: paid.map(row => row._id) }, refundedAt: { $exists: true } }).toArray();
  if (paid.some(row => !refunded.some(payment => payment.applicationId.equals(row._id)))) {
    throw new HttpError(409, "This provider is already registered and the fee is paid. The receipt was sent to this email address.");
  }
}

/** Checked before a provider application is saved */
export async function ayushBeforeSave(kind: string, data: Record<string, unknown>) {
  if (kind !== "ayushProvider") return;
  await ensureFormOpen("ayushProvider");
  await refusePaidTwice(String(data.fullName), String(data.email));
}

export const ayushDetails = (data: Record<string, unknown>): FeeDetails =>
  ({ name: String(data.fullName), email: String(data.email), mobile: String(data.mobile), data });

/** Coming back to an unpaid application (src/secure/feeResume.ts) */
export const ayushFeeForm: FeeForm = {
  path: "/ayush-mitra/providers", entity: "ayushProvider", reference: /^NGT-AYP-\d{4}-[A-Z0-9]{8}$/, history: "ayush.history",
  match: { kind: "ayushProvider" }, unpaid: { "ayush.stage": { $nin: PAID_STAGES } },
  payToken: ayushPayToken,
  same: (a, b) => sameName(a.name, b.name),
  fields: ({ data }) => pick(data, ["fullName", "mobile", "email", "area", "services", "qualifications", "whatsappOptIn"]),
  detail: ({ data }) => str(data.services),
  async parse(input) {
    const data = parse(ayushProviderSchema, input);
    await ayushBeforeSave("ayushProvider", data);
    return ayushDetails(data);
  },
};
const PAYMENT_METHODS = ["UPI", "Bank transfer", "Card", "Cheque", "Cash", "Other"] as const;
const india = (days = 0) => new Date(Date.now() + 330 * 60_000 + days * 86_400_000).toISOString().slice(0, 10);
const note = text(0, 500).optional();
const versioned = { version: z.number().int().min(0) };
const paymentFields = {
  amountRupees: z.number().int().min(1).max(100_000),
  method: z.enum(PAYMENT_METHODS),
  transactionRef: text(3, 80),
  paidOn: z.iso.date().refine(day => day <= india() && day >= india(-366), "Choose a payment date within the last year"),
};
const str = (value: unknown) => typeof value === "string" ? value.trim() : "";
const lower = (value: unknown) => str(value).toLowerCase();
const stageOf = (row: Row) => row.ayush?.stage ?? (row.kind === "ayush" ? "NEW" : "SUBMITTED");
const cityOf = (area: unknown) => lower(area).split(",")[0].replace(/\b\d{6}\b/, "").trim();
const pinOf = (area: unknown) => /\b[1-9]\d{5}\b/.exec(str(area))?.[0] ?? "";

/** How well an active provider fits a request: the service is among their services, and the city or PIN matches. */
export function providerFit(request: Pick<Row, "data">, provider: Pick<Row, "data">) {
  const service = lower(request.data.service), offered = lower(provider.data.services);
  const serviceMatch = Boolean(service && offered && offered.split(/[,/;&]| and /).some(item => item.trim() && (service.includes(item.trim()) || item.includes(service))));
  const [cityA, cityB, pinA, pinB] = [cityOf(request.data.area), cityOf(provider.data.area), pinOf(request.data.area), pinOf(provider.data.area)];
  const areaMatch = Boolean((pinA && pinA === pinB) || (cityA && cityB && (cityA === cityB || cityA.includes(cityB) || cityB.includes(cityA))));
  return { serviceMatch, areaMatch };
}

function showWorkflow(row: Row) {
  const w = row.ayush;
  return {
    stage: stageOf(row), providerId: w?.providerId, providerName: w?.providerName, providerReference: w?.providerReference, activatedAt: w?.activatedAt,
    history: (w?.history ?? []).map(step => ({ at: step.at, byName: step.byName, action: step.action, note: step.note, sent: step.sent ?? [] })),
  };
}

function showPayment(payment: Payment | null) {
  return payment && {
    status: payment.status, amountPaise: payment.amountPaise, method: payment.method, transactionRef: payment.transactionRef, paidOn: payment.paidOn,
    receiptNumber: payment.receiptNumber, verifiedAt: payment.verifiedAt, verifiedByName: payment.verifiedByName, receiptEmailedAt: payment.receiptEmailedAt,
  };
}

export function createAyushOps(config: Config, auth: ReturnType<typeof createAuth>) {
  const router = Router();
  const can = (permission: Permission) => auth.requirePermission(permission);
  const id = (req: Request) => new ObjectId(parse(z.strictObject({ id: objectId }), req.params).id);
  const adminLink = (kind: Row["kind"], row: Row) => config.ADMIN_ORIGIN.replace(/\/$/, "") + "/forms/" + kind + "?open=" + row._id.toHexString();
  // no signed-in person: the website checkout or the Razorpay webhook
  const actorOf = (req: Request | SystemAuditContext) => { const actor = "systemActor" in req ? undefined : req.res?.locals.actor as Staff | undefined;
    return actor ? { by: actor._id, byName: (actor.first_name + " " + actor.last_name).trim() } : { byName: "systemActor" in req ? req.systemActor : "Online payment (Razorpay)" }; };
  const gateway = razorpay(config);

  async function load(kind: Row["kind"], _id: ObjectId) {
    const row = await intake().findOne({ _id, kind, deletedAt: null });
    if (!row) throw new HttpError(404, "Record not found");
    return row;
  }

  /**
   * Moves a record to its next stage and logs the step. With a version, the save fails if someone changed the record
   * meanwhile (Booking and Registration screens); without one (payment steps by Finance) it applies to the latest.
   */
  async function advance(req: Request | SystemAuditContext, row: Row, version: number | undefined, change: { stage: string; set?: Partial<Workflow>; status?: Row["status"]; action: string; note?: string }) {
    const step: Step = { at: new Date(), ...actorOf(req), action: change.action, ...(change.note && { note: change.note }) };
    const set: Record<string, unknown> = { "ayush.stage": change.stage, updatedAt: step.at, ...(step.by && { updatedBy: step.by }), ...(change.status && { status: change.status }) };
    for (const [key, value] of Object.entries(change.set ?? {})) set["ayush." + key] = value;
    const updated = await intake().findOneAndUpdate({ _id: row._id, kind: row.kind, deletedAt: null, ...(version !== undefined && { version }) },
      { $set: set, $push: { "ayush.history": step }, $inc: { version: 1 } }, { returnDocument: "after" });
    if (!updated) throw new HttpError(409, "Record changed. Reload before saving.");
    await auditAny(req, "AYUSH_" + change.action, row.kind, row._id.toHexString(), { stage: stageOf(row) }, { stage: change.stage, ...(change.note && { note: change.note }) });
    return updated;
  }

  /** Sends what the step needs and writes "who got what" on the step, so the history shows it. */
  async function deliver(row: Row, jobs: Array<[label: string, job: (() => Promise<unknown>) | false]>) {
    const sent: string[] = [];
    for (const [label, job] of jobs) {
      if (!job) continue;
      const ok = await job().then(result => result !== false, () => false);
      sent.push(label + (ok ? "" : " (not delivered)"));
    }
    // row is the record just returned by advance(), so its last history step is the one this delivery belongs to
    const last = (row.ayush?.history?.length ?? 0) - 1;
    if (sent.length && last >= 0) await intake().updateOne({ _id: row._id }, { $set: { ["ayush.history." + last + ".sent"]: sent } });
    return sent;
  }

  async function channels() {
    const settings = await siteSettings(config);
    return { ...settings.notifications, phone: contactPhone(settings, config) };
  }
  const email = (to: string, letter: Letter) => to ? () => sendLetter(config, to, letter) : false;
  // WhatsApp only to people who agreed to it on their form (sending rules of the message examples)
  const whatsapp = (row: Row, text: string, label: string, allowed: boolean) =>
    allowed && row.mobile && row.data.whatsappOptIn === true ? () => sendManaged(config, row.mobile!, text, label, "wa.ayush.visitor", { name: row.name, reference: row.reference }, undefined, { optedIn: true }) : false;

  /* ================= Booking: service requests ================= */

  router.get("/ayush-mitra/admin/requests/:id", ...can("ayush.read"), async (req, res) => {
    const row = await load("ayush", id(req));
    const active = await intake().find({ kind: "ayushProvider", deletedAt: null, "ayush.stage": "ACTIVE" }).sort({ name: 1 }).limit(500).toArray();
    const providers = active.map(provider => ({
      id: provider._id, name: provider.name, reference: provider.ayush?.providerReference ?? provider.reference,
      services: str(provider.data.services), area: str(provider.data.area), ...providerFit(row, provider),
    })).sort((a, b) => Number(b.serviceMatch) + Number(b.areaMatch) - Number(a.serviceMatch) - Number(a.areaMatch));
    res.json({ workflow: showWorkflow(row), consentShare: row.data.consentShare === true, providers });
  });

  router.post("/ayush-mitra/admin/requests/:id/assign", ...can("ayush.update"), async (req, res) => {
    const input = parse(z.strictObject({ ...versioned, providerId: objectId, note }), req.body);
    const row = await load("ayush", id(req));
    if (!["NEW", "SHARED", "NO_PROVIDER"].includes(stageOf(row))) throw new HttpError(409, "This request is already closed");
    if (row.data.consentShare !== true) throw new HttpError(409, "The customer has not agreed to share their contact details");
    const provider = await load("ayushProvider", new ObjectId(input.providerId));
    if (stageOf(provider) !== "ACTIVE") throw new HttpError(409, "Only an active provider can receive enquiries");
    if (row.ayush?.providerId?.equals(provider._id) && stageOf(row) === "SHARED") throw new HttpError(409, "Already shared with this provider");
    const providerReference = provider.ayush?.providerReference ?? provider.reference;
    const updated = await advance(req, row, input.version, {
      stage: "SHARED", status: "IN_PROGRESS", action: stageOf(row) === "SHARED" ? "REASSIGNED" : "SHARED_WITH_PROVIDER",
      set: { providerId: provider._id, providerName: provider.name, providerReference }, note: "Shared with " + provider.name + " (" + providerReference + ")" + (input.note ? ". " + input.note : ""),
    });
    const c = await channels();
    const toProvider = message.enquiryForProvider({ ...provider, reference: providerReference }, row);
    const toCustomer = message.sharedWithProvider(row, provider, c.phone);
    const sent = await deliver(updated, [
      ["Email to provider", c.visitorEmail && email(provider.email, toProvider.email)],
      ["WhatsApp to provider", whatsapp(provider, toProvider.whatsapp, "ayush:provider-enquiry", c.visitorWhatsApp)],
      ["Email to customer", c.visitorEmail && email(row.email, toCustomer.email)],
      ["WhatsApp to customer", whatsapp(row, toCustomer.whatsapp, "ayush:shared", c.visitorWhatsApp)],
    ]);
    res.json({ version: updated.version, status: updated.status, sent });
  });

  router.post("/ayush-mitra/admin/requests/:id/no-provider", ...can("ayush.update"), async (req, res) => {
    const input = parse(z.strictObject({ ...versioned, note }), req.body);
    const row = await load("ayush", id(req));
    if (!["NEW", "SHARED"].includes(stageOf(row))) throw new HttpError(409, "This request is already closed");
    const updated = await advance(req, row, input.version, { stage: "NO_PROVIDER", status: "CLOSED", action: "NO_PROVIDER", note: input.note });
    const c = await channels();
    const toCustomer = message.noProvider(row, c.phone);
    const sent = await deliver(updated, [
      ["Email to customer", c.visitorEmail && email(row.email, toCustomer.email)],
      ["WhatsApp to customer", whatsapp(row, toCustomer.whatsapp, "ayush:no-provider", c.visitorWhatsApp)],
    ]);
    res.json({ version: updated.version, status: updated.status, sent });
  });

  // What the provider reported. The booking is confirmed by the provider, never by NGT, so no message goes out here.
  router.post("/ayush-mitra/admin/requests/:id/outcome", ...can("ayush.update"), async (req, res) => {
    const input = parse(z.strictObject({ ...versioned, outcome: z.enum(["CONFIRMED", "NOT_BOOKED"]), note }), req.body);
    const row = await load("ayush", id(req));
    if (stageOf(row) !== "SHARED") throw new HttpError(409, "Record an outcome after the request is shared with a provider");
    const updated = await advance(req, row, input.version, {
      stage: input.outcome, status: "CLOSED", action: input.outcome === "CONFIRMED" ? "PROVIDER_CONFIRMED" : "NOT_BOOKED", note: input.note,
    });
    res.json({ version: updated.version, status: updated.status, sent: [] });
  });

  // A provider follow-up call or update, logged on the history without changing the stage
  router.post("/ayush-mitra/admin/requests/:id/follow-up", ...can("ayush.update"), async (req, res) => {
    const input = parse(z.strictObject({ ...versioned, note: text(2, 500) }), req.body);
    const row = await load("ayush", id(req));
    const updated = await advance(req, row, input.version, { stage: stageOf(row), action: "FOLLOW_UP", note: input.note });
    res.json({ version: updated.version, status: updated.status, sent: [] });
  });

  /* ================= Registration: provider applications ================= */

  router.get("/ayush-mitra/admin/providers/:id", ...can("ayushProvider.read"), async (req, res) => {
    const row = await load("ayushProvider", id(req));
    res.json({ workflow: showWorkflow(row), payment: showPayment(await payments().findOne({ applicationId: row._id })) });
  });

  router.post("/ayush-mitra/admin/providers/:id/request-info", ...can("ayushProvider.update"), async (req, res) => {
    const input = parse(z.strictObject({ ...versioned, question: text(5, 1000) }), req.body);
    const row = await load("ayushProvider", id(req));
    if (stageOf(row) === "ACTIVE") throw new HttpError(409, "This provider is already active");
    const updated = await advance(req, row, input.version, { stage: stageOf(row) === "SUBMITTED" ? "INFO_REQUESTED" : stageOf(row), status: "IN_PROGRESS", action: "INFO_REQUESTED", note: input.question });
    const c = await channels();
    const out = message.infoRequest(row, input.question, c.phone);
    const sent = await deliver(updated, [
      ["Email to provider", c.visitorEmail && email(row.email, out.email)],
      ["WhatsApp to provider", whatsapp(row, out.whatsapp, "ayush:info-request", c.visitorWhatsApp)],
    ]);
    res.json({ version: updated.version, status: updated.status, sent });
  });

  // Registration owns activation, and only after Finance verified the payment
  router.post("/ayush-mitra/admin/providers/:id/activate", ...can("ayushProvider.update"), async (req, res) => {
    const input = parse(z.strictObject({ ...versioned, note }), req.body);
    const row = await load("ayushProvider", id(req));
    if (stageOf(row) === "ACTIVE") throw new HttpError(409, "This provider is already active");
    if ((await payments().findOne({ applicationId: row._id }))?.status !== "VERIFIED") throw new HttpError(409, "Activate after Finance verifies the registration payment");
    const providerReference = readableReference("AMP", row._id.toHexString() + ":provider");
    const updated = await advance(req, row, input.version, {
      stage: "ACTIVE", status: "CLOSED", action: "ACTIVATED", set: { providerReference, activatedAt: new Date() }, note: input.note ?? "Provider reference " + providerReference,
    });
    const c = await channels();
    const out = message.profileActive(row, providerReference, c.phone);
    const sent = await deliver(updated, [
      ["Email to provider", c.visitorEmail && email(row.email, out.email)],
      ["WhatsApp to provider", whatsapp(row, out.whatsapp, "ayush:activated", c.visitorWhatsApp)],
    ]);
    res.json({ version: updated.version, status: updated.status, sent });
  });

  /* ================= Finance: registration payment (separate record) ================= */

  // Payment not yet confirmed: keeps a pending record and, when asked, tells the applicant and the accounts team
  router.put("/ayush-mitra/admin/providers/:id/payment", ...can("ayushFinance.update"), async (req, res) => {
    const input = parse(z.strictObject({ amountRupees: paymentFields.amountRupees, method: paymentFields.method,
      transactionRef: text(0, 80).optional(), paidOn: paymentFields.paidOn.optional(), notifyApplicant: z.boolean() }), req.body);
    const row = await load("ayushProvider", id(req));
    if (stageOf(row) === "ACTIVE") throw new HttpError(409, "This provider is already active");
    const now = new Date(), actor = actorOf(req);
    try {
      await payments().updateOne({ applicationId: row._id, status: "PENDING" }, {
        $set: { amountPaise: input.amountRupees * 100, method: input.method, transactionRef: input.transactionRef ?? "", paidOn: input.paidOn ?? "", updatedAt: now, updatedBy: actor.by },
        $setOnInsert: { _id: new ObjectId(), applicationId: row._id, applicationReference: row.reference, status: "PENDING", createdAt: now, createdBy: actor.by },
      }, { upsert: true });
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === 11000) throw new HttpError(409, "This payment is already verified");
      throw error;
    }
    const updated = await advance(req, row, undefined, { stage: "PAYMENT_PENDING", status: "IN_PROGRESS", action: "PAYMENT_PENDING",
      note: "Payment pending · " + input.method + (input.transactionRef ? " · " + input.transactionRef : "") });
    const c = await channels();
    const out = message.paymentPending(row, c.phone);
    const team = teamInbox(config, "AYUSH_TEAM_EMAIL");
    const sent = input.notifyApplicant ? await deliver(updated, [
      ["Email to provider", c.visitorEmail && email(row.email, out.email)],
      ["WhatsApp to provider", whatsapp(row, out.whatsapp, "ayush:payment-pending", c.visitorWhatsApp)],
      ["Email to accounts team", c.teamEmail && Boolean(team) && email(team!, message.accountsPending(row, adminLink("ayushProvider", row)))],
    ]) : [];
    res.json({ version: updated.version, status: updated.status, sent, payment: showPayment(await payments().findOne({ applicationId: row._id })) });
  });

  /**
   * Marks the application's payment verified, once: the receipt number is made here and cannot be made again for the
   * same application (unique applicationId + "not yet verified" filter). Used by Finance (admin) and by the online
   * checkout (Razorpay verify, status check and webhook). Returns null when it was already verified.
   */
  async function settle(req: Request | SystemAuditContext, row: Row, input: { amountPaise: number; method: string; transactionRef: string; paidOn: string; gatewayPaymentId?: string }) {
    const now = new Date(), actor = actorOf(req);
    const baseReceipt = readableReference("AMR", row._id.toHexString() + ":receipt");
    let receiptNumber = baseReceipt;
    let payment: Payment | null = null;
    for (let attempt = 0; ; attempt++) {
      try {
        payment = await payments().findOneAndUpdate({ applicationId: row._id, status: { $ne: "VERIFIED" } }, {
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
    if (["PAYMENT_VERIFIED", "ACTIVE"].includes(stageOf(row))) return null;
    const receiptNumber = payment.receiptNumber;
    if (!receiptNumber) throw new HttpError(503, "Payment receipt pending");
    const updated = await advance(req, row, row.version, {
      stage: "PAYMENT_VERIFIED", status: "IN_PROGRESS", action: "PAYMENT_VERIFIED",
      note: "Receipt " + receiptNumber + " · " + payment.method + " · " + payment.transactionRef,
    });
    const c = await channels();
    const details = { amountPaise: payment.amountPaise, transactionRef: payment.transactionRef, paidOn: payment.paidOn, receiptNumber, method: payment.method };
    const out = message.paymentReceipt(row, details, c.phone);
    const team = teamInbox(config, "AYUSH_TEAM_EMAIL");
    const receipt = c.visitorEmail && row.email ? await sendLetter(config, row.email, out.email).then(() => true, () => false) : false;
    if (receipt) await payments().updateOne({ _id: payment._id }, { $set: { receiptEmailedAt: new Date() } });
    const sent = await deliver(updated, [
      ["Receipt email to provider", async () => receipt],
      ["WhatsApp to provider", whatsapp(row, out.whatsapp, "ayush:payment-received", c.visitorWhatsApp)],
      ["Email to accounts team", c.teamEmail && Boolean(team) && email(team!, message.accountsVerified(row, details, adminLink("ayushProvider", row)))],
    ]);
    if (c.teamWhatsApp) alertTeam(config, "AYUSH_TEAM_EMAIL",
      `Ayush Mitra team: registration fee of ${formatInr(payment.amountPaise)} received for ${row.reference}. Receipt ${receiptNumber}. Open the record: ${adminLink("ayushProvider", row)}`, "ayush:payment-received-team");
    void pushNotification({ type: "AYUSH", title: "Ayush Mitra registration payment verified", team: "Ayush Mitra",
      message: [row.name, formatInr(payment.amountPaise), receiptNumber].join(" · "), link: "/forms/ayushProvider?open=" + row._id.toHexString(),
      permission: "ayushProvider.read", entity: { collection: "forms", id: row._id } });
    return { updated, sent };
  }

  router.post("/ayush-mitra/admin/providers/:id/payment/verify", ...can("ayushFinance.update"), async (req, res) => {
    const input = parse(z.strictObject(paymentFields), req.body);
    const row = await load("ayushProvider", id(req));
    const done = await settle(req, row, { amountPaise: input.amountRupees * 100, method: input.method, transactionRef: input.transactionRef, paidOn: input.paidOn });
    if (!done) throw new HttpError(409, "This payment is already verified. The receipt was issued once.");
    res.json({ version: done.updated.version, status: done.updated.status, sent: done.sent, payment: showPayment(await payments().findOne({ applicationId: row._id })) });
  });

  /* ================= Online payment of the registration fee (website, Razorpay) ================= */
  // The applicant pays right after submitting the application (the fee is shown only on Review). A signed token from
  // the submission answer lets that browser, and only it, start the payment and see its status. Activation stays
  // with Registration.

  const tokenFor = (reference: string) => ayushPayToken(config, reference);

  // Registration window and fee for the website (Admin → Ayush Mitra Form Settings)
  router.get("/ayush-mitra/registration-status", async (req, res) => {
    parse(z.strictObject({}), req.query);
    res.set("Cache-Control", "public, max-age=30").json({ ...await formStatus("ayushProvider"), onlinePayment: gateway.configured });
  });

  const publicInput = z.strictObject({ reference: z.string().regex(/^NGT-AYP-\d{4}-[A-Z0-9]{8}$/) });

  async function applicant(req: Request, token: unknown) {
    await limit(req, "ayush-pay-ip", ip(req), 40, 15 * 60_000);
    const { reference } = parse(publicInput, req.params);
    if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token) || !compareSecret(tokenFor(reference), token)) throw new HttpError(403, "This payment link is not valid");
    const row = await intake().findOne({ kind: "ayushProvider", reference, deletedAt: null });
    if (!row) throw new HttpError(404, "Application not found");
    return row;
  }

  /** Confirms a Razorpay payment for an application's order: captured, INR, the fee amount, the same order. */
  async function confirmGateway(req: Request | SystemAuditContext, row: Row, paymentId: string) {
    const record = await payments().findOne({ applicationId: row._id });
    if (record?.status === "VERIFIED") {
      if (record.gatewayPaymentId && record.gatewayPaymentId !== paymentId) throw new HttpError(400, "Payment does not match this application");
      await finishVerifiedPayment(req, row, record);
      return true;
    }
    if (!record?.orderId) return false;
    const paid = await gateway.call("/payments/" + encodeURIComponent(paymentId), gatewayPayment);
    if (paid.order_id !== record.orderId || paid.currency !== "INR" || paid.amount !== record.amountPaise) throw new HttpError(400, "Payment does not match this application");
    if (paid.status !== "captured") return false;
    await settle(req, row, { amountPaise: paid.amount, method: "Online (Razorpay" + (paid.method ? " · " + paid.method.toUpperCase() : "") + ")", transactionRef: paid.id,
      paidOn: new Date(paid.created_at * 1000 + 330 * 60_000).toISOString().slice(0, 10), gatewayPaymentId: paid.id });
    return true;
  }

  async function paymentState(req: Request, row: Row) {
    let record = await payments().findOne({ applicationId: row._id });
    // a payment that went through while the browser closed (or before the webhook arrived) is picked up here
    if (record?.status !== "VERIFIED" && record?.orderId && gateway.configured) {
      const list = await gateway.call("/orders/" + encodeURIComponent(record.orderId) + "/payments", z.object({ items: z.array(gatewayPayment) })).catch(() => null);
      const captured = list?.items.find(item => item.status === "captured");
      if (captured) {
        await confirmGateway(req, row, captured.id).catch(() => false);
        record = await payments().findOne({ applicationId: row._id });
      }
      if (record?.status !== "VERIFIED" && list?.items.some(item => item.status === "failed") && !list.items.some(item => ["created", "authorized", "captured"].includes(item.status))) {
        return { status: "FAILED" as const, ...summary(row, record, await providerFeePaise()) };
      }
    }
    return { status: record?.status === "VERIFIED" ? "PAID" as const : record?.orderId ? "PENDING" as const : "NOT_STARTED" as const, ...summary(row, record, await providerFeePaise()) };
  }
  const summary = (row: Row, record: Payment | null, feePaise: number) => ({
    reference: row.reference, amountPaise: record?.status === "VERIFIED" ? record.amountPaise : feePaise, receiptNumber: record?.status === "VERIFIED" ? record.receiptNumber : undefined,
    paidOn: record?.status === "VERIFIED" ? record.paidOn : undefined, receiptEmailed: Boolean(record?.receiptEmailedAt), active: stageOf(row) === "ACTIVE",
    onlineAvailable: gateway.configured,
  });

  router.post("/ayush-mitra/providers/:reference/payment/order", async (req, res) => {
    const body = parse(z.strictObject({ token: z.string().max(80) }), req.body);
    const row = await applicant(req, body.token);
    if (!gateway.configured) throw new HttpError(503, "Online payment is not available right now. Our team will contact you about the fee.");
    const record = await payments().findOne({ applicationId: row._id });
    if (record?.status === "VERIFIED") { res.json({ ...await paymentState(req, row) }); return; }
    // coming back after a payment that went through but was never confirmed here: settle it, never charge again
    if (record?.orderId) {
      const state = await paymentState(req, row);
      if (state.status === "PAID") { res.json(state); return; }
    }
    await ensureFormOpen("ayushProvider");
    await refusePaidTwice(row.name, row.email);
    const feePaise = await providerFeePaise();
    let orderId = record?.orderId && record.amountPaise === feePaise ? record.orderId : undefined;
    if (!orderId) {
      const order = await gateway.call("/orders", z.object({ id: z.string(), amount: z.number(), currency: z.string() }),
        { amount: feePaise, currency: "INR", receipt: "ayp_" + row._id.toHexString(), notes: { application: row.reference, purpose: "Ayush Mitra provider registration" } });
      if (order.amount !== feePaise || order.currency !== "INR") throw new HttpError(503, "Payment provider temporarily unavailable");
      orderId = order.id;
      const now = new Date();
      await payments().updateOne({ applicationId: row._id, status: { $ne: "VERIFIED" } }, {
        $set: { orderId, amountPaise: feePaise, method: "Online (Razorpay)", updatedAt: now },
        $setOnInsert: { _id: new ObjectId(), applicationId: row._id, applicationReference: row.reference, status: "PENDING", transactionRef: "", paidOn: "", createdAt: now },
      }, { upsert: true });
      await audit(req, "AYUSH_PAYMENT_ORDER", "ayushProvider", row._id.toHexString(), undefined, { orderId });
    }
    res.json({ ...await paymentState(req, row), checkout: { key: config.RAZORPAY_KEY_ID, orderId, amountPaise: feePaise,
      name: row.name, email: row.email, contact: row.mobile } });
  });

  mountFeeResume(router, config, ayushFeeForm, async (req, _id) => (await paymentState(req, await load("ayushProvider", _id))).status);

  router.post("/ayush-mitra/providers/:reference/payment/verify", async (req, res) => {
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

  router.get("/ayush-mitra/providers/:reference/payment", async (req, res) => {
    const query = parse(z.strictObject({ token: z.string().max(80) }), req.query);
    res.json(await paymentState(req, await applicant(req, query.token)));
  });

  /** A paid Razorpay order of an Ayush Mitra application (false when the order is not one of ours). */
  async function settleOrder(req: Request | SystemAuditContext, orderId: string, paymentId: string) {
    const record = await payments().findOne({ orderId });
    if (!record) return false;
    const row = await intake().findOne({ _id: record.applicationId, kind: "ayushProvider" });
    if (!row) return false;
    return confirmGateway(req, row, paymentId);
  }

  // One Razorpay webhook serves the whole account (…/api/v1/payments/webhooks/razorpay, in donations.ts): it hands every
  // paid order here first-come. Returns false when the order is not an Ayush Mitra fee. Settling is idempotent.
  async function onPayment(req: Request | SystemAuditContext, payment: { id: string; order_id: string }) {
    if (!await payments().findOne({ orderId: payment.order_id }, { projection: { _id: 1 } })) return false;
    try {
      if (!await settleOrder(req, payment.order_id, payment.id)) throw new HttpError(503, "Payment confirmation pending");
    } catch (error) {
      // a payment that does not match its application is logged, not retried forever
      if (!(error instanceof HttpError) || error.status !== 400) throw error;
      await auditAny(req, "AYUSH_WEBHOOK_MISMATCH", "ayushProvider", undefined, undefined, { orderId: payment.order_id });
    }
    return true;
  }

  async function onRefund(ctx: Request | SystemAuditContext, refund: { id: string; payment_id: string; amount?: number }) {
    const record = await payments().findOne({ $or: [{ gatewayPaymentId: refund.payment_id }, { transactionRef: refund.payment_id }] });
    if (!record) return false;
    const paid = await gateway.call("/payments/" + encodeURIComponent(refund.payment_id), gatewayPayment.extend({ amount_refunded: z.number().int() }));
    const full = paid.amount_refunded >= record.amountPaise;
    const changed = await payments().updateOne({ _id: record._id, ...(full ? { refundedAt: { $exists: false } } : {
      refundedAt: { $exists: false }, $or: [{ partialRefundPaise: { $exists: false } }, { partialRefundPaise: { $lt: paid.amount_refunded } }]
    }) }, { $set: {
      ...(full ? { refundedAt: new Date(), refundReference: refund.id } : { partialRefundPaise: paid.amount_refunded }), updatedAt: new Date()
    } });
    if (full && changed.modifiedCount) await auditAny(ctx, "AYUSH_REFUNDED", "ayushProvider", record.applicationId.toHexString(), undefined, { paymentId: refund.payment_id, refundId: refund.id });
    return true;
  }

  return { router, onPayment, onRefund };
}
