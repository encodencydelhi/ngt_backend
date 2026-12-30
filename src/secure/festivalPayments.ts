import { sendManaged } from "./messageTemplates/delivery.ts";
import { log } from "./log.ts";
// Arogya Film Festival 2027: the ₹2,500 filmmaker registration fee (handoff "Form Flows" F01–F02, "Launch QA" L02).
//  • The registration is saved unpaid by the forms module (POST /arogya-film-festival/registrations), which answers with
//    a signed token for that reference only. The browser then pays here through Razorpay.
//  • A payment counts only after the server confirms it with Razorpay: captured, INR, the fee, the same order. Settling is
//    idempotent (one receipt per registration) whether it comes from the browser, the status check or the webhook.
//  • A paid registration becomes the filmmaker's active registration (email + reference), which the Film Submission form
//    requires. The filmmaker gets AFF-06 with the receipt; the festival desk gets an alert without contact details.
// Registration and film submission stay separate steps; paying never implies selection.
import { randomUUID } from "node:crypto";
import { Router, type Request } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { type Config, websiteOrigin } from "./env.ts";
import { compareSecret, readableReference } from "./crypto.ts";
import { hmac, razorpay, razorpayPayment } from "./razorpay.ts";
import { formatInr } from "./emailTemplates.ts";
import { renderEmail } from "./emailLayout.ts";
import { buildEventMessage, festivalReceiptLetter, festivalTeamAlert } from "./eventMessages.ts";
import { festivalRegistrations, festivalTopic, filmRegistrationState, parseFestivalSubmission } from "./festivalIntake.ts";
import { mountFeeResume, pick, type FeeDetails, type FeeForm } from "./feeResume.ts";
import { HttpError, parse } from "./http.ts";
import { sendLetter } from "./mail.ts";
import { pushNotification } from "./notifications.ts";
import { ip, limit } from "./rate.ts";
import { siteSettings } from "./siteSettings.ts";
import { teamInbox } from "./teamInbox.ts";
import { audit, auditAny, database, type SystemAuditContext } from "./store.ts";
import { alertTeam } from "./whatsapp.ts";

type Row = {
  _id: ObjectId; kind: string; reference: string; name: string; email: string; mobile?: string; data: Record<string, unknown>;
  status: "NEW" | "IN_PROGRESS" | "CLOSED"; version: number; deletedAt: Date | null; createdAt: Date; updatedAt: Date;
};
type Payment = {
  _id: ObjectId; applicationId: ObjectId; applicationReference: string; status: "PENDING" | "VERIFIED";
  amountPaise: number; method: string; transactionRef: string; paidOn: string; receiptNumber?: string; orderId?: string;
  gatewayPaymentId?: string; createdAt: Date; updatedAt: Date; verifiedAt?: Date; receiptEmailedAt?: Date; partialRefundPaise?: number; refundedAt?: Date; refundReference?: string;
};

const intake = () => database().collection<Row>("ngt_public_intake");
const payments = () => database().collection<Payment>("ngt_film_festival_payments");
const hour = 60 * 60_000;
const PAGE_PATH = "/event/arogya-film-festival";

export async function festivalPaymentIndexes() {
  await Promise.all([
    payments().createIndex({ applicationId: 1 }, { unique: true }),
    payments().createIndex({ receiptNumber: 1 }, { unique: true, sparse: true }),
    payments().createIndex({ orderId: 1 }, { sparse: true }),
  ]);
}

/** Lets only the person who registered (or opens their email link) pay and see the status of that registration */
export const festivalPayToken = (config: Pick<Config, "DATA_ENCRYPTION_KEY">, reference: string) => hmac(config.DATA_ENCRYPTION_KEY, "festival-pay:" + reference);

/** Only a registration, with its window and one-per-email rules; film and attendee entries have their own form */
export async function parseFilmRegistration(input: unknown): Promise<Record<string, unknown>> {
  if (!input || typeof input !== "object" || (input as { submissionType?: unknown }).submissionType !== "registration") {
    throw new HttpError(400, "Invalid filmmaker registration");
  }
  return parseFestivalSubmission(input);
}

export const festivalDetails = (data: Record<string, unknown>): FeeDetails =>
  ({ name: String(data.name), email: String(data.email), mobile: String(data.phone), data });

