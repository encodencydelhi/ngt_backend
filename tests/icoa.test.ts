import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { setTimeout } from "node:timers/promises";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
// @ts-expect-error The entry point is JavaScript.
import { createApp } from "../server.js";
import { loadConfig } from "../src/secure/env.ts";
import { formIndexes } from "../src/secure/forms.ts";
import definitions from "../src/secure/icoaForms.json" with { type: "json" };
import { icoaFeePaise, icoaSubmission, icoaTopic } from "../src/secure/icoaIntake.ts";
import { icoaPaymentIndexes } from "../src/secure/icoaPayments.ts";
import { hmac } from "../src/secure/razorpay.ts";
import { donationIndexes } from "../src/secure/donations.ts";
import { database, secureIndexes } from "../src/secure/store.ts";

const origin = "http://localhost:3002";
const gatewayOrigin = "https://icoa-gateway.example.invalid";
const secret = () => randomBytes(32).toString("hex");
const config = loadConfig({
  NODE_ENV: "test", WEBSITE_URL: "https://site.example.test", HOST: "127.0.0.1", PORT: "8000",
  MONGO_URL: "mongodb://localhost/unused", CORS_ORIGINS: origin + ",http://localhost:3003", ADMIN_ORIGIN: "http://localhost:3003",
  COOKIE_NAME: "ngt-icoa-test", COOKIE_SECURE: "false", COOKIE_SAME_SITE: "strict",
  ACCESS_TOKEN_KEY: secret(), DATA_ENCRYPTION_KEY: secret(),
  ICOA_PAYMENTS_ENABLED: "true", RAZORPAY_API_ORIGIN: gatewayOrigin, RAZORPAY_KEY_ID: "rzp_test_fixture",
  RAZORPAY_KEY_SECRET: secret(), RAZORPAY_WEBHOOK_SECRET: secret(),
});
let server: ReturnType<ReturnType<typeof createApp>["listen"]>;
let memory: MongoMemoryServer;
let base: string;
let orderCount = 0;
const realFetch = globalThis.fetch;
const attempts = new Map<string, { id: string; order_id: string; status: string; amount: number; amount_refunded: number; created_at: number; currency: string }>();
const formValues = (form: keyof typeof definitions) => Object.fromEntries(definitions[form].fields.filter(field => field.required).map(field => [
  field.key, field.options[0] ?? ({ name: "Test Applicant", email: "icoa-fixture@example.invalid", phone: form === "learning" ? "9000000000" : "+1 (202) 555-0101" }[field.key] ?? "Fixture " + field.label),
]));
const fields = (form: keyof typeof definitions) => ({ form, idempotencyKey: randomUUID(), values: formValues(form), consent: true, whatsappOptIn: false });

before(async () => {
  memory = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  await mongoose.connect(memory.getUri("ngt_icoa_test"));
  await Promise.all([secureIndexes(), formIndexes(), donationIndexes(), icoaPaymentIndexes()]);
  globalThis.fetch = async (input, options) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.origin !== gatewayOrigin) return realFetch(input, options);
    if (url.pathname === "/v1/orders") {
      const body = JSON.parse(String(options?.body));
      assert.equal(body.amount, icoaFeePaise);
      assert.equal(body.currency, "INR");
      await setTimeout(40);
      return Response.json({ id: "order_icoa" + ++orderCount, amount: body.amount, currency: body.currency });
    }
    const list = /^\/v1\/orders\/(\w+)\/payments$/.exec(url.pathname);
    if (list) return Response.json({ items: [...attempts.values()].filter(payment => payment.order_id === list[1]) });
    const payment = attempts.get(url.pathname.split("/").at(-1)!);
    return payment ? Response.json(payment) : new Response(null, { status: 404 });
  };
  server = await new Promise(resolve => { const running = createApp(config).listen(0, "127.0.0.1", () => resolve(running)); });
  base = "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/api/v1";
});

