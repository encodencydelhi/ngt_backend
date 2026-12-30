import { randomUUID } from "node:crypto";
import { Router, type Request } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { ajoBookingForms, ajoFeePaise, ajoFeeToken, ajoInbox, ajoPhoneKey, ajoTopic, type AjoForm } from "./ajoIntake.ts";
import { notifyAjo } from "./ajoNotifications.ts";
import type { createAuth } from "./auth.ts";
import { compareSecret } from "./crypto.ts";
import { renderEmail } from "./emailLayout.ts";
import { formatInr } from "./emailTemplates.ts";
import type { Config } from "./env.ts";
import { currentFeePaise, formStatus } from "./formSettings.ts";
import { HttpError, parse } from "./http.ts";
import { pushNotification } from "./notifications.ts";
import { ip, limit } from "./rate.ts";
import { hmac, razorpay, razorpayPayment } from "./razorpay.ts";
import { audit, auditAny, database, type SystemAuditContext } from "./store.ts";
import { objectId, text } from "./validation.ts";

type Context = Request | SystemAuditContext;
type PaymentStatus = "NOT_STARTED" | "PENDING" | "FAILED" | "PAID" | "REFUNDED";
type AjoRow = {
  _id: ObjectId; reference: string; name: string; email: string; mobile?: string; data: Record<string, unknown>;
  status: "NEW" | "IN_PROGRESS" | "CLOSED"; version: number; updatedAt: Date; updatedBy?: ObjectId; deletedAt: Date | null;
  /** The order now used for the fee and its amount. A changed fee opens a new one; an earlier checkout may still be open. */
  ajoFeeVendor?: ObjectId; ajoOrderId?: string; ajoAmountPaise?: number; ajoPastOrders?: { orderId: string; amountPaise: number }[];
  /** What was really paid, by whichever of these orders */
  ajoPaidPaise?: number;
  ajoExtraPayments?: string[];
  ajoCheckoutLock?: { id: string; expiresAt: Date };
  ajoGatewayPaymentId?: string; ajoPendingNoticeAt?: Date;
};

/**
 * One document per provider application that has a fee record (_id = the application). It holds the fee's lookups
 * (order, payment) and makes "one fee record per application" atomic. These live in their own collection because
 * ngt_public_intake is at MongoDB's limit of 64 indexes per collection.
 */
type FeeLink = { _id: ObjectId; feeId: ObjectId; orderId?: string; pastOrderIds?: string[]; paymentId?: string; createdAt: Date };

const records = () => database().collection<AjoRow>("ngt_public_intake");
const links = () => database().collection<FeeLink>("ngt_ajo_fee_links");
const ajo = { kind: "contact", "data.enquiryType": ajoTopic, deletedAt: null };
const feeFilter = { ...ajo, "data.form": "fee" };
const unpaid = { $nin: ["PAID", "REFUNDED"] };
const authBody = { reference: z.string().regex(/^AJO-FEE-\d{4}-\d{6}$/), token: z.string().regex(/^[\da-f]{64}$/) };
const orderIdSchema = z.string().max(64).regex(/^order_[A-Za-z0-9]+$/);
const paymentIdSchema = z.string().max(64).regex(/^pay_[A-Za-z0-9]+$/);
const statusOf = (row: AjoRow) => (row.data.paymentStatus ?? "NOT_STARTED") as PaymentStatus;
/** Orders from before the fee could change carry no amount: they were for the usual fee */
const amountOf = (row: AjoRow) => row.ajoAmountPaise ?? ajoFeePaise;
/** What one of this record's orders was opened for; undefined for any other order */
const orderAmount = (row: AjoRow, orderId: string) =>
  orderId === row.ajoOrderId ? amountOf(row) : row.ajoPastOrders?.find(order => order.orderId === orderId)?.amountPaise;
