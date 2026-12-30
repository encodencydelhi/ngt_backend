import { randomUUID } from "node:crypto";
import { Router, type Request } from "express";
import type { ObjectId } from "mongodb";
import { z } from "zod";
import { compareSecret } from "./crypto.ts";
import { renderEmail } from "./emailLayout.ts";
import { formatInr } from "./emailTemplates.ts";
import type { Config } from "./env.ts";
import { HttpError, parse } from "./http.ts";
import { mountFeeResume, pick, sameName, type FeeDetails, type FeeForm } from "./feeResume.ts";
import { currentFeePaise, ensureFormOpen, formStatus } from "./formSettings.ts";
import { icoaFeePaise, icoaInbox, icoaPaymentToken, icoaSubmission, icoaTopic, icoaWhatsAppConsent } from "./icoaIntake.ts";
import { notifyIcoa } from "./icoaNotifications.ts";
import { pushNotification } from "./notifications.ts";
import { ip, limit } from "./rate.ts";
import { hmac, razorpay, razorpayPayment } from "./razorpay.ts";
import { auditAny, database, type SystemAuditContext } from "./store.ts";

type Context = Request | SystemAuditContext;
type Membership = {
  _id: ObjectId; reference: string; name: string; email: string; mobile?: string;
  data: Record<string, unknown>; deletedAt: Date | null;
  /** The order now used for the fee and its amount. A changed fee opens a new one; an earlier checkout may still be open. */
  icoaOrderId?: string; icoaAmountPaise?: number; icoaPastOrders?: { orderId: string; amountPaise: number }[];
  /** What was really paid, by whichever of these orders */
  icoaPaidPaise?: number;
  icoaCheckoutLock?: { id: string; expiresAt: Date };
  /** Payments beside the one that settled the fee: staff refund them */
  icoaExtraPayments?: string[];
  icoaGatewayPaymentId?: string; icoaPendingNoticeAt?: Date; updatedAt: Date; version: number;
};
type PaymentStatus = "NOT_STARTED" | "PENDING" | "FAILED" | "PAID" | "REFUNDED";
const membershipFilter = { kind: "contact", "data.enquiryType": icoaTopic, "data.form": "membership" };
const records = () => database().collection<Membership>("ngt_public_intake");
const authBody = { reference: z.string().regex(/^ICOA-MEM-\d{4}-[0-9A-Z]{8}$/), token: z.string().regex(/^[\da-f]{64}$/) };
const orderIdSchema = z.string().max(64).regex(/^order_[A-Za-z0-9]+$/);
const paymentIdSchema = z.string().max(64).regex(/^pay_[A-Za-z0-9]+$/);
const feeFilter = { $nin: ["PAID", "REFUNDED"] };
const base = "/icoa/membership";
const statusOf = (row: Membership) => row.data.paymentStatus as PaymentStatus;
/** Orders from before the fee could change carry no amount: they were for the usual fee */
const amountOf = (row: Membership) => row.icoaAmountPaise ?? icoaFeePaise;
/** What one of this application's orders was opened for; undefined for any other order */
const orderAmount = (row: Membership, orderId: string) =>
  orderId === row.icoaOrderId ? amountOf(row) : row.icoaPastOrders?.find(order => order.orderId === orderId)?.amountPaise;
const paidOf = (row: Membership) => row.icoaPaidPaise ?? amountOf(row);
const hour = 60 * 60_000;

const whatsAppConsentFields = (agreed: boolean) => ({ whatsappOptIn: agreed,
  ...(agreed && { whatsappConsentAt: new Date().toISOString(), whatsappConsentVersion: "icoa-wa-v1", whatsappConsentWording: icoaWhatsAppConsent }) });
const membershipFields = ["country", "city", "category", "discipline", "organisation", "message", "whatsappOptIn"];

