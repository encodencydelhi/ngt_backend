import { sendManaged } from "./messageTemplates/delivery.ts";
import { log } from "./log.ts";
import express, { Router, type Request } from "express";
import { ObjectId } from "mongodb";
import { createHmac, randomUUID } from "node:crypto";
import { z } from "zod";
import catalog from "./donation-catalog.json" with { type: "json" };
import type { Config } from "./env.ts";
import type { createAuth } from "./auth.ts";
import { compareSecret, packSecret, readableReference, sha256, unpackSecret } from "./crypto.ts";
import { HttpError, parse } from "./http.ts";
import { ip, limit } from "./rate.ts";
import { audit, auditAny, auditSystem, database, live, type SystemAuditContext } from "./store.ts";
import { email, mobile, name, objectId, opaqueToken, pan, pagination, text } from "./validation.ts";
import { sendLetter } from "./mail.ts";

import { donationTeamWhatsApp, donationVisitorWhatsApp } from "./whatsappMessages.ts";
import { renderEmail } from "./emailLayout.ts";
import { contactPhone, siteSettings, type SiteSettings } from "./siteSettings.ts";
import { teamInbox, teamNumbers } from "./teamInbox.ts";
import { donationTeamLetter, donationVisitorLetter, formatInr, type DonationLetterData } from "./emailTemplates.ts";
import { pushNotification } from "./notifications.ts";

import { clinicDonationSlug, clinicTopic } from "./clinicIntake.ts";

const empty = z.strictObject({});
const minute = 60_000;
const amount = z.number().int().min(1).max(999999999);
/** A payment above this many rupees must carry the donor's PAN (online and offline). */
export const DONATION_PAN_LIMIT = 2000;
const panFields = (key: string, value: string, id: ObjectId) => ({
  protectedPan: packSecret(value, key, "pan:" + id),
  panMask: value.slice(0, 5) + "****" + value.slice(-1)
});
const settingsSchema = z.strictObject({ minimum: amount, maximum: amount, oneTime: z.boolean(), monthly: z.boolean(), taxReceipt: z.boolean(), offline: z.boolean(), version: z.number().int().min(0) });
const donorSchema = z.strictObject({
  missionSlug: text(1, 100), activityId: z.string().regex(/^\d{1,3}-\d{1,3}$/), amount, frequency: z.enum(["one-time", "monthly"]),
  remark: text(0, 250).optional(), name, email, mobile: mobile.optional(), confirmed: z.literal(true),
  privacyConsent: z.boolean().optional(), whatsappOptIn: z.boolean().default(false),
  taxReceipt: z.boolean().default(false), pan: pan.optional(), address: text(8, 250).optional(), requestKey: opaqueToken,
  turnstileToken: z.string().max(4096).optional(), city: text(1, 100).optional(),
});
type Settings = z.infer<typeof settingsSchema>;
interface Donation {
  _id: ObjectId; requestHash: string; accessDigest: string; payloadDigest: string;
  amountPaise: number; frequency: "one-time" | "monthly"; missionSlug: string; activityId: string;
  missionTitle: string; activityTitle: string; donorName: string; email: string; phone?: string; remark?: string; city?: string;
  taxReceipt: boolean; protectedPan?: string; panMask?: string; protectedAddress?: string;
  privacyConsentAt?: Date; policyVersion?: string; whatsappOptIn?: boolean;
  orderId?: string; subscriptionId?: string; offline?: boolean; paymentMethod?: string; paymentReference?: string;
  provisioning?: "starting" | "ready" | "unavailable" | "reconciling"; status: "PENDING" | "CANCELLED" | "EXPIRED";
  createdAt: Date; updatedAt: Date; version: number; deletedAt: Date | null; deletedBy?: ObjectId | null;
  updatedBy?: ObjectId; createdBy?: ObjectId; notes?: string;
}
interface Payment {
  _id: string; donationId: ObjectId; amountPaise: number; currency: "INR"; capturedAt: Date; receipt: string;
  kind: "one-time" | "monthly" | "offline"; receiptQueuePending?: boolean; refundedAt?: Date; refundRequestedAt?: Date;
}
interface PaymentEvent {
  _id: string; digest: string; event: string; payload?: unknown;
  state?: "received" | "processing" | "processed" | "failed" | "dead_letter";
  attempts?: number; nextRetryAt?: Date; processedAt?: Date; failedAt?: Date;
  lastError?: string; createdAt: Date; updatedAt?: Date;
}
const donations = () => database().collection<Donation>("ngt_donations");
const payments = () => database().collection<Payment>("ngt_donation_payments");
const plans = () => database().collection<{ _id: string; planId?: string }>("ngt_razorpay_monthly_plans");
const events = () => database().collection<PaymentEvent>("ngt_payment_events");
type ReceiptChannel = "donorEmail" | "teamEmail" | "donorWhatsApp" | "teamWhatsApp";
interface ReceiptDelivery {
  _id: ObjectId; donationId: ObjectId; paymentId: string; channel: ReceiptChannel;
  state: "pending" | "sending" | "sent" | "skipped" | "dead_letter"; attempts: number; nextAt: Date;
  sentAt?: Date; lastError?: string; createdAt: Date; updatedAt: Date;
}
const receiptDeliveries = () => database().collection<ReceiptDelivery>("ngt_donation_receipt_deliveries");
const settings = () => database().collection<Settings & { _id: string; updatedAt: Date; updatedBy: ObjectId }>("ngt_donation_settings");
const isDuplicate = (error: unknown) => Boolean(error && typeof error === "object" && "code" in error && error.code === 11000);

export async function donationIndexes() {
  await Promise.all([
    donations().createIndex({ requestHash: 1 }, { unique: true }),
    donations().createIndex({ orderId: 1 }, { unique: true, sparse: true }),
    donations().createIndex({ subscriptionId: 1 }, { unique: true, sparse: true }),
    payments().createIndex({ receipt: 1 }, { unique: true }),
    payments().createIndex({ donationId: 1 }, { unique: true, partialFilterExpression: { kind: "one-time" } }),
    payments().createIndex({ donationId: 1, capturedAt: -1 }),
    payments().createIndex({ receiptQueuePending: 1, capturedAt: 1 }),
    receiptDeliveries().createIndex({ state: 1, nextAt: 1 }),
    receiptDeliveries().createIndex({ donationId: 1, paymentId: 1, channel: 1 }, { unique: true }),
    events().createIndex({ state: 1, nextRetryAt: 1 }),
    events().createIndex({ state: 1, createdAt: 1 }),
  ]);
}

