// Someone saved a form with a registration fee and left without paying (src/secure/feeResume.ts). They can fill it in
// again, or prove their email with a code and get the saved details back, change them and pay. Nobody else can see or
// change the details, an email address alone tells nothing, and nobody pays the same fee twice. The same rules are
// checked for every form with a fee: TGMY, Ayush Mitra providers, Arogya Film Festival and ICOA membership.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import { MongoMemoryServer } from "mongodb-memory-server";
import { ayushIndexes } from "../src/secure/ayushOps.ts";
import { hashPassword, newTotp, packSecret } from "../src/secure/crypto.ts";
import { loadConfig } from "../src/secure/env.ts";
import { festivalPaymentIndexes } from "../src/secure/festivalPayments.ts";
import { formIndexes } from "../src/secure/forms.ts";
import { icoaPaymentIndexes } from "../src/secure/icoaPayments.ts";
import { hmac } from "../src/secure/razorpay.ts";
import { counters, database, secureIndexes, sessions, staff } from "../src/secure/store.ts";
import { tgmyIndexes } from "../src/secure/tgmy/ops.ts";
import { TGMY_DEFAULTS, clearTgmySettingsCache, tgmySettingsCollection } from "../src/secure/tgmy/settings.ts";
// @ts-expect-error The legacy Express entry point is JavaScript.
import { createApp } from "../server.js";

type Values = Record<string, unknown>;
type Application = { reference: string; name: string; detail: string; status: string; paymentToken: string; editToken?: string; fields?: Values };
const site = "http://localhost:3002";
const gatewayOrigin = "https://payments.example.invalid";
const raw = () => randomBytes(32).toString("hex");
const config = loadConfig({
  WEBSITE_URL: "https://site.example.test", NODE_ENV: "test", HOST: "127.0.0.1", PORT: "8000", MONGO_URL: "mongodb://localhost/unused",
  ADMIN_ORIGIN: "http://localhost:3003", CORS_ORIGINS: site + ",http://localhost:3003", TRUST_PROXY: "0", COOKIE_NAME: "ngt-test",
  COOKIE_SECURE: "false", COOKIE_SAME_SITE: "strict", ACCESS_TOKEN_KEY: raw(), DATA_ENCRYPTION_KEY: raw(), ICOA_PAYMENTS_ENABLED: "true",
  RAZORPAY_API_ORIGIN: gatewayOrigin, RAZORPAY_KEY_ID: "rzp_fixture", RAZORPAY_KEY_SECRET: raw(), RAZORPAY_WEBHOOK_SECRET: raw(),
});
let memory: MongoMemoryServer;
let server: { close(): void; address(): { port: number } };
let base: string;
let staffToken: string;
let orders = 0;
const payments: { id: string; order_id: string; amount: number; status: string }[] = [];
const realFetch = globalThis.fetch;
const intake = () => database().collection("ngt_public_intake");

