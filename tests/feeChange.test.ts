// Staff change the ICOA membership fee and the AcharyaJi registration fee (Admin → Form Settings). The new fee is shown,
// charged and written in the emails; a checkout opened before the change still settles at its own amount; and a WhatsApp
// message whose approved text names the usual fee waits until a Superadmin has approved a text that uses {{amount}}.
import { after, before, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { setTimeout } from "node:timers/promises";
import jwt from "jsonwebtoken";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import nodemailer from "nodemailer";
// @ts-expect-error The legacy Express entry point is JavaScript.
import { createApp } from "../server.js";
import ajoForms from "../src/secure/ajoForms.json" with { type: "json" };
import { ajoPaymentIndexes } from "../src/secure/ajoPayments.ts";
import { newTotp, packSecret, randomToken } from "../src/secure/crypto.ts";
import { donationIndexes } from "../src/secure/donations.ts";
import { loadConfig } from "../src/secure/env.ts";
import { formIndexes } from "../src/secure/forms.ts";
import { icoaPaymentIndexes } from "../src/secure/icoaPayments.ts";
import icoaCopy from "../src/secure/icoaMessageCopy.json" with { type: "json" };
import { sendManaged } from "../src/secure/messageTemplates/delivery.ts";
import { clearMessageTemplateCache, messageTemplatesCollection } from "../src/secure/messageTemplates/store.ts";
import { hmac } from "../src/secure/razorpay.ts";
import { counters, database, secureIndexes, sessions, staff } from "../src/secure/store.ts";

type Values = Record<string, unknown>;
type FormView = { mode: string; opensAt: string; closesAt: string; version: number; feeRupees: number; pausedMessages: string[] };
const site = "http://localhost:3002", adminSite = "http://localhost:3003", gatewayOrigin = "https://fee-gateway.example.invalid";
const raw = () => randomBytes(32).toString("hex");
const config = loadConfig({
  WEBSITE_URL: "https://site.example.test", NODE_ENV: "test", HOST: "127.0.0.1", PORT: "8000", MONGO_URL: "mongodb://localhost/unused",
  ADMIN_ORIGIN: adminSite, CORS_ORIGINS: site + "," + adminSite, COOKIE_NAME: "ngt-fee-test", COOKIE_SECURE: "false", COOKIE_SAME_SITE: "strict",
  ACCESS_TOKEN_KEY: raw(), DATA_ENCRYPTION_KEY: raw(), ICOA_PAYMENTS_ENABLED: "true", AJO_PAYMENTS_ENABLED: "true",
  RAZORPAY_API_ORIGIN: gatewayOrigin, RAZORPAY_KEY_ID: "rzp_fixture", RAZORPAY_KEY_SECRET: raw(), RAZORPAY_WEBHOOK_SECRET: raw(),
  SMTP_HOST: "smtp.example.test", SMTP_FROM: "forms@example.test", FORM_NOTIFY_EMAIL: "team@example.test",
  OPUS_API_KEY: raw(), PUBLIC_OTP_WHATSAPP_URL: "https://whatsapp.example.invalid/send",
});
let memory: MongoMemoryServer;
let server: ReturnType<ReturnType<typeof createApp>["listen"]>;
let base = "", token = "", phoneCount = 0;
const orders: { id: string; amount: number }[] = [];
const payments = new Map<string, { id: string; order_id: string; status: string; amount: number; amount_refunded: number; currency: string; created_at: number }>();
const mails: { to: string; subject: string; text: string }[] = [], whatsapps: { to: string; text: string }[] = [], campaigns: Values[] = [];
const realFetch = globalThis.fetch;
const intake = () => database().collection("ngt_public_intake");
const audits = (action: string) => database().collection("ngt_audit_events").countDocuments({ action });

before(async () => {
  memory = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  await mongoose.connect(memory.getUri("ngt_fee_change_test"));
  await Promise.all([secureIndexes(), formIndexes(), donationIndexes(), icoaPaymentIndexes(), ajoPaymentIndexes()]);
  const transport = nodemailer.createTransport({ streamTransport: true });
  mock.method(transport, "sendMail", async ({ to, subject, text }: { to: string; subject: string; text: string }) => { mails.push({ to: String(to), subject, text }); });
  mock.method(nodemailer, "createTransport", () => transport);
  const staffId = new ObjectId(), sid = new ObjectId(), now = new Date(), until = new Date(Date.now() + 600_000);
  await staff().insertOne({ _id: staffId, first_name: "Fee", last_name: "Admin", username: "fee-admin", email: "fee-admin@example.test", mobile: "+919123456790", password: "unused",
    status: "Active", superAdmin: true, encryptedTotp: packSecret(newTotp(), config.DATA_ENCRYPTION_KEY, staffId.toHexString()), createdAt: now } as never);
  await sessions().insertOne({ _id: sid, staffId, credentialVersion: 0, createdAt: now, digest: randomToken(), expiresAt: until, idleUntil: until, freshUntil: until } as never);
  token = jwt.sign({ sid: sid.toHexString() }, Buffer.from(config.ACCESS_TOKEN_KEY, "hex"), { subject: staffId.toHexString(), algorithm: "HS256", issuer: "ngt-staff", audience: "ngt-admin", expiresIn: 600 });
  globalThis.fetch = async (input, options) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.hostname === "whatsapp.example.invalid") {
      whatsapps.push({ to: url.searchParams.get("mobile") ?? "", text: url.searchParams.get("msg") ?? "" });
      return Response.json({ status: "success" });
    }
    if (url.hostname === "media360.example.invalid") {
      if (options?.method !== "POST") return Response.json({ items: [{ id: "t1", name: "icoa_fee_fixture", status: "APPROVED" }] });
      campaigns.push(JSON.parse(String(options.body)).parameters);
      return Response.json({ id: "sent" });
    }
    if (url.origin !== gatewayOrigin) return realFetch(input, options);
    if (url.pathname === "/v1/orders") {
      const { amount, currency } = JSON.parse(String(options?.body)), id = "order_fee" + (orders.length + 1);
      orders.push({ id, amount });
      return Response.json({ id, amount, currency });
    }
    const list = /^\/v1\/orders\/(\w+)\/payments$/.exec(url.pathname);
    if (list) return Response.json({ items: [...payments.values()].filter(payment => payment.order_id === list[1]) });
    const payment = payments.get(url.pathname.split("/").at(-1)!);
    return payment ? Response.json(payment) : new Response(null, { status: 404 });
  };
  server = await new Promise(resolve => { const running = createApp(config).listen(0, "127.0.0.1", () => resolve(running)); });
  base = "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/api/v1";
});
after(async () => {
  globalThis.fetch = realFetch;
  mock.restoreAll();
  server?.close();
  await mongoose.disconnect();
  await memory?.stop();
});
beforeEach(async () => { await counters().deleteMany({}); });

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(base + path, { method: "POST", headers: { Origin: site, "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
async function ok<T = Values>(response: Response | Promise<Response>, status = 200): Promise<T> {
  const reply = await response, body = await reply.text();
  assert.equal(reply.status, status, body);
  return (body ? JSON.parse(body) : null) as T;
}
const admin = (method: string, path: string, body?: unknown) => fetch(base + path, { method, headers: { Authorization: "Bearer " + token, Origin: adminSite, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const formOf = async (group: string) => (await ok<{ forms: FormView[] }>(admin("GET", "/form-settings/admin/" + group))).forms[0];
async function setFee(group: string, key: string, feeRupees: number) {
  const { mode, opensAt, closesAt, version } = await formOf(group);
  const { forms } = await ok<{ forms: FormView[] }>(admin("PUT", "/form-settings/admin/" + group + "/" + key, { mode, opensAt, closesAt, version, feeRupees }));
  assert.equal(forms[0].feeRupees, feeRupees);
  return forms[0].pausedMessages;
}
/** A form ticket that is already older than the three seconds a person needs */
function guard() {
  const timestamp = Date.now() - 3100, nonce = randomToken();
  return { website: "", formTicket: timestamp + "." + nonce + "." + hmac(config.ACCESS_TOKEN_KEY, "form:contact:" + site + ":" + timestamp + ":" + nonce) };
}
const captured = (id: string, order: string, amount: number) => {
  payments.set(id, { id, order_id: order, status: "captured", amount, amount_refunded: 0, currency: "INR", created_at: Math.floor(Date.now() / 1000) });
  return payments.get(id)!;
};
function webhook(event: string, entity: unknown, key = "payment") {
  const body = { event, payload: { [key]: { entity } } };
  return post("/payments/webhooks/razorpay", body, { "X-Razorpay-Signature": hmac(config.RAZORPAY_WEBHOOK_SECRET!, JSON.stringify(body)), "X-Razorpay-Event-Id": randomUUID() });
}
const signature = (order: string, payment: string) => hmac(config.RAZORPAY_KEY_SECRET!, order + "|" + payment);
async function mailTo(address: string, subject: RegExp) {
  for (let tries = 0; tries < 100; tries++) {
    const found = mails.find(mail => mail.to === address && subject.test(mail.subject));
    // the WhatsApp of the same message leaves at the same moment
    if (found) { await setTimeout(150); return found.text; }
    await setTimeout(50);
  }
  throw new Error("no mail " + subject + " to " + address);
}
const chat = (phone: string) => whatsapps.filter(message => message.to.endsWith(phone)).map(message => message.text);
const newPhone = () => "98765" + String(10_000 + ++phoneCount);

test("ICOA: a new fee is shown, charged and written in the emails; an open checkout keeps its own amount", async () => {
  async function apply(name: string) {
    const email = name.split(" ")[0].toLowerCase() + "@example.com", phone = newPhone();
    const { data } = await ok<{ data: { reference: string; token: string; amountPaise: number } }>(post("/icoa/submissions", { guard: guard(), fields: { form: "membership", idempotencyKey: randomUUID(), consent: true, whatsappOptIn: true,
      values: { name, email, phone, country: "India", city: "Kochi", category: "AYUSH Student", discipline: "Ayurveda", organisation: "Test College" } } }), 201);
    const auth = { reference: data.reference, token: data.token };
    return { email, phone, auth, amountPaise: data.amountPaise,
      status: () => ok(post("/icoa/membership/status", auth)), order: () => ok<{ amountPaise: number; checkout: { orderId: string } }>(post("/icoa/membership/order", auth)),
      receipt: async () => (await post("/icoa/membership/receipt", auth)).text(), row: async () => (await intake().findOne({ reference: data.reference }))! };
  }
  // until staff change something it is ₹2,000 and every message goes out
  const start = await formOf("icoa");
  assert.deepEqual([start.feeRupees, start.version, start.pausedMessages], [2000, 0, []]);
  const first = await apply("Meera Iyer");
  assert.equal(first.amountPaise, 200_000);
  assert.match(await mailTo(first.email, /application received/), /fee: ₹2,000\./);
  assert.match(chat(first.phone)[0], /fee: ₹2,000\./);
  const usual = (await first.order()).checkout.orderId;
  assert.deepEqual(orders.at(-1), { id: usual, amount: 200_000 });
  // an application from before the fee could change has no amount saved with its order
  await intake().updateOne({ reference: first.auth.reference }, { $unset: { icoaAmountPaise: "" } });

  assert.deepEqual(await setFee("icoa", "icoaMembership", 3000), ["ICOA-MEM (applicant)", "ICOA-PAY-SUCCESS (applicant)", "ICOA-PAY-SUCCESS (team)", "ICOA-PAY-FAILED (applicant)", "ICOA-PAY-PENDING (applicant)"]);
  assert.equal((await ok(fetch(base + "/icoa/membership/fee", { headers: { Origin: site } }))).amountPaise, 300_000);
  assert.deepEqual([(await first.status()).amountPaise, (await first.status()).status], [300_000, "NOT_STARTED"]);
  const changed = await first.order();
  assert.deepEqual([changed.amountPaise, orders.at(-1)], [300_000, { id: changed.checkout.orderId, amount: 300_000 }]);
  assert.notEqual(changed.checkout.orderId, usual);
  assert.equal((await first.order()).checkout.orderId, changed.checkout.orderId, "the same fee keeps its order");

  // the window from before the change was still open and is paid now: ₹2,000 settles that order, and nothing else does
  captured("pay_feewrong", changed.checkout.orderId, 200_000);
  assert.equal((await post("/icoa/membership/verify", { ...first.auth, orderId: changed.checkout.orderId, paymentId: "pay_feewrong", signature: signature(changed.checkout.orderId, "pay_feewrong") })).status, 400);
  payments.delete("pay_feewrong");
  const elsewhere = "order_other1";
  assert.equal((await post("/icoa/membership/verify", { ...first.auth, orderId: elsewhere, paymentId: "pay_feeusual", signature: signature(elsewhere, "pay_feeusual") })).status, 400, "an order of nobody");
  assert.equal((await first.row()).data.paymentStatus, "PENDING");
  captured("pay_feeusual", usual, 200_000);
  const paid = await ok(post("/icoa/membership/verify", { ...first.auth, orderId: usual, paymentId: "pay_feeusual", signature: signature(usual, "pay_feeusual") }));
  assert.deepEqual([paid.status, paid.amountPaise], ["PAID", 200_000]);
  assert.match(await first.receipt(), /₹2,000/);
  assert.equal((await first.row()).data.feeAmount, "₹2,000");
  assert.match(await mailTo(first.email, /membership confirmed/), /payment of ₹2,000 has been verified/);
  assert.match(chat(first.phone).at(-1)!, /payment of ₹2,000 has been verified/);

  // the second window is paid as well: staff are told once, however often the event comes
  const second = captured("pay_feesecond", changed.checkout.orderId, 300_000);
  for (const event of ["payment.captured", "order.paid", "payment.captured"]) await ok(webhook(event, second), 204);
  await ok(webhook("payment.captured", payments.get("pay_feeusual")), 204);
  assert.equal(await audits("ICOA_SECOND_PAYMENT"), 1);
  assert.equal(await database().collection("ngt_admin_notifications").countDocuments({ title: /paid twice/ }), 1);
  assert.deepEqual([(await first.status()).status, (await first.status()).amountPaise, await audits("ICOA_MEMBERSHIP_ACTIVATED")], ["PAID", 200_000, 1]);

  // a new applicant: the emails name the new fee, a WhatsApp text that names the usual one stays unsent
  const next = await apply("Tara Sen");
  assert.equal(next.amountPaise, 300_000);
  const received = await mailTo(next.email, /application received/);
  assert.match(received, /fee: ₹3,000\./);
  assert.doesNotMatch(received, /₹2,000/);
  const order = (await next.order()).checkout.orderId;
  await ok(webhook("payment.captured", captured("pay_feenext", order, 300_000)), 204);
  assert.match(await next.receipt(), /₹3,000/);
  assert.match(await mailTo(next.email, /membership confirmed/), /payment of ₹3,000 has been verified/);
  assert.deepEqual(chat(next.phone), []);
  payments.get("pay_feenext")!.amount_refunded = 200_000;
  await ok(webhook("refund.processed", { id: "rfnd_fee1", payment_id: "pay_feenext", amount: 200_000 }, "refund"), 204);
  assert.equal((await next.status()).status, "PAID", "a part refund");
  payments.get("pay_feenext")!.amount_refunded = 300_000;
  await ok(webhook("refund.processed", { id: "rfnd_fee2", payment_id: "pay_feenext", amount: 100_000 }, "refund"), 204);
  assert.equal((await next.status()).status, "REFUNDED");

  // staff put {{amount}} in the text; it goes out only after the Superadmin's approval
  const template = "/admin/message-templates/wa.icoa.icoa-mem.visitor", text = icoaCopy["ICOA-MEM"].visitorWhatsApp.replaceAll("₹2,000", "{{amount}}");
  await ok(admin("PUT", template, { body: text, opusBody: text }));
  assert.equal((await formOf("icoa")).pausedMessages.length, 5);
  await ok(admin("POST", template + "/approve", { previewReviewed: true, variablesValidated: true, triggerConfirmed: true, providerStatusChecked: true }));
  assert.equal((await formOf("icoa")).pausedMessages.length, 4);
  const third = await apply("Dev Malhotra");
  await mailTo(third.email, /application received/);
  assert.equal(chat(third.phone).length, 1);
  assert.match(chat(third.phone)[0], /fee: ₹3,000\.[^]*Complete the ₹3,000 one-time/);

  // back to the usual fee: nothing waits, and the edited text names it too
  assert.deepEqual(await setFee("icoa", "icoaMembership", 2000), []);
  const last = await apply("Asha Nair");
  await mailTo(last.email, /application received/);
  assert.match(chat(last.phone)[0], /fee: ₹2,000\./);
});

test("AcharyaJi: a new fee is shown, acknowledged, charged and written in the emails; an open checkout keeps its own amount", async () => {
  const answers = (form: "vendor" | "fee", known: Record<string, string | number>) => Object.fromEntries((ajoForms[form].fields as { key: string; options: string[] }[]).map(field => [field.key, known[field.key] ?? field.options[0] ?? "Delhi NCR"]));
  const send = <T>(form: "vendor" | "fee", values: Values) => ok<{ data: T }>(post("/acharyaji-online/submissions", { guard: guard(), fields: { form, idempotencyKey: randomUUID(), consent: true, whatsappOptIn: true, feeAcknowledged: true, values } }), 201);
  async function apply(name: string) {
    const email = name.split(" ")[0].toLowerCase() + "@example.com", phone = newPhone(), known = { name, phone, email, experience: 12, languages: "Hindi" };
    const vendor = (await send<{ reference: string }>("vendor", answers("vendor", known))).data.reference;
    const fee = (await send<{ reference: string; token: string; amountPaise: number }>("fee", answers("fee", { ...known, vendor_ref: vendor }))).data;
    const auth = { reference: fee.reference, token: fee.token }, row = async (reference: string) => (await intake().findOne({ reference }))!;
    return { email, phone, auth, amountPaise: fee.amountPaise, vendor: () => row(vendor), row: () => row(fee.reference),
      status: () => ok(post("/acharyaji-online/fee/status", auth)), order: () => ok<{ amountPaise: number; checkout: { orderId: string } }>(post("/acharyaji-online/fee/order", auth)),
      receipt: async () => (await post("/acharyaji-online/fee/receipt", auth)).text() };
  }
  const start = await formOf("acharyaji-online");
  assert.deepEqual([start.feeRupees, start.version, start.pausedMessages], [2500, 0, []]);
  const first = await apply("Ravi Shastri");
  assert.equal(first.amountPaise, 250_000);
  const usual = (await first.order()).checkout.orderId;
  assert.deepEqual(orders.at(-1), { id: usual, amount: 250_000 });

  assert.deepEqual(await setFee("acharyaji-online", "ajoProvider", 3500), ["AJO-VND (applicant)", "AJO-FEE (applicant)", "AJO-VND-03 (applicant)", "AJO-FEE-03 (applicant)"]);
  assert.equal((await ok(fetch(base + "/acharyaji-online/fee", { headers: { Origin: site } }))).amountPaise, 350_000);
  const changed = await first.order();
  assert.deepEqual([changed.amountPaise, orders.at(-1)], [350_000, { id: changed.checkout.orderId, amount: 350_000 }]);

  // the window from before the change is paid: the webhook finds the record by that earlier order
  const old = captured("pay_ajousual", usual, 250_000);
  await ok(webhook("payment.captured", old), 204);
  await ok(webhook("order.paid", old), 204);
  assert.deepEqual([(await first.status()).status, (await first.status()).amountPaise, await audits("AJO_FEE_PAID")], ["PAID", 250_000, 1]);
  assert.equal((await first.vendor()).data.feeStatus, "PAID");
  assert.match(await first.receipt(), /₹2,500/);
  assert.match(await mailTo(first.email, /AJO-RCPT|[Rr]eceipt|verified/), /₹2,500/);
  const second = captured("pay_ajosecond", changed.checkout.orderId, 350_000);
  for (let times = 0; times < 2; times++) await ok(webhook("payment.captured", second), 204);
  assert.equal(await audits("AJO_SECOND_PAYMENT"), 1);
  old.amount_refunded = 250_000;
  await ok(webhook("refund.processed", { id: "rfnd_ajo1", payment_id: old.id, amount: 250_000 }, "refund"), 204);
  assert.equal((await first.status()).status, "REFUNDED");

  const next = await apply("Kiran Dev");
  assert.equal(next.amountPaise, 350_000);
  assert.match((await next.vendor()).data.feeAcknowledgementWording, /registration fee is ₹3,500, separate/);
  const { checkout } = await next.order();
  await ok(webhook("payment.captured", captured("pay_ajonext", checkout.orderId, 350_000)), 204);
  assert.match(await next.receipt(), /₹3,500/);
  assert.equal((await next.row()).data.feeAmount, "₹3,500");
  await mailTo(next.email, /AJO-RCPT|[Rr]eceipt|verified/);
  const texts = mails.filter(mail => mail.to === next.email).map(mail => mail.text).join("\n");
  assert.match(texts, /₹3,500/);
  assert.doesNotMatch(texts, /₹2,500/);
  assert.deepEqual(chat(next.phone), []);
  // the usual fee again: the messages go out as they were approved
  assert.deepEqual(await setFee("acharyaji-online", "ajoProvider", 2500), []);
  const last = await apply("Neha Joshi");
  await mailTo(last.email, /AJO-FEE/);
  assert.match(chat(last.phone).join("\n"), /₹2,500/);
});

test("wording that staff saved with the usual fee typed in never names a wrong amount", async () => {
  // an email needs no approval: the amount in it is replaced
  const key = "copy.icoa.icoa-mem.visitor.email";
  await ok(admin("PUT", "/admin/message-templates/" + key, { values: { intro: "The one-time fee is ₹2,000 today." } }));
  await setFee("icoa", "icoaMembership", 1500);
  const values = { name: "Farah Khan", email: "farah@example.com", phone: newPhone(), country: "India", city: "Kochi", category: "AYUSH Student", discipline: "Ayurveda", organisation: "Test College" };
  await ok(post("/icoa/submissions", { guard: guard(), fields: { form: "membership", idempotencyKey: randomUUID(), consent: true, whatsappOptIn: false, values } }), 201);
  assert.match(await mailTo("farah@example.com", /application received/), /The one-time fee is ₹1,500 today\./);

  // a WhatsApp text whose built-in wording names no fee, but the saved one does
  const chatKey = "wa.icoa.icoa-pay-failed.staff", send = (text: string, writtenFee?: string, settings = config) => {
    clearMessageTemplateCache();
    return sendManaged(settings, "9876500000", text, "fee-test", chatKey, { amount: "₹1,500" }, undefined, { optedIn: true, writtenFee });
  };
  assert.equal(await send("A message without an amount", "₹2,000"), true);
  assert.equal(await send("Fee ₹2,000", "₹2,000"), false);
  assert.equal(await send("Fee ₹2,000"), true, "the usual fee is charged");
  await messageTemplatesCollection().insertOne({ _id: chatKey, channel: "whatsapp", enabled: true, approvalStatus: "approved", opusBody: "Fee ₹2,000 failed", deletedAt: null } as never);
  assert.equal(await send("A message without an amount", "₹2,000"), false);
  assert.ok((await formOf("icoa")).pausedMessages.includes("ICOA-PAY-FAILED (team)"));

  // a provider template has a fixed text: it needs the amount as one of its values
  const provider = { ...config, MEDIA360_API_KEY: "test", MEDIA360_API_BASE_URL: "https://media360.example.invalid" };
  const campaign = (params: string[]) => messageTemplatesCollection().updateOne({ _id: chatKey }, { $set: { campaignName: "icoa_fee_fixture", params, opusBody: "Fee {{amount}} failed" } });
  await campaign(["Fixture"]);
  assert.equal(await send("Fee ₹2,000", "₹2,000", provider), false);
  assert.equal(campaigns.length, 0);
  await campaign(["{{amount}}"]);
  assert.equal(await send("Fee ₹2,000", "₹2,000", provider), true);
  assert.deepEqual(campaigns, [{ "1": "₹1,500" }]);
});