/** The fee staff have set now; once a payment is on its way, the amount of its order, and then what was paid */
export async function ajoAmountDue(row: Pick<AjoRow, "data" | "ajoAmountPaise" | "ajoPaidPaise">, status: unknown = row.data.paymentStatus ?? "NOT_STARTED") {
  return status === "NOT_STARTED" || status === "FAILED" ? currentFeePaise("ajoProvider") : row.ajoPaidPaise ?? row.ajoAmountPaise ?? ajoFeePaise;
}
const base = "/acharyaji-online/fee";
const hour = 60 * 60_000;

/** Customer requests move through the handoff's milestones; only a recorded mutual agreement sends the confirmation */
export const ajoBookingStages = { MATCHED: "Provider matched · quote pending", AWAITING: "Awaiting agreement", CONFIRMED: "Booking confirmed", CLOSED: "Closed without agreement" } as const;
/** Provider review outcome; the provider becomes Active only when approved and the fee payment is verified */
export const ajoReviewStages = { MORE_INFO: "More information requested", APPROVED: "Approved", REJECTED: "Not approved" } as const;

export async function ajoPaymentIndexes() {
  await Promise.all([
    links().createIndex({ feeId: 1 }, { unique: true }),
    links().createIndex({ orderId: 1 }, { unique: true, sparse: true }),
    links().createIndex({ pastOrderIds: 1 }, { sparse: true }),
    links().createIndex({ paymentId: 1 }, { unique: true, sparse: true }),
  ]);
}

const claimWait = 60_000;

/**
 * Claims the single fee record of a provider application for `feeId`, the record about to be saved.
 * Returns the id that owns the claim: `feeId`, or an existing fee record the provider should continue with.
 * A claim whose record was never saved (a failed insert) is handed over once it is a minute old; a younger one may
 * still be saving, so the caller is asked to retry instead of creating a second record.
 */
export async function ajoClaimFee(vendorId: ObjectId, feeId: ObjectId): Promise<ObjectId> {
  const now = new Date();
  try {
    await links().insertOne({ _id: vendorId, feeId, createdAt: now });
    return feeId;
  } catch (error) {
    if (!(error && typeof error === "object" && "code" in error && error.code === 11000)) throw error;
  }
  const link = await links().findOne({ _id: vendorId });
  if (!link) throw new HttpError(409, "Your fee review is being prepared. Please try again in a moment.");
  if (await records().findOne({ _id: link.feeId, deletedAt: null }, { projection: { _id: 1 } })) return link.feeId;
  if (now.getTime() - link.createdAt.getTime() < claimWait) throw new HttpError(409, "Your fee review is being prepared. Please try again in a moment.");
  const moved = await links().updateOne({ _id: vendorId, feeId: link.feeId }, { $set: { feeId, createdAt: now }, $unset: { orderId: "", paymentId: "" } });
  if (!moved.modifiedCount) throw new HttpError(409, "Your fee review is being prepared. Please try again in a moment.");
  return feeId;
}

/**
 * The fee form names an application reference and the registered mobile number. Both must match one live provider
 * application; a mismatch gets the same answer whether or not the reference exists.
 */
export async function ajoVendorForFee(vendorRef: string, phone: string) {
  const vendor = await records().findOne({ ...ajo, "data.form": "vendor", reference: vendorRef });
  if (!vendor?.mobile || ajoPhoneKey(vendor.mobile) !== ajoPhoneKey(phone)) return null;
  return vendor;
}