export const icoaDetails = ({ name, email, mobile, data, whatsappOptIn }: z.infer<typeof icoaSubmission>): FeeDetails =>
  ({ name, email, mobile, data: { ...data, ...whatsAppConsentFields(whatsappOptIn) } });

/** The membership is for life: refuses the same name and email when it is already paid */
export async function refuseSecondMembership(name: string, email: string) {
  const members = await records().find({ ...membershipFilter, email, deletedAt: null, "data.paymentStatus": "PAID" }).limit(20).toArray();
  if (members.some(member => sameName(member.name, name))) {
    throw new HttpError(409, "This person already has an ICOA lifetime membership. The membership number and receipt were sent to this email address.");
  }
}

/** Coming back to an unpaid application (src/secure/feeResume.ts) */
export const icoaFeeForm: FeeForm = {
  path: base, entity: "contact", reference: /^ICOA-MEM-\d{4}-[0-9A-Z]{8}$/,
  match: membershipFilter, unpaid: { "data.paymentStatus": feeFilter },
  payToken: icoaPaymentToken,
  same: (a, b) => sameName(a.name, b.name),
  fields: ({ name, email, mobile, data }) => ({ name, email, phone: mobile ?? "", ...pick(data, membershipFields) }),
  detail: ({ data }) => String(data.category ?? ""),
  // the consent record, the source and the payment state stay as they were
  keep: data => Object.fromEntries(Object.entries(data).filter(([key]) => !membershipFields.includes(key) && !key.startsWith("whatsappConsent"))),
  async parse(input) {
    const submitted = parse(icoaSubmission, input);
    if (submitted.form !== "membership") throw new HttpError(400, "Invalid membership application");
    await ensureFormOpen("icoaMembership");
    await refuseSecondMembership(submitted.name, submitted.email);
    return icoaDetails(submitted);
  },
};

export async function icoaPaymentIndexes() {
  await Promise.all([
    records().createIndex({ icoaOrderId: 1 }, { unique: true, sparse: true }),
    records().createIndex({ icoaGatewayPaymentId: 1 }, { unique: true, sparse: true }),
  ]);
}