const registrationFilter = { kind: "contact", "data.enquiryType": festivalTopic, "data.submissionType": "registration" };
/** Coming back to an unpaid registration (src/secure/feeResume.ts) */
export const festivalFeeForm: FeeForm = {
  path: "/arogya-film-festival/registrations", entity: "FilmFestival", reference: /^NGT-[A-Z]{3}-\d{4}-[A-Z0-9]{8}$/,
  match: registrationFilter, unpaid: { "data.paymentStatus": { $ne: "PAID" } },
  payToken: festivalPayToken,
  // one registration per email address, whatever the name
  same: () => true,
  fields: ({ data }) => pick(data, ["name", "email", "phone", "city", "whatsappOptIn"]),
  parse: async input => festivalDetails(await parseFilmRegistration(input)),
};

/** Public links in messages are always HTTPS (the approved templates reject anything else) */
export function festivalLinks(config: Pick<Config, "WEBSITE_URL" | "DATA_ENCRYPTION_KEY">) {
  const website = websiteOrigin(config);
  const page = website + PAGE_PATH;
  return {
    page,
    payment: (reference: string) => page + "?register=" + encodeURIComponent(reference) + "&t=" + festivalPayToken(config, reference) + "#filmmaker-registration",
    submission: page + "#film-submission",
    support: page + "#contact-desk",
  };
}

const day = (iso: string) => iso ? new Date(iso + "T00:00:00+05:30").toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" }) : "";

