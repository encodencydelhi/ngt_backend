// Arogya Film Festival 2027 filmmaker registration (handoff "Form Flows" F01–F03, "Launch QA" L02): registration is refused
// outside the CMS window, the ₹2,500 fee is charged once with one receipt and only after Razorpay confirms it, the paid
// registration is what the Film Submission form accepts, one email cannot register (and pay) twice, and the webhook settles
// a payment whose browser closed.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import { MongoMemoryServer } from "mongodb-memory-server";
import { formIndexes } from "../src/secure/forms.ts";
import { createFestivalPayments, festivalPayToken, festivalPaymentIndexes } from "../src/secure/festivalPayments.ts";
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
  ADMIN_ORIGIN: "http://localhost:3003", CORS_ORIGINS: site + ",http://localhost:3003", TRUST_PROXY: "0", COOKIE_NAME: "ngt-festival-test",
  COOKIE_SECURE: "false", COOKIE_SAME_SITE: "strict", ACCESS_TOKEN_KEY: raw(), DATA_ENCRYPTION_KEY: raw(),
  RAZORPAY_API_ORIGIN: gatewayOrigin, RAZORPAY_KEY_ID: "rzp_fixture", RAZORPAY_KEY_SECRET: raw(), RAZORPAY_WEBHOOK_SECRET: raw(),
});
let memory: MongoMemoryServer;
let server: { close(): void; address(): { port: number } };
let base: string;
let token: string;
const paid = new Map<string, { id: string; order_id: string; amount: number; status: string; amount_refunded?: number }>();
const unavailablePaymentReads = new Set<string>();
let orders = 0;
const realFetch = globalThis.fetch;

