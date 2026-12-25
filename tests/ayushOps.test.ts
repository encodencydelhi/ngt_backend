// Ayush Mitra operations (handoff workbook stages 1 and 2): a request reaches an active provider only with the
// customer's consent, NGT never confirms a booking itself, a payment is verified once with one receipt, and
// Registration activates a provider only after Finance verified the payment. Every step is on the record's history.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import { MongoMemoryServer } from "mongodb-memory-server";
import { formIndexes } from "../src/secure/forms.ts";
import { ayushIndexes, ayushPayToken, providerFit } from "../src/secure/ayushOps.ts";
import { hmac } from "../src/secure/razorpay.ts";
import { enquiryForProvider, paymentReceipt, sharedWithProvider } from "../src/secure/ayushMessages.ts";
import { loadConfig } from "../src/secure/env.ts";
import { hashPassword, newTotp, packSecret } from "../src/secure/crypto.ts";
import { database, roles, secureIndexes, sessions, staff } from "../src/secure/store.ts";
// @ts-expect-error The legacy Express entry point is JavaScript.
import { createApp } from "../server.js";

const raw = () => randomBytes(32).toString("hex");
const config = loadConfig({
  WEBSITE_URL: "https://site.example.test",
  NODE_ENV: "test", HOST: "127.0.0.1", PORT: "8000", MONGO_URL: "mongodb://localhost/unused",
  ADMIN_ORIGIN: "http://localhost:3003", CORS_ORIGINS: "http://localhost:3002,http://localhost:3003", TRUST_PROXY: "0", COOKIE_NAME: "ngt-test",
  COOKIE_SECURE: "false", COOKIE_SAME_SITE: "strict", ACCESS_TOKEN_KEY: raw(), DATA_ENCRYPTION_KEY: raw(),
});
let memory: MongoMemoryServer;
let server: { close(): void; address(): { port: number } };
let base: string;
const tokens: Record<"admin" | "registration", string> = { admin: "", registration: "" };
const intake = () => database().collection("ngt_public_intake");

async function signIn(superAdmin: boolean, permissionIds: string[] = []) {
  const staffId = new ObjectId(), sid = new ObjectId(), now = new Date(), until = new Date(Date.now() + 300_000);
  const roleId = new ObjectId();
  if (!superAdmin) await roles().insertOne({ _id: roleId, name: "Role " + roleId, slug: "ROLE_" + roleId.toHexString(), status: "ACTIVE", createdAt: now, version: 0, permissionIds } as never);
  await staff().insertOne({ _id: staffId, first_name: superAdmin ? "Priya" : "Reg", last_name: "Ops", username: "u" + staffId.toHexString(), email: staffId.toHexString() + "@example.com",
    mobile: "+9191234" + String(Math.floor(Math.random() * 1e5)).padStart(5, "0"), password: await hashPassword("secure horse candle correct"), status: "Active", superAdmin,
    ...(!superAdmin && { roleId }), encryptedTotp: packSecret(newTotp(), config.DATA_ENCRYPTION_KEY, staffId.toHexString()), createdAt: now } as never);
  await sessions().insertOne({ _id: sid, staffId, credentialVersion: 0, createdAt: now, digest: raw(), expiresAt: until, idleUntil: until, freshUntil: until } as never);
  return jwt.sign({ sid: sid.toHexString() }, Buffer.from(config.ACCESS_TOKEN_KEY, "hex"), {
    subject: staffId.toHexString(), algorithm: "HS256", issuer: "ngt-staff", audience: "ngt-admin", expiresIn: 300 });
}

before(async () => {
  memory = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  await mongoose.connect(memory.getUri("ngt_ayush_ops_test"));
  await Promise.all([secureIndexes(), formIndexes(), ayushIndexes()]);
  tokens.admin = await signIn(true);
  // Registration: may read and update providers, but has no Finance permission
  tokens.registration = await signIn(false, ["ayushProvider.read", "ayushProvider.update", "ayush.read"]);
  server = await new Promise(resolve => { const running = createApp(config).listen(0, "127.0.0.1", () => resolve(running)); });
  base = "http://127.0.0.1:" + server.address().port + "/api/v1";
});
after(async () => {
  server?.close();
  await mongoose.disconnect();
  await memory?.stop();
});