export function createAjoPayments(config: Config, auth: ReturnType<typeof createAuth>) {
  const router = Router();
  const gateway = razorpay(config);
  const onlineAvailable = config.AJO_PAYMENTS_ENABLED && gateway.configured;

  function input<T>(req: Request, schema: z.ZodType<T>): T {
    parse(z.strictObject({}), req.query);
    if (!req.is("application/json")) throw new HttpError(415, "Send the request as JSON");
    return parse(schema, req.body);
  }

  async function feeRecord(req: Request, { reference, token }: { reference: string; token: string }) {
    await limit(req, "ajo:fee:ip", ip(req), 60, hour);
    if (!compareSecret(ajoFeeToken(config, reference), token)) throw new HttpError(403, "This registration fee link is invalid.");
    const row = await records().findOne({ ...feeFilter, reference });
    if (!row) throw new HttpError(404, "Registration fee record not found.");
    return row;
  }

  async function view(row: AjoRow, status = statusOf(row)) {
    return {
      reference: row.reference, vendorRef: String(row.data.vendorRef ?? ""), status, onlineAvailable, amountPaise: await ajoAmountDue(row, status),
      ...(status === "PAID" && { receiptNumber: row.data.receiptNumber, paidOn: row.data.paidOn }),
    };
  }

  async function markPaid(ctx: Context, row: AjoRow, paid: z.infer<typeof razorpayPayment>) {
    if (!paid.order_id || paid.currency !== "INR" || paid.amount !== orderAmount(row, paid.order_id)) {
      throw new HttpError(400, "Payment does not match this registration fee.");
    }
    if (paid.status !== "captured") return false;
    const now = new Date();
    const receiptNumber = "AJO-RCPT-" + row.reference.slice(8);
    const paidOn = new Date(paid.created_at * 1000).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "long" });
    const updated = await records().findOneAndUpdate(
      { _id: row._id, $or: [{ ajoOrderId: paid.order_id }, { "ajoPastOrders.orderId": paid.order_id }], "data.paymentStatus": unpaid },
      { $set: { ajoGatewayPaymentId: paid.id, ajoPaidPaise: paid.amount, "data.feeAmount": formatInr(paid.amount), "data.paymentStatus": "PAID", "data.receiptNumber": receiptNumber, "data.paidOn": paidOn,
        "data.paymentReference": paid.id, status: "CLOSED", updatedAt: now }, $inc: { version: 1 } },
      { returnDocument: "after" },
    );
    if (!updated) return true;
    await links().updateOne({ feeId: row._id }, { $set: { paymentId: paid.id } });
    await auditAny(ctx, "AJO_FEE_PAID", "contact", updated._id.toHexString(), undefined, { receiptNumber });
    if (row.ajoFeeVendor) {
      const vendor = await records().findOne({ _id: row.ajoFeeVendor });
      const active = vendor?.data.providerReview === "APPROVED";
      await records().updateOne({ _id: row.ajoFeeVendor }, {
        $set: { "data.feeStatus": "PAID", "data.feeReceiptNumber": receiptNumber, ...(active && { "data.providerStatus": "ACTIVE" }), updatedAt: now },
        $inc: { version: 1 },
      });
      if (active) await auditAny(ctx, "AJO_PROVIDER_ACTIVATED", "contact", row.ajoFeeVendor.toHexString());
    }
    void notifyAjo(config, updated, { stage: "paid" });
    return true;
  }

  async function reconcile(ctx: Context, row: AjoRow) {
    const state = statusOf(row);
    if (!row.ajoOrderId || !gateway.configured || state === "PAID" || state === "REFUNDED") return view(row);
    const result = await gateway.call("/orders/" + encodeURIComponent(row.ajoOrderId) + "/payments?count=100", z.object({ items: z.array(razorpayPayment) })).catch(() => null);
    const captured = result?.items.find(payment => payment.status === "captured");
    if (captured) {
      await markPaid(ctx, row, captured);
      return view(await records().findOne({ _id: row._id }) ?? row);
    }
    if (result?.items.length === 0) return view(row, "NOT_STARTED");
    // Failed only when every attempt failed; anything else may still settle, so it stays pending (no receipt, no retry prompt)
    const failed = Boolean(result && result.items.length < 100 && result.items.every(payment => payment.status === "failed"));
    const status: PaymentStatus = failed ? "FAILED" : "PENDING";
    const updated = await records().findOneAndUpdate(
      { _id: row._id, ajoOrderId: row.ajoOrderId, "data.paymentStatus": { ...unpaid, $ne: status } },
      { $set: { "data.paymentStatus": status, updatedAt: new Date() }, $inc: { version: 1 } }, { returnDocument: "after" },
    );
    if (updated) await auditAny(ctx, "AJO_FEE_" + status, "contact", row._id.toHexString());
    return view(await records().findOne({ _id: row._id }) ?? row);
  }

  router.get(base, async (req, res) => {
    parse(z.strictObject({}), req.query);
    const { state, opensAt, closesAt, feeRupees } = await formStatus("ajoProvider");
    res.json({ amountPaise: feeRupees * 100, onlineAvailable, provider: { state, opensAt, closesAt } });
  });

  router.post(base + "/status", async (req, res) => {
    const row = await feeRecord(req, input(req, z.strictObject(authBody)));
    res.json(await reconcile(req, row));
  });

  router.post(base + "/order", async (req, res) => {
    const original = await feeRecord(req, input(req, z.strictObject(authBody)));
    const current = await reconcile(req, original);
    if (current.status !== "NOT_STARTED" && current.status !== "FAILED") { res.json(current); return; }
    if (!onlineAvailable) throw new HttpError(503, "Online payment is currently unavailable. Your fee review has been saved.");
    const { amountPaise } = current, earlier = original.ajoOrderId;
    let orderId = earlier && amountOf(original) === amountPaise ? earlier : undefined;
    const lock = randomUUID(), now = new Date();
    // One checkout at a time per fee record: a second tab waits instead of creating another order
    const claimed = await records().findOneAndUpdate(
      { _id: original._id, deletedAt: null, "data.paymentStatus": unpaid,
        ...(earlier ? { ajoOrderId: earlier } : { ajoOrderId: { $exists: false } }),
        $or: [{ ajoCheckoutLock: { $exists: false } }, { "ajoCheckoutLock.expiresAt": { $lt: now } }] },
      { $set: { ajoCheckoutLock: { id: lock, expiresAt: new Date(now.getTime() + 30_000) } } },
    );
    if (!claimed) throw new HttpError(409, "Checkout is already opening. Check the current status before continuing.");
    try {
      if (!orderId) {
        const order = await gateway.call("/orders", z.object({ id: orderIdSchema, amount: z.literal(amountPaise), currency: z.literal("INR") }), {
          amount: amountPaise, currency: "INR", receipt: "ajo_" + original._id.toHexString(),
          notes: { purpose: "AcharyaJiOnline.com provider registration fee", reference: original.reference },
        });
        orderId = order.id;
      }
      // The webhook finds the fee record through this link, so it is written before the checkout opens
      const replaced = earlier && earlier !== orderId ? earlier : undefined;
      const linked = await links().updateOne({ feeId: original._id }, { $set: { orderId }, ...(replaced && { $addToSet: { pastOrderIds: replaced } }) });
      if (!linked.matchedCount) throw new HttpError(409, "Fee record changed. Check the current status.");
      const updated = await records().updateOne(
        { _id: original._id, deletedAt: null, "ajoCheckoutLock.id": lock, "data.paymentStatus": unpaid },
        { $set: { ajoOrderId: orderId, ajoAmountPaise: amountPaise, "data.paymentStatus": "PENDING", updatedAt: new Date() },
          ...(replaced && { $push: { ajoPastOrders: { orderId: replaced, amountPaise: amountOf(original) } } }), $unset: { ajoCheckoutLock: "" }, $inc: { version: 1 } },
      );
      if (!updated.modifiedCount) throw new HttpError(409, "Fee record changed. Check the current status.");
      await auditAny(req, "AJO_FEE_CHECKOUT_OPENED", "contact", original._id.toHexString(), undefined, { orderId, amountPaise });
      res.json({ ...current, status: "PENDING", checkout: { key: config.RAZORPAY_KEY_ID, orderId } });
    } finally {
      await records().updateOne({ _id: original._id, "ajoCheckoutLock.id": lock }, { $unset: { ajoCheckoutLock: "" } });
    }
  });

  router.post(base + "/verify", async (req, res) => {
    const body = input(req, z.strictObject({ ...authBody, orderId: orderIdSchema, paymentId: paymentIdSchema, signature: z.string().regex(/^[\da-f]{64}$/) }));
    const row = await feeRecord(req, body);
    if (orderAmount(row, body.orderId) === undefined || !config.RAZORPAY_KEY_SECRET ||
        !compareSecret(hmac(config.RAZORPAY_KEY_SECRET, body.orderId + "|" + body.paymentId), body.signature)) {
      throw new HttpError(400, "Payment confirmation could not be verified.");
    }
    // The browser's signature only says which payment to check: the gateway's own record decides
    if (statusOf(row) !== "PAID" && statusOf(row) !== "REFUNDED") {
      await markPaid(req, row, await gateway.call("/payments/" + encodeURIComponent(body.paymentId), razorpayPayment));
    }
    res.json(await view(await records().findOne({ _id: row._id }) ?? row));
  });

  router.post(base + "/receipt", async (req, res) => {
    const row = await feeRecord(req, input(req, z.strictObject(authBody)));
    if (statusOf(row) !== "PAID") throw new HttpError(404, "The receipt is available after a verified payment.");
    const receipt = String(row.data.receiptNumber);
    const { html } = renderEmail({
      title: "Registration Fee Receipt", preheader: "AcharyaJiOnline.com provider registration", department: ajoTopic, eyebrow: "Payment receipt",
      headline: "Registration Fee Receipt", headlineAccent: "", greeting: "Dear " + row.name + ",",
      intro: ["Thank you for registering as a religious service provider with AcharyaJiOnline.com, an initiative of Namo Gange Trust.",
        "Provider activation follows the approved profile review. Registration does not guarantee leads, income or bookings."],
      reference: { label: "Receipt number", value: receipt, fields: [
        [["Fee reference", row.reference], ["Provider application", String(row.data.vendorRef)]],
        [["Amount paid", formatInr(await ajoAmountDue(row))], ["Currency", "INR"]],
        [["Date paid", String(row.data.paidOn)], ["Payment reference", String(row.data.paymentReference)]],
      ] },
    }, "download");
    res.attachment(receipt + ".html").type("html").send(html);
  });

  // Staff record the handoff milestones. Customer requests: matched → awaiting agreement → confirmed (sends WA/EM-03)
  // or closed. Providers: review outcome (approval sends VND WA/EM-03). Support: a follow-up note (sends SUP WA/EM-03).
  router.post("/admin/acharyaji-online/submissions/:id/milestone", ...auth.requirePermission("contact.update"), async (req, res) => {
    parse(z.strictObject({}), req.query);
    const { id } = parse(z.strictObject({ id: objectId }), req.params);
    const body = parse(z.strictObject({
      version: z.number().int().min(0),
      stage: z.enum(["MATCHED", "AWAITING", "CONFIRMED", "CLOSED", "MORE_INFO", "APPROVED", "REJECTED", "UPDATE"]),
      note: text(0, 600).default(""),
    }), req.body);
    const row = await records().findOne({ _id: new ObjectId(id), ...ajo });
    if (!row) throw new HttpError(404, "Submission not found");
    const form = row.data.form as AjoForm;
    const booking = ajoBookingForms.has(form);
    const allowed = booking ? body.stage in ajoBookingStages : form === "vendor" ? body.stage in ajoReviewStages : form === "help" ? body.stage === "UPDATE" : false;
    if (!allowed) throw new HttpError(400, "This step does not apply to this form.");
    const sends = (booking && body.stage === "CONFIRMED") || (form === "vendor" && body.stage === "APPROVED") || form === "help";
    if (sends && body.note.length < 10) throw new HttpError(400, booking ? "Record the agreed provider, date, scope and quotation (at least 10 characters)." : "Write the note the applicant will receive (at least 10 characters).");
    const field = booking ? "bookingStage" : form === "vendor" ? "providerReview" : "supportUpdate";
    if (row.data[field] === body.stage && row.data[field + "Note"] === body.note) throw new HttpError(409, "This step was already recorded with the same note.");
    const now = new Date();
    const label = booking ? ajoBookingStages[body.stage as keyof typeof ajoBookingStages] : form === "vendor" ? ajoReviewStages[body.stage as keyof typeof ajoReviewStages] : "Follow-up sent";
    const activate = form === "vendor" && body.stage === "APPROVED" && row.data.feeStatus === "PAID";
    const updated = await records().findOneAndUpdate({ _id: row._id, version: body.version, deletedAt: null }, {
      $set: {
        ["data." + field]: body.stage, ["data." + field + "Note"]: body.note, ["data." + field + "At"]: now.toISOString(),
        ...(form === "vendor" && { "data.providerStatus": activate ? "ACTIVE" : body.stage === "REJECTED" ? "REJECTED" : "PENDING" }),
        status: body.stage === "CONFIRMED" || body.stage === "CLOSED" || body.stage === "REJECTED" ? "CLOSED" : "IN_PROGRESS",
        updatedAt: now, updatedBy: res.locals.actor._id,
      },
      $inc: { version: 1 },
    }, { returnDocument: "after" });
    if (!updated) throw new HttpError(409, "Record changed. Reload before saving.");
    await audit(req, "AJO_MILESTONE_" + body.stage, "contact", id, { stage: row.data[field] }, { stage: body.stage });
    if (activate) await audit(req, "AJO_PROVIDER_ACTIVATED", "contact", id);
    const sent = sends ? await notifyAjo(config, updated, { stage: "milestone", status: label, note: body.note }) : { email: false, whatsapp: false };
    res.json({ id: updated._id, status: updated.status, version: updated.version, data: updated.data, sent, notified: sends });
  });

  async function onPayment(ctx: Context, event: { id: string; order_id: string }) {
    const link = await links().findOne({ $or: [{ orderId: event.order_id }, { pastOrderIds: event.order_id }] });
    const row = link && await records().findOne({ ...feeFilter, _id: link.feeId });
    if (!row || orderAmount(row, event.order_id) === undefined) return false;
    if (statusOf(row) !== "PAID" && statusOf(row) !== "REFUNDED") {
      const paid = await gateway.call("/payments/" + encodeURIComponent(parse(paymentIdSchema, event.id)), razorpayPayment);
      if (!await markPaid(ctx, row, paid)) throw new HttpError(503, "Payment capture pending.");
    }
    // Two checkouts were open, one from before the fee changed, and both were paid. Told once, however often the event comes.
    const second = await records().updateOne(
      { _id: row._id, ajoGatewayPaymentId: { $exists: true, $ne: event.id }, ajoExtraPayments: { $ne: event.id } },
      { $push: { ajoExtraPayments: event.id } },
    );
    if (second.modifiedCount) {
      await auditAny(ctx, "AJO_SECOND_PAYMENT", "contact", row._id.toHexString(), undefined, { paymentId: event.id });
      await pushNotification({ type: "ENQUIRY", title: "AcharyaJiOnline.com fee paid twice: refund one payment", team: ajoTopic, message: row.reference,
        link: ajoInbox + "?open=" + row._id.toHexString(), permission: "contact.read", entity: { collection: "forms", id: row._id } });
    }
    return true;
  }

  async function onRefund(ctx: Context, event: { payment_id: string }) {
    const link = await links().findOne({ paymentId: event.payment_id });
    const row = link && await records().findOne({ ...feeFilter, _id: link.feeId, ajoGatewayPaymentId: event.payment_id });
    if (!row) return false;
    if (statusOf(row) === "REFUNDED") return true;
    const paid = await gateway.call("/payments/" + encodeURIComponent(event.payment_id), razorpayPayment.extend({ amount_refunded: z.number().int() }));
    if (paid.amount_refunded === paid.amount) {
      const changed = await records().updateOne({ _id: row._id, "data.paymentStatus": "PAID" }, { $set: { "data.paymentStatus": "REFUNDED", updatedAt: new Date() }, $inc: { version: 1 } });
      if (changed.modifiedCount) {
        await auditAny(ctx, "AJO_FEE_REFUNDED", "contact", row._id.toHexString());
        if (row.ajoFeeVendor) await records().updateOne({ _id: row.ajoFeeVendor }, { $set: { "data.feeStatus": "REFUNDED", "data.providerStatus": "PENDING", updatedAt: new Date() }, $inc: { version: 1 } });
      }
    }
    return true;
  }

  return { router, onPayment, onRefund };
}