const paymentShape = z.object({
  id: z.string(), order_id: z.string().nullable().optional(), invoice_id: z.string().nullable().optional(),
  amount: z.number().int(), currency: z.string(), status: z.string(), created_at: z.number().int(), amount_refunded: z.number().int().optional()
});
type GatewayPayment = z.infer<typeof paymentShape>;
const idShape = z.object({ id: z.string() });
const hexSig = z.string().regex(/^[\da-f]{64}$/i);
const payId = z.string().regex(/^pay_[A-Za-z0-9]+$/).max(64);
export const hmac = (secret: string, payload: string | Buffer) => createHmac("sha256", secret).update(payload).digest("hex");
const choiceAmounts = [500, 1000, 2500, 5000];
const csv = (value: unknown) => '"' + String(value ?? "").replace(/^[\s\uFEFF]*[=+\-@]/, match => "'" + match).replace(/"/g, '""') + '"';

function gateway(config: Config) {
  const configured = Boolean(config.RAZORPAY_API_ORIGIN && config.RAZORPAY_KEY_ID && config.RAZORPAY_KEY_SECRET && config.RAZORPAY_WEBHOOK_SECRET);
  class ProviderCallError extends HttpError {
    readonly ambiguous: boolean;
    constructor(ambiguous: boolean) {
      super(503, "Payment provider temporarily unavailable");
      this.ambiguous = ambiguous;
    }
  }
  async function call<T>(endpoint: string, schema: z.ZodType<T>, payload?: Record<string, unknown>): Promise<T> {
    if (!configured) throw new HttpError(503, "Online payment not available");
    let reply: Response;
    try {
      reply = await fetch(config.RAZORPAY_API_ORIGIN + "/v1" + endpoint, {
        method: payload ? "POST" : "GET", redirect: "error", signal: AbortSignal.timeout(10_000),
        headers: {
          Authorization: "Basic " + Buffer.from(config.RAZORPAY_KEY_ID + ":" + config.RAZORPAY_KEY_SECRET).toString("base64"),
          "Content-Type": "application/json"
        }, body: payload ? JSON.stringify(payload) : undefined,
      });
    } catch {
      throw new ProviderCallError(true);
    }
    if (!reply.ok) throw new ProviderCallError(reply.status >= 500);
    try { return schema.parse(await reply.json()); }
    catch { throw new ProviderCallError(true); }
  }
  return { configured, call, ProviderCallError };
}

const methods: Record<string, string> = { cash: "Cash", cheque: "Cheque", bank_transfer: "Bank transfer", upi: "UPI", card: "Card", other: "Other" };

function activityDesc(record: Donation) {
  const mission = catalog.find(item => item.slug === record.missionSlug);
  if (record.missionSlug === clinicDonationSlug) return "Support clinic operations and free care for eligible families.";
  const [section, index] = record.activityId.split("-").map(Number);
  const card = mission && [mission, ...(mission.additional_sections ?? [])][section - 1]?.cards[index - 1];
  return card && "desc" in card && typeof card.desc === "string" ? card.desc : undefined;
}

function letterData(record: Donation, payment: Payment): DonationLetterData {
  return {
    donorName: record.donorName, email: record.email, phone: record.phone, amountPaise: payment.amountPaise, receipt: payment.receipt,
    paidAt: payment.capturedAt, missionTitle: record.missionTitle, activityTitle: record.activityTitle, activityDesc: activityDesc(record),
    frequency: record.frequency, method: record.offline ? methods[record.paymentMethod ?? "other"] ?? "Other" : "Online (Razorpay)",
    paymentId: payment.kind === "offline" ? record.paymentReference : payment._id, panMask: record.panMask, taxReceipt: record.taxReceipt,
    donationId: record._id.toHexString()
  };
}

/** Downloadable receipt in the same design as the emailed receipt. */
function receiptHtml(record: Donation, payment: Payment) {
  return renderEmail(donationVisitorLetter(letterData(record, payment)).spec, "download").html;
}

function view(record: Donation, payment?: Payment | null) {
  return {
    _id: record._id, receiptNumber: payment?.receipt, sewaTitle: record.activityTitle, sewaId: record.activityId, frequency: record.frequency,
    amount: record.amountPaise / 100, fullName: record.donorName, phone: record.phone ?? "", email: record.email, pan: record.panMask,
    ...(record.city && { city: record.city }),
    keepPrivate: true, paymentMethod: record.offline ? record.paymentMethod : "other", notes: record.notes,
    status: payment?.refundedAt ? "refunded" : payment ? "completed" : record.status === "CANCELLED" ? "cancelled" : "pending",
    paidAt: payment?.capturedAt, createdAt: record.createdAt, updatedAt: record.updatedAt, deletedAt: record.deletedAt, version: record.version
  };
}

/** Settles a paid Razorpay order that belongs to another fee (Ayush Mitra, TGMY, film festival); false when it is not theirs */
export type PaymentHandler = (req: Request | SystemAuditContext, payment: { id: string; order_id: string }) => Promise<boolean>;
/** Marks a refunded Razorpay payment that belongs to another fee (Ayush Mitra, TGMY, film festival); false when it is not theirs */
export type RefundHandler = (req: Request | SystemAuditContext, refund: { id: string; payment_id: string; amount?: number }) => Promise<boolean>;

// The account has ONE Razorpay webhook (…/api/v1/payments/webhooks/razorpay; events order.paid, payment.captured,
// subscription.charged, refund.processed). Donations are matched first; any other paid order goes to `handlers`.
export function createDonations(config: Config, auth: ReturnType<typeof createAuth>, handlers: PaymentHandler[] = [], refundHandlers: RefundHandler[] = []) {
  if (config.NODE_ENV === "production") {
    log.info({ event: "donation_turnstile_config", configured: Boolean(config.TURNSTILE_INVISIBLE_SECRET && config.TURNSTILE_VERIFY_URL) });
  }
  const router = Router(), provider = gateway(config);
  const tokens = config.ACCESS_TOKEN_KEY;
  const defaultSettings: Settings = { minimum: config.DONATION_MIN_INR, maximum: config.DONATION_MAX_INR, oneTime: true, monthly: false, taxReceipt: false, offline: false, version: 0 };

  async function monthlyPlan(amountPaise: number) {
    const id = sha256(config.RAZORPAY_KEY_ID + ":INR:" + amountPaise);
    try { await plans().insertOne({ _id: id }); }
    catch (error) {
      if (!isDuplicate(error)) throw error;
      const saved = await plans().findOne({ _id: id });
      if (saved?.planId) return saved.planId;
      throw new HttpError(503, "Monthly plan reconciliation pending");
    }
    const plan = await provider.call("/plans", idShape, {
      period: "monthly", interval: 1,
      item: { name: "NGT monthly donation", amount: amountPaise, currency: "INR" }
    });
    await plans().updateOne({ _id: id }, { $set: { planId: plan.id } });
    return plan.id;
  }

  const orderListShape = z.object({ items: z.array(z.object({ id: z.string(), receipt: z.string().nullable().optional(), amount: z.number().int(), currency: z.string() })) });
  const subscriptionListShape = z.object({ items: z.array(z.object({
    id: z.string(), plan_id: z.string(), created_at: z.number().int(), notes: z.record(z.string(), z.unknown()).optional()
  })) });

  async function existingOrder(record: Donation) {
    const query = new URLSearchParams({ receipt: record._id.toHexString(), count: "100" });
    const listed = await provider.call("/orders?" + query, orderListShape);
    const matches = listed.items.filter(item => item.receipt === record._id.toHexString());
    if (matches.length > 1) throw new Error("Duplicate provider orders share a donation receipt");
    const order = matches[0];
    if (!order) return null;
    if (order.amount !== record.amountPaise || order.currency !== "INR") throw new Error("Provider order does not match donation details");
    return order.id;
  }

  async function existingSubscription(record: Donation, planId: string) {
    const from = Math.max(0, Math.floor(record.createdAt.getTime() / 1000) - 600);
    const to = Math.floor(Date.now() / 1000) + 30;
    // Razorpay caps each page at 100. Search at most 500 recent records; if that bound is
    // exhausted, refuse to create another object because absence has not been established.
    for (let skip = 0; skip <= 400; skip += 100) {
      const query = new URLSearchParams({ plan_id: planId, from: String(from), to: String(to), count: "100", skip: String(skip) });
      const page = await provider.call("/subscriptions?" + query, subscriptionListShape);
      const found = page.items.find(item => item.plan_id === planId && item.notes?.donation_id === record._id.toHexString());
      if (found) return found.id;
      if (page.items.length < 100) return null;
      if (skip === 400) throw new Error("Subscription reconciliation reached its bounded page limit");
    }
    return null;
  }

  async function policy() {
    const saved = await settings().findOne({ _id: "donations" });
    if (!saved) return defaultSettings;
    return {
      minimum: Math.max(saved.minimum, config.DONATION_MIN_INR), maximum: Math.min(saved.maximum, config.DONATION_MAX_INR),
      oneTime: saved.oneTime, monthly: saved.monthly, taxReceipt: saved.taxReceipt, offline: saved.offline, version: saved.version
    };
  }

  function activity(slug: string, activityId: string) {
    if (slug === clinicDonationSlug) {
      if (activityId !== "1-1" || !config.CLINIC_DONATIONS_ENABLED) throw new HttpError(400, "Clinic donations are currently unavailable");
      return { mission: { slug, title: clinicTopic }, card: { title: clinicTopic + " programme" }, suggestions: choiceAmounts };
    }
    const mission = catalog.find(item => item.slug === slug && item.status === "Active");
    const [section, index] = activityId.split("-").map(Number);
    const sections = mission ? [mission, ...(mission.additional_sections ?? [])] : [];
    const card = sections[section - 1]?.cards[index - 1];
    if (!mission || !card) throw new HttpError(400, "Invalid donation activity");
    const suggestions = slug === "moksha-sewa" ? sections.flatMap(item => item.cards.map(c => "amount" in c ? c.amount : undefined)).filter(v => typeof v === "number") : choiceAmounts;
    return { mission, card, suggestions };
  }

  // Receipt to the donor, and a notification to the team for online payments. Never blocks payment handling.
  // The donor's email receipt always goes out; team alerts and the donor's WhatsApp follow Settings → Notifications.
  const MAX_RECEIPT_ATTEMPTS = 5;
  const RECEIPT_LEASE_MS = 5 * 60_000;
  /** The payment carries the outbox intent atomically when it is recorded. */
  async function enqueueReceiptJobs(record: Donation, payment: Payment) {
    const settings = await siteSettings(config);
    const { teamEmail, teamWhatsApp, visitorWhatsApp } = settings.notifications;
    const channels: ReceiptChannel[] = ["donorEmail"];
    if (payment.kind !== "offline" && teamEmail && teamInbox(config, "DONATION_TEAM_EMAIL")) channels.push("teamEmail");
    if (visitorWhatsApp && record.phone && record.whatsappOptIn) channels.push("donorWhatsApp");
    if (payment.kind !== "offline" && teamWhatsApp && teamNumbers(config, "DONATION_TEAM_EMAIL").length) channels.push("teamWhatsApp");
    const now = new Date();
    for (const channel of channels) {
      try {
        await receiptDeliveries().updateOne(
          { donationId: record._id, paymentId: payment._id, channel },
          { $setOnInsert: { _id: new ObjectId(), donationId: record._id, paymentId: payment._id, channel,
            state: "pending", attempts: 0, nextAt: now, createdAt: now, updatedAt: now } },
          { upsert: true },
        );
      } catch (error) {
        if (!isDuplicate(error)) throw error;
      }
    }
    await payments().updateOne({ _id: payment._id, receiptQueuePending: true }, { $set: { receiptQueuePending: false } });
  }

  async function recoverReceiptJobs() {
    const pending = await payments().find({ receiptQueuePending: true }).sort({ capturedAt: 1 }).limit(100).toArray();
    for (const payment of pending) {
      try {
        const record = await donations().findOne({ _id: payment.donationId });
        if (!record) throw new Error("Missing donation record");
        await enqueueReceiptJobs(record, payment);
      } catch {
        log.warn({ event: "donation_receipt_queue_unavailable", donationId: payment.donationId.toHexString() });
      }
    }
  }
  async function attemptReceiptChannel(record: Donation, payment: Payment, channel: ReceiptChannel, settings: SiteSettings): Promise<boolean | "skipped"> {
    const data = letterData(record, payment);
    if (channel === "donorEmail") {
      await sendLetter(config, record.email, donationVisitorLetter(data));
      return true;
    }
    if (channel === "teamEmail") {
      const inbox = teamInbox(config, "DONATION_TEAM_EMAIL");
      if (!inbox) return true;
      const sent = await sendLetter(config, inbox, donationTeamLetter(data, config.ADMIN_ORIGIN));
      return sent === false ? "skipped" : true;
    }
    if (channel === "donorWhatsApp") {
      if (!record.phone) return true;
      return sendManaged(config,record.phone,donationVisitorWhatsApp(data, contactPhone(settings, config)),"donation:donor","wa.donation.receipt",donationVisitorLetter(data).templateVars!,undefined,{ optedIn: record.whatsappOptIn === true });
    }
    const results = await Promise.all(teamNumbers(config, "DONATION_TEAM_EMAIL").map(number => sendManaged(config,number,donationTeamWhatsApp(data, config.ADMIN_ORIGIN),"donation:team","wa.donation.team",donationTeamLetter(data,config.ADMIN_ORIGIN).templateVars!)));
    return results.every(Boolean);
  }
  async function stored(req: Request) {
    const { id } = parse(z.strictObject({ id: objectId }), req.params);
    const token = parse(z.string().regex(/^[\da-f]{64}$/), req.get("X-Donation-Token"));
    const record = await donations().findOne({ _id: new ObjectId(id), accessDigest: sha256(token), ...live });
    if (!record) throw new HttpError(404, "Donation not found");
    return record;
  }

  const latest = (record: Donation) => payments().findOne({ donationId: record._id }, { sort: { capturedAt: -1 } });
  /** A page of donations, each with its latest payment, in one database round trip */
  async function withLatest(filter: Record<string, unknown>, page: number, size: number) {
    const rows = await donations().aggregate<Donation & { latestPayment: Payment[] }>([
      { $match: filter }, { $sort: { createdAt: -1 } }, { $skip: (page - 1) * size }, { $limit: size },
      {
        $lookup: {
          from: payments().collectionName, localField: "_id", foreignField: "donationId", as: "latestPayment",
          pipeline: [{ $sort: { capturedAt: -1 } }, { $limit: 1 }]
        }
      },
    ]).toArray();
    return rows.map(({ latestPayment, ...record }) => view(record as Donation, latestPayment[0] ?? null));
  }
  async function customerState(record: Donation) {
    const paid = await latest(record);
    return {
      status: paid?.refundedAt ? "REFUNDED" : paid ? "SUCCESS" : record.status, reference: paid?.receipt,
      amount: record.amountPaise / 100, onlineAvailable: provider.configured && record.provisioning === "ready"
    };
  }

  async function capture(req: Request | SystemAuditContext, record: Donation, payment: GatewayPayment) {
    if (payment.currency !== "INR" || payment.amount !== record.amountPaise || payment.status !== "captured") return false;
    if (record.frequency === "one-time") {
      if (!record.orderId || record.orderId !== payment.order_id) throw new HttpError(400, "Payment does not match donation");
    } else {
      if (!record.subscriptionId || !payment.invoice_id) return false;
      const invoice = await provider.call("/invoices/" + encodeURIComponent(payment.invoice_id),
        z.object({ subscription_id: z.string(), payment_id: z.string(), amount_paid: z.number(), currency: z.string() }));
      if (invoice.subscription_id !== record.subscriptionId || invoice.payment_id !== payment.id || invoice.amount_paid !== record.amountPaise || invoice.currency !== "INR") throw new HttpError(400, "Payment does not match subscription");
    }
    const baseReceipt = readableReference("DON", payment.id, new Date(payment.created_at * 1000));
    let result: Payment = {
      _id: payment.id, donationId: record._id, amountPaise: payment.amount, currency: "INR",
      capturedAt: new Date(payment.created_at * 1000), receipt: baseReceipt, kind: record.frequency, receiptQueuePending: true
    };
    for (let attempt = 0; ; attempt++) {
      try {
        await payments().insertOne(result);
        break;
      } catch (error) {
        if (!isDuplicate(error)) throw error;
        const prior = await payments().findOne({ _id: payment.id });
        if (prior) {
          if (!prior.donationId.equals(record._id)) throw new HttpError(409, "Donation already has a confirmed payment");
          return true;
        }
        if (record.frequency === "one-time" && await payments().findOne({ donationId: record._id })) {
          throw new HttpError(409, "Donation already has a confirmed payment");
        }
        if (attempt >= 3) throw error;
        result = { ...result, receipt: `${baseReceipt}-${randomUUID().slice(0, 4).toUpperCase()}` };
      }
    }
    if ("systemActor" in req) {
      await auditSystem(req, "DONATION_PAYMENT_CONFIRMED", "donation", record._id.toHexString(), undefined, { amountPaise: payment.amount, receipt: result.receipt });
    } else {
      await audit(req, "DONATION_PAYMENT_CONFIRMED", "donation", record._id.toHexString(), undefined, { amountPaise: payment.amount, receipt: result.receipt });
    }
    void pushNotification({
      type: "DONATION", title: "New donation received", team: "Accounts",
      message: [record.donorName, formatInr(result.amountPaise) + (record.frequency === "monthly" ? " monthly" : ""), record.activityTitle, result.receipt].filter(Boolean).join(" · "),
      link: "/donations?open=" + record._id.toHexString(), permission: "donation.read", entity: { collection: "donations", id: record._id }
    });
    return true;
  }

  router.get("/donation-missions/slug/:slug", (req, res) => {
    parse(empty, req.query);
    const { slug } = parse(z.strictObject({ slug: text(1, 100) }), req.params);
    const mission = catalog.find(item => item.slug === slug && item.status === "Active");
    if (!mission) throw new HttpError(404, "Mission not found");
    res.json({ success: true, data: mission });
  });

  router.get("/donations/config", async (req, res) => {
    const { purpose } = parse(z.strictObject({ purpose: z.literal(clinicDonationSlug).optional() }), req.query);
    await limit(req, "donation-config", ip(req), 60, 15 * minute);
    const { minimum, maximum, oneTime, monthly, taxReceipt } = await policy();
    if (purpose === clinicDonationSlug) {
      res.json({ minimum, maximum, oneTime, monthly: false, taxReceipt: false, onlineAvailable: provider.configured && config.CLINIC_DONATIONS_ENABLED,
        clinicPresets: choiceAmounts.filter(value => value >= minimum && value <= maximum), panThreshold: DONATION_PAN_LIMIT });
      return;
    }
    res.json({ minimum, maximum, oneTime, monthly, taxReceipt, onlineAvailable: provider.configured });
  });

  router.post("/donations/orders", async (req, res) => {
    parse(empty, req.query);
    await limit(req, "donation-create-ip", ip(req), 10, 15 * minute);
    const input = parse(donorSchema, req.body);
    const clinic = input.missionSlug === clinicDonationSlug;
    if (clinic && (!config.CLINIC_DONATIONS_ENABLED || !provider.configured)) throw new HttpError(503, "Clinic donations are currently unavailable");
    if (clinic && (!input.mobile || input.frequency !== "one-time" || input.taxReceipt || input.whatsappOptIn)) {
      throw new HttpError(400, "Invalid clinic donation details");
    }
    if (!clinic && input.city) throw new HttpError(400, "Unexpected donor city");
    if ((clinic || config.CONSENT_REQUIRED) && input.privacyConsent !== true) {
      throw new HttpError(400, "Privacy consent is required");
    }
    await limit(req, "donation-create-email", input.email, 5, 15 * minute);
    if ((await siteSettings(config)).forms.turnstile) {
      const turnstileSecret = config.TURNSTILE_INVISIBLE_SECRET;
      const verifyUrl = config.TURNSTILE_VERIFY_URL;
      if (!turnstileSecret || !verifyUrl) {
        if (config.NODE_ENV === "production") throw new HttpError(503, "Donation verification is temporarily unavailable");
      } else {
        if (!input.turnstileToken) {
          log.warn({ event: "donation_turnstile_missing", ip: ip(req) });
          throw new HttpError(400, "Verification required");
        }
        const verifyBody = new URLSearchParams({ secret: turnstileSecret, response: input.turnstileToken, remoteip: ip(req) });
        let verified = false;
        try {
          const reply = await fetch(verifyUrl, { method: "POST", body: verifyBody, redirect: "error", signal: AbortSignal.timeout(10_000) });
          const payload = z.object({ success: z.boolean() }).parse(await reply.json().catch(() => ({})));
          verified = payload.success;
        } catch {
          throw new HttpError(503, "Verification service temporarily unavailable");
        }
        if (!verified) throw new HttpError(400, "Verification failed");
      }
    }
    const rules = await policy();
    const { mission, card, suggestions } = activity(input.missionSlug, input.activityId);
    if (input.amount < rules.minimum || input.amount > rules.maximum) throw new HttpError(400, "Donation is outside the configured amount limits");
    if (input.frequency === "monthly" ? !rules.monthly : !rules.oneTime) throw new HttpError(400, "This donation schedule is unavailable");
    if (!clinic && !suggestions.includes(input.amount) && (mission.slug === "ann-sewa" || (!("amount" in card) || card.amount !== input.amount)) && (input.remark?.length ?? 0) < 50) {
      throw new HttpError(400, "Custom amounts require a remark of 50\u2013250 characters");
    }
    const needsPan = input.taxReceipt || input.amount > DONATION_PAN_LIMIT;
    if (needsPan && !input.pan) throw new HttpError(400, input.taxReceipt ? "Invalid 80G details" : "PAN is required for donations above \u20B92,000");
    if (input.taxReceipt && (!rules.taxReceipt || !input.address) || !input.taxReceipt && input.address || !needsPan && input.pan) {
      throw new HttpError(400, "Invalid 80G details");
    }
    const requestHash = sha256(input.requestKey);
    const accessToken = hmac(tokens, "donor:" + input.requestKey);
    const donorDetails = { ...input, turnstileToken: undefined };
    const payloadDigest = hmac(tokens, JSON.stringify(clinic ? donorDetails : input));
    const id = new ObjectId(), now = new Date();
    const record: Donation = {
      _id: id, requestHash, payloadDigest, accessDigest: sha256(accessToken), amountPaise: input.amount * 100, frequency: input.frequency,
      missionSlug: mission.slug, activityId: input.activityId, missionTitle: mission.title, activityTitle: card.title,
      donorName: input.name, email: input.email, phone: input.mobile, remark: input.remark, ...(input.city && { city: input.city }),
      taxReceipt: input.taxReceipt, ...(input.pan && panFields(config.DATA_ENCRYPTION_KEY, input.pan, id)),
      ...(input.privacyConsent === true && { privacyConsentAt: now, policyVersion: "2026-12" }), whatsappOptIn: input.whatsappOptIn,
      ...(input.address && { protectedAddress: packSecret(input.address, config.DATA_ENCRYPTION_KEY, "address:" + id) }),
      status: "PENDING", provisioning: provider.configured ? "starting" : "unavailable", createdAt: now, updatedAt: now, version: 0, deletedAt: null,
    };
    let current = record;
    try {
      await donations().insertOne(record);
      await audit(req, "DONATION_CREATED", "donation", id.toHexString(), undefined, { amountPaise: record.amountPaise, frequency: record.frequency });
    } catch (error) {
      if (!isDuplicate(error)) throw error;
      const prior = await donations().findOne({ requestHash, ...live });
      if (!prior || prior.payloadDigest !== payloadDigest) throw new HttpError(409, "This checkout request already has different details");
      current = prior;
    }
    const staleStarting = current.provisioning === "starting" && current.updatedAt.getTime() < Date.now() - 2 * minute;
    const recoveryOnly = current.provisioning === "reconciling" || staleStarting;
    let claim = current === record && provider.configured;
    if (!claim && provider.configured && (current.provisioning === "unavailable" || current.provisioning === "reconciling")) {
      claim = (await donations().updateOne({ _id: current._id, provisioning: current.provisioning }, {
        $set: { provisioning: "starting", updatedAt: new Date() }
      })).modifiedCount === 1;
    } else if (!claim && provider.configured && staleStarting) {
      claim = (await donations().updateOne({ _id: current._id, provisioning: "starting", updatedAt: current.updatedAt }, {
        $set: { provisioning: "starting", updatedAt: new Date() }
      })).modifiedCount === 1;
    }
    if (claim) {
      let providerObjectKnown = false;
      try {
        if (current.frequency === "one-time") {
          current.orderId = recoveryOnly ? await existingOrder(current) ?? undefined : undefined;
          if (current.orderId) providerObjectKnown = true;
          else if (recoveryOnly) throw new provider.ProviderCallError(true);
          else {
            const order = await provider.call("/orders", z.object({ id: z.string(), amount: z.number(), currency: z.string() }),
              { amount: current.amountPaise, currency: "INR", receipt: current._id.toHexString() });
            if (order.amount !== current.amountPaise || order.currency !== "INR") throw new Error("Unexpected order amount");
            current.orderId = order.id;
            providerObjectKnown = true;
          }
        } else {
          const planId = await monthlyPlan(current.amountPaise);
          current.subscriptionId = recoveryOnly ? await existingSubscription(current, planId) ?? undefined : undefined;
          if (current.subscriptionId) providerObjectKnown = true;
          else if (recoveryOnly) throw new provider.ProviderCallError(true);
          else {
            current.subscriptionId = (await provider.call("/subscriptions", idShape, {
              plan_id: planId, total_count: config.RAZORPAY_MONTHLY_COUNT,
              customer_notify: 1, notes: { donation_id: current._id.toHexString() }
            })).id;
            providerObjectKnown = true;
          }
        }
        const linked = await donations().updateOne({ _id: current._id, provisioning: "starting" }, {
          $set: {
            provisioning: "ready", ...(current.orderId && { orderId: current.orderId }),
            ...(current.subscriptionId && { subscriptionId: current.subscriptionId }), updatedAt: new Date()
          }, $inc: { version: 1 }
        });
        if (linked.modifiedCount !== 1) throw new Error("Donation checkout linkage was not persisted");
        current.provisioning = "ready";
      } catch (error) {
        const rejectedWithoutAmbiguity = error instanceof provider.ProviderCallError && !error.ambiguous && !providerObjectKnown;
        current.provisioning = rejectedWithoutAmbiguity ? "unavailable" : "reconciling";
        await donations().updateOne({ _id: current._id, provisioning: "starting" }, {
          $set: { provisioning: current.provisioning, updatedAt: new Date() }
        }).catch(() => undefined);
        log.warn({ event: "donation_gateway_link_pending", donationId: current._id });
      }
    }
    res.status(current === record ? 201 : 200).json({
      id: current._id, accessToken, ...await customerState(current),
      ...(current.provisioning === "ready" && { checkout: { key: config.RAZORPAY_KEY_ID, orderId: current.orderId, subscriptionId: current.subscriptionId, amountPaise: current.amountPaise } })
    });
  });

  router.post("/donations/orders/:id/verify", async (req, res) => {
    parse(empty, req.query);
    await limit(req, "donation-verify-status", ip(req), 30, 15 * minute);
    const input = parse(z.strictObject({ paymentId: payId, signature: hexSig }), req.body);
    const record = await stored(req);
    const value = record.frequency === "monthly" && record.subscriptionId ? input.paymentId + "|" + record.subscriptionId
      : record.orderId ? record.orderId + "|" + input.paymentId : null;
    if (!value || !config.RAZORPAY_KEY_SECRET || !compareSecret(hmac(config.RAZORPAY_KEY_SECRET, value), input.signature.toLowerCase())) throw new HttpError(400, "Invalid payment confirmation");
    await capture(req, record, await provider.call("/payments/" + input.paymentId, paymentShape));
    res.json(await customerState(record));
  });
  router.get("/donations/orders/:id/status", async (req, res) => {
    parse(empty, req.query);
    await limit(req, "donation-verify-status", ip(req), 30, 15 * minute);
    const record = await stored(req);
    if (record.status === "PENDING" && record.orderId && provider.configured && !(await latest(record))) {
      const list = await provider.call("/orders/" + encodeURIComponent(record.orderId) + "/payments", z.object({ items: z.array(paymentShape) })).catch(() => null);
      const captured = list?.items.find(item => item.status === "captured");
      if (captured) await capture(req, record, captured).catch(() => false);
    }
    res.json(await customerState(record));
  });
  router.get("/donations/orders/:id/receipt", async (req, res) => {
    parse(empty, req.query);
    await limit(req, "donation-verify-status", ip(req), 30, 15 * minute);
    const record = await stored(req);
    const payment = await latest(record);
    if (!payment || payment.refundedAt) throw new HttpError(404, "Confirmed receipt unavailable");
    res.type("html").send(receiptHtml(record, payment));
  });

  const permit = auth.requirePermission;
  router.get("/donations/admin/settings", ...permit("donation.read"), async (req, res) => {
    parse(empty, req.query);
    res.json(await policy());
  });
  router.put("/donations/admin/settings", ...permit("donation.manage", true), async (req, res) => {
    parse(empty, req.query);
    const input = parse(settingsSchema, req.body);
    if (input.minimum < config.DONATION_MIN_INR || input.maximum > config.DONATION_MAX_INR || input.minimum > input.maximum) throw new HttpError(400, "Limits must fall within deployment bounds");
    const previous = await policy();
    const { version, ...fields } = input;
    try {
      const result = await settings().updateOne({ _id: "donations", version }, {
        $set: { ...fields, version: version + 1, updatedAt: new Date(), updatedBy: res.locals.actor._id },
      }, { upsert: version === 0 });
      if (!result.modifiedCount && !result.upsertedCount) throw new HttpError(409, "Settings changed. Reload before saving.");
    } catch (error) { if (isDuplicate(error)) throw new HttpError(409, "Settings changed. Reload before saving."); throw error; }
    await audit(req, "DONATION_SETTINGS_UPDATED", "donation_settings", "donations", previous, fields);
    res.json(await policy());
  });

  const query = z.strictObject({
    ...pagination, archived: z.enum(["true", "false"]).default("false"),
    frequency: z.enum(["monthly", "one-time"]).optional(), mission: text(1, 100).optional()
  });
  router.get("/donations/admin", ...permit("donation.read"), async (req, res) => {
    const input = parse(query, req.query);
    const filter = {
      deletedAt: input.archived === "true" ? { $type: "date" as const } : null,
      ...(input.frequency && { frequency: input.frequency }), ...(input.mission && { missionSlug: input.mission })
    };
    const showHistoric = input.page === 1 && input.archived === "false" && !input.frequency && !input.mission;
    // every read at once: on a slow database the page costs one round trip, not five in a row
    const [list, total, pending, [paidTotals], historic] = await Promise.all([
      withLatest(filter, input.page, input.limit),
      donations().countDocuments(filter),
      donations().aggregate<{ count: number }>([
        { $match: { ...filter, status: "PENDING" } },
        {
          $lookup: {
            from: payments().collectionName, localField: "_id", foreignField: "donationId", as: "payments",
            pipeline: [{ $limit: 1 }, { $project: { _id: 1 } }]
          }
        },
        { $match: { "payments.0": { $exists: false } } }, { $count: "count" },
      ]).toArray(),
      payments().aggregate<{ amount: number; count: number }>([{ $match: { refundedAt: { $exists: false } } }, { $group: { _id: null, amount: { $sum: "$amountPaise" }, count: { $sum: 1 } } }]).toArray(),
      showHistoric
        ? database().collection("donations").find({}, { projection: { name: 1, email: 1, phone: 1, donationPackage: 1, amount: 1, createdAt: 1 } })
          .sort({ createdAt: -1 }).limit(25).toArray() : Promise.resolve([]),
    ]);
    res.json({
      donations: [...list, ...historic.map(item => ({
        _id: "legacy:" + item._id, fullName: item.name, email: item.email, phone: item.phone,
        sewaTitle: item.donationPackage, amount: item.amount, createdAt: item.createdAt, frequency: "one-time", status: "legacy", keepPrivate: true, paymentMethod: "other"
      }))],
      total, page: input.page, limit: input.limit, totalPages: Math.max(1, Math.ceil(total / input.limit)), stats: {
        totalAmount: (paidTotals?.amount ?? 0) / 100, completedAmount: (paidTotals?.amount ?? 0) / 100,
        pendingCount: pending[0]?.count ?? 0, completedCount: paidTotals?.count ?? 0, totalCount: total,
      }
    });
  });
  router.get("/donations/admin/export", ...permit("donation.export", "exportData"), async (req, res) => {
    const input = parse(query, req.query);
    const data = await withLatest({
      ...(input.archived === "true" ? { deletedAt: { $type: "date" } } : live),
      ...(input.frequency && { frequency: input.frequency }), ...(input.mission && { missionSlug: input.mission })
    }, input.page, input.limit);
    await audit(req, "DONATION_EXPORTED", "donation", undefined, undefined, { count: data.length });
    res.attachment("donations.csv").type("text/csv").send(["Reference,Name,Email,Activity,INR,Status",
      ...data.map(item => [item.receiptNumber, item.fullName, item.email, item.sewaTitle, item.amount, item.status].map(csv).join(","))].join("\r\n"));
  });
  async function adminRecord(req: Request, archived = false) {
    const { id } = parse(z.strictObject({ id: objectId }), req.params);
    const record = await donations().findOne({ _id: new ObjectId(id), deletedAt: archived ? { $type: "date" } : null });
    if (!record) throw new HttpError(404, "Donation not found");
    return record;
  }
  router.get("/donations/admin/:id", ...permit("donation.read"), async (req, res) => {
    parse(empty, req.query);
    const record = await adminRecord(req);
    res.json(view(record, await latest(record)));
  });
  router.get("/donations/admin/:id/pan", ...permit("donation.manage", "viewPan"), async (req, res) => {
    parse(empty, req.query);
    const record = await adminRecord(req);
    if (!record.protectedPan) throw new HttpError(404, "PAN not recorded");
    await audit(req, "DONATION_PAN_VIEWED", "donation", record._id.toHexString());
    res.json({ pan: unpackSecret(record.protectedPan, config.DATA_ENCRYPTION_KEY, "pan:" + record._id) });
  });
  router.get("/donations/admin/:id/receipt", ...permit("donation.read"), async (req, res) => {
    parse(empty, req.query);
    const record = await adminRecord(req);
    const payment = await latest(record);
    if (!payment || payment.refundedAt) throw new HttpError(404, "Confirmed receipt unavailable");
    await audit(req, "DONATION_RECEIPT_VIEWED", "donation", record._id.toHexString());
    res.type("html").send(receiptHtml(record, payment));
  });
  const write = (operation: "update" | "archive" | "restore") => async (req: Request, res: NonNullable<Request["res"]>) => {
    parse(empty, req.query);
    const input = parse(z.strictObject({
      version: z.number().int().min(0), reason: text(3, 500),
      ...(operation === "update" ? { notes: text(0, 2000).optional(), status: z.enum(["pending", "cancelled"]).optional() } : {})
    }), req.body);
    const record = await adminRecord(req, operation === "restore");
    const paid = await latest(record);
    if (input.status === "cancelled" && record.subscriptionId) throw new HttpError(409, "Cancel the subscription in Razorpay before closing this record");
    if (paid && input.status !== undefined) throw new HttpError(409, "Use the controlled refund process for confirmed payments");
    const changed = await donations().findOneAndUpdate({ _id: record._id, version: input.version, deletedAt: record.deletedAt },
      {
        $set: {
          updatedAt: new Date(), updatedBy: res.locals.actor._id, ...(typeof input.notes === "string" && { notes: input.notes }),
          ...(input.status === "cancelled" && { status: "CANCELLED" }), ...(input.status === "pending" && { status: "PENDING" }),
          ...(operation === "archive" && { deletedAt: new Date(), deletedBy: res.locals.actor._id }), ...(operation === "restore" && { deletedAt: null, deletedBy: null })
        },
        $inc: { version: 1 }
      }, { returnDocument: "after" });
    if (!changed) throw new HttpError(409, "Donation changed. Reload before saving.");
    const before = view(record, paid), after = view(changed, paid);
    await audit(req, "DONATION_" + operation.toUpperCase(), "donation", record._id.toHexString(),
      { state: before.status, archived: Boolean(before.deletedAt) }, { reason: input.reason, state: after.status, archived: Boolean(after.deletedAt) });
    res.json(after);
  };
  router.put("/donations/admin/:id", ...permit("donation.update", "editDonation"), write("update"));
  router.delete("/donations/admin/:id", ...permit("donation.archive"), write("archive"));
  router.post("/donations/admin/:id/restore", ...permit("donation.restore", "editDonation"), write("restore"));
  router.post("/donations/admin/:id/refund", ...permit("donation.manage", "refund"), async (req, res) => {
    parse(empty, req.query);
    const { reason } = parse(z.strictObject({ reason: text(3, 500) }), req.body);
    const record = await adminRecord(req);
    const paid = await latest(record);
    if (!paid || paid.kind === "offline" || paid.refundedAt) throw new HttpError(409, "Online refund not available");
    if (!provider.configured) throw new HttpError(503, "Online payment not available");
    const requestedAt = new Date();
    const claim = await payments().updateOne({ _id: paid._id, refundedAt: { $exists: false }, refundRequestedAt: { $exists: false } },
      { $set: { refundRequestedAt: requestedAt } });
    if (!claim.modifiedCount) throw new HttpError(409, "A refund is already pending reconciliation");
    await audit(req, "DONATION_REFUND_REQUESTED", "donation", record._id.toHexString(), undefined, { reason });
    try {
      await provider.call("/payments/" + encodeURIComponent(paid._id) + "/refund", idShape,
        { amount: paid.amountPaise, notes: { donation_id: record._id.toHexString() } });
    } catch (error) {
      await payments().updateOne({ _id: paid._id, refundRequestedAt: requestedAt, refundedAt: { $exists: false } },
        { $unset: { refundRequestedAt: "" } });
      await audit(req, "DONATION_REFUND_FAILED", "donation", record._id.toHexString());
      throw error;
    }
    res.status(202).json({ status: "REFUND_PENDING" });
  });
  router.post("/donations/admin/offline", ...permit("donation.create", "offlineDonation"), async (req, res) => {
    parse(empty, req.query);
    const input = parse(z.strictObject({
      sewaTitle: text(2, 100), amount, fullName: name, email, phone: mobile, pan: pan.optional(),
      paymentMethod: z.enum(["cash", "cheque", "bank_transfer", "upi", "card", "other"]), transactionId: text(2, 100), notes: text(0, 2000).optional()
    }), req.body);
    if (input.amount > DONATION_PAN_LIMIT && !input.pan) throw new HttpError(400, "PAN is required for donations above \u20B92,000");
    const rules = await policy();
    if (!rules.offline) throw new HttpError(403, "Offline donation entry is disabled");
    if (input.amount < rules.minimum || input.amount > rules.maximum) throw new HttpError(400, "Donation is outside the configured amount limits");
    const now = new Date(), id = new ObjectId(), key = "offline-" + sha256(input.paymentMethod + ":" + input.transactionId);
    const record: Donation = {
      _id: id, requestHash: key, accessDigest: "", payloadDigest: "", amountPaise: input.amount * 100, frequency: "one-time",
      missionSlug: "offline", activityId: "offline", missionTitle: input.sewaTitle, activityTitle: input.sewaTitle, donorName: input.fullName,
      phone: input.phone, email: input.email, taxReceipt: false, ...(input.pan && panFields(config.DATA_ENCRYPTION_KEY, input.pan, id)), offline: true, paymentMethod: input.paymentMethod, paymentReference: input.transactionId,
      status: "PENDING", version: 0, deletedAt: null, createdAt: now, updatedAt: now, createdBy: res.locals.actor._id, updatedBy: res.locals.actor._id, notes: input.notes
    };
    let saved = record;
    try { await donations().insertOne(record); }
    catch (error) {
      if (!isDuplicate(error)) throw error;
      const prior = await donations().findOne({ requestHash: key });
      if (!prior || prior.amountPaise !== record.amountPaise || prior.email !== record.email) throw new HttpError(409, "Payment reference already recorded");
      saved = prior;
    }
    const paid: Payment = {
      _id: key, donationId: saved._id, amountPaise: saved.amountPaise, currency: "INR", kind: "offline",
      capturedAt: saved.createdAt, receipt: readableReference("DON", key, saved.createdAt), receiptQueuePending: true
    };
    try {
      await payments().insertOne(paid);
      await audit(req, "DONATION_OFFLINE_RECORDED", "donation", saved._id.toHexString(), undefined, { receipt: paid.receipt, amountPaise: paid.amountPaise });
    } catch (error) { if (!isDuplicate(error)) throw error; }
    res.status(saved === record ? 201 : 200).json(view(saved, paid));
  });

  const webhookPayloadSchema = z.object({
    event: z.string().max(80), payload: z.object({
      payment: z.object({ entity: z.object({ id: payId, order_id: z.string().nullable().optional() }) }).optional(),
      refund: z.object({ entity: z.object({ id: z.string().optional(), payment_id: payId, amount: z.number().int().optional() }) }).optional(),
      subscription: z.object({ entity: idShape }).optional()
    }),
  });
  type WebhookPayload = z.infer<typeof webhookPayloadSchema>;

  async function dispatchHandlers<T>(ctx: Request | SystemAuditContext, payload: T, targets: Array<(ctx: Request | SystemAuditContext, payload: T) => Promise<boolean>>) {
    let failure: Error | undefined;
    for (const handle of targets) {
      try {
        if (await handle(ctx, payload)) return true;
      } catch (error) {
        failure = error instanceof Error ? error : new Error("Payment handler failed");
        log.error({ event: "payment_webhook_handler_error", handler: handle.name });
      }
    }
    // A different module may have handled the payment, but an unresolved failure must be retried.
    if (failure) throw failure;
    return false;
  }

  async function dispatchWebhookEvent(ctx: Request | SystemAuditContext, event: WebhookPayload) {
    // payment.captured, order.paid, subscription.charged
    if (["order.paid", "payment.captured", "subscription.charged"].includes(event.event) && event.payload.payment) {
      const payment = event.payload.payment.entity;
      const subscription = event.payload.subscription?.entity.id;
      const record = subscription ? await donations().findOne({ subscriptionId: subscription })
        : payment.order_id ? await donations().findOne({ orderId: payment.order_id }) : null;
      if (record) {
        try {
          const details = await provider.call("/payments/" + payment.id, paymentShape);
          if (details.status !== "captured") throw new HttpError(503, "Payment confirmation pending");
          if (!await capture(ctx, record, details)) {
            await auditAny(ctx, "DONATION_WEBHOOK_MISMATCH", "donation", record._id.toHexString());
          }
        } catch (error) {
          if (!(error instanceof HttpError) || ![400, 409].includes(error.status)) throw error;
          await auditAny(ctx, "DONATION_WEBHOOK_MISMATCH", "donation", record._id.toHexString());
        }
      } else if (subscription) {
        log.warn({ event: "donation_webhook_subscription_missing", subscriptionId: subscription });
      } else if (payment.order_id) {
        // Route to other modules' onPayment handlers (Ayush, TGMY, Festival)
        const order = { id: payment.id, order_id: payment.order_id };
        await dispatchHandlers(ctx, order, handlers);
      }
    }
    // payment.failed - mark donation as failed/expired if all payments failed
    else if (event.event === "payment.failed" && event.payload.payment) {
      const payment = event.payload.payment.entity;
      const orderId = payment.order_id ?? "";
      const record = orderId ? await donations().findOne({ orderId }) : null;
      if (record) {
        const list = await provider.call("/orders/" + encodeURIComponent(orderId) + "/payments",
          z.object({ items: z.array(paymentShape) }));
        const allFailed = list?.items.length && list.items.every((item: GatewayPayment) => item.status === "failed");
        if (allFailed) {
          await donations().updateOne({ _id: record._id, status: "PENDING" }, { $set: { status: "EXPIRED", updatedAt: new Date() }, $inc: { version: 1 } });
          await auditAny(ctx, "DONATION_EXPIRED", "donation", record._id.toHexString());
        }
      }
    }
    // payment.authorized - payment authorized but not yet captured, leave PENDING
    else if (event.event === "payment.authorized" && event.payload.payment) {
      log.info({ event: "webhook_payment_authorized", paymentId: event.payload.payment.entity.id });
    }
    // refund.processed - route to correct module (donations, Ayush, TGMY, festival)
    else if (event.event === "refund.processed" && event.payload.refund) {
      const refundEntity = event.payload.refund.entity;
      const paymentId = refundEntity.payment_id;
      const tracked = await payments().findOne({ _id: paymentId });
      if (tracked) {
        const result = await provider.call("/payments/" + paymentId, paymentShape);
        if (result.amount_refunded === tracked.amountPaise) {
          const changed = await payments().updateOne({ _id: paymentId, refundedAt: { $exists: false } }, { $set: { refundedAt: new Date() } });
          if (changed.modifiedCount) await auditAny(ctx, "DONATION_REFUNDED", "donation", tracked.donationId.toHexString());
        }
      } else {
        const refundPayload = { id: refundEntity.id ?? ("rfnd_" + paymentId), payment_id: paymentId, amount: refundEntity.amount };
        const matched = await dispatchHandlers(ctx, refundPayload, refundHandlers);
        if (!matched) {
          log.warn({ event: "webhook_refund_unknown_payment", paymentId });
        }
      }
    }
  }

  const webhook = Router();
  webhook.post("/", express.raw({ type: "application/json", limit: "100kb" }), async (req, res) => {
    const signature = req.get("X-Razorpay-Signature");
    if (!config.RAZORPAY_WEBHOOK_SECRET || !Buffer.isBuffer(req.body) || !signature || !compareSecret(hmac(config.RAZORPAY_WEBHOOK_SECRET, req.body), signature)) {
      throw new HttpError(401, "Invalid webhook signature");
    }
    parse(empty, req.query);
    const id = parse(z.string().regex(/^[\w-]{1,150}$/), req.get("X-Razorpay-Event-Id"));
    let event: WebhookPayload;
    try {
      event = parse(webhookPayloadSchema, JSON.parse(req.body.toString("utf8")));
    } catch {
      throw new HttpError(400, "Invalid JSON payload");
    }
    const digest = sha256(req.body.toString("base64"));
    const now = new Date();
    let previous: PaymentEvent | null = null;
    try {
      await events().insertOne({ _id: id, digest, event: event.event, payload: event.payload, state: "received", attempts: 0, createdAt: now, updatedAt: now });
    } catch (error) {
      if (!isDuplicate(error)) throw error;
      previous = await events().findOne({ _id: id });
      if (previous?.digest !== digest) throw new HttpError(409, "Webhook identity conflict");
    }
    // A single atomic claim protects the event from concurrent deliveries and the retry worker.
    const processEvent = async () => {
      const job = await events().findOneAndUpdate(
        { _id: id, state: "received", processedAt: { $exists: false } },
        { $set: { state: "processing", updatedAt: new Date() }, $inc: { attempts: 1 } },
        { returnDocument: "after" },
      );
      if (job) await processWebhookJob(job, req);
    };
    if (config.NODE_ENV === "test") {
      await processEvent();
      res.sendStatus(204);
    } else {
      res.sendStatus(204);
      void processEvent().catch(() => log.error({ event: "webhook_claim_failed", eventId: id }));
    }
  });

  // Reconciliation job: finds stale PENDING orders, queries Razorpay, and settles or expires them.
  // Uses a MongoDB lock with unique owner token and expiry so only one instance runs at a time.
  // Policy on all-failed attempts: if Razorpay reports no captured and no authorized/created/pending
  // payments after the 24h window (e.g., all attempts failed or none started), mark EXPIRED —
  // consistent with the payment.failed webhook handler.
  async function reconcilePendingDonations() {
    if (!provider.configured) return;
    const lockId = "donation-reconciliation-lock";
    const owner = randomUUID();
    const systemCtx: SystemAuditContext = { systemActor: "System (Reconciliation)", ip: "system" };
    let lockAcquired = false;
    try {
      const now = new Date();
      try {
        const gotLock = await database().collection<{ _id: string; owner: string; expiresAt: Date }>("ngt_locks").findOneAndUpdate(
          { _id: lockId, $or: [{ expiresAt: { $lt: now } }, { _id: { $exists: false } }] },
          { $set: { owner, expiresAt: new Date(now.getTime() + 5 * 60_000) } },
          { upsert: true, returnDocument: "after" }
        );
        if (!gotLock || gotLock.owner !== owner) return;
        lockAcquired = true;
      } catch (err) {
        if (isDuplicate(err)) return; // Another instance holds the lock; skip this run
        throw err;
      }
      const staleCutoff = new Date(now.getTime() - 24 * 60 * 60_000);
      const expiredGraceCutoff = new Date(now.getTime() - 48 * 60 * 60_000);
      const staleDonations = await donations().find({
        deletedAt: null,
        $and: [
          { $or: [{ orderId: { $exists: true } }, { subscriptionId: { $exists: true } }] },
          {
            $or: [
              { status: "PENDING", createdAt: { $lt: staleCutoff } },
              { status: "EXPIRED", updatedAt: { $gte: expiredGraceCutoff } },
            ],
          },
        ],
      }).toArray();
      for (const record of staleDonations) {
        try {
          if (record.status === "EXPIRED" && await latest(record)) continue;
          if (record.orderId) {
            let list: { items: GatewayPayment[] } | null = null;
            try {
              list = await provider.call("/orders/" + encodeURIComponent(record.orderId) + "/payments",
                z.object({ items: z.array(paymentShape) }));
            } catch {
              log.warn({ event: "donation_reconciliation_api_error", donationId: record._id.toHexString(), orderId: record.orderId });
              continue;
            }
            if (!list || !Array.isArray(list.items)) {
              log.warn({ event: "donation_reconciliation_empty_response", donationId: record._id.toHexString(), orderId: record.orderId });
              continue;
            }
            let capturedPayment: GatewayPayment | undefined;
            let hasAuthorizedOrPending = false;
            for (const item of list.items) {
              if (item.status === "captured" && !capturedPayment) capturedPayment = item;
              else if (["authorized", "created", "pending"].includes(item.status)) hasAuthorizedOrPending = true;
            }
            if (capturedPayment) {
              try {
                await capture(systemCtx, record, capturedPayment);
              } catch (err) {
                log.error({ event: "donation_reconciliation_capture_failed", donationId: record._id.toHexString(), err: err instanceof Error ? err.message : String(err) });
              }
            } else if (!hasAuthorizedOrPending && record.status === "PENDING") {
              await donations().updateOne(
                { _id: record._id, status: "PENDING" },
                { $set: { status: "EXPIRED", updatedAt: new Date() }, $inc: { version: 1 } }
              );
              await auditSystem(systemCtx, "DONATION_EXPIRED", "donation", record._id.toHexString());
            }
          } else if (record.subscriptionId) {
            let subscription: { status: string } | null = null;
            try {
              subscription = await provider.call("/subscriptions/" + encodeURIComponent(record.subscriptionId),
                z.object({ status: z.string() }));
            } catch {
              log.warn({ event: "donation_reconciliation_subscription_api_error", donationId: record._id.toHexString(), subscriptionId: record.subscriptionId });
              continue;
            }
            if (!subscription || typeof subscription.status !== "string") {
              log.warn({ event: "donation_reconciliation_subscription_empty", donationId: record._id.toHexString(), subscriptionId: record.subscriptionId });
              continue;
            }
            const terminalStatuses = ["cancelled", "expired", "halted"];
            if (record.status === "PENDING" && terminalStatuses.includes(subscription.status.toLowerCase())) {
              await donations().updateOne(
                { _id: record._id, status: "PENDING" },
                { $set: { status: "EXPIRED", updatedAt: new Date() }, $inc: { version: 1 } }
              );
              await auditSystem(systemCtx, "DONATION_EXPIRED", "donation", record._id.toHexString());
            }
          }
        } catch (err) {
          log.error({ event: "donation_reconciliation_record_error", donationId: record._id.toHexString(), err: err instanceof Error ? err.message : String(err) });
        }
      }
    } catch (err) {
      log.error({ event: "donation_reconciliation_error", err: err instanceof Error ? err.message : String(err) });
    } finally {
      if (lockAcquired) {
        try {
          await database().collection<{ _id: string; owner: string; expiresAt?: Date }>("ngt_locks").updateOne(
            { _id: lockId, owner },
            { $unset: { expiresAt: 1, owner: 1 } }
          );
        } catch (err) {
          log.error({ event: "donation_reconciliation_unlock_error", err: err instanceof Error ? err.message : String(err) });
        }
      }
    }
  }

  function startDonationReconciliation() {
    if (!provider.configured) return () => { };
    const timer = setInterval(() => { void reconcilePendingDonations(); }, 60 * 60_000);
    timer.unref();
    void reconcilePendingDonations();
    return () => clearInterval(timer);
  }

  async function processReceiptDeliveries() {
    await recoverReceiptJobs();
    for (let i = 0; i < 20; i++) {
      const now = new Date();
      const job = await receiptDeliveries().findOneAndUpdate(
        { state: { $in: ["pending", "sending"] }, nextAt: { $lte: now } },
        { $set: { state: "sending", nextAt: new Date(now.getTime() + RECEIPT_LEASE_MS), updatedAt: now }, $inc: { attempts: 1 } },
        { sort: { nextAt: 1 }, returnDocument: "after" },
      );
      if (!job) break;
      const claim = { _id: job._id, state: "sending" as const, attempts: job.attempts };
      let ok: boolean | "skipped" = false;
      try {
        const [record, payment, currentSettings] = await Promise.all([
          donations().findOne({ _id: job.donationId }),
          payments().findOne({ _id: job.paymentId, donationId: job.donationId }),
          siteSettings(config),
        ]);
        if (!record || !payment) throw new Error("Missing donation or payment");
        ok = await attemptReceiptChannel(record, payment, job.channel, currentSettings);
      } catch {
        log.warn({ event: "donation_receipt_unavailable", channel: job.channel, donationId: job.donationId.toHexString() });
      }
      if (ok === "skipped") {
        await receiptDeliveries().updateOne(claim, { $set: { state: "skipped", updatedAt: new Date() }, $unset: { lastError: "" } });
      } else if (ok) {
        await receiptDeliveries().updateOne(claim, { $set: { state: "sent", sentAt: new Date(), updatedAt: new Date() }, $unset: { lastError: "" } });
      } else if (job.attempts >= MAX_RECEIPT_ATTEMPTS) {
        await receiptDeliveries().updateOne(claim, { $set: { state: "dead_letter", lastError: "Receipt delivery unavailable", updatedAt: new Date() } });
        log.error({ event: "donation_receipt_dead_letter", donationId: job.donationId.toHexString(), channel: job.channel, attempts: job.attempts });
      } else {
        const backoffMs = Math.min(60 * 60_000, 60_000 * 2 ** (job.attempts - 1));
        await receiptDeliveries().updateOne(claim, { $set: { state: "pending", nextAt: new Date(Date.now() + backoffMs), lastError: "Receipt delivery unavailable", updatedAt: new Date() } });
      }
    }
  }

  function startDonationReceiptWorker() {
    if (config.NODE_ENV === "test") return () => { };
    let running = false;
    const run = async () => {
      if (running) return;
      running = true;
      try { await processReceiptDeliveries(); }
      catch { log.warn({ event: "donation_receipt_worker_error" }); }
      finally { running = false; }
    };
    const timer = setInterval(run, 30_000);
    timer.unref();
    void run();
    return () => clearInterval(timer);
  }

  const MAX_WEBHOOK_ATTEMPTS = 5;
  async function processWebhookJob(job: PaymentEvent, ctx: Request | SystemAuditContext) {
    const claim = { _id: job._id, state: "processing" as const, attempts: job.attempts };
    const parsed = webhookPayloadSchema.safeParse({ event: job.event, payload: job.payload });
    if (!parsed.success) {
      await events().updateOne(claim, { $set: { state: "dead_letter", lastError: "Unparseable stored payload", updatedAt: new Date() } });
      return;
    }
    try {
      await dispatchWebhookEvent(ctx, parsed.data);
      await events().updateOne(claim, { $set: { state: "processed", processedAt: new Date(), updatedAt: new Date() }, $unset: { lastError: "", nextRetryAt: "" } });
    } catch {
      const attempts = job.attempts ?? 1;
      if (attempts >= MAX_WEBHOOK_ATTEMPTS) {
        await events().updateOne(claim, { $set: { state: "dead_letter", lastError: "Payment event processing failed", updatedAt: new Date() } });
        log.error({ event: "webhook_dead_letter", eventId: job._id, attempts });
      } else {
        const backoffMs = Math.min(60 * 60_000, 60_000 * 2 ** (attempts - 1));
        await events().updateOne(claim, { $set: { state: "failed", failedAt: new Date(), nextRetryAt: new Date(Date.now() + backoffMs), lastError: "Payment event processing failed", updatedAt: new Date() } });
        log.error({ event: "webhook_processing_failed", eventId: job._id, attempts });
      }
    }
  }

  async function reprocessPendingWebhooks(staleReceivedMs = 2 * 60_000) {
    const systemCtx: SystemAuditContext = { systemActor: "System (WebhookRetry)", ip: "system" };
    const now = new Date();
    const payloadCutoff = new Date(now.getTime() - config.WEBHOOK_PAYLOAD_RETENTION_DAYS * 24 * 60 * 60_000);
    await events().updateMany(
      { state: "processed", processedAt: { $lt: payloadCutoff }, payload: { $exists: true } },
      { $unset: { payload: "" } }
    ).catch(() => { });
    const staleCutoff = new Date(now.getTime() - staleReceivedMs);
    const leaseCutoff = new Date(now.getTime() - 5 * 60_000);
    for (let i = 0; i < 20; i++) {
      const job = await events().findOneAndUpdate(
        {
          processedAt: { $exists: false },
          $or: [
            { state: "failed", nextRetryAt: { $lte: now } },
            { state: "received", createdAt: { $lte: staleCutoff } },
            { state: "processing", updatedAt: { $lte: leaseCutoff } },
          ],
        },
        { $set: { state: "processing", updatedAt: new Date() }, $inc: { attempts: 1 } },
        { sort: { createdAt: 1 }, returnDocument: "after" }
      );
      if (!job) break;
      await processWebhookJob(job, systemCtx);
    }
  }

  function startWebhookRetryWorker() {
    if (config.NODE_ENV === "test") return () => { };
    let running = false;
    const run = async () => {
      if (running) return;
      running = true;
      try { await reprocessPendingWebhooks(); }
      catch (err) { log.warn({ event: "webhook_retry_worker_error", err: err instanceof Error ? err.message : String(err) }); }
      finally { running = false; }
    };
    const timer = setInterval(() => { void run(); }, 30_000);
    timer.unref();
    return () => clearInterval(timer);
  }

  return { router, webhook, startDonationReconciliation, reconcilePendingDonations, startDonationReceiptWorker, processReceiptDeliveries, startWebhookRetryWorker, reprocessPendingWebhooks };
}
