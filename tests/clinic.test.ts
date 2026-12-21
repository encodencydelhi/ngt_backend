import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { setTimeout } from "node:timers/promises";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
// @ts-expect-error The entry point is JavaScript.
import { createApp } from "../server.js";
import { clinicTopic, parseClinicSubmission } from "../src/secure/clinicIntake.ts";
import { clinicAcknowledgement } from "../src/secure/clinicNotifications.ts";
import { donationIndexes, hmac } from "../src/secure/donations.ts";
import { renderEmail } from "../src/secure/emailLayout.ts";
import { loadConfig } from "../src/secure/env.ts";
import { formIndexes } from "../src/secure/forms.ts";
import { sendConfigured } from "../src/secure/messageTemplates/delivery.ts";
import { database, secureIndexes } from "../src/secure/store.ts";

const origin = "http://localhost:3002";
const gatewayOrigin = "https://clinic-gateway.example.invalid";
const config = loadConfig({
  NODE_ENV: "test", WEBSITE_URL: "https://site.example.test", HOST: "127.0.0.1", PORT: "8000",
  MONGO_URL: "mongodb://localhost/unused", CORS_ORIGINS: origin + ",http://localhost:3003", ADMIN_ORIGIN: "http://localhost:3003",
  COOKIE_NAME: "ngt-clinic-test", COOKIE_SECURE: "false", COOKIE_SAME_SITE: "strict",
  ACCESS_TOKEN_KEY: randomBytes(32).toString("hex"), DATA_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
  CLINIC_NOTIFICATIONS_ENABLED: "true", CLINIC_DONATIONS_ENABLED: "true",
  RAZORPAY_API_ORIGIN: gatewayOrigin, RAZORPAY_KEY_ID: "rzp_test_fixture",
  RAZORPAY_KEY_SECRET: randomBytes(32).toString("hex"), RAZORPAY_WEBHOOK_SECRET: randomBytes(32).toString("hex"),
});
let server: ReturnType<ReturnType<typeof createApp>["listen"]>;
let memory: MongoMemoryServer;
let base: string;
let orderCount = 0;
let captured = false;
const realFetch = globalThis.fetch;
const donorEmail = "clinic-fixture@example.invalid";