const call = (method: string, path: string, body?: unknown, who: keyof typeof tokens = "admin") =>
  fetch(base + path, { method, headers: { Authorization: "Bearer " + tokens[who], Origin: "http://localhost:3003", "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const json = async (response: Response) => ({ status: response.status, body: await response.json() });
const record = (kind: string, reference: string, name: string, data: Record<string, unknown>) => ({
  _id: new ObjectId(), kind, reference, name, email: name.split(" ")[0].toLowerCase() + "@example.com", mobile: "+919812345678", data,
  status: "NEW", notes: "", version: 0, createdAt: new Date(), updatedAt: new Date(), deletedAt: null,
});

test("a request goes to an active provider only, and a provider is active only after a verified payment", async () => {
  const provider = record("ayushProvider", "NGT-AYP-2026-AAAA0001", "Kavita Rao", { services: "Yoga, Naturopathy", area: "Ghaziabad, Uttar Pradesh 201001", qualifications: "RYT 200", whatsappOptIn: true, consent: true });
  const other = record("ayushProvider", "NGT-AYP-2026-AAAA0002", "Dev Mehta", { services: "Physiotherapy", area: "Pune", qualifications: "BPT", consent: true });
  const request = record("ayush", "NGT-AYM-2026-AAAA0003", "Ananya Sharma", { service: "Yoga", area: "Ghaziabad, Uttar Pradesh 201001", format: "Home visit",
    preferredDate: "2027-01-21", preferredTime: "10:00", consentShare: true, whatsappOptIn: true, notes: "For one person" });
  await intake().insertMany([provider, other, request]);
  const providerPath = "/ayush-mitra/admin/providers/" + provider._id.toHexString();
  const requestPath = "/ayush-mitra/admin/requests/" + request._id.toHexString();

  // an applied provider is not offered and cannot receive the enquiry
  let view = await json(await call("GET", requestPath));
  assert.equal(view.body.workflow.stage, "NEW");
  assert.equal(view.body.providers.length, 0);
  assert.equal((await call("POST", requestPath + "/assign", { version: 0, providerId: provider._id.toHexString() })).status, 409);

  // Registration asks for a detail; activation is refused until Finance verifies the payment
  let step = await json(await call("POST", providerPath + "/request-info", { version: 0, question: "Please share the institution that issued your certificate." }, "registration"));
  assert.equal(step.status, 200, JSON.stringify(step.body));
  assert.equal((await call("POST", providerPath + "/activate", { version: step.body.version }, "registration")).status, 409);
  // Registration has no Finance permission
  const pay = { amountRupees: 2100, method: "UPI", transactionRef: "UPI-REF-0286", paidOn: new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10) };
  assert.equal((await call("POST", providerPath + "/payment/verify", pay, "registration")).status, 403);
  assert.equal((await call("POST", providerPath + "/payment/verify", { ...pay, paidOn: "2099-01-01" })).status, 400);

  // Finance: pending first, then verified once with one receipt
  step = await json(await call("PUT", providerPath + "/payment", { amountRupees: 2100, method: "UPI", notifyApplicant: false }));
  assert.equal(step.status, 200, JSON.stringify(step.body));
  assert.equal(step.body.payment.status, "PENDING");
  step = await json(await call("POST", providerPath + "/payment/verify", pay));
  assert.equal(step.status, 200, JSON.stringify(step.body));
  assert.equal(step.body.payment.status, "VERIFIED");
  assert.match(step.body.payment.receiptNumber, /^NGT-AMR-/);
  assert.equal(step.body.payment.amountPaise, 210000);
  const again = await json(await call("POST", providerPath + "/payment/verify", { ...pay, transactionRef: "OTHER-REF" }));
  assert.equal(again.status, 409);
  assert.match(again.body.message, /receipt was issued once/);
  assert.equal((await call("PUT", providerPath + "/payment", { amountRupees: 2100, method: "UPI", notifyApplicant: false })).status, 409);
  assert.equal(await database().collection("ngt_ayush_payments").countDocuments({ applicationId: provider._id }), 1);

  // Registration activates; the provider gets a provider reference
  let current = await json(await call("GET", providerPath, undefined, "registration"));
  assert.equal(current.body.workflow.stage, "PAYMENT_VERIFIED");
  assert.equal((await call("POST", providerPath + "/activate", { version: 0 }, "registration")).status, 409); // stale version
  const saved = await intake().findOne({ _id: provider._id });
  step = await json(await call("POST", providerPath + "/activate", { version: saved!.version }, "registration"));
  assert.equal(step.status, 200, JSON.stringify(step.body));
  assert.equal(step.body.status, "CLOSED");
  current = await json(await call("GET", providerPath));
  assert.equal(current.body.workflow.stage, "ACTIVE");
  assert.match(current.body.workflow.providerReference, /^NGT-AMP-/);
  assert.deepEqual(current.body.workflow.history.map((item: { action: string }) => item.action), ["INFO_REQUESTED", "PAYMENT_PENDING", "PAYMENT_VERIFIED", "ACTIVATED"]);
  assert.equal(current.body.workflow.history[0].byName, "Reg Ops");

  // now the active provider is offered first (service and area match) and receives the enquiry
  view = await json(await call("GET", requestPath));
  assert.equal(view.body.providers.length, 1);
  assert.equal(view.body.providers[0].name, "Kavita Rao");
  assert.ok(view.body.providers[0].serviceMatch && view.body.providers[0].areaMatch);
  // outcome only after sharing
  assert.equal((await call("POST", requestPath + "/outcome", { version: 0, outcome: "CONFIRMED" })).status, 409);
  step = await json(await call("POST", requestPath + "/assign", { version: 0, providerId: provider._id.toHexString() }));
  assert.equal(step.status, 200, JSON.stringify(step.body));
  assert.equal(step.body.status, "IN_PROGRESS");
  // email is not configured in tests: the step still records who should have received what
  assert.deepEqual(step.body.sent, ["Email to provider (not delivered)", "WhatsApp to provider (not delivered)", "Email to customer (not delivered)", "WhatsApp to customer (not delivered)"]);
  step = await json(await call("POST", requestPath + "/follow-up", { version: step.body.version, note: "Kavita called the customer." }));
  step = await json(await call("POST", requestPath + "/outcome", { version: step.body.version, outcome: "CONFIRMED", note: "Provider confirmed for 21 January." }));
  assert.equal(step.status, 200);
  assert.equal(step.body.status, "CLOSED");
  assert.equal((await call("POST", requestPath + "/no-provider", { version: step.body.version })).status, 409);

  // one reference traced from the form to the provider follow-up
  view = await json(await call("GET", requestPath));
  assert.equal(view.body.workflow.stage, "CONFIRMED");
  assert.equal(view.body.workflow.providerName, "Kavita Rao");
  assert.deepEqual(view.body.workflow.history.map((item: { action: string }) => item.action), ["SHARED_WITH_PROVIDER", "FOLLOW_UP", "PROVIDER_CONFIRMED"]);
  assert.equal(view.body.workflow.history[0].sent.length, 4);

  // a request without consent to share is never sent to a provider
  const private_ = record("ayush", "NGT-AYM-2026-AAAA0004", "Rohan Gupta", { service: "Yoga", area: "Noida", consentShare: false });
  await intake().insertOne(private_);
  const refused = await json(await call("POST", "/ayush-mitra/admin/requests/" + private_._id.toHexString() + "/assign", { version: 0, providerId: provider._id.toHexString() }));
  assert.equal(refused.status, 409);
  assert.match(refused.body.message, /not agreed to share/);
  // and nobody without permission can act
  assert.equal((await call("POST", requestPath + "/no-provider", { version: 0 }, "registration")).status, 403);
});

test("matching and message wording", () => {
  const fit = providerFit({ data: { service: "Yoga", area: "Noida, Uttar Pradesh 201301" } }, { data: { services: "yoga, reiki", area: "Noida" } });
  assert.deepEqual(fit, { serviceMatch: true, areaMatch: true });
  assert.deepEqual(providerFit({ data: { service: "Reiki", area: "Pune" } }, { data: { services: "Yoga", area: "Delhi" } }), { serviceMatch: false, areaMatch: false });

  const request = { reference: "NGT-AYM-2026-0104", name: "Ananya", email: "ananya@example.com", mobile: "+919812345678",
    data: { service: "Yoga", area: "Ghaziabad", format: "Home visit", preferredDate: "2027-01-21", preferredTime: "10:00" } };
  const provider = { reference: "NGT-AMP-2026-0032", name: "Kavita Rao", email: "kavita@example.com", mobile: "+919876501234", data: {} };
  const shared = sharedWithProvider(request, provider);
  assert.match(shared.whatsapp, /shared your yoga request NGT-AYM-2026-0104 with Kavita Rao, an independent Ayush Mitra provider/);
  assert.match(shared.whatsapp, /Your booking is not yet confirmed/);
  const enquiry = enquiryForProvider(provider, request);
  assert.equal(enquiry.email.subject, "New Ayush Mitra enquiry · At-home yoga · NGT-AYM-2026-0104");
  assert.match(enquiry.whatsapp, /preferred time is 21 January 2027 at 10:00 a\.m\. IST/);
  assert.doesNotMatch(enquiry.whatsapp, /98123/); // the customer's phone stays out of WhatsApp
  assert.ok(JSON.stringify(enquiry.email.spec.sections).includes("+91 9812345678")); // the provider has it by email
  const receipt = paymentReceipt(provider, { amountPaise: 210000, transactionRef: "UPI-0286", paidOn: "2027-01-18", receiptNumber: "NGT-AMR-1", method: "UPI" });
  assert.equal(receipt.email.subject, "Receipt for your Ayush Mitra registration payment | NGT-AMP-2026-0032");
  assert.ok(JSON.stringify(receipt.email.spec.reference.fields).includes("₹2,100"));
  assert.match(receipt.whatsapp, /Your receipt has been emailed/);
});

test("the registration fee is paid online once: signed checkout, status check and webhook all settle the same receipt", async context => {
  const origin = "https://payments.example.invalid";
  const enabled = { ...config, RAZORPAY_API_ORIGIN: origin, RAZORPAY_KEY_ID: "rzp_fixture", RAZORPAY_KEY_SECRET: raw(), RAZORPAY_WEBHOOK_SECRET: raw() };
  const paid = new Map<string, { id: string; order_id: string; amount: number; status: string; amount_refunded?: number }>();
  let orders = 0;
  const realFetch = globalThis.fetch;
  context.mock.method(globalThis, "fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.origin !== origin) return realFetch(input, init);
    if (url.pathname === "/v1/orders") return Promise.resolve(Response.json({ id: "order_ayp" + ++orders, amount: JSON.parse(String(init?.body)).amount, currency: "INR" }));
    const list = /^\/v1\/orders\/([\w]+)\/payments$/.exec(url.pathname);
    const item = (pay: { id: string; order_id: string; amount: number; status: string; amount_refunded?: number }) => ({ ...pay, currency: "INR", method: "upi", created_at: Math.floor(Date.now() / 1000) });
    if (list) return Promise.resolve(Response.json({ items: [...paid.values()].filter(pay => pay.order_id === list[1]).map(item) }));
    const pay = paid.get(url.pathname.split("/").at(-1) ?? "");
    return Promise.resolve(pay ? Response.json(item(pay)) : new Response("", { status: 404 }));
  });
  const running = await new Promise<import("node:http").Server>(resolve => { const service = createApp(enabled).listen(0, "127.0.0.1", () => resolve(service)); });
  const address = running.address();
  assert.ok(address && typeof address !== "string");
  const api = "http://127.0.0.1:" + address.port + "/api/v1";
  const open = (method: string, path: string, body?: unknown) => fetch(api + path, { method, headers: { "Content-Type": "application/json", Origin: "http://localhost:3002" }, body: body === undefined ? undefined : JSON.stringify(body) });
  try {
    const applications = ["NGT-AYP-2026-PAYAAAA1", "NGT-AYP-2026-PAYAAAA2", "NGT-AYP-2026-PAYAAAA3"].map((reference, index) =>
      record("ayushProvider", reference, ["Kavita Rao", "Meera Iyer", "Dev Mehta"][index], { services: "Yoga", area: "Noida", qualifications: "RYT 200", whatsappOptIn: true, consent: true }));
    await intake().insertMany(applications);
    const [first, second, third] = applications;
    const token = (row: typeof first) => ayushPayToken(enabled, row.reference);
    const path = (row: typeof first) => "/ayush-mitra/providers/" + row.reference + "/payment";

    // only the browser that submitted the application (it got the token) can pay or see the status
    assert.equal((await open("POST", path(first) + "/order", { token: "0".repeat(64) })).status, 403);
    assert.equal((await open("GET", path(first) + "?token=" + token(second))).status, 403);
    let state = await json(await open("GET", path(first) + "?token=" + token(first)));
    assert.equal(state.body.status, "NOT_STARTED");
    assert.equal(state.body.amountPaise, 210000);

    // one Razorpay order per application, for exactly ₹2,100
    const order = await json(await open("POST", path(first) + "/order", { token: token(first) }));
    assert.equal(order.status, 200, JSON.stringify(order.body));
    assert.equal(order.body.checkout.amountPaise, 210000);
    assert.equal(order.body.checkout.key, "rzp_fixture");
    assert.equal(order.body.status, "PENDING");
    assert.equal((await json(await open("POST", path(first) + "/order", { token: token(first) }))).body.checkout.orderId, order.body.checkout.orderId);
    assert.equal(orders, 1);

    const orderId = order.body.checkout.orderId as string;
    const sign = (pay: string, order_ = orderId) => hmac(enabled.RAZORPAY_KEY_SECRET, order_ + "|" + pay);
    paid.set("pay_wrongamount", { id: "pay_wrongamount", order_id: orderId, amount: 100, status: "captured" });
    paid.set("pay_good1", { id: "pay_good1", order_id: orderId, amount: 210000, status: "captured" });
    assert.equal((await open("POST", path(first) + "/verify", { token: token(first), orderId, paymentId: "pay_good1", signature: "a".repeat(64) })).status, 400);
    assert.equal((await open("POST", path(first) + "/verify", { token: token(first), orderId, paymentId: "pay_wrongamount", signature: sign("pay_wrongamount") })).status, 400);
    state = await json(await open("POST", path(first) + "/verify", { token: token(first), orderId, paymentId: "pay_good1", signature: sign("pay_good1") }));
    assert.equal(state.status, 200, JSON.stringify(state.body));
    assert.equal(state.body.status, "PAID");
    assert.match(state.body.receiptNumber, /^NGT-AMR-/);
    // a second confirmation changes nothing: still one payment record and one receipt
    const repeat = await json(await open("POST", path(first) + "/verify", { token: token(first), orderId, paymentId: "pay_good1", signature: sign("pay_good1") }));
    assert.equal(repeat.body.receiptNumber, state.body.receiptNumber);
    const stored = await database().collection("ngt_ayush_payments").find({ applicationId: first._id }).toArray();
    assert.equal(stored.length, 1);
    assert.equal(stored[0].status, "VERIFIED");
    assert.equal(stored[0].transactionRef, "pay_good1");
    assert.equal(stored[0].method, "Online (Razorpay · UPI)");
    const firstRow = await intake().findOne({ _id: first._id });
    assert.equal(firstRow?.ayush.stage, "PAYMENT_VERIFIED");
    assert.equal(firstRow?.ayush.history.at(-1).byName, "Online payment (Razorpay)");
    // Registration still activates it
    assert.equal(firstRow?.ayush.stage === "ACTIVE", false);

    // the browser closed before confirming: the status check finds the captured payment
    const secondOrder = (await json(await open("POST", path(second) + "/order", { token: token(second) }))).body.checkout.orderId as string;
    paid.set("pay_closed", { id: "pay_closed", order_id: secondOrder, amount: 210000, status: "captured" });
    state = await json(await open("GET", path(second) + "?token=" + token(second)));
    assert.equal(state.body.status, "PAID");

    // a failed attempt shows as failed until a new one goes through
    const thirdOrder = (await json(await open("POST", path(third) + "/order", { token: token(third) }))).body.checkout.orderId as string;
    paid.set("pay_failed", { id: "pay_failed", order_id: thirdOrder, amount: 210000, status: "failed" });
    assert.equal((await json(await open("GET", path(third) + "?token=" + token(third)))).body.status, "FAILED");
    // the account's one common Razorpay webhook settles it too
    paid.set("pay_hook", { id: "pay_hook", order_id: thirdOrder, amount: 210000, status: "captured" });
    const event = JSON.stringify({ event: "order.paid", payload: { payment: { entity: { id: "pay_hook", order_id: thirdOrder } } } });
    const hook = await fetch(api + "/payments/webhooks/razorpay", { method: "POST", headers: { "Content-Type": "application/json", "X-Razorpay-Event-Id": "evt_ayush_1",
      "X-Razorpay-Signature": hmac(enabled.RAZORPAY_WEBHOOK_SECRET, event) }, body: event });
    assert.equal(hook.status, 204);
    const thirdPayment = await database().collection("ngt_ayush_payments").findOne({ applicationId: third._id });
    assert.equal(thirdPayment?.status, "VERIFIED");
    assert.equal(thirdPayment?.transactionRef, "pay_hook");
    // Simulate a crash after writing the confirmed payment, before advancing the application.
    await intake().updateOne({ _id: third._id }, { $set: { "ayush.stage": "PAYMENT_PENDING", "ayush.history": [], status: "NEW" } });
    const recovered = await fetch(api + "/payments/webhooks/razorpay", { method: "POST", headers: { "Content-Type": "application/json", "X-Razorpay-Event-Id": "evt_ayush_recover",
      "X-Razorpay-Signature": hmac(enabled.RAZORPAY_WEBHOOK_SECRET, event) }, body: event });
    assert.equal(recovered.status, 204);
    assert.equal((await intake().findOne({ _id: third._id }))?.ayush.stage, "PAYMENT_VERIFIED");
    assert.equal((await database().collection("ngt_ayush_payments").findOne({ applicationId: third._id }))?.receiptNumber, thirdPayment?.receiptNumber);

    paid.set("pay_hook", { id: "pay_hook", order_id: thirdOrder, amount: 210000, status: "captured", amount_refunded: 50000 });
    const refundHook = (eventId: string) => {
      const refundEvent = JSON.stringify({ event: "refund.processed", payload: { refund: { entity: { id: "rfnd_" + eventId, payment_id: "pay_hook", amount: 50000 } } } });
      return fetch(api + "/payments/webhooks/razorpay", { method: "POST", headers: { "Content-Type": "application/json", "X-Razorpay-Event-Id": eventId,
        "X-Razorpay-Signature": hmac(enabled.RAZORPAY_WEBHOOK_SECRET, refundEvent) }, body: refundEvent });
    };
    assert.equal((await refundHook("evt_ayush_partial_refund")).status, 204);
    let refunded = await database().collection("ngt_ayush_payments").findOne({ applicationId: third._id });
    assert.equal(refunded?.status, "VERIFIED");
    assert.equal(refunded?.refundedAt, undefined);
    assert.equal(refunded?.partialRefundPaise, 50000);
    paid.set("pay_hook", { id: "pay_hook", order_id: thirdOrder, amount: 210000, status: "captured", amount_refunded: 210000 });
    assert.equal((await refundHook("evt_ayush_full_refund")).status, 204);
    refunded = await database().collection("ngt_ayush_payments").findOne({ applicationId: third._id });
    assert.equal(refunded?.status, "VERIFIED");
    assert.ok(refunded?.refundedAt instanceof Date);

  } finally {
    running.close();
  }
});
