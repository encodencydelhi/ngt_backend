// The Grand Master of Yoga 2027 (handoff workbook "Registration", "Enquiry", "QA and Launch"; approved message templates):
// entry is refused outside the window and outside the age rules (also on the server, also again before payment), the fee is
// charged once with one receipt, the selection stages move in order with their approved messages, enquiries are never
// registrations, and update requests get the right acknowledgement.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import { MongoMemoryServer } from "mongodb-memory-server";
import { formIndexes } from "../src/secure/forms.ts";
import { createTgmyOps, tgmyIndexes, tgmyToken } from "../src/secure/tgmy/ops.ts";
import { createAuth } from "../src/secure/auth.ts";
import { TGMY_DEFAULTS, ageOn, clearTgmySettingsCache, registrationState } from "../src/secure/tgmy/settings.ts";
import * as m from "../src/secure/tgmy/messages.ts";
import { hmac } from "../src/secure/razorpay.ts";
import { loadConfig } from "../src/secure/env.ts";
import { hashPassword, newTotp, packSecret } from "../src/secure/crypto.ts";
import { counters, database, secureIndexes, sessions, staff } from "../src/secure/store.ts";
// @ts-expect-error The legacy Express entry point is JavaScript.
import { createApp } from "../server.js";

const site = "http://localhost:3002";
const raw = () => randomBytes(32).toString("hex");
const gatewayOrigin = "https://payments.example.invalid";
const config = loadConfig({
  WEBSITE_URL: "https://site.example.test",
  NODE_ENV: "test", HOST: "127.0.0.1", PORT: "8000", MONGO_URL: "mongodb://localhost/unused",
  ADMIN_ORIGIN: "http://localhost:3003", CORS_ORIGINS: site + ",http://localhost:3003", TRUST_PROXY: "0", COOKIE_NAME: "ngt-test",
  COOKIE_SECURE: "false", COOKIE_SAME_SITE: "strict", ACCESS_TOKEN_KEY: raw(), DATA_ENCRYPTION_KEY: raw(),
  RAZORPAY_API_ORIGIN: gatewayOrigin, RAZORPAY_KEY_ID: "rzp_fixture", RAZORPAY_KEY_SECRET: raw(), RAZORPAY_WEBHOOK_SECRET: raw(),
  TGMY_TEAM_EMAIL: "tgmy-desk@example.test",
});
let memory: MongoMemoryServer;
let server: { close(): void; address(): { port: number } };
let base: string;
let token: string;
const intake = () => database().collection("ngt_public_intake");
const paid = new Map<string, { id: string; order_id: string; amount: number; status: string; amount_refunded?: number }>();
const unavailablePaymentReads = new Set<string>();
let orders = 0;
const realFetch = globalThis.fetch;

before(async () => {
  memory = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  await mongoose.connect(memory.getUri("ngt_tgmy_test"));
  await Promise.all([secureIndexes(), formIndexes(), tgmyIndexes()]);
  const staffId = new ObjectId(), sid = new ObjectId(), now = new Date(), until = new Date(Date.now() + 600_000);
  await staff().insertOne({ _id: staffId, first_name: "Tara", last_name: "Ops", username: "tgmyadmin", email: "tgmy-admin@example.com",
    mobile: "+919123456799", password: await hashPassword("secure horse candle correct"), status: "Active", superAdmin: true,
    encryptedTotp: packSecret(newTotp(), config.DATA_ENCRYPTION_KEY, staffId.toHexString()), createdAt: now } as never);
  await sessions().insertOne({ _id: sid, staffId, credentialVersion: 0, createdAt: now, digest: raw(), expiresAt: until, idleUntil: until, freshUntil: until } as never);
  token = jwt.sign({ sid: sid.toHexString() }, Buffer.from(config.ACCESS_TOKEN_KEY, "hex"), {
    subject: staffId.toHexString(), algorithm: "HS256", issuer: "ngt-staff", audience: "ngt-admin", expiresIn: 600 });
  // Razorpay stand-in: orders, payment lookups and order payment lists
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.origin !== gatewayOrigin) return realFetch(input, init);
    if (url.pathname === "/v1/orders") return Response.json({ id: "order_tgm" + ++orders, amount: JSON.parse(String(init?.body)).amount, currency: "INR" });
    const item = (pay: { id: string; order_id: string; amount: number; status: string; amount_refunded?: number }) => ({ ...pay, currency: "INR", method: "upi", created_at: Math.floor(Date.now() / 1000) });
    const list = /^\/v1\/orders\/(\w+)\/payments$/.exec(url.pathname);
    if (list) return Response.json({ items: [...paid.values()].filter(pay => pay.order_id === list[1]).map(item) });
    const paymentId = url.pathname.split("/").at(-1) ?? "";
    if (unavailablePaymentReads.has(paymentId)) return new Response("unavailable", { status: 503 });
    const pay = paid.get(paymentId);
    return pay ? Response.json(item(pay)) : new Response("", { status: 404 });
  }) as typeof fetch;
  server = await new Promise(resolve => { const running = createApp(config).listen(0, "127.0.0.1", () => resolve(running)); });
  base = "http://127.0.0.1:" + server.address().port + "/api/v1";
});
after(async () => {
  globalThis.fetch = realFetch;
  server?.close();
  await mongoose.disconnect();
  await memory?.stop();
});