before(async () => {
  memory = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  await mongoose.connect(memory.getUri("ngt_clinic_test"));
  await Promise.all([secureIndexes(), formIndexes(), donationIndexes()]);
  globalThis.fetch = async (input, options) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.origin !== gatewayOrigin) return realFetch(input, options);
    if (url.pathname === "/v1/orders") {
      const body = JSON.parse(String(options?.body));
      assert.equal(body.amount, 50100);
      return Response.json({ id: "order_clinic" + ++orderCount, amount: body.amount, currency: body.currency });
    }
    const payment = { id: "pay_clinic1", order_id: "order_clinic1", status: "captured", amount: 50100, currency: "INR", created_at: Math.round(Date.now() / 1000) };
    if (url.pathname === "/v1/orders/order_clinic1/payments") return Response.json({ items: captured ? [payment] : [] });
    if (captured && url.pathname === "/v1/payments/pay_clinic1") return Response.json(payment);
    return new Response(null, { status: 404 });
  };
  server = await new Promise(resolve => { const running = createApp(config).listen(0, "127.0.0.1", () => resolve(running)); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
});
after(async () => {
  globalThis.fetch = realFetch;
  server?.close();
  await mongoose.disconnect();
  await memory?.stop();
});

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(base + path, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
const contact = { fullName: "Test Visitor", mobile: "+91 6900000001", email: donorEmail, city: "Fixture City", consent: true };
const choices = {
  appointment: { service: "Wellness Guidance" },
  free: { relation: "Self", service: "Not Sure" },
  enquiry: { topic: "Clinic Location / Timings", message: "What are the clinic timings?" },
};

test("clinic validates each request type, options, dates, consent and private fields", () => {
  for (const [form, choice] of Object.entries(choices)) {
    const packet = { form, idempotencyKey: randomUUID(), fields: { ...contact, ...choice } };
    assert.equal(parseClinicSubmission(packet).mobile, "+916900000001");
    assert.throws(() => parseClinicSubmission({ ...packet, fields: { ...packet.fields, consent: false } }));
    assert.throws(() => parseClinicSubmission({ ...packet, fields: { ...packet.fields, medicalRecords: "restricted" } }));
    assert.throws(() => parseClinicSubmission({ ...packet, fields: { ...packet.fields, city: " " } }));
    assert.equal(parseClinicSubmission({ ...packet, fields: { ...packet.fields, email: "" } }).email, "");
  }
  assert.throws(() => parseClinicSubmission({ form: "appointment", idempotencyKey: randomUUID(), fields: { ...contact, service: "Not Sure", preferred: "2020-01-01" } }));
  assert.throws(() => parseClinicSubmission({ form: "enquiry", idempotencyKey: randomUUID(), fields: { ...contact, ...choices.enquiry, message: "a".repeat(501) } }));
});

test("clinic saves one private record per guarded request, audits it, and rate limits new records", async () => {
  const route = "/vaidhyashala-clinic/submissions";
  const ticket = await fetch(base + "/forms/contact/ticket", { headers: { Origin: origin } });
  const { formTicket } = await ticket.json() as { formTicket: string };
  const guard = { formTicket, website: "" };
  assert.equal((await post(route, { guard: { ...guard, formTicket: "invalid" }, fields: {} })).status, 204);
  await setTimeout(3050);
  const store = database().collection("ngt_public_intake");
  for (const [form, additional] of Object.entries(choices)) {
    const fields = { form, idempotencyKey: randomUUID(), fields: { ...contact, ...additional } };
    assert.equal((await post(route, { guard, fields: { ...fields, fields: { ...fields.fields, consent: false } } })).status, 400);
    const created = await post(route, { guard, fields });
    assert.equal(created.status, 201);
    const { data } = await created.json() as { data: { reference: string; form: string } };
    assert.deepEqual(Object.keys(data).sort(), ["form", "reference"]);
    assert.match(data.reference, /NGT-VCL-(APT|FREE|ENQ)-/);
    const replay = await post(route, { guard, fields });
    assert.equal(replay.status, 200);
    assert.deepEqual((await replay.json() as { data: unknown }).data, data);
    assert.equal((await post(route, { guard, fields: { ...fields, fields: { ...fields.fields, city: "Changed Fixture City" } } })).status, 409);
    const row = await store.findOne({ reference: data.reference });
    assert.equal(row?.status, "NEW");
    assert.equal(row?.data.enquiryType, clinicTopic);
    assert.equal(row?.data.consentVersion, "clinic-v1");
    assert.equal(row?.clinicEmail.state, "pending");
  }
  assert.equal(await store.countDocuments({ "data.enquiryType": clinicTopic }), 3);
  assert.equal(await database().collection("ngt_audit_events").countDocuments({ action: "FORM_SUBMITTED" }), 3);
  for (let i = 0; i < 12; i++) {
    const fresh = { form: "enquiry", idempotencyKey: randomUUID(), fields: { ...contact, ...choices.enquiry } };
    assert.equal((await post(route, { guard, fields: fresh })).status, 201);
  }
  const overLimit = { form: "enquiry", idempotencyKey: randomUUID(), fields: { ...contact, ...choices.enquiry } };
  assert.equal((await post(route, { guard, fields: overLimit })).status, 429);
});

test("clinic defaults render from the public CMS without writing a row", async () => {
  const pages = database().collection("ngt_site_pages");
  const condition = { key: "vaidhyashalaClinic" };
  const beforeRead = await pages.countDocuments(condition);
  const response = await fetch(base + "/site-pages/vaidhyashalaClinic");
  assert.equal(response.status, 200);
  const { data } = await response.json() as { data: { path: string; sections: { hero: { heading: string } } } };
  assert.equal(data.sections.hero.heading, clinicTopic);
  assert.equal(data.path, "/activities/missions/vaidhyashala-clinic");
  assert.equal(await pages.countDocuments(condition), beforeRead);
});

test("clinic donation uses one purpose, gateway verification, and a protected receipt", async () => {
  const policy = await fetch(base + "/donations/config?purpose=vaidhyashala-clinic").then(res => res.json());
  assert.equal(policy.onlineAvailable, true);
  assert.equal(policy.taxReceipt, false);
  const donor = { missionSlug: "vaidhyashala-clinic", activityId: "1-1", name: "Fixture Donor", email: donorEmail, mobile: "6900000001",
    city: "Fixture City", amount: 501, frequency: "one-time", confirmed: true, privacyConsent: true, requestKey: randomBytes(32).toString("base64url") };
  assert.equal((await post("/donations/orders", { ...donor, privacyConsent: false })).status, 400);
  assert.equal((await post("/donations/orders", { ...donor, frequency: "monthly" })).status, 400);
  assert.equal((await post("/donations/orders", { ...donor, amount: 2500 })).status, 400);
  const first = await post("/donations/orders", donor);
  assert.equal(first.status, 201);
  const order = await first.json();
  assert.equal(order.checkout.amountPaise, 50100);
  assert.equal(order.status, "PENDING");
  assert.equal((await post("/donations/orders", { ...donor, turnstileToken: "fresh-fixture" })).status, 200);
  assert.equal(orderCount, 1);
  const headers = { "X-Donation-Token": order.accessToken };
  const receipt = "/donations/orders/" + order.id + "/receipt";
  assert.equal((await fetch(base + receipt, { headers })).status, 404);
  const webhook = { event: "payment.captured", payload: { payment: { entity: { id: "pay_clinic1", order_id: "order_clinic1" } } } };
  captured = true;
  const signature = hmac(config.RAZORPAY_WEBHOOK_SECRET!, JSON.stringify(webhook));
  const webhookHeaders = { "X-Razorpay-Signature": signature, "X-Razorpay-Event-Id": randomUUID() };
  assert.equal((await post("/payments/webhooks/razorpay", webhook, webhookHeaders)).status, 204);
  assert.equal((await post("/payments/webhooks/razorpay", webhook, webhookHeaders)).status, 204);
  assert.equal(await database().collection("ngt_donation_payments").countDocuments({ _id: { $type: "string" } }), 1);
  const verified = await fetch(base + receipt, { headers });
  assert.equal(verified.status, 200);
  assert.match(await verified.text(), /Vaidhyashala Clinic/);
});

test("clinic acknowledgement uses the branded renderer and pending WhatsApp fails closed", async () => {
  const letter = clinicAcknowledgement({ data: { form: "free" }, name: "Fixture Visitor", reference: "VCL-FREE-TEST" });
  assert.equal(letter.templateKey, "copy.vcl.free.visitor.email");
  const email = renderEmail(letter.spec);
  assert.match(email.html, /Vaidhyashala Clinic/);
  assert.match(email.text, /VCL-FREE-TEST/);
  const sent = await sendConfigured(config, "+916900000001", "Fixture", {
    key: "wa.vcl.free.visitor", override: null, vars: {}, optedIn: true,
  }, "fixture", "fixture");
  assert.equal(sent, false);
});