after(async () => {
  globalThis.fetch = realFetch;
  server?.close();
  await mongoose.disconnect();
  await memory?.stop();
});

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(base + path, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });

async function webhook(event: string, entity: Record<string, unknown>, key = "payment") {
  const body = { event, payload: { [key]: { entity } } };
  return post("/payments/webhooks/razorpay", body, {
    "X-Razorpay-Signature": hmac(config.RAZORPAY_WEBHOOK_SECRET!, JSON.stringify(body)),
    "X-Razorpay-Event-Id": randomUUID(),
  });
}

test("all five ICOA schemas validate the handoff options, lengths, phone format and consent", () => {
  for (const form of Object.keys(definitions) as Array<keyof typeof definitions>) {
    const input = fields(form);
    const parsed = icoaSubmission.parse(input);
    assert.equal(parsed.mobile, form === "learning" ? "+919000000000" : "+12025550101");
    if (form === "learning") {
      for (const phone of ["900000000", "90000000000", "+919000000000", "90000A0000"]) {
        assert.equal(icoaSubmission.safeParse({ ...input, values: { ...input.values, phone } }).success, false);
      }
    }
    assert.ok(parsed.definition.prefix.startsWith("ICOA-"));
    assert.equal(icoaSubmission.safeParse({ ...input, consent: false }).success, false);
    assert.equal(icoaSubmission.safeParse({ ...input, values: { ...input.values, phone: "invalid" } }).success, false);
    assert.equal(icoaSubmission.safeParse({ ...input, values: { ...input.values, name: "   " } }).success, false);
    assert.equal(icoaSubmission.safeParse({ ...input, values: { ...input.values, name: "123" } }).success, false);
    assert.equal(icoaSubmission.safeParse({ ...input, values: { ...input.values, email: "visitor@example" } }).success, false);
    assert.equal(icoaSubmission.safeParse({ ...input, values: { ...input.values, city: "123" } }).success, false);
    assert.equal(icoaSubmission.safeParse({ ...input, values: { ...input.values, country: "x".repeat(161) } }).success, false);
    assert.equal(icoaSubmission.safeParse({ ...input, values: { ...input.values, message: "x".repeat(1501) } }).success, false);
    assert.equal(icoaSubmission.safeParse({ ...input, values: { ...input.values, unexpected: "test" } }).success, false);
    const select = definitions[form].fields.find(field => field.type === "select")!;
    assert.equal(icoaSubmission.safeParse({ ...input, values: { ...input.values, [select.key]: "Unlisted option" } }).success, false);
  }
  const indian = fields("membership");
  const parsed = icoaSubmission.parse({ ...indian, values: { ...indian.values, name: "  आर्या टेस्ट  ", phone: "9000000000", email: " TEST@example.invalid " } });
  assert.equal(parsed.name, "आर्या टेस्ट");
  assert.equal(parsed.mobile, "+919000000000");
  assert.equal(parsed.email, "test@example.invalid");
});

