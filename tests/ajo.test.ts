import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { setTimeout } from "node:timers/promises";
import jwt from "jsonwebtoken";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
// @ts-expect-error The entry point is JavaScript.
import { createApp } from "../server.js";
import definitions from "../src/secure/ajoForms.json" with { type: "json" };
import copy from "../src/secure/ajoMessageCopy.json" with { type: "json" };
import { ajoFeePaise, ajoForms, ajoTopic, parseAjoSubmission, type AjoForm } from "../src/secure/ajoIntake.ts";
import { ajoClaimFee, ajoPaymentIndexes } from "../src/secure/ajoPayments.ts";
import { newTotp, packSecret, randomToken } from "../src/secure/crypto.ts";
import { donationIndexes } from "../src/secure/donations.ts";
import { loadConfig } from "../src/secure/env.ts";
import { formIndexes } from "../src/secure/forms.ts";
import { hmac } from "../src/secure/razorpay.ts";
import { database, roles, secureIndexes, sessions, staff } from "../src/secure/store.ts";

const origin = "http://localhost:3002";
const adminOrigin = "http://localhost:3003";
const gatewayOrigin = "https://ajo-gateway.example.invalid";
const secret = () => randomBytes(32).toString("hex");
const config = loadConfig({
  NODE_ENV: "test", WEBSITE_URL: "https://site.example.test", HOST: "127.0.0.1", PORT: "8000",
  MONGO_URL: "mongodb://localhost/unused", CORS_ORIGINS: origin + "," + adminOrigin, ADMIN_ORIGIN: adminOrigin,
  COOKIE_NAME: "ngt-ajo-test", COOKIE_SECURE: "false", COOKIE_SAME_SITE: "strict",
  ACCESS_TOKEN_KEY: secret(), DATA_ENCRYPTION_KEY: secret(),
  AJO_PAYMENTS_ENABLED: "true", RAZORPAY_API_ORIGIN: gatewayOrigin, RAZORPAY_KEY_ID: "rzp_test_fixture",
  RAZORPAY_KEY_SECRET: secret(), RAZORPAY_WEBHOOK_SECRET: secret(),
});
let server: ReturnType<ReturnType<typeof createApp>["listen"]>;
let memory: MongoMemoryServer;
let base: string;
let orderCount = 0;
let deskToken = "", readOnlyToken = "", superToken = "";
const realFetch = globalThis.fetch;
const attempts = new Map<string, { id: string; order_id: string; status: string; amount: number; amount_refunded: number; created_at: number; currency: string }>();
const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const sample: Record<string, string | number> = {
  name: "Test Devotee", phone: "9876500001", email: "ajo-fixture@example.invalid", city: "Ghaziabad", state: "Uttar Pradesh",
  date: today, duration: "Seven days", details: "Fixture requirement for a family puja at home.", expertise: "Vedic karmakand",
  experience: 12, languages: "Hindi, Sanskrit", coverage: "Delhi NCR", reference: "AJO-BKG-2026-000001", vendor_ref: "AJO-VND-2026-000001",
};
const values = (form: AjoForm) => Object.fromEntries(definitions[form].fields.map(field => [field.key, field.options[0] ?? sample[field.key]]));
const fields = (form: AjoForm, extra: Record<string, unknown> = {}) => ({
  form, idempotencyKey: randomUUID(), values: values(form), consent: true, whatsappOptIn: false, feeAcknowledged: form === "vendor" || form === "fee", ...extra,
});

async function signIn(username: string, permissionIds?: string[], superAdmin = false) {
  const staffId = new ObjectId(), roleId = new ObjectId(), sid = new ObjectId(), now = new Date(), expiresAt = new Date(now.getTime() + 600_000);
  if (permissionIds) await roles().insertOne({ _id: roleId, name: "Role " + username, slug: "ROLE_" + roleId.toHexString(), status: "ACTIVE", createdAt: now, version: 0, permissionIds } as never);
  await staff().insertOne({
    ...(permissionIds && { roleId }), _id: staffId, first_name: "Ajo", last_name: "Desk", username, email: username + "@example.test",
    mobile: "+919123456702", password: "unused", status: "Active", superAdmin,
    encryptedTotp: packSecret(newTotp(), config.DATA_ENCRYPTION_KEY, staffId.toHexString()), createdAt: now,
  } as never);
  await sessions().insertOne({ _id: sid, staffId, credentialVersion: 0, createdAt: now, digest: randomToken(), expiresAt, idleUntil: expiresAt, freshUntil: expiresAt } as never);
  return jwt.sign({ sid: sid.toHexString() }, Buffer.from(config.ACCESS_TOKEN_KEY, "hex"), { subject: staffId.toHexString(), algorithm: "HS256", issuer: "ngt-staff", audience: "ngt-admin", expiresIn: 600 });
}