// Rejected attempts count towards the per-IP form limit, so each public call starts from zero
const post = async (path: string, body: unknown) => (await counters().deleteMany({}), fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json", Origin: site }, body: JSON.stringify(body) }));
const get = (path: string) => fetch(base + path, { headers: { Origin: site } });
const admin = (method: string, path: string, body?: unknown) => fetch(base + path, { method,
  headers: { Authorization: "Bearer " + token, Origin: "http://localhost:3003", "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const json = async (response: Response) => ({ status: response.status, body: await response.json().catch(() => null) });
const ticket = async (kind: string) => {
  const response = await get("/forms/" + kind + "/ticket");
  assert.equal(response.status, 200, kind + " ticket");
  return { formTicket: (await response.json()).formTicket as string, website: "" };
};
async function settings(change: Record<string, unknown>) {
  const current = (await json(await admin("GET", "/tgmy/admin/settings"))).body;
  const { state: _s, onlinePayment: _o, defaults: _d, ...fields } = current;
  const saved = await json(await admin("PUT", "/tgmy/admin/settings", { ...fields, ...change }));
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  clearTgmySettingsCache();
  return saved.body;
}

test("rules: age on the cut-off day, the registration window and the approved message wording", () => {
  assert.equal(ageOn("2009-06-01", "2027-06-01"), 18);
  assert.equal(ageOn("2009-06-02", "2027-06-01"), 17);
  assert.equal(ageOn("2019-06-01", "2027-06-01"), 8);
  assert.equal(ageOn("2027-06-02", "2027-06-01"), null);
  const s = { ...TGMY_DEFAULTS };
  assert.equal(registrationState(s, new Date("2026-12-31T18:29:00Z")), "pre");
  assert.equal(registrationState(s, new Date("2026-12-31T18:30:00Z")), "open"); // 1 January 2027, 00:00 India time
  assert.equal(registrationState(s, new Date("2027-06-01T18:29:00Z")), "open");
  assert.equal(registrationState(s, new Date("2027-06-01T18:30:00Z")), "closed");
  assert.equal(registrationState({ ...s, mode: "closed" }, new Date("2027-02-01T00:00:00Z")), "closed");

  const ctx = { settings: s, links: { guide: "https://namogange.org/g", register: "https://namogange.org/r", support: "mailto:info@namogange.org" } };
  const junior: m.Entry = { reference: "NGT-TGM-2027-AAAAAAAA", participant: "Aarav Gupta", recipient: "Neha Gupta", track: "junior" };
  const all: m.Message[] = [
    m.interestReceived("Ravi", ctx), m.registrationOpen("Ravi", ctx), m.deadlineReminder("Ravi", ctx),
    m.registrationConfirmed(junior, { amountPaise: 250000, receiptNumber: "NGT-TGR-2027-BBBBBBBB", paidOn: "2027-01-05", receiptLink: "https://x.example/r" }, ctx),
    m.paymentPending(junior, { orderReference: "order_1", statusLink: "https://x.example/s" }, ctx), m.paymentFailed(junior, { orderReference: "order_1", retryLink: "https://x.example/s" }, ctx),
    m.videoReceived(junior, "VID-1"), m.shortlisted(junior, { date: "2027-07-16", time: "10:30", link: "https://x.example/j" }), m.notShortlisted(junior),
    m.finalist(junior, "https://x.example/f"), m.notSelected(junior), m.award(junior, { title: "First Prize", details: "₹31,000 and a trophy", link: "https://x.example/a" }, ctx),
    m.enquiryReceived({ reference: "NGT-TGE-2027-CCCCCCCC", name: "Ravi", role: "Partner" }, ctx), m.internalEnquiryAlert({ reference: "NGT-TGE-2027-CCCCCCCC", role: "Coordinator" }, "https://admin.example/x"),
    m.refundProcessed(junior, { amountPaise: 250000, refundReference: "rfnd_1", statusLink: "https://x.example/s" }, ctx),
  ];
  for (const message of all) {
    assert.doesNotMatch(message.whatsapp + JSON.stringify(message.email), /\{\{|undefined|NaN/);
    assert.match(message.whatsapp, /Namo Gange Trust, TGMY Team$|TGMY Operations$/);
  }
  // Junior entries are addressed to the guardian; the participant is named in the body
  assert.match(all[3].whatsapp, /^Hello Neha Gupta,/);
  assert.match(all[3].email.spec.intro[0], /registered Aarav Gupta in the Junior track/);
  assert.equal(all[3].email.subject, "TGMY 2027 | Registration confirmed for NGT-TGM-2027-AAAAAAAA");
  assert.match(all[7].whatsapp, /Report on 16 July 2027 at 10:30 AM \(IST\)/);
  // the internal alert carries no personal details
  assert.doesNotMatch(all[13].whatsapp, /Ravi/);
  assert.match(all[0].whatsapp, /Registration opens on 1 January 2027\./);
});

test("before opening: update requests are accepted, entries are not", async () => {
  await settings({ mode: "pre" });
  assert.equal((await json(await get("/tgmy/status"))).body.state, "pre");
  const guards = { tgmyUpdate: await ticket("tgmyUpdate"), tgmy: await ticket("tgmy") };
  await new Promise(resolve => setTimeout(resolve, 3100)); // a ticket used within 3 seconds is treated as a bot
  const update = await json(await post("/tgmy/updates", { guard: guards.tgmyUpdate, fields: { fullName: "Ravi Kumar", email: "ravi@example.com", track: "adult", consent: true } }));
  assert.equal(update.status, 201, JSON.stringify(update.body));
  assert.match(update.body.data.referenceNumber, /^NGT-TGU-/);
  assert.equal((await post("/tgmy/updates", { guard: guards.tgmyUpdate, fields: { fullName: "Ravi Kumar", email: "ravi2@example.com", consent: false } })).status, 400);
  const entry = { track: "adult", dob: "1990-04-10", certificate: true, participantName: "Ravi Kumar", email: "ravi@example.com", mobile: "9812345678", cityState: "Ghaziabad, UP", reviewed: true };
  assert.equal((await post("/tgmy/registrations", { guard: guards.tgmy, fields: entry })).status, 403);
  // the acknowledgement is recorded on the request (TGMY-01, not TGMY-02, before opening)
  await new Promise(resolve => setTimeout(resolve, 200));
  const stored = await intake().findOne({ kind: "tgmyUpdate", email: "ravi@example.com" });
  assert.ok(stored?.tgmy?.sent?.INTEREST);
});

test("an entry: eligibility on the server, one fee, one receipt, then the selection stages in order", async () => {
  await settings({ mode: "open" });
  const guard = await ticket("tgmy");
  await new Promise(resolve => setTimeout(resolve, 3100));
  const adult = { track: "adult", dob: "1990-04-10", certificate: true, participantName: "Meera Iyer", email: "meera@example.com", mobile: "9812345671", cityState: "Noida, UP", reviewed: true };
  // Adult must be 18 on 1 June 2027 and declare the certificate; Junior needs the guardian
  assert.equal((await post("/tgmy/registrations", { guard, fields: { ...adult, dob: "2009-06-02" } })).status, 400);
  assert.equal((await post("/tgmy/registrations", { guard, fields: { ...adult, certificate: false } })).status, 400);
  assert.equal((await post("/tgmy/registrations", { guard, fields: { ...adult, track: "junior", dob: "2015-01-01", certificate: undefined, guardianConsent: true } })).status, 400);
  assert.equal((await post("/tgmy/registrations", { guard, fields: { ...adult, track: "junior", dob: "2020-01-01", certificate: undefined, guardianConsent: true, guardianName: "Asha Iyer" } })).status, 400);
  const saved = await json(await post("/tgmy/registrations", { guard, fields: adult }));
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
  const reference = saved.body.data.referenceNumber as string;
  assert.match(reference, /^NGT-TGM-\d{4}-[A-Z0-9]{8}$/);
  assert.equal(saved.body.data.paymentToken, tgmyToken(config, reference));
  const pay = "/tgmy/registrations/" + reference;
  const t = saved.body.data.paymentToken as string;

  // only that browser can pay or see the status
  assert.equal((await post(pay + "/payment/order", { token: "0".repeat(64) })).status, 403);
  let state = await json(await get(pay + "?token=" + t));
  assert.equal(state.body.status, "NOT_STARTED");
  assert.equal(state.body.amountPaise, 250000);
  const order = await json(await post(pay + "/payment/order", { token: t }));
  assert.equal(order.status, 200, JSON.stringify(order.body));
  assert.equal(order.body.checkout.amountPaise, 250000);
  // a retry reuses the order
  assert.equal((await json(await post(pay + "/payment/order", { token: t }))).body.checkout.orderId, order.body.checkout.orderId);
  const orderId = order.body.checkout.orderId as string;
  const sign = (payment: string) => hmac(config.RAZORPAY_KEY_SECRET!, orderId + "|" + payment);
  paid.set("pay_short", { id: "pay_short", order_id: orderId, amount: 100, status: "captured" });
  paid.set("pay_tgm1", { id: "pay_tgm1", order_id: orderId, amount: 250000, status: "captured" });
  assert.equal((await post(pay + "/payment/verify", { token: t, orderId, paymentId: "pay_short", signature: sign("pay_short") })).status, 400);
  state = await json(await post(pay + "/payment/verify", { token: t, orderId, paymentId: "pay_tgm1", signature: sign("pay_tgm1") }));
  assert.equal(state.body.status, "PAID", JSON.stringify(state.body));
  assert.match(state.body.receiptNumber, /^NGT-TGR-/);
  const again = await json(await post(pay + "/payment/verify", { token: t, orderId, paymentId: "pay_tgm1", signature: sign("pay_tgm1") }));
  assert.equal(again.body.receiptNumber, state.body.receiptNumber);
  // the team hears about the paid entry once, also after the retry (this test has no mail server, so it is recorded as not delivered)
  const messages = (await intake().findOne({ reference }))?.tgmy.history.flatMap((item: { sent?: string[] }) => item.sent ?? []) as string[];
  assert.deepEqual(messages.filter(item => item.startsWith("Internal alert")), ["Internal alert to the team (not delivered)"]);
  assert.equal(await database().collection("ngt_tgmy_payments").countDocuments({ applicationReference: reference }), 1);
  // the account's one common Razorpay webhook routes the same paid order here; settling again changes nothing
  const event = JSON.stringify({ event: "order.paid", payload: { payment: { entity: { id: "pay_tgm1", order_id: orderId } } } });
  const hook = await fetch(base + "/payments/webhooks/razorpay", { method: "POST", headers: { "Content-Type": "application/json",
    "X-Razorpay-Event-Id": "evt_tgmy_1", "X-Razorpay-Signature": hmac(config.RAZORPAY_WEBHOOK_SECRET!, event) }, body: event });
  assert.equal(hook.status, 204);
  assert.equal(await database().collection("ngt_tgmy_payments").countDocuments({ applicationReference: reference }), 1);
  assert.equal((await database().collection("ngt_tgmy_payments").findOne({ applicationReference: reference }))?.receiptNumber, state.body.receiptNumber);
  // A replay repairs the application if the confirmed payment was persisted before the workflow update.
  await intake().updateOne({ reference }, { $set: { "tgmy.stage": "PAYMENT_PENDING", "tgmy.history": [], status: "NEW" } });
  const repaired = await fetch(base + "/payments/webhooks/razorpay", { method: "POST", headers: { "Content-Type": "application/json",
    "X-Razorpay-Event-Id": "evt_tgmy_recover", "X-Razorpay-Signature": hmac(config.RAZORPAY_WEBHOOK_SECRET!, event) }, body: event });
  assert.equal(repaired.status, 204);
  assert.equal((await intake().findOne({ reference }))?.tgmy.stage, "REGISTERED");
  assert.equal((await database().collection("ngt_tgmy_payments").findOne({ applicationReference: reference }))?.receiptNumber, state.body.receiptNumber);

  const receipt = await get(pay + "/receipt?token=" + t);
  assert.equal(receipt.status, 200);
  assert.match(await receipt.text(), new RegExp(state.body.receiptNumber));

  // the same participant cannot be charged twice in the same track
  const duplicate = await json(await post("/tgmy/registrations", { guard, fields: { ...adult, email: "meera.other@example.com" } }));
  assert.equal(duplicate.status, 409);
  assert.match(duplicate.body.message ?? duplicate.body.error ?? "", new RegExp(reference));

  // selection stages
  const row = await intake().findOne({ reference });
  assert.equal(row?.tgmy.stage, "REGISTERED");
  const step = async (body: Record<string, unknown>) => {
    const current = await intake().findOne({ reference });
    return json(await admin("POST", "/tgmy/admin/registrations/" + current!._id.toHexString() + "/step", { version: current!.version, ...body }));
  };
  // the video messages wait for the approved deadline and link
  assert.equal((await step({ action: "VIDEO_INSTRUCTIONS" })).status, 409);
  assert.equal((await step({ action: "SHORTLISTED", date: "2027-07-16", time: "10:30", link: "https://namogange.org/viva" })).status, 409);
  assert.equal((await step({ action: "VIDEO_RECEIVED", videoReference: "VID-2027-001" })).status, 200);
  const short = await step({ action: "SHORTLISTED", date: "2027-07-16", time: "10:30", link: "https://namogange.org/viva" });
  assert.equal(short.status, 200, JSON.stringify(short.body));
  assert.equal(short.body.stage, "SHORTLISTED");
  assert.equal((await step({ action: "AWARD", title: "First Prize", details: "₹51,000", link: "https://namogange.org/a" })).status, 409);
  assert.equal((await step({ action: "FINALIST", link: "https://namogange.org/finale" })).body.stage, "FINALIST");
  const award = await step({ action: "AWARD", title: "First Prize", details: "₹51,000 and a trophy", link: "https://namogange.org/a" });
  assert.equal(award.body.stage, "AWARDED");
  assert.equal(award.body.status, "CLOSED");
  const history = (await intake().findOne({ reference }))?.tgmy.history.map((item: { action: string }) => item.action);
  assert.deepEqual(history, ["PAYMENT_VERIFIED", "VIDEO_RECEIVED", "SHORTLISTED", "FINALIST", "AWARD"]);

  // 10 finalists per track at most
  const filler = Array.from({ length: 9 }, (_, index) => ({ _id: new ObjectId(), kind: "tgmy", reference: "NGT-TGM-2027-FILL000" + index, name: "Finalist " + index,
    email: "f" + index + "@example.com", data: { track: "adult" }, status: "IN_PROGRESS", notes: "", version: 0, createdAt: new Date(), updatedAt: new Date(), deletedAt: null,
    tgmy: { stage: "FINALIST", history: [] } }));
  await intake().insertMany(filler);
  const eleventh = { ...filler[0], _id: new ObjectId(), reference: "NGT-TGM-2027-ELEVENTH", tgmy: { stage: "SHORTLISTED", history: [] } };
  await intake().insertOne(eleventh);
  const capped = await json(await admin("POST", "/tgmy/admin/registrations/" + eleventh._id.toHexString() + "/step", { version: 0, action: "FINALIST", link: "https://namogange.org/finale" }));
  assert.equal(capped.status, 409);

  // closing is enforced on payment too
  await settings({ mode: "closed" });
  const late = await json(await post("/tgmy/registrations", { guard, fields: { ...adult, participantName: "Late Entrant", email: "late@example.com", mobile: "9812345690" } }));
  assert.equal(late.status, 403);
});

test("TGMY refunds retain cumulative partial state, tolerate replay/order, and fail closed on provider outage", async () => {
  const paymentId = "pay_tgmy_refund";
  const applicationId = new ObjectId();
  const payments = database().collection("ngt_tgmy_payments");
  await payments.insertOne({ _id: applicationId, applicationId, applicationReference: "SYNTHETIC-TGMY-REFUND", status: "VERIFIED",
    amountPaise: 250000, method: "Online (Razorpay)", transactionRef: paymentId, gatewayPaymentId: paymentId,
    paidOn: "2026-12-25", createdAt: new Date(), updatedAt: new Date(), verifiedAt: new Date() });
  paid.set(paymentId, { id: paymentId, order_id: "order_tgmy_refund", amount: 250000, status: "captured", amount_refunded: 50000 });
  const service = createTgmyOps(config, createAuth(config));
  const ctx = { systemActor: "Synthetic Test", ip: "test" } as const;
  const refund = (id: string) => service.onRefund(ctx, { id, payment_id: paymentId, amount: 50000 });

  await refund("rfnd_tgmy_1");
  assert.equal((await payments.findOne({ _id: applicationId }))?.status, "VERIFIED");
  assert.equal((await payments.findOne({ _id: applicationId }))?.partialRefundPaise, 50000);
  await refund("rfnd_tgmy_1");
  assert.equal((await payments.findOne({ _id: applicationId }))?.status, "VERIFIED");

  paid.set(paymentId, { id: paymentId, order_id: "order_tgmy_refund", amount: 250000, status: "captured", amount_refunded: 150000 });
  await refund("rfnd_tgmy_2");
  assert.equal((await payments.findOne({ _id: applicationId }))?.partialRefundPaise, 150000);
  paid.set(paymentId, { id: paymentId, order_id: "order_tgmy_refund", amount: 250000, status: "captured", amount_refunded: 100000 });
  await refund("rfnd_tgmy_old");
  assert.equal((await payments.findOne({ _id: applicationId }))?.partialRefundPaise, 150000);

  unavailablePaymentReads.add(paymentId);
  await assert.rejects(refund("rfnd_tgmy_unavailable"), { status: 503 });
  assert.equal((await payments.findOne({ _id: applicationId }))?.status, "VERIFIED");
  unavailablePaymentReads.delete(paymentId);

  paid.set(paymentId, { id: paymentId, order_id: "order_tgmy_refund", amount: 250000, status: "captured", amount_refunded: 250000 });
  await refund("rfnd_tgmy_full");
  assert.equal((await payments.findOne({ _id: applicationId }))?.status, "REFUNDED");
  await refund("rfnd_tgmy_full");
  assert.equal(await database().collection("ngt_audit_events").countDocuments({ entityId: applicationId.toHexString(), action: "TGMY_REFUNDED" }), 1);
});

test("an enquiry is acknowledged by role, never registers anyone, and staff reply from the record", async () => {
  await settings({ mode: "auto" });
  const guard = await ticket("tgmyEnquiry");
  await new Promise(resolve => setTimeout(resolve, 3100));
  const base = { fullName: "Sunil Rao", mobile: "9812345602", cityState: "Jaipur, Rajasthan", message: "We run a yoga institute and want to help.", consent: true };
  assert.equal((await post("/tgmy/enquiries", { guard, fields: { ...base, role: "Partner", consent: false } })).status, 400);
  assert.equal((await post("/tgmy/enquiries", { guard, fields: { ...base, role: "Sponsor" } })).status, 400);
  const saved = await json(await post("/tgmy/enquiries", { guard, fields: { ...base, role: "Partner" } }));
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
  assert.match(saved.body.data.referenceNumber, /^NGT-TGE-/);
  assert.equal(saved.body.data.paymentToken, undefined);
  assert.equal(await intake().countDocuments({ kind: "tgmy", name: "Sunil Rao" }), 0);
  const row = await intake().findOne({ reference: saved.body.data.referenceNumber });
  const replied = await json(await admin("POST", "/tgmy/admin/enquiries/" + row!._id.toHexString() + "/reply",
    { version: (await intake().findOne({ _id: row!._id }))!.version, summary: "Thank you. Our partnerships lead will call you this week." }));
  assert.equal(replied.status, 200, JSON.stringify(replied.body));
  assert.equal(replied.body.stage, "REPLIED");
});