test("the ICOA public intake persists each form once and reconciles a single server-priced lifetime membership", async () => {
  const ticketResponse = await fetch(base + "/forms/contact/ticket", { headers: { Origin: origin } });
  const { formTicket } = await ticketResponse.json() as { formTicket: string };
  const guard = { formTicket, website: "" };
  assert.equal((await post("/icoa/submissions", { guard: { ...guard, formTicket: "invalid" }, fields: fields("general") })).status, 204);
  await setTimeout(3100);
  const intake = database().collection("ngt_public_intake");
  let member: { reference: string; token: string } | undefined;
  for (const form of Object.keys(definitions) as Array<keyof typeof definitions>) {
    const request = fields(form);
    const invalid = await post("/icoa/submissions", { guard, fields: { ...request, consent: false } });
    assert.equal(invalid.status, 400);
    assert.deepEqual((await invalid.json() as { fieldErrors: string[] }).fieldErrors, ["consent"]);
    const invalidFields = await post("/icoa/submissions", { guard, fields: { ...request, values: { ...request.values, phone: "0000000000", email: "visitor@example" } } });
    assert.equal(invalidFields.status, 400);
    assert.deepEqual((await invalidFields.json() as { fieldErrors: string[] }).fieldErrors.sort(), ["email", "phone"]);
    assert.equal(await intake.countDocuments({ "data.form": form }), 0);
    const values = { ...request.values, name: "  Test Applicant  ", email: "  ICOA-fixture@example.invalid  ",
      message: "  First fixture line\r\nSecond fixture line  " };
    const optional = Object.fromEntries(definitions[form].fields.filter(field => !field.required && field.key !== "message")
      .map(field => [field.key, "  Optional " + field.key + "  "]));
    const submittedValues: Record<string, string> = { ...values, ...optional };
    const payload = { ...request, values: submittedValues, whatsappOptIn: form === "learning" };
    const first = await post("/icoa/submissions", { guard, fields: payload });
    assert.equal(first.status, 201);
    const { data } = await first.json() as { data: { reference: string; token?: string; amountPaise?: number } };
    assert.match(data.reference, new RegExp("^" + definitions[form].prefix + "-"));
    const row = await intake.findOne({ reference: data.reference });
    assert.ok(row);
    assert.equal(row.name, "Test Applicant");
    assert.equal(row.email, "icoa-fixture@example.invalid");
    assert.equal(row.mobile, form === "learning" ? "+919000000000" : "+12025550101");
    assert.equal(row.status, "NEW");
    assert.equal(row.data.form, form);
    assert.equal(row.data.enquiryType, icoaTopic);
    assert.equal(row.data.consent, true);
    assert.equal(row.data.whatsappOptIn, payload.whatsappOptIn);
    assert.equal(Boolean(row.data.whatsappConsentAt), payload.whatsappOptIn);
    const { name: _name, email: _email, phone: _phone, message: _message, ...answers } = payload.values;
    for (const [key, value] of Object.entries(answers)) assert.equal(row.data[key], value.trim());
    assert.equal(row.data.message, "First fixture line\nSecond fixture line");
    const replay = await post("/icoa/submissions", { guard, fields: payload });
    assert.equal(replay.status, 200);
    assert.deepEqual(await replay.json(), { data });
    assert.equal((await post("/icoa/submissions", { guard, fields: { ...payload, whatsappOptIn: !payload.whatsappOptIn } })).status, 409);
    if (form === "membership") {
      assert.equal(data.amountPaise, 200_000);
      assert.ok(data.token);
      member = { reference: data.reference, token: data.token };
    } else assert.equal(data.token, undefined);
  }
  assert.ok(member);
  assert.equal(await intake.countDocuments({ "data.enquiryType": icoaTopic }), 5);
  const status = async () => (await post("/icoa/membership/status", member)).json() as Promise<{ status: string; membershipId?: string; receiptNumber?: string }>;
  assert.equal((await status()).status, "NOT_STARTED");
  assert.equal((await post("/icoa/membership/status", { ...member, token: "a".repeat(64) })).status, 403);
  assert.equal((await post("/icoa/membership/order", { ...member, amountPaise: 1 })).status, 400);
  assert.equal((await post("/icoa/membership/receipt", member)).status, 404);
  const concurrent = await Promise.all([post("/icoa/membership/order", member), post("/icoa/membership/order", member)]);
  const accepted = await Promise.all(concurrent.filter(reply => reply.ok).map(reply => reply.json() as Promise<{ checkout?: { orderId: string } }>));
  const orderId = accepted.find(reply => reply.checkout)?.checkout?.orderId;
  assert.ok(orderId);
  assert.equal(orderCount, 1);
  const payment = { id: "pay_icoatest", order_id: orderId, status: "authorized", amount: icoaFeePaise,
    amount_refunded: 0, currency: "INR", created_at: Math.floor(Date.now() / 1000) };
  attempts.set(payment.id, payment);
  assert.equal((await status()).status, "PENDING");
  assert.equal((await (await post("/icoa/membership/order", member)).json() as { status: string }).status, "PENDING");
  assert.equal((await post("/icoa/membership/verify", { ...member, orderId, paymentId: payment.id, signature: "a".repeat(64) })).status, 400);
  payment.status = "failed";
  assert.equal((await status()).status, "FAILED");
  const retry = await post("/icoa/membership/order", member);
  assert.equal(retry.status, 200);
  assert.equal((await retry.json() as { checkout: { orderId: string } }).checkout.orderId, orderId);
  assert.equal(orderCount, 1);

  payment.status = "captured";
  assert.equal((await webhook("payment.captured", payment)).status, 204);
  assert.equal((await webhook("payment.captured", payment)).status, 204);
  assert.equal((await intake.findOne({ reference: member.reference }))?.data.paymentStatus, "PAID");
  const confirmed = await status();
  assert.equal(confirmed.status, "PAID");
  assert.match(confirmed.membershipId ?? "", /^ICOA-/);
  assert.match(confirmed.receiptNumber ?? "", /^ICOA-RCPT-/);
  assert.deepEqual(await status(), confirmed);
  const receipt = await post("/icoa/membership/receipt", member);
  assert.equal(receipt.status, 200);
  assert.match(await receipt.text(), /ICOA Membership Receipt/);
  const saved = await intake.findOne({ reference: member.reference });
  assert.equal(saved?.data.membershipStatus, "ACTIVE");
  assert.equal(saved?.data.consentVersion, "icoa-v1");

  payment.amount_refunded = icoaFeePaise;
  assert.equal((await webhook("refund.processed", { id: "rfnd_icoatest", payment_id: payment.id, amount: icoaFeePaise }, "refund")).status, 204);
  assert.equal((await status()).status, "REFUNDED");
  assert.equal((await post("/icoa/membership/receipt", member)).status, 404);
});