before(async () => {
  memory = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  await mongoose.connect(memory.getUri("ngt_ajo_test"));
  await Promise.all([secureIndexes(), formIndexes(), donationIndexes(), ajoPaymentIndexes()]);
  deskToken = await signIn("ajo-desk", ["contact.read", "contact.update"]);
  readOnlyToken = await signIn("ajo-reader", ["contact.read"]);
  superToken = await signIn("ajo-super", undefined, true);
  globalThis.fetch = async (input, options) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.origin !== gatewayOrigin) return realFetch(input, options);
    if (url.pathname === "/v1/orders") {
      const body = JSON.parse(String(options?.body));
      assert.equal(body.amount, ajoFeePaise);
      assert.equal(body.currency, "INR");
      await setTimeout(40);
      return Response.json({ id: "order_ajo" + ++orderCount, amount: body.amount, currency: body.currency });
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
const admin = (path: string, body: unknown, token?: string) =>
  fetch(base + path, { method: "POST", headers: { Origin: adminOrigin, "Content-Type": "application/json", ...(token && { Authorization: "Bearer " + token }) }, body: JSON.stringify(body) });
const audits = () => database().collection("ngt_audit_events");

async function webhook(event: string, entity: Record<string, unknown>, key = "payment") {
  const body = { event, payload: { [key]: { entity } } };
  return post("/payments/webhooks/razorpay", body, { "X-Razorpay-Signature": hmac(config.RAZORPAY_WEBHOOK_SECRET!, JSON.stringify(body)), "X-Razorpay-Event-Id": randomUUID() });
}

test("the eight AcharyaJiOnline.com schemas follow the handoff fields, options, limits, consent and fee acknowledgement", () => {
  assert.deepEqual(Object.keys(definitions), [...ajoForms]);
  for (const form of ajoForms) {
    const input = fields(form);
    const parsed = parseAjoSubmission(input);
    assert.ok(parsed.ok, form);
    assert.equal(parsed.value.mobile, "+919876500001");
    const fails = (change: Record<string, unknown>, top: Record<string, unknown> = {}) => !parseAjoSubmission({ ...input, ...top, values: { ...input.values, ...change } }).ok;
    assert.ok(fails({}, { consent: false }));
    assert.ok(fails({ phone: "12345" }));
    assert.ok(fails({ name: "123" }));
    assert.ok(fails({ email: "visitor@example" }));
    assert.ok(fails({ unexpected: "x" }));
    for (const field of definitions[form].fields) {
      if (field.type === "select") assert.ok(fails({ [field.key]: "Unlisted option" }));
      if (field.type === "text" && !["vendor_ref", "reference"].includes(field.key)) assert.ok(fails({ [field.key]: "x".repeat(121) }), field.key);
      if (field.type === "textarea") assert.ok(fails({ [field.key]: "x".repeat(801) }));
      if (field.type === "date") assert.ok(fails({ [field.key]: "2020-01-01" }));
      if (!field.required) assert.ok(parseAjoSubmission({ ...input, values: { ...input.values, [field.key]: "  " } }).ok, field.key);
    }
    if (form === "vendor" || form === "fee") assert.ok(fails({}, { feeAcknowledged: false }));
  }
  assert.ok(!parseAjoSubmission({ ...fields("vendor"), values: { ...values("vendor"), experience: 101 } }).ok);
  assert.ok(!parseAjoSubmission({ ...fields("fee"), values: { ...values("fee"), vendor_ref: "AJO-BKG-2026-000001" } }).ok);
});

test("every AcharyaJiOnline.com message is an editable catalog entry; team WhatsApp carries no personal data", async () => {
  const items = await (await fetch(base + "/admin/message-templates", { headers: { Origin: adminOrigin, Authorization: "Bearer " + superToken } })).json() as Array<{ key: string; channel: string; servicePath?: string }>;
  const emails = new Set(items.map(item => item.key).filter(key => key.startsWith("copy.ajo.")));
  const whatsapps = new Set(items.map(item => item.key).filter(key => key.startsWith("wa.ajo.")));
  assert.ok(items.filter(item => item.key.startsWith("copy.ajo.")).every(item => item.servicePath === "/activities/missions/acharyaji-online"));
  for (const [code, entry] of Object.entries(copy) as Array<[string, Record<string, string>]>) {
    const slug = code.toLowerCase();
    assert.ok(emails.has(`copy.ajo.${slug}.visitor.email`), code);
    assert.ok(whatsapps.has(`wa.ajo.${slug}.visitor`), code);
    if (entry.staffWhatsApp) {
      assert.ok(whatsapps.has(`wa.ajo.${slug}.staff`));
      assert.doesNotMatch(entry.staffWhatsApp, /\{\{(name|city|service)\}\}/);
    }
    for (const text of Object.values(entry)) assert.doesNotMatch(text, /[\u{1F300}-\u{1FAFF}]/u, "no emoji");
  }
  assert.equal(Object.keys(copy).length, 16);
});

test("public intake: each form once, server references, fee matched to the application, verified payment, milestones and search", async () => {
  const { formTicket } = await (await fetch(base + "/forms/contact/ticket", { headers: { Origin: origin } })).json() as { formTicket: string };
  const guard = { formTicket, website: "" };
  assert.equal((await post("/acharyaji-online/submissions", { guard: { ...guard, formTicket: "invalid" }, fields: fields("booking") })).status, 204);
  await setTimeout(3100);
  const intake = database().collection("ngt_public_intake");
  const references: Partial<Record<AjoForm, { reference: string; vendorToken?: string }>> = {};

  for (const form of ajoForms.filter(item => item !== "fee")) {
    const request = fields(form, { whatsappOptIn: form === "puja" });
    const rejected = await post("/acharyaji-online/submissions", { guard, fields: { ...request, values: { ...request.values, phone: "000", email: "bad@" } } });
    assert.equal(rejected.status, 400);
    assert.deepEqual((await rejected.json() as { fieldErrors: string[] }).fieldErrors.sort(), ["email", "phone"]);
    const first = await post("/acharyaji-online/submissions", { guard, fields: request });
    assert.equal(first.status, 201, form);
    const { data } = await first.json() as { data: { reference: string; vendorToken?: string } };
    assert.match(data.reference, new RegExp("^AJO-" + definitions[form].code + "-\\d{4}-000001$"));
    assert.equal(Boolean(data.vendorToken), form === "vendor");
    references[form] = data;
    const row = await intake.findOne({ reference: data.reference });
    assert.ok(row);
    assert.equal(row.data.enquiryType, ajoTopic);
    assert.equal(row.data.consentVersion, "ajo-v1");
    assert.equal(row.data.whatsappOptIn, form === "puja");
    assert.equal(row.mobile, "+919876500001");
    const replay = await post("/acharyaji-online/submissions", { guard, fields: request });
    assert.equal(replay.status, 200);
    assert.deepEqual(await replay.json(), { data });
    assert.equal((await post("/acharyaji-online/submissions", { guard, fields: { ...request, whatsappOptIn: !request.whatsappOptIn } })).status, 409);
  }
  const vendorRef = references.vendor!.reference;
  const vendorRow = (await intake.findOne({ reference: vendorRef }))!;
  assert.equal(vendorRow.data.providerStatus, "PENDING");

  // Fee: the reference and the registered mobile must match one live application (same answer if the reference is unknown)
  const wrongPhone = await post("/acharyaji-online/submissions", { guard, fields: fields("fee", { values: { ...values("fee"), vendor_ref: vendorRef, phone: "9876500999" } }) });
  assert.equal(wrongPhone.status, 400);
  const unknown = await post("/acharyaji-online/submissions", { guard, fields: fields("fee", { values: { ...values("fee"), vendor_ref: "AJO-VND-2026-999999" } }) });
  assert.equal(unknown.status, 400);
  assert.deepEqual(await unknown.json(), await wrongPhone.json());
  const feeOpened = await post("/acharyaji-online/submissions", { guard, fields: fields("fee", { values: { ...values("fee"), vendor_ref: vendorRef.toLowerCase() } }) });
  assert.equal(feeOpened.status, 201);
  const fee = (await feeOpened.json() as { data: { reference: string; token: string; amountPaise: number; vendorRef: string } }).data;
  assert.equal(fee.amountPaise, 250_000);
  assert.equal(fee.vendorRef, vendorRef);
  // A second fee form for the same application continues the first record
  const again = await post("/acharyaji-online/submissions", { guard, fields: fields("fee", { values: { ...values("fee"), vendor_ref: vendorRef } }) });
  assert.equal(again.status, 200);
  assert.equal((await again.json() as { data: { reference: string } }).data.reference, fee.reference);
  assert.equal(await intake.countDocuments({ "data.form": "fee" }), 1);
  assert.equal((await intake.findOne({ reference: vendorRef }))?.data.feeReference, fee.reference);
  const feeRow = (await intake.findOne({ reference: fee.reference }))!;
  assert.deepEqual(await database().collection("ngt_ajo_fee_links").findOne({ _id: vendorRow._id }, { projection: { _id: 0, feeId: 1 } }), { feeId: feeRow._id });

  const auth = { reference: fee.reference, token: fee.token };
  const status = async () => (await post("/acharyaji-online/fee/status", auth)).json() as Promise<{ status: string; receiptNumber?: string }>;
  assert.equal((await status()).status, "NOT_STARTED");
  assert.equal((await post("/acharyaji-online/fee/status", { ...auth, token: "a".repeat(64) })).status, 403);
  assert.equal((await post("/acharyaji-online/fee/order", { ...auth, amountPaise: 1 })).status, 400);
  assert.equal((await post("/acharyaji-online/fee/receipt", auth)).status, 404);
  const concurrent = await Promise.all([post("/acharyaji-online/fee/order", auth), post("/acharyaji-online/fee/order", auth)]);
  const accepted = await Promise.all(concurrent.filter(reply => reply.ok).map(reply => reply.json() as Promise<{ checkout?: { orderId: string } }>));
  const orderId = accepted.find(reply => reply.checkout)?.checkout?.orderId;
  assert.ok(orderId);
  assert.equal(orderCount, 1);
  const payment = { id: "pay_ajotest", order_id: orderId, status: "failed", amount: ajoFeePaise, amount_refunded: 0, currency: "INR", created_at: Math.floor(Date.now() / 1000) };
  attempts.set(payment.id, payment);
  assert.equal((await status()).status, "FAILED");
  assert.equal((await post("/acharyaji-online/fee/verify", { ...auth, orderId, paymentId: payment.id, signature: "a".repeat(64) })).status, 400);
  const retry = await post("/acharyaji-online/fee/order", auth);
  assert.equal((await retry.json() as { checkout: { orderId: string } }).checkout.orderId, orderId, "a retry reuses the same order");
  payment.status = "captured";
  const verified = await post("/acharyaji-online/fee/verify", { ...auth, orderId, paymentId: payment.id, signature: hmac(config.RAZORPAY_KEY_SECRET!, orderId + "|" + payment.id) });
  assert.equal(verified.status, 200);
  assert.equal((await webhook("payment.captured", payment)).status, 204, "the webhook after verify changes nothing");
  const paid = await status();
  assert.equal(paid.status, "PAID");
  assert.match(paid.receiptNumber ?? "", /^AJO-RCPT-/);
  assert.match(await (await post("/acharyaji-online/fee/receipt", auth)).text(), /Registration Fee Receipt/);
  assert.equal((await intake.findOne({ reference: vendorRef }))?.data.feeStatus, "PAID");
  assert.equal(await audits().countDocuments({ action: "AJO_FEE_PAID" }), 1);
  assert.equal((await post("/acharyaji-online/submissions", { guard, fields: fields("fee", { values: { ...values("fee"), vendor_ref: vendorRef } }) })).status, 409, "already paid");

  // Staff milestones: 401, 403, 400 and the audited success path
  const bookingRow = (await intake.findOne({ reference: references.booking!.reference }))!;
  const milestone = (id: unknown, body: unknown, token?: string) => admin("/admin/acharyaji-online/submissions/" + String(id) + "/milestone", body, token);
  assert.equal((await milestone(bookingRow._id, { version: 0, stage: "MATCHED" })).status, 401);
  assert.equal((await milestone(bookingRow._id, { version: 0, stage: "MATCHED" }, readOnlyToken)).status, 403);
  assert.equal((await milestone(bookingRow._id, { version: 0, stage: "APPROVED" }, deskToken)).status, 400, "provider step on a booking");
  assert.equal((await milestone(bookingRow._id, { version: 0, stage: "CONFIRMED", note: "short" }, deskToken)).status, 400);
  const confirmed = await milestone(bookingRow._id, { version: 0, stage: "CONFIRMED", note: "Pandit confirmed for the date; quotation agreed directly." }, deskToken);
  assert.equal(confirmed.status, 200);
  const confirmedBody = await confirmed.json() as { status: string; version: number; notified: boolean };
  assert.equal(confirmedBody.status, "CLOSED");
  assert.equal(confirmedBody.notified, true);
  assert.equal((await milestone(bookingRow._id, { version: 0, stage: "MATCHED" }, deskToken)).status, 409, "stale version");
  assert.equal(await audits().countDocuments({ action: "AJO_MILESTONE_CONFIRMED", entityId: bookingRow._id.toHexString() }), 1);
  // Approving a provider whose fee is verified activates it
  const approved = await milestone(vendorRow._id, { version: (await intake.findOne({ _id: vendorRow._id }))!.version, stage: "APPROVED", note: "Profile and credentials reviewed." }, deskToken);
  assert.equal(approved.status, 200);
  assert.equal((await intake.findOne({ _id: vendorRow._id }))?.data.providerStatus, "ACTIVE");

  // Staff find the records in the header search; the link opens the AcharyaJiOnline.com inbox
  const found = await admin("/admin/search", { query: references.help!.reference }, deskToken);
  assert.equal(found.status, 200);
  const rows = (await found.json() as { results: Array<{ href: string }> }).results;
  const helpRow = (await intake.findOne({ reference: references.help!.reference }))!;
  assert.ok(rows.some(row => row.href === "/acharyaji-online-submissions?open=" + helpRow._id.toHexString()));
  const list = await fetch(base + "/forms/admin/contact?topic=" + encodeURIComponent(ajoTopic), { headers: { Origin: adminOrigin, Authorization: "Bearer " + deskToken } });
  assert.equal((await list.json() as { total: number }).total, 8);
  const general = await fetch(base + "/forms/admin/contact", { headers: { Origin: adminOrigin, Authorization: "Bearer " + deskToken } });
  assert.equal((await general.json() as { total: number }).total, 0, "kept out of the general contact inbox");
});

test("fee lookups stay off ngt_public_intake (64-index limit) and one application keeps one fee record", async () => {
  const names = (await database().collection("ngt_public_intake").listIndexes().toArray()).map(index => String(index.name));
  assert.deepEqual(names.filter(name => name.startsWith("ajo")), ["ajoRequest_1"]);
  const links = database().collection<{ _id: ObjectId; feeId: ObjectId; orderId?: string; createdAt: Date }>("ngt_ajo_fee_links");
  const vendor = new ObjectId(), first = new ObjectId(), second = new ObjectId();
  assert.equal(String(await ajoClaimFee(vendor, first)), String(first));
  // The first record may still be saving: a second claim waits instead of opening another fee record
  await assert.rejects(ajoClaimFee(vendor, second), { status: 409 });
  // A claim whose record was never saved is handed over after a minute, without the old order
  await links.updateOne({ _id: vendor }, { $set: { createdAt: new Date(Date.now() - 120_000), orderId: "order_stale" } });
  assert.equal(String(await ajoClaimFee(vendor, second)), String(second));
  const moved = await links.findOne({ _id: vendor });
  assert.equal(String(moved?.feeId), String(second));
  assert.equal(moved?.orderId, undefined);
});