before(async () => {
  memory = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  await mongoose.connect(memory.getUri("ngt_festival_test"));
  await Promise.all([secureIndexes(), formIndexes(), festivalPaymentIndexes()]);
  const staffId = new ObjectId(), sid = new ObjectId(), now = new Date(), until = new Date(Date.now() + 600_000);
  await staff().insertOne({ _id: staffId, first_name: "Fia", last_name: "Desk", username: "festivaladmin", email: "festival-admin@example.com",
    mobile: "+919123456798", password: await hashPassword("secure horse candle correct"), status: "Active", superAdmin: true,
    encryptedTotp: packSecret(newTotp(), config.DATA_ENCRYPTION_KEY, staffId.toHexString()), createdAt: now } as never);
  await sessions().insertOne({ _id: sid, staffId, credentialVersion: 0, createdAt: now, digest: raw(), expiresAt: until, idleUntil: until, freshUntil: until } as never);
  token = jwt.sign({ sid: sid.toHexString() }, Buffer.from(config.ACCESS_TOKEN_KEY, "hex"), {
    subject: staffId.toHexString(), algorithm: "HS256", issuer: "ngt-staff", audience: "ngt-admin", expiresIn: 600 });
  // Razorpay stand-in: orders, payment lookups and order payment lists
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.origin !== gatewayOrigin) return realFetch(input, init);
    if (url.pathname === "/v1/orders") return Response.json({ id: "order_aff" + ++orders, amount: JSON.parse(String(init?.body)).amount, currency: "INR" });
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

test("festival refunds retain cumulative partial state, tolerate replay/order, and fail closed on provider outage", async () => {
  const paymentId = "pay_festival_refund";
  const applicationId = new ObjectId();
  paid.set(paymentId, { id: paymentId, order_id: "order_festival_refund", amount: 250000, status: "captured", amount_refunded: 50000 });
  const payments = database().collection("ngt_film_festival_payments");
  await payments.insertOne({ _id: applicationId, applicationId, applicationReference: "SYNTHETIC-FESTIVAL-REFUND", status: "VERIFIED",
    amountPaise: 250000, method: "Online (Razorpay)", transactionRef: paymentId, gatewayPaymentId: paymentId, paidOn: "2026-12-25",
    createdAt: new Date(), updatedAt: new Date(), verifiedAt: new Date() });
  const service = createFestivalPayments(config);
  const ctx = { systemActor: "Synthetic Test", ip: "test" } as const;
  const refund = (id: string) => service.onRefund(ctx, { id, payment_id: paymentId, amount: 50000 });

  await refund("rfnd_festival_1");
  assert.equal((await payments.findOne({ _id: applicationId }))?.partialRefundPaise, 50000);
  assert.equal((await payments.findOne({ _id: applicationId }))?.refundedAt, undefined);
  await refund("rfnd_festival_1");
  assert.equal((await payments.findOne({ _id: applicationId }))?.partialRefundPaise, 50000);

  paid.set(paymentId, { id: paymentId, order_id: "order_festival_refund", amount: 250000, status: "captured", amount_refunded: 150000 });
  await refund("rfnd_festival_2");
  assert.equal((await payments.findOne({ _id: applicationId }))?.partialRefundPaise, 150000);
  // An older webhook still reads Razorpay's current cumulative amount and cannot lower the saved value.
  paid.set(paymentId, { id: paymentId, order_id: "order_festival_refund", amount: 250000, status: "captured", amount_refunded: 100000 });
  await refund("rfnd_festival_old");
  assert.equal((await payments.findOne({ _id: applicationId }))?.partialRefundPaise, 150000);

  unavailablePaymentReads.add(paymentId);
  await assert.rejects(refund("rfnd_festival_unavailable"), { status: 503 });
  assert.equal((await payments.findOne({ _id: applicationId }))?.refundedAt, undefined);
  unavailablePaymentReads.delete(paymentId);

  paid.set(paymentId, { id: paymentId, order_id: "order_festival_refund", amount: 250000, status: "captured", amount_refunded: 250000 });
  await refund("rfnd_festival_full");
  const full = await payments.findOne({ _id: applicationId });
  assert.ok(full?.refundedAt instanceof Date);
  await refund("rfnd_festival_full");
  assert.equal(await database().collection("ngt_audit_events").countDocuments({ entityId: applicationId.toHexString(), action: "FILM_REGISTRATION_REFUNDED" }), 1);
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
const pages = () => database().collection("ngt_site_pages");
const setWindow = (opensAt: string, closesAt: string) => pages().updateOne({ key: "arogyaFilmFestival" },
  { $set: { "sections.upcoming.registrationOpensAt": opensAt, "sections.upcoming.registrationClosesAt": closesAt } });

test("filmmaker registration: window, one paid fee and receipt, then film submission", async () => {
  // The approved default window is available without seeding on GET. Persist it with an authorized CMS write.
  const response = await get("/site-pages/arogyaFilmFestival");
  assert.equal(response.status, 200);
  const { data: page } = await response.json();
  assert.equal(await pages().findOne({ key: "arogyaFilmFestival" }), null);
  const { data: editorPage } = await (await admin("GET", "/site-pages/arogyaFilmFestival")).json();
  assert.equal((await admin("PUT", "/site-pages/arogyaFilmFestival/section/upcoming", editorPage.sections.upcoming)).status, 200);
  assert.equal(page?.sections.upcoming.registrationOpensAt, "2027-01-01T00:00:00+05:30");
  assert.equal(page?.sections.upcoming.registrationClosesAt, "2027-06-02T00:00:00+05:30");
  // editors cannot close the window before it opens
  const invalid = await admin("PUT", "/site-pages/arogyaFilmFestival/section/upcoming", {
    ...editorPage.sections.upcoming, registrationOpensAt: "2027-06-02T00:00:00+05:30", registrationClosesAt: "2027-01-01T00:00:00+05:30" });
  assert.equal(invalid.status, 400);

  const ticket = await json(await get("/forms/contact/ticket"));
  const guard = { formTicket: ticket.body.formTicket as string, website: "" };
  await setTimeout(3050);
  const filmmaker = { submissionType: "registration", name: "Riya Kapoor", email: "riya.films@example.com", phone: "9123456781",
    city: "Lucknow, Uttar Pradesh", whatsappOptIn: true, feeTerms: true };

  // outside the window
  await setWindow("2099-01-01T00:00:00+05:30", "2099-06-02T00:00:00+05:30");
  assert.equal((await json(await get("/arogya-film-festival/registration-status"))).body.state, "pre");
  assert.equal((await post("/arogya-film-festival/registrations", { guard, fields: filmmaker })).status, 403);
  await setWindow("2020-01-01T00:00:00+05:30", "2099-06-02T00:00:00+05:30");
  const status = (await json(await get("/arogya-film-festival/registration-status"))).body;
  assert.equal(status.state, "open");
  assert.equal(status.feeRupees, 2500);

  // the fee terms must be accepted, and a registration cannot be sent through the film form
  assert.equal((await post("/arogya-film-festival/registrations", { guard, fields: { ...filmmaker, feeTerms: false } })).status, 400);
  assert.equal((await post("/arogya-film-festival/submissions", { guard, fields: filmmaker })).status, 400);
  const saved = await json(await post("/arogya-film-festival/registrations", { guard, fields: filmmaker }));
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
  const reference = saved.body.data.referenceNumber as string;
  const t = saved.body.data.paymentToken as string;
  assert.equal(t, festivalPayToken(config, reference));

  // an unpaid registration cannot submit a film
  const film = { submissionType: "film", name: filmmaker.name, email: filmmaker.email, phone: filmmaker.phone, city: filmmaker.city,
    registrationReference: reference, title: "Roots of the Field", category: "Farm-to-Plate & Organic Food", duration: 4, language: "Hindi",
    synopsis: "A farmer returns to organic practice.", screener: "https://youtu.be/abc123xyz", permission: true };
  assert.equal((await post("/arogya-film-festival/submissions", { guard, fields: film })).status, 400);

  // only that browser (or the emailed link) can pay or see the status
  const pay = "/arogya-film-festival/registrations/" + reference;
  assert.equal((await post(pay + "/payment/order", { token: "0".repeat(64) })).status, 403);
  let state = await json(await get(pay + "?token=" + t));
  assert.equal(state.body.status, "NOT_STARTED");
  assert.equal(state.body.amountPaise, 250000);
  assert.equal(state.body.canPay, true);
  const order = await json(await post(pay + "/payment/order", { token: t }));
  assert.equal(order.status, 200, JSON.stringify(order.body));
  assert.equal(order.body.checkout.amountPaise, 250000);
  // a retry reuses the order
  assert.equal((await json(await post(pay + "/payment/order", { token: t }))).body.checkout.orderId, order.body.checkout.orderId);
  const orderId = order.body.checkout.orderId as string;
  const sign = (payment: string) => hmac(config.RAZORPAY_KEY_SECRET!, orderId + "|" + payment);
  paid.set("pay_short", { id: "pay_short", order_id: orderId, amount: 100, status: "captured" });
  paid.set("pay_aff1", { id: "pay_aff1", order_id: orderId, amount: 250000, status: "captured" });
  // a wrong signature, or a payment for another amount, never counts
  assert.equal((await post(pay + "/payment/verify", { token: t, orderId, paymentId: "pay_aff1", signature: "0".repeat(64) })).status, 400);
  assert.equal((await post(pay + "/payment/verify", { token: t, orderId, paymentId: "pay_short", signature: sign("pay_short") })).status, 400);
  state = await json(await post(pay + "/payment/verify", { token: t, orderId, paymentId: "pay_aff1", signature: sign("pay_aff1") }));
  assert.equal(state.body.status, "PAID", JSON.stringify(state.body));
  assert.match(state.body.receiptNumber, /^NGT-AFR-/);
  const again = await json(await post(pay + "/payment/verify", { token: t, orderId, paymentId: "pay_aff1", signature: sign("pay_aff1") }));
  assert.equal(again.body.receiptNumber, state.body.receiptNumber);
  assert.equal(await database().collection("ngt_film_festival_payments").countDocuments({ applicationReference: reference }), 1);
  const receipt = await get(pay + "/receipt?token=" + t);
  assert.equal(receipt.status, 200);
  const receiptHtml = await receipt.text();
  assert.match(receiptHtml, new RegExp(state.body.receiptNumber));
  assert.match(receiptHtml, /₹2,500/);

  // the paid registration is active and is what the film form accepts
  const registration = await database().collection("ngt_film_festival_registrations").findOne({ _id: filmmaker.email as never });
  assert.equal(registration?.active, true);
  assert.equal(registration?.reference, reference);
  assert.equal(registration?.paidReceipt, state.body.receiptNumber);
  const row = await database().collection("ngt_public_intake").findOne({ reference });
  assert.equal(row?.data.paymentStatus, "PAID");
  assert.equal(row?.status, "IN_PROGRESS");
  assert.ok(await database().collection("ngt_audit_events").findOne({ action: "FILM_REGISTRATION_PAID", entityId: row?._id.toHexString() }));
  assert.equal((await post("/arogya-film-festival/submissions", { guard, fields: film })).status, 201);

  // one paid registration per email
  assert.equal((await post("/arogya-film-festival/registrations", { guard, fields: { ...filmmaker, city: "Kanpur" } })).status, 409);

  // staff see it with the festival entries; the attendee decision does not apply to registrations
  const inbox = await json(await admin("GET", "/forms/admin/contact?topic=" + encodeURIComponent("Arogya Film Festival")));
  assert.ok(inbox.body.items.some((item: { reference: string }) => item.reference === reference));
  assert.equal((await admin("POST", "/admin/film-festival/submissions/" + row?._id.toHexString() + "/decision",
    { decision: "waitlisted", version: row?.version, sessionDetails: "July screenings" })).status, 404);

  // closed after the window: no new registrations, no new orders
  await setWindow("2020-01-01T00:00:00+05:30", "2021-01-01T00:00:00+05:30");
  assert.equal((await post("/arogya-film-festival/registrations", { guard, fields: { ...filmmaker, email: "late@example.com" } })).status, 403);
});

test("the webhook settles a payment whose browser closed, and ignores unsigned calls", async () => {
  await setWindow("", "");
  const ticket = await json(await get("/forms/contact/ticket"));
  const guard = { formTicket: ticket.body.formTicket as string, website: "" };
  await setTimeout(3050);
  const saved = await json(await post("/arogya-film-festival/registrations", { guard, fields: {
    submissionType: "registration", name: "Arjun Mehta", email: "arjun.films@example.com", phone: "+44 7700 900456", city: "London", feeTerms: true } }));
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
  const reference = saved.body.data.referenceNumber as string, t = saved.body.data.paymentToken as string;
  const pay = "/arogya-film-festival/registrations/" + reference;
  const order = await json(await post(pay + "/payment/order", { token: t }));
  const orderId = order.body.checkout.orderId as string;
  paid.set("pay_aff2", { id: "pay_aff2", order_id: orderId, amount: 250000, status: "captured" });
  const body = JSON.stringify({ event: "payment.captured", payload: { payment: { entity: { id: "pay_aff2", order_id: orderId } } } });
  // one common Razorpay webhook for the whole account; the old per-fee URLs are gone
  for (const old of ["film-festival", "tgmy", "ayush-mitra"]) {
    assert.equal((await fetch(base + "/payments/webhooks/" + old, { method: "POST", headers: { "Content-Type": "application/json" }, body })).status, 404);
  }
  const hook = (signature: string) => fetch(base + "/payments/webhooks/razorpay", { method: "POST",
    headers: { "Content-Type": "application/json", "X-Razorpay-Event-Id": "evt_aff_1", "X-Razorpay-Signature": signature }, body });
  assert.equal((await hook("0".repeat(64))).status, 401);
  assert.equal((await hook(hmac(config.RAZORPAY_WEBHOOK_SECRET!, body))).status, 204);
  const state = await json(await get(pay + "?token=" + t));
  assert.equal(state.body.status, "PAID");
  const registration = await database().collection("ngt_film_festival_registrations").findOne({ _id: "arjun.films@example.com" as never });
  assert.equal(registration?.reference, reference);
  // Simulate persisted payment with incomplete registration/CRM confirmation.
  await database().collection("ngt_public_intake").updateOne({ reference }, { $set: { "data.paymentStatus": "PENDING", status: "NEW" } });
  await database().collection("ngt_film_festival_registrations").updateOne({ _id: "arjun.films@example.com" as never }, { $set: { active: false } });
  const recovered = await fetch(base + "/payments/webhooks/razorpay", { method: "POST",
    headers: { "Content-Type": "application/json", "X-Razorpay-Event-Id": "evt_aff_recover", "X-Razorpay-Signature": hmac(config.RAZORPAY_WEBHOOK_SECRET!, body) }, body });
  assert.equal(recovered.status, 204);
  const recoveredRow = await database().collection("ngt_public_intake").findOne({ reference });
  assert.equal(recoveredRow?.data.paymentStatus, "PAID");
  assert.equal((await database().collection("ngt_film_festival_registrations").findOne({ _id: "arjun.films@example.com" as never }))?.active, true);
});