before(async () => {
  memory = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  await mongoose.connect(memory.getUri("ngt_fee_resume_test"));
  await Promise.all([secureIndexes(), formIndexes(), tgmyIndexes(), ayushIndexes(), festivalPaymentIndexes(), icoaPaymentIndexes()]);
  const { version: _version, ...defaults } = TGMY_DEFAULTS;
  await tgmySettingsCollection().insertOne({ _id: "tgmy2027", ...defaults, mode: "open", version: 1, updatedAt: new Date(), updatedBy: null });
  clearTgmySettingsCache();
  await database().collection("ngt_site_pages").insertOne({ key: "arogyaFilmFestival", publish: { status: "Published", visibility: "Public" },
    sections: { upcoming: { registrationOpensAt: "2020-01-01T00:00:00+05:30", registrationClosesAt: "2099-01-01T00:00:00+05:30" } } });
  const staffId = new ObjectId(), sid = new ObjectId(), now = new Date(), until = new Date(Date.now() + 600_000);
  await staff().insertOne({ _id: staffId, first_name: "Tara", last_name: "Ops", username: "feeadmin", email: "fee-admin@example.com", mobile: "+919123456799",
    password: await hashPassword("secure horse candle correct"), status: "Active", superAdmin: true,
    encryptedTotp: packSecret(newTotp(), config.DATA_ENCRYPTION_KEY, staffId.toHexString()), createdAt: now } as never);
  await sessions().insertOne({ _id: sid, staffId, credentialVersion: 0, createdAt: now, digest: raw(), expiresAt: until, idleUntil: until, freshUntil: until } as never);
  staffToken = jwt.sign({ sid: sid.toHexString() }, Buffer.from(config.ACCESS_TOKEN_KEY, "hex"), {
    subject: staffId.toHexString(), algorithm: "HS256", issuer: "ngt-staff", audience: "ngt-admin", expiresIn: 600 });
  // Razorpay stand-in
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.origin !== gatewayOrigin) return realFetch(input, init);
    if (url.pathname === "/v1/orders") return Response.json({ id: "order_fee" + ++orders, amount: JSON.parse(String(init?.body)).amount, currency: "INR" });
    const show = (payment: (typeof payments)[number]) => ({ ...payment, currency: "INR", method: "upi", created_at: Math.floor(Date.now() / 1000), amount_refunded: 0 });
    const list = /^\/v1\/orders\/(\w+)\/payments$/.exec(url.pathname);
    if (list) return Response.json({ items: payments.filter(payment => payment.order_id === list[1]).map(show) });
    const payment = payments.find(item => item.id === url.pathname.split("/").at(-1));
    return payment ? Response.json(show(payment)) : new Response("", { status: 404 });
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

const send = async (path: string, body: unknown) => {
  const response = await fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json", Origin: site }, body: JSON.stringify(body) });
  return { status: response.status, headers: response.headers, body: await response.json().catch(() => null) };
};
// The limits have their own test: every other call starts from zero
const post = async (path: string, body: unknown) => { await counters().deleteMany({}); return send(path, body); };
const guardFor = async (kind: string) => ({ formTicket: (await (await fetch(base + "/forms/" + kind + "/ticket", { headers: { Origin: site } })).json()).formTicket as string, website: "" });

/** The visitor's way: ask for a code, enter it, get a proof. The code itself is only in the email, so the test sets a known one. */
async function proofFor(email: string, kind: string, route = "/otp/send-form-otp") {
  const codes = database().collection<{ _id: string; sentAt: Date; codeHash: string }>("ngt_public_otp");
  const _id = hmac(config.ACCESS_TOKEN_KEY, "otp:" + email);
  await codes.updateOne({ _id }, { $set: { sentAt: new Date(Date.now() - 120_000) } });
  const sent = await post(route, { guard: await guardFor(kind), email, formKind: kind });
  assert.deepEqual([sent.status, sent.body], [200, { success: true }]);
  await codes.updateOne({ _id }, { $set: { codeHash: hmac(config.ACCESS_TOKEN_KEY, _id + ":123456") } });
  const verified = await post("/otp/verify-otp", { email, otp: "123456" });
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  return verified.body.proof as string;
}

type Form = {
  title: string; kind: string; path: string; amount: number; fields: Values;
  /** the same form with one harmless change, with a changed name, and with a value the form refuses */
  retyped: Values; renamed: Values; refused: Values; newName: string;
  saved(row: Values & { data: Values }): unknown; retypedValue: unknown;
  submitPath: string;
};
const tgmyEntry = { track: "adult", dob: "1990-04-10", certificate: true, participantName: "Meera Iyer", email: "meera@example.com", mobile: "9812345671", cityState: "Noida, UP", reviewed: true };
const provider = { fullName: "Kavita Rao", mobile: "9812345672", email: "kavita@example.com", area: "Pune", services: "Yoga", qualifications: "RYT 200", whatsappOptIn: false, consent: true };
const filmmaker = { submissionType: "registration", name: "Riya Kapoor", email: "riya@example.com", phone: "9812345673", city: "Lucknow", whatsappOptIn: false, feeTerms: true };
const member = { form: "membership", idempotencyKey: randomUUID(), consent: true, whatsappOptIn: false, values: { name: "Asha Nair", email: "asha@example.com",
  phone: "9812345674", country: "India", city: "Kochi", category: "AYUSH Student", discipline: "Ayurveda", organisation: "Test College" } };
const forms: Form[] = [
  { title: "TGMY entry", kind: "tgmy", path: "/tgmy/registrations", submitPath: "/tgmy/registrations", amount: 250_000, fields: tgmyEntry, newName: "Meera S Iyer",
    retyped: { ...tgmyEntry, cityState: "Delhi" }, renamed: { ...tgmyEntry, participantName: "Meera S Iyer" }, refused: { ...tgmyEntry, dob: "2015-01-01" },
    saved: row => row.data.cityState, retypedValue: "Delhi" },
  { title: "Ayush Mitra provider", kind: "ayushProvider", path: "/ayush-mitra/providers", submitPath: "/ayush-mitra/providers", amount: 210_000, fields: provider, newName: "Kavita S Rao",
    retyped: { ...provider, area: "Mumbai" }, renamed: { ...provider, fullName: "Kavita S Rao" }, refused: { ...provider, mobile: "12345" },
    saved: row => row.data.area, retypedValue: "Mumbai" },
  { title: "Film festival registration", kind: "contact", path: "/arogya-film-festival/registrations", submitPath: "/arogya-film-festival/registrations", amount: 250_000, fields: filmmaker, newName: "Riya S Kapoor",
    retyped: { ...filmmaker, city: "Kanpur" }, renamed: { ...filmmaker, name: "Riya S Kapoor" }, refused: { ...filmmaker, city: "123" },
    saved: row => row.data.city, retypedValue: "Kanpur" },
  { title: "ICOA membership", kind: "contact", path: "/icoa/membership", submitPath: "/icoa/submissions", amount: 200_000, fields: member, newName: "Asha S Nair",
    retyped: { ...member, idempotencyKey: randomUUID(), values: { ...member.values, city: "Thrissur" } }, renamed: { ...member, values: { ...member.values, name: "Asha S Nair" } },
    refused: { ...member, values: { ...member.values, category: "Nobody" } }, saved: row => row.data.city, retypedValue: "Thrissur" },
];
const emailOf = (form: Form) => String(form.fields.email ?? (form.fields.values as Values).email);
/** ICOA names its reference and token differently, and takes both in the body of its payment routes */
const icoa = (form: Form) => form.path === "/icoa/membership";
const submit = async (form: Form, fields: Values) => {
  const reply = await post(form.submitPath, { guard: await guardFor(form.kind), fields });
  const data = reply.body?.data ?? {};
  return { status: reply.status, message: reply.body?.message as string | undefined, continued: data.continued, editToken: data.editToken as string | undefined,
    reference: (data.referenceNumber ?? data.reference) as string, token: (data.paymentToken ?? data.token) as string };
};
const order = (form: Form, reference: string, token: string) => icoa(form) ? post(form.path + "/order", { reference, token })
  : post(form.path + "/" + reference + "/payment/order", { token });
const resume = async (form: Form, email = emailOf(form)) => {
  const reply = await post(form.path + "/resume", { email, proof: await proofFor(email, form.kind) });
  assert.equal(reply.status, 200, JSON.stringify(reply.body));
  return reply.body.data.applications as Application[];
};

for (const form of forms) {
  test(form.title + ": an unpaid application is found again, changed and paid once", async () => {
    const first = await submit(form, form.fields);
    assert.equal(first.status, 201, first.message);
    assert.match(first.editToken ?? "", /^[a-f0-9]{64}$/);
    const opened = await order(form, first.reference, first.token);
    assert.ok(opened.body.checkout.orderId, "the checkout opened and was closed without paying");
    const count = () => intake().countDocuments({ email: emailOf(form) });
    const record = async () => (await intake().findOne({ reference: first.reference })) as unknown as Values & { name: string; version: number; data: Values };

    // Filling in the form again: the same application goes on, with the newly typed values, and no right to change the rest
    const again = await submit(form, form.retyped);
    assert.ok(again.status === 201 || again.status === 200, again.message);
    assert.deepEqual([again.reference, again.token, again.editToken, await count()], [first.reference, first.token, undefined, 1]);
    assert.equal(form.saved(await record()), form.retypedValue);

    // Only a fresh proof of this very email opens the saved details
    const email = emailOf(form);
    assert.equal((await post(form.path + "/resume", { email })).status, 400);
    assert.equal((await post(form.path + "/resume", { email, proof: "a".repeat(43) })).status, 400);
    const otherProof = await proofFor("somebody.else@example.com", form.kind, "/otp/send-email-otp");
    assert.equal((await post(form.path + "/resume", { email, proof: otherProof })).status, 400);
    const proof = await proofFor(email, form.kind);
    const opening = await post(form.path + "/resume", { email: email.toUpperCase(), proof });
    assert.equal(opening.status, 200, JSON.stringify(opening.body));
    assert.equal(opening.headers.get("cache-control"), "no-store");
    assert.equal((await post(form.path + "/resume", { email, proof })).status, 400, "a proof works once");
    const [found, ...more] = opening.body.data.applications as Application[];
    assert.equal(more.length, 0);
    assert.deepEqual([found.reference, found.status, found.paymentToken, found.editToken], [first.reference, "UNPAID", first.token, first.editToken]);
    assert.equal(form.saved({ data: found.fields! }), form.retypedValue);
    assert.equal(found.fields!.mobile ?? found.fields!.phone, "+91" + String(form.fields.mobile ?? form.fields.phone ?? member.values.phone));
    assert.deepEqual(await resume(form, "somebody.else@example.com"), []);

    // Changing the details needs the edit token and passes the form's own rules
    const details = form.path + "/" + first.reference + "/details";
    assert.equal((await post(details, { token: first.token, fields: form.renamed })).status, 403, "the payment link cannot change details");
    assert.equal((await post(details, { token: found.editToken, fields: form.refused })).status, 400);
    assert.equal((await post(details, { token: found.editToken, fields: form.renamed, status: "PAID" })).status, 400);
    const before = await record();
    const changed = await post(details, { token: found.editToken, fields: form.renamed });
    assert.deepEqual([changed.status, changed.body.data], [200, { referenceNumber: first.reference, paymentToken: first.token, status: "UNPAID" }], JSON.stringify(changed.body));
    const now = await record();
    assert.deepEqual([now.name, now.version, await count()], [form.newName, before.version + 1, 1]);
    const audit = await database().collection("ngt_audit_events").find({ action: { $in: ["FEE_APPLICATION_UPDATED", "FEE_APPLICATIONS_RESUMED"] } }).toArray();
    assert.ok(audit.length >= 3);
    assert.doesNotMatch(JSON.stringify(audit), new RegExp([email, form.newName, String(form.retypedValue)].join("|"), "i"), "the audit names fields, never their values");

    // The payment went through but the browser never told us: coming back settles it instead of asking for money again
    payments.push({ id: "pay_" + form.path.replace(/\W/g, ""), order_id: opened.body.checkout.orderId, amount: form.amount, status: "captured" });
    const settled = await order(form, first.reference, first.token);
    assert.deepEqual([settled.status, settled.body.status, settled.body.checkout], [200, "PAID", undefined], JSON.stringify(settled.body));
    const paid = await record();
    const late = await post(details, { token: found.editToken, fields: form.fields });
    assert.deepEqual([late.status, late.body.data.status], [200, "PAID"]);
    assert.deepEqual(await record(), paid, "a paid application does not change");

    // The same person is told they have paid; an older unpaid copy is neither offered nor payable
    const third = await submit(form, { ...form.renamed, ...(icoa(form) && { idempotencyKey: randomUUID() }) });
    assert.equal(third.status, 409);
    const copy = first.reference.slice(0, -4) + "C0PY";
    const { _id, tgmy: _tgmy, ayush: _ayush, icoaRequest: _request, icoaOrderId: _order, icoaGatewayPaymentId: _payment, ...rest } = paid as Values;
    await intake().insertOne({ ...rest, _id: new ObjectId(), reference: copy, createdAt: new Date(Date.now() - 86_400_000),
      data: { ...paid.data, ...(paid.data.paymentStatus ? { paymentStatus: icoa(form) ? "NOT_STARTED" : "PENDING" } : {}) } });
    const token = hmac(config.DATA_ENCRYPTION_KEY, { "/tgmy/registrations": "tgmy-pay:", "/ayush-mitra/providers": "ayush-pay:",
      "/arogya-film-festival/registrations": "festival-pay:", "/icoa/membership": "icoa:membership:" }[form.path] + copy);
    const second = await order(form, copy, token);
    assert.equal(second.status, 409, JSON.stringify(second.body));
    const [only, ...others] = await resume(form);
    assert.deepEqual([only.reference, only.status, only.editToken, only.fields, others.length], [first.reference, "PAID", undefined, undefined, 0]);
  });
}

test("asking for a code says nothing about who is registered, and the routes are rate limited", async () => {
  const known = await post("/otp/send-email-otp", { guard: await guardFor("tgmy"), email: "nobody.registered@example.com", formKind: "tgmy" });
  assert.deepEqual([known.status, known.body], [200, { success: true }]);
  assert.equal((await post("/otp/send-email-otp", { guard: await guardFor("tgmy"), email: "x@example.com", formKind: "tgmyEnquiry" })).status, 400);
  await counters().deleteMany({});
  const body = { email: "meera@example.com", proof: "b".repeat(43) };
  for (let call = 0; call < 20; call++) assert.equal((await send("/tgmy/registrations/resume", body)).status, 400);
  assert.equal((await send("/tgmy/registrations/resume", body)).status, 429);
  await counters().deleteMany({});
  const details = "/tgmy/registrations/NGT-TGM-2027-ABCDEFGH/details";
  for (let call = 0; call < 30; call++) assert.equal((await send(details, { token: "c".repeat(64), fields: {} })).status, 403);
  assert.equal((await send(details, { token: "c".repeat(64), fields: {} })).status, 429);
});

test("the code a form asks for by itself: same answer for everybody, own limits, and a reload within the minute keeps it", async () => {
  const route = "/otp/send-form-otp", codes = database().collection<{ _id: string; codeHash: string; sentAt: Date }>("ngt_public_otp");
  const body = async (email: string, formKind = "tgmy") => ({ guard: await guardFor(formKind), email, formKind });
  const codeOf = (email: string) => codes.findOne({ _id: hmac(config.ACCESS_TOKEN_KEY, "otp:" + email) });
  await intake().insertOne({ kind: "tgmy", form: "register", reference: "NGT-TGM-2027-KN0WNKN0", email: "known.person@example.com", name: "Known Person", version: 0,
    data: { track: "adult", paymentStatus: "PENDING" }, createdAt: new Date(), updatedAt: new Date(), deletedAt: null });
  const replies = [];
  for (const email of ["known.person@example.com", "new.person@example.com"]) replies.push(await post(route, await body(email)));
  assert.deepEqual(replies.map(reply => [reply.status, reply.body]), [[200, { success: true }], [200, { success: true }]], "nobody can learn who has applied");

  // The page was reloaded: the code from the email still works, and no second email goes out
  const first = await codeOf("new.person@example.com");
  assert.deepEqual([(await post(route, await body("new.person@example.com"))).status, await codeOf("new.person@example.com")], [200, first]);
  // Once that code is used, the usual wait applies
  await codes.updateOne({ _id: first!._id }, { $set: { codeHash: hmac(config.ACCESS_TOKEN_KEY, first!._id + ":123456") } });
  assert.equal((await post("/otp/verify-otp", { email: "new.person@example.com", otp: "123456" })).status, 200);
  const waiting = await post(route, await body("new.person@example.com"));
  assert.equal(waiting.status, 429);
  assert.ok(Number(waiting.headers.get("retry-after")) > 0);

  // Only the forms with a fee, only an email address, and only with a real ticket
  for (const [formKind, extra] of [["career", {}], ["support", {}], ["login", {}], ["tgmy", { mobile: "9812345671" }], ["tgmy", { email: "not-an-email" }]] as const) {
    assert.equal((await post(route, { guard: await guardFor("tgmy"), email: "x@example.com", formKind, ...extra })).status, 400);
  }
  assert.equal((await post(route, { ...await body("x@example.com"), guard: { ...await guardFor("tgmy"), website: "filled by a bot" } })).status, 204);
  assert.equal(await codeOf("x@example.com"), null);

  // One visitor: 20 an hour, and the codes that people ask for in the other forms stay available
  await counters().deleteMany({});
  const guard = await guardFor("tgmy");
  const statuses: number[] = [];
  for (let call = 0; call < 21; call++) statuses.push((await send(route, { guard: { ...guard, formTicket: "0" }, email: `visitor${call}@example.com`, formKind: "tgmy" })).status);
  assert.ok(statuses.slice(0, 20).every(status => status !== 429), statuses.join());
  assert.equal(statuses[20], 429);
  assert.equal((await send("/otp/send-email-otp", { guard: await guardFor("support"), email: "helper@example.com", formKind: "support" })).status, 200);
  const today = new Date().toISOString().slice(0, 10);
  const budgets = await database().collection<{ _id: string; count: number }>("ngt_otp_budget").find({ _id: { $in: [today + ":email", today + ":form-email"] } }).toArray();
  assert.equal(budgets.length, 2, "each has its own daily limit");
  // the same address still gets at most three codes in a quarter of an hour, whichever form asks
  await counters().deleteMany({});
  const again = [];
  for (let call = 0; call < 4; call++) again.push((await send(call % 2 ? "/otp/send-email-otp" : route, await body("often@example.com"))).status);
  assert.equal(again[3], 429);
});

test("TGMY: an unpaid entry never counts as registered", async () => {
  const tgmy = forms[0];
  const child = { track: "junior", dob: "2015-03-02", guardianConsent: true, guardianName: "Neha Gupta", participantName: "Aarav Gupta", email: "neha@example.com",
    mobile: "9812345681", cityState: "Agra, UP", reviewed: true };
  const paidEntries = async () => (await (await realFetch(base + "/tgmy/admin/broadcasts", { headers: { Authorization: "Bearer " + staffToken, Origin: "http://localhost:3003" } })).json()).paidEntries as number;
  const before = await paidEntries();
  const first = await submit(tgmy, child);
  assert.equal(first.status, 201, first.message);
  // This was refused as "already registered" although nothing had been paid: now a wrong mobile can simply be typed again
  const corrected = await submit(tgmy, { ...child, mobile: "9812345682" });
  assert.equal(corrected.status, 201, corrected.message);
  assert.notEqual(corrected.reference, first.reference);
  assert.equal(await paidEntries(), before, "unpaid entries are not in the paid count");

  // One email, two children: both are offered, the replaced copy is not
  const sister = await submit(tgmy, { ...child, participantName: "Anaya Gupta", dob: "2017-08-11" });
  const found = await resume(tgmy, "neha@example.com");
  assert.deepEqual(found.map(item => [item.reference, item.name, item.status]), [[sister.reference, "Anaya Gupta", "UNPAID"], [corrected.reference, "Aarav Gupta", "UNPAID"]]);
  assert.match(found[0].detail, /Junior/);
  // moving a child to the other track takes the junior-only details away
  const adult = { ...found[1].fields, track: "adult", dob: "1999-03-02", certificate: true, guardianConsent: undefined, guardianName: undefined, mobile: "9812345682", reviewed: true };
  const moved = await post("/tgmy/registrations/" + corrected.reference + "/details", { token: found[1].editToken, fields: adult });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  const row = await intake().findOne({ reference: corrected.reference });
  assert.deepEqual([row?.data.track, row?.data.guardianName, row?.data.ageOnCutoff], ["adult", undefined, 28]);
  assert.deepEqual(row?.tgmy.history.map((step: { action: string }) => step.action), ["DETAILS_UPDATED"]);
});

test("details that changed meanwhile are not overwritten", async () => {
  const [entry] = await resume(forms[0], "neha@example.com");
  const { _id } = (await intake().findOne({ reference: entry.reference }))!;
  // staff archive the entry
  await intake().updateOne({ _id }, { $set: { deletedAt: new Date() } });
  const reply = await post("/tgmy/registrations/" + entry.reference + "/details", { token: entry.editToken, fields: {} });
  assert.equal(reply.status, 404);
  assert.equal((await resume(forms[0], "neha@example.com")).some(item => item.reference === entry.reference), false);
});