export function createFestivalPayments(config: Config) {
  const router = Router();
  const gateway = razorpay(config);
  const links = festivalLinks(config);

  async function registration(reference: string, token: unknown) {
    if (typeof token !== "string" || !/^[\da-f]{64}$/i.test(token) || !compareSecret(festivalPayToken(config, reference), token.toLowerCase())) {
      throw new HttpError(403, "This link is not valid");
    }
    const row = await intake().findOne({ ...registrationFilter, reference, deletedAt: null });
    if (!row) throw new HttpError(404, "Registration not found");
    return row;
  }

  /** Marks the fee paid, once, and activates the filmmaker's registration. Messages never fail the payment. */
  async function settle(req: Request | SystemAuditContext, row: Row, input: { amountPaise: number; method: string; transactionRef: string; paidOn: string; gatewayPaymentId: string }) {
    const now = new Date();
    const baseReceipt = readableReference("AFR", row._id.toHexString() + ":receipt");
    let receiptNumber = baseReceipt;
    let payment: Payment | null = null;
    for (let attempt = 0; ; attempt++) {
      try {
        payment = await payments().findOneAndUpdate({ applicationId: row._id, status: "PENDING" }, {
          $set: { status: "VERIFIED", amountPaise: input.amountPaise, method: input.method, transactionRef: input.transactionRef, paidOn: input.paidOn,
            receiptNumber, verifiedAt: now, gatewayPaymentId: input.gatewayPaymentId, updatedAt: now },
          $setOnInsert: { _id: new ObjectId(), applicationId: row._id, applicationReference: row.reference, createdAt: now },
        }, { upsert: true, returnDocument: "after" });
        break;
      } catch (error) {
        if (!error || typeof error !== "object" || !("code" in error) || error.code !== 11000) throw error;
        const receiptDup = ("keyPattern" in error && Boolean((error.keyPattern as Record<string, unknown> | undefined)?.receiptNumber))
          || ("message" in error && String(error.message ?? "").includes("receiptNumber"));
        if (!receiptDup) return;
        if (attempt >= 3) throw error;
        receiptNumber = `${baseReceipt}-${randomUUID().slice(0, 4).toUpperCase()}`;
      }
    }
    if (!payment) return;
    await finishVerifiedPayment(req, row, payment);
  }

  async function finishVerifiedPayment(req: Request | SystemAuditContext, original: Row, payment: Payment) {
    const row = await intake().findOne({ _id: original._id, deletedAt: null });
    if (!row) throw new HttpError(503, "Payment confirmation pending");
    if (row.data.paymentStatus === "PAID") return;
    const receiptNumber = payment.receiptNumber;
    if (!receiptNumber) throw new HttpError(503, "Payment receipt pending");
    const now = new Date();
    const amount = formatInr(payment.amountPaise);
    await festivalRegistrations().updateOne({ _id: row.email }, {
      $set: { reference: row.reference, active: true, verifiedAt: now, verifiedBy: null, paidReceipt: receiptNumber },
    }, { upsert: true });
    const updated = await intake().findOneAndUpdate({ _id: row._id, "data.paymentStatus": { $ne: "PAID" } }, {
      $set: { "data.paymentStatus": "PAID", "data.receiptNumber": receiptNumber, "data.feeAmount": amount, status: "IN_PROGRESS", updatedAt: now },
      $inc: { version: 1 },
    }, { returnDocument: "after" });
    if (!updated) return;
    await auditAny(req, "FILM_REGISTRATION_PAID", "contact", row._id.toHexString(), { paymentStatus: "PENDING" }, { paymentStatus: "PAID", receiptNumber });

    const { notifications } = await siteSettings(config);
    const message = buildEventMessage("AFF-06", {
      recipient_name: row.name, enquiry_id: row.reference, fee_amount: amount, receipt_number: receiptNumber, submission_link: links.submission,
    });
    if (notifications.visitorEmail && row.email) {
      try {
        await sendLetter(config, row.email, message.letter);
        await payments().updateOne({ _id: payment._id }, { $set: { receiptEmailedAt: new Date() } });
      } catch {
        log.warn({ event: "festival_registration_email_unavailable", formId: row._id });
      }
    }
    if (notifications.visitorWhatsApp && row.mobile && row.data.whatsappOptIn === true) void sendManaged(config,row.mobile,message.whatsapp,"festival:registration-paid","wa.aff-06.visitor",message.letter.templateVars!,"wa.aff.visitor",{ optedIn: true });
    const alert = festivalTeamAlert(updated, config.ADMIN_ORIGIN.replace(/\/$/, "") + "/film-festival-submissions?open=" + row._id.toHexString());
    const inbox = teamInbox(config, "AFF_TEAM_EMAIL");
    if (notifications.teamEmail && inbox) {
      sendLetter(config, inbox, alert.letter).catch(() => log.warn({ event: "form_email_unavailable", audience: "team", formId: row._id }));
    }
    if (notifications.teamWhatsApp) alertTeam(config, "AFF_TEAM_EMAIL", alert.whatsapp, "festival:registration-paid");
    void pushNotification({ type: "ENQUIRY", title: "Filmmaker registration paid", team: festivalTopic,
      message: [amount, receiptNumber, row.reference].join(" · "), link: "/film-festival-submissions?open=" + row._id.toHexString(),
      permission: "contact.read", entity: { collection: "forms", id: row._id } });
  }

  /** Confirms a Razorpay payment against the registration's order: captured, INR, the fee amount and the same order. */
  async function confirmGateway(req: Request | SystemAuditContext, row: Row, paymentId: string) {
    const record = await payments().findOne({ applicationId: row._id });
    if (record?.status === "VERIFIED") {
      if (record.gatewayPaymentId !== paymentId) throw new HttpError(400, "Payment does not match this registration");
      await finishVerifiedPayment(req, row, record);
      return true;
    }
    if (!record?.orderId) return false;
    const paid = await gateway.call("/payments/" + encodeURIComponent(paymentId), razorpayPayment);
    if (paid.order_id !== record.orderId || paid.currency !== "INR" || paid.amount !== record.amountPaise) throw new HttpError(400, "Payment does not match this registration");
    if (paid.status !== "captured") return false;
    await settle(req, row, { amountPaise: paid.amount, method: "Online (Razorpay" + (paid.method ? " · " + paid.method.toUpperCase() : "") + ")",
      transactionRef: paid.id, paidOn: new Date(paid.created_at * 1000 + 330 * 60_000).toISOString().slice(0, 10), gatewayPaymentId: paid.id });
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
    const window = await filmRegistrationState();
    const paid = record?.status === "VERIFIED";
    const duplicate = !paid && await festivalRegistrations().findOne({ _id: row.email, active: true, reference: { $ne: row.reference } });
    return {
      status: paid ? "PAID" as const : failed ? "FAILED" as const : record?.orderId ? "PENDING" as const : "NOT_STARTED" as const,
      reference: row.reference, name: row.name, email: row.email, amountPaise: paid && record ? record.amountPaise : window.feeRupees * 100,
      receiptNumber: paid ? record?.receiptNumber : undefined, paidOn: paid ? day(record?.paidOn ?? "") : undefined,
      method: paid ? record?.method : undefined, transactionRef: paid ? record?.transactionRef : undefined,
      receiptEmailed: Boolean(record?.receiptEmailedAt),
      canPay: !paid && !duplicate && window.state === "open" && gateway.configured,
      alreadyRegistered: Boolean(duplicate), registrationState: window.state, onlinePayment: gateway.configured,
    };
  }

  const base = "/arogya-film-festival/registrations/:reference";
  const referenceOf = (req: Request) => parse(z.strictObject({ reference: z.string().regex(/^NGT-[A-Z]{3}-\d{4}-[A-Z0-9]{8}$/) }), req.params).reference;

  router.get(base, async (req, res) => {
    const query = parse(z.strictObject({ token: z.string().max(80) }), req.query);
    res.json(await paymentState(req, await registration(referenceOf(req), query.token)));
  });

  router.post(base + "/payment/order", async (req, res) => {
    const body = parse(z.strictObject({ token: z.string().max(80) }), req.body);
    const row = await registration(referenceOf(req), body.token);
    await limit(req, "festival-pay-ip", ip(req), 20, hour);
    const record = await payments().findOne({ applicationId: row._id });
    if (record?.status === "VERIFIED") { res.json(await paymentState(req, row)); return; }
    // coming back after a payment that went through but was never confirmed here: settle it, never charge again
    if (record?.orderId) {
      const state = await paymentState(req, row);
      if (state.status === "PAID") { res.json(state); return; }
    }
    // the window and the one-registration-per-email rule are enforced again before charging
    const { state: windowNow, feeRupees } = await filmRegistrationState();
    if (windowNow !== "open") throw new HttpError(403, "Filmmaker registration is not open right now.");
    const feePaise = feeRupees * 100;
    if (await festivalRegistrations().findOne({ _id: row.email, active: true, reference: { $ne: row.reference } })) {
      throw new HttpError(409, "This email already has a confirmed filmmaker registration. Use its reference to submit your film.");
    }
    if (!gateway.configured) throw new HttpError(503, "Online payment is not available right now. Please contact the Trust.");
    // a retry reuses the same order, so one registration never has two open orders for the fee
    let orderId = record?.orderId && record.amountPaise === feePaise ? record.orderId : undefined;
    if (!orderId) {
      const order = await gateway.call("/orders", z.object({ id: z.string(), amount: z.number(), currency: z.string() }),
        { amount: feePaise, currency: "INR", receipt: "aff_" + row._id.toHexString(), notes: { registration: row.reference, purpose: "Arogya Film Festival 2027 filmmaker registration fee" } });
      if (order.amount !== feePaise || order.currency !== "INR") throw new HttpError(503, "Payment provider temporarily unavailable");
      orderId = order.id;
      const now = new Date();
      await payments().updateOne({ applicationId: row._id, status: "PENDING" }, {
        $set: { orderId, amountPaise: feePaise, method: "Online (Razorpay)", updatedAt: now },
        $setOnInsert: { _id: new ObjectId(), applicationId: row._id, applicationReference: row.reference, status: "PENDING", transactionRef: "", paidOn: "", createdAt: now },
      }, { upsert: true });
      await audit(req, "FILM_REGISTRATION_PAYMENT_ORDER", "contact", row._id.toHexString(), undefined, { orderId });
    }
    res.json({ ...await paymentState(req, row), checkout: { key: config.RAZORPAY_KEY_ID, orderId, amountPaise: feePaise, name: row.name, email: row.email, contact: row.mobile } });
  });

  mountFeeResume(router, config, festivalFeeForm, async (req, _id) => {
    const row = await intake().findOne({ ...registrationFilter, _id, deletedAt: null });
    if (!row) throw new HttpError(404, "Registration not found");
    return (await paymentState(req, row)).status;
  });

  router.post(base + "/payment/verify", async (req, res) => {
    const body = parse(z.strictObject({ token: z.string().max(80), orderId: z.string().regex(/^order_[A-Za-z0-9]+$/).max(64),
      paymentId: z.string().regex(/^pay_[A-Za-z0-9]+$/).max(64), signature: z.string().regex(/^[\da-f]{64}$/i) }), req.body);
    const row = await registration(referenceOf(req), body.token);
    await limit(req, "festival-pay-ip", ip(req), 20, hour);
    const record = await payments().findOne({ applicationId: row._id });
    if (record?.orderId !== body.orderId) throw new HttpError(400, "Payment does not match this registration");
    if (!config.RAZORPAY_KEY_SECRET || !compareSecret(hmac(config.RAZORPAY_KEY_SECRET, body.orderId + "|" + body.paymentId), body.signature.toLowerCase())) {
      throw new HttpError(400, "Invalid payment confirmation");
    }
    await confirmGateway(req, row, body.paymentId);
    res.json(await paymentState(req, row));
  });

  // Printable receipt, opened from the website with the filmmaker's signed link
  router.get(base + "/receipt", async (req, res) => {
    const query = parse(z.strictObject({ token: z.string().max(80) }), req.query);
    const row = await registration(referenceOf(req), query.token);
    const record = await payments().findOne({ applicationId: row._id, status: "VERIFIED" });
    if (!record?.receiptNumber) throw new HttpError(404, "No receipt yet: the fee has not been confirmed");
    const html = renderEmail(festivalReceiptLetter({ reference: row.reference, name: row.name, amount: formatInr(record.amountPaise), receiptNumber: record.receiptNumber,
      paidOn: day(record.paidOn), method: record.method, transactionRef: record.transactionRef }).spec, "download").html;
    res.set("Content-Security-Policy", "default-src 'none'; img-src data:; style-src 'unsafe-inline'; frame-ancestors 'none'").type("html").send(html);
  });

  // One Razorpay webhook serves the whole account (…/api/v1/payments/webhooks/razorpay, in donations.ts): it hands every
  // paid order here. Returns false when the order is not a festival registration fee. Settling is idempotent.
  async function onPayment(req: Request | SystemAuditContext, payment: { id: string; order_id: string }) {
    const record = await payments().findOne({ orderId: payment.order_id });
    const row = record && await intake().findOne({ _id: record.applicationId, kind: "contact", "data.submissionType": "registration" });
    if (!record) return false;
    if (!row) throw new HttpError(503, "Payment confirmation pending");
    try { if (!await confirmGateway(req, row, payment.id)) throw new HttpError(503, "Payment confirmation pending"); } catch (error) {
      if (!(error instanceof HttpError) || error.status !== 400) throw error;
      await auditAny(req, "FILM_REGISTRATION_WEBHOOK_MISMATCH", "contact", undefined, undefined, { orderId: payment.order_id });
    }
    return true;
  }

  // Registration window and fee for the website (Admin → Film Festival Form Settings)
  router.get("/arogya-film-festival/registration-status", async (req, res) => {
    parse(z.strictObject({}), req.query);
    res.json({ ...await filmRegistrationState(), onlinePayment: gateway.configured });
  });

  async function onRefund(ctx: Request | SystemAuditContext, refund: { id: string; payment_id: string; amount?: number }) {
    const record = await payments().findOne({ $or: [{ gatewayPaymentId: refund.payment_id }, { transactionRef: refund.payment_id }] });
    if (!record) return false;
    const paid = await gateway.call("/payments/" + encodeURIComponent(refund.payment_id), razorpayPayment.extend({ amount_refunded: z.number().int() }));
    const full = paid.amount_refunded >= record.amountPaise;
    const changed = await payments().updateOne({ _id: record._id, ...(full ? { refundedAt: { $exists: false } } : {
      refundedAt: { $exists: false }, $or: [{ partialRefundPaise: { $exists: false } }, { partialRefundPaise: { $lt: paid.amount_refunded } }]
    }) }, { $set: {
      ...(full ? { refundedAt: new Date(), refundReference: refund.id } : { partialRefundPaise: paid.amount_refunded }), updatedAt: new Date()
    } });
    if (full && changed.modifiedCount) await auditAny(ctx, "FILM_REGISTRATION_REFUNDED", "contact", record.applicationId.toHexString(), undefined, { paymentId: refund.payment_id, refundId: refund.id });
    return true;
  }

  return { router, onPayment, onRefund };
}