export function createIcoaPayments(config: Config) {
  const router = Router();
  const gateway = razorpay(config);
  const onlineAvailable = config.ICOA_PAYMENTS_ENABLED && gateway.configured;

  function input<T>(req: Request, schema: z.ZodType<T>): T {
    parse(z.strictObject({}), req.query);
    if (!req.is("application/json")) throw new HttpError(415, "Send the request as JSON");
    return parse(schema, req.body);
  }

  async function application(req: Request, { reference, token }: { reference: string; token: string }) {
    await limit(req, "icoa:payments:ip", ip(req), 60, hour);
    if (!compareSecret(icoaPaymentToken(config, reference), token)) throw new HttpError(403, "This membership link is invalid.");
    const row = await records().findOne({ ...membershipFilter, reference, deletedAt: null });
    if (!row) throw new HttpError(404, "Membership application not found.");
    return row;
  }

  async function view(row: Membership, status = statusOf(row)) {
    return {
      reference: row.reference, status, onlineAvailable,
      // until a payment is on its way, the fee is the one staff have set now
      amountPaise: status === "NOT_STARTED" || status === "FAILED" ? await currentFeePaise("icoaMembership") : paidOf(row),
      ...(status === "PAID" && { membershipId: row.data.membershipId, receiptNumber: row.data.receiptNumber }),
    };
  }

  async function activate(ctx: Context, row: Membership, paid: z.infer<typeof razorpayPayment>) {
    if (!paid.order_id || paid.currency !== "INR" || paid.amount !== orderAmount(row, paid.order_id)) {
      throw new HttpError(400, "Payment does not match this application.");
    }
    if (paid.status !== "captured") return false;
    const now = new Date();
    const id = row._id.toHexString().toUpperCase();
    const membershipId = "ICOA-" + id;
    const receiptNumber = "ICOA-RCPT-" + id;
    const paidOn = new Date(paid.created_at * 1000).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "long" });
    const updated = await records().findOneAndUpdate(
      { _id: row._id, $or: [{ icoaOrderId: paid.order_id }, { "icoaPastOrders.orderId": paid.order_id }], "data.paymentStatus": feeFilter },
      { $set: {
        icoaGatewayPaymentId: paid.id, icoaPaidPaise: paid.amount, "data.feeAmount": formatInr(paid.amount), "data.paymentStatus": "PAID", "data.membershipStatus": "ACTIVE",
        "data.membershipId": membershipId, "data.receiptNumber": receiptNumber, "data.paidOn": paidOn,
        "data.paymentReference": paid.id, updatedAt: now,
      }, $inc: { version: 1 } }, { returnDocument: "after" },
    );
    if (updated) {
      await auditAny(ctx, "ICOA_MEMBERSHIP_ACTIVATED", "contact", updated._id.toHexString(), undefined, { receiptNumber, membershipId });
      notifyIcoa(config, updated, {
        subject: "ICOA lifetime membership confirmed", next: "Your payment has been verified and your ICOA lifetime membership is active.",
        membership: true, paid: true, amountPaise: paid.amount, teamTitle: "ICOA lifetime membership activated",
      });
    }
    return true;
  }

  async function reconcile(ctx: Context, row: Membership) {
    const state = statusOf(row);
    if (!row.icoaOrderId || !gateway.configured || state === "PAID" || state === "REFUNDED") return view(row);
    const orderId = encodeURIComponent(row.icoaOrderId);
    const result = await gateway.call("/orders/" + orderId + "/payments?count=100", z.object({ items: z.array(razorpayPayment) })).catch(() => null);
    const captured = result?.items.find(payment => payment.status === "captured");
    if (captured) {
      await activate(ctx, row, captured);
      return view(await records().findOne({ _id: row._id }) ?? row);
    }
    // An unused order can be opened again. A failed attempt can only retry against that same order, unless the fee has changed.
    if (result?.items.length === 0) return view(row, "NOT_STARTED");
    const failed = Boolean(result && result.items.length < 100 && result.items.every(payment => payment.status === "failed"));
    const status = failed ? "FAILED" : "PENDING";
    const now = new Date();
    const updated = await records().findOneAndUpdate(
      { _id: row._id, icoaOrderId: row.icoaOrderId, "data.paymentStatus": { ...feeFilter, $ne: status } },
      { $set: { "data.paymentStatus": status, updatedAt: now }, $inc: { version: 1 } }, { returnDocument: "after" },
    );
    if (updated) {
      await auditAny(ctx, "ICOA_PAYMENT_" + status, "contact", row._id.toHexString());
      if (failed) notifyIcoa(config, updated, {
        subject: "ICOA membership payment not completed", next: "This payment attempt was unsuccessful. You can review the application and retry.",
        membership: true, amountPaise: amountOf(updated), teamTitle: "ICOA membership payment failed",
      });
    }
    if (status === "PENDING") {
      const firstPending = await records().findOneAndUpdate(
        { _id: row._id, "data.paymentStatus": "PENDING", icoaPendingNoticeAt: { $exists: false } },
        { $set: { icoaPendingNoticeAt: now } }, { returnDocument: "after" },
      );
      if (firstPending) notifyIcoa(config, firstPending, {
        subject: "ICOA membership payment verification pending", next: "The payment is being verified. Please check your status before making another payment.",
        membership: true, statusOnly: true, amountPaise: amountOf(firstPending), teamTitle: "ICOA membership payment verification pending",
      });
    }
    return view(await records().findOne({ _id: row._id }) ?? row);
  }

  router.get(base + "/fee", async (req, res) => {
    parse(z.strictObject({}), req.query);
    const { state, opensAt, closesAt, feeRupees } = await formStatus("icoaMembership");
    res.json({ amountPaise: feeRupees * 100, onlineAvailable, state, opensAt, closesAt });
  });

  router.post(base + "/status", async (req, res) => {
    const row = await application(req, input(req, z.strictObject(authBody)));
    res.json(await reconcile(req, row));
  });

  router.post(base + "/order", async (req, res) => {
    const original = await application(req, input(req, z.strictObject(authBody)));
    const current = await reconcile(req, original);
    if (current.status !== "NOT_STARTED" && current.status !== "FAILED") { res.json(current); return; }
    await ensureFormOpen("icoaMembership");
    await refuseSecondMembership(original.name, original.email);
    if (!onlineAvailable) throw new HttpError(503, "Online payment is currently unavailable. Your application has been saved.");
    const { amountPaise } = current, earlier = original.icoaOrderId;
    let orderId = earlier && amountOf(original) === amountPaise ? earlier : undefined;
    const lock = randomUUID(), now = new Date();
    const claimed = await records().findOneAndUpdate(
      { _id: original._id, deletedAt: null, "data.paymentStatus": feeFilter,
        ...(earlier ? { icoaOrderId: earlier } : { icoaOrderId: { $exists: false } }),
        $or: [{ icoaCheckoutLock: { $exists: false } }, { "icoaCheckoutLock.expiresAt": { $lt: now } }],
      }, { $set: { icoaCheckoutLock: { id: lock, expiresAt: new Date(now.getTime() + 30_000) } } },
    );
    if (!claimed) throw new HttpError(409, "Checkout is already opening. Check the current status before continuing.");
    try {
      if (!orderId) {
        const order = await gateway.call("/orders", z.object({ id: orderIdSchema, amount: z.literal(amountPaise), currency: z.literal("INR") }), {
          amount: amountPaise, currency: "INR", receipt: "icoa_" + original._id.toHexString(),
          notes: { purpose: "ICOA lifetime membership", reference: original.reference },
        });
        orderId = order.id;
      }
      const updated = await records().updateOne(
        { _id: original._id, deletedAt: null, "icoaCheckoutLock.id": lock, "data.paymentStatus": feeFilter },
        { $set: { icoaOrderId: orderId, icoaAmountPaise: amountPaise, "data.paymentStatus": "PENDING", updatedAt: new Date() },
          ...(earlier && earlier !== orderId && { $push: { icoaPastOrders: { orderId: earlier, amountPaise: amountOf(original) } } }),
          $unset: { icoaCheckoutLock: "" }, $inc: { version: 1 } },
      );
      if (!updated.modifiedCount) throw new HttpError(409, "Application changed. Check the current status.");
      await auditAny(req, "ICOA_CHECKOUT_OPENED", "contact", original._id.toHexString(), undefined, { orderId, amountPaise });
      res.json({ ...current, status: "PENDING", checkout: { key: config.RAZORPAY_KEY_ID, orderId } });
    } finally {
      await records().updateOne({ _id: original._id, "icoaCheckoutLock.id": lock }, { $unset: { icoaCheckoutLock: "" } });
    }
  });

  mountFeeResume(router, config, icoaFeeForm, async (req, _id) => {
    const row = await records().findOne({ ...membershipFilter, _id, deletedAt: null });
    if (!row) throw new HttpError(404, "Membership application not found.");
    return (await reconcile(req, row)).status;
  });

  router.post(base + "/verify", async (req, res) => {
    const body = input(req, z.strictObject({ ...authBody, orderId: orderIdSchema, paymentId: paymentIdSchema, signature: z.string().regex(/^[\da-f]{64}$/) }));
    const row = await application(req, body);
    if (orderAmount(row, body.orderId) === undefined || !config.RAZORPAY_KEY_SECRET ||
        !compareSecret(hmac(config.RAZORPAY_KEY_SECRET, body.orderId + "|" + body.paymentId), body.signature)) {
      throw new HttpError(400, "Payment confirmation could not be verified.");
    }
    if (statusOf(row) !== "PAID" && statusOf(row) !== "REFUNDED") {
      const payment = await gateway.call("/payments/" + encodeURIComponent(body.paymentId), razorpayPayment);
      await activate(req, row, payment);
    }
    res.json(await view(await records().findOne({ _id: row._id }) ?? row));
  });

  router.post(base + "/receipt", async (req, res) => {
    const row = await application(req, input(req, z.strictObject(authBody)));
    if (statusOf(row) !== "PAID") throw new HttpError(404, "Receipt is available after verified payment.");
    const receipt = String(row.data.receiptNumber);
    const { html } = renderEmail({
      title: "ICOA Membership Receipt", preheader: "Lifetime membership", department: icoaTopic, eyebrow: "Payment receipt",
      headline: "ICOA Membership Receipt", headlineAccent: "", greeting: "Dear " + row.name + ",",
      intro: ["Thank you for joining the International Council of AYUSH."],
      reference: { label: "Receipt number", value: receipt, fields: [
        [["Application", row.reference], ["Membership", String(row.data.membershipId)]],
        [["Amount paid", formatInr(paidOf(row))], ["Currency", "INR"]],
        [["Date paid", String(row.data.paidOn)], ["Payment reference", String(row.data.paymentReference)]],
      ] },
    }, "download");
    res.attachment(receipt + ".html").type("html").send(html);
  });

  async function onPayment(ctx: Context, event: { id: string; order_id: string }) {
    const row = await records().findOne({ ...membershipFilter, icoaOrderId: event.order_id })
      ?? await records().findOne({ ...membershipFilter, "icoaPastOrders.orderId": event.order_id });
    if (!row) return false;
    if (statusOf(row) !== "PAID" && statusOf(row) !== "REFUNDED") {
      const paymentId = parse(paymentIdSchema, event.id);
      const paid = await gateway.call("/payments/" + encodeURIComponent(paymentId), razorpayPayment);
      if (!await activate(ctx, row, paid)) throw new HttpError(503, "Payment capture pending.");
    }
    // Two checkouts were open, one from before the fee changed, and both were paid. Told once, however often the event comes.
    const second = await records().updateOne(
      { _id: row._id, icoaGatewayPaymentId: { $exists: true, $ne: event.id }, icoaExtraPayments: { $ne: event.id } },
      { $push: { icoaExtraPayments: event.id } },
    );
    if (second.modifiedCount) {
      await auditAny(ctx, "ICOA_SECOND_PAYMENT", "contact", row._id.toHexString(), undefined, { paymentId: event.id });
      await pushNotification({ type: "ENQUIRY", title: "ICOA membership fee paid twice: refund one payment", team: icoaTopic, message: row.reference,
        link: icoaInbox + "?open=" + row._id.toHexString(), permission: "contact.read", entity: { collection: "forms", id: row._id } });
    }
    return true;
  }

  async function onRefund(ctx: Context, event: { payment_id: string }) {
    const row = await records().findOne({ ...membershipFilter, icoaGatewayPaymentId: event.payment_id });
    if (!row) return false;
    if (statusOf(row) === "REFUNDED") return true;
    const paid = await gateway.call("/payments/" + encodeURIComponent(event.payment_id), razorpayPayment.extend({ amount_refunded: z.number().int() }));
    if (paid.amount_refunded === paid.amount) {
      const changed = await records().updateOne({ _id: row._id, "data.paymentStatus": "PAID" }, {
        $set: { "data.paymentStatus": "REFUNDED", "data.membershipStatus": "REFUNDED", updatedAt: new Date() }, $inc: { version: 1 },
      });
      if (changed.modifiedCount) await auditAny(ctx, "ICOA_PAYMENT_REFUNDED", "contact", row._id.toHexString());
    }
    return true;
  }

  return { router, onPayment, onRefund };
}