test("local ICOA forms accept Turnstile's dummy token once per fresh ticket and reject a reused ticket", async () => {
  const verifyUrl = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
  const dummyToken = "XXXX.DUMMY.TOKEN.XXXX";
  const mockedFetch = globalThis.fetch;
  globalThis.fetch = async (input, options) => {
    if (String(input) !== verifyUrl) return mockedFetch(input, options);
    const body = new URLSearchParams(String(options?.body));
    if (body.get("response") !== dummyToken) return Response.json({ success: false, "error-codes": ["invalid-input-response"] });
    return Response.json({ success: true, hostname: "example.com" });
  };
  const service = await new Promise<import("node:http").Server>(resolve => {
    const running = createApp({ ...config, TURNSTILE_SECRET: "1x0000000000000000000000000000000AA", TURNSTILE_VERIFY_URL: verifyUrl })
      .listen(0, "127.0.0.1", () => resolve(running));
  });
  try {
    const localApi = "http://127.0.0.1:" + (service.address() as AddressInfo).port + "/api/v1";
    const tickets = await Promise.all([0, 1].map(async () => {
      const response = await fetch(localApi + "/forms/contact/ticket", { headers: { Origin: origin } });
      assert.equal(response.status, 200);
      return (await response.json() as { formTicket: string }).formTicket;
    }));
    await setTimeout(3100);
    const submit = (formTicket: string) => fetch(localApi + "/icoa/submissions", {
      method: "POST", headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ guard: { formTicket, website: "", turnstileToken: dummyToken }, fields: fields("general") }),
    });
    // Two visitors (or one visitor retrying with a fresh ticket) both get through with the same dummy token
    for (const ticket of tickets) assert.equal((await submit(ticket)).status, 201);
    const replay = await submit(tickets[0]);
    assert.equal(replay.status, 400);
    assert.match((await replay.json() as { message: string }).message, /verification already used/i);
  } finally {
    globalThis.fetch = mockedFetch;
    await new Promise<void>((resolve, reject) => service.close(error => error ? reject(error) : resolve()));
  }
});
