// Admin → Form Settings (src/secure/formSettings.ts, formSettingsAdmin.ts): staff choose when the festival, Ayush Mitra,
// ICOA and AcharyaJi registration forms open and close, and the fee where it may change. The server enforces it on every
// submission and again before a payment. Until something is saved, every form works as it did before.
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import { MongoMemoryServer } from "mongodb-memory-server";
import { hashPassword, newTotp, packSecret } from "../src/secure/crypto.ts";
import { loadConfig } from "../src/secure/env.ts";
import { clearFormSettingsCache, formSettingsCollection, windowState } from "../src/secure/formSettings.ts";
import { counters, database, roles, secureIndexes, sessions, staff } from "../src/secure/store.ts";
// @ts-expect-error The legacy Express entry point is JavaScript.
import { createApp } from "../server.js";

type Values = Record<string, unknown>;
type FormView = { key: string; mode: string; opensAt: string; closesAt: string; version: number; state: string; feeRupees?: number; feeFixed?: boolean; closedBy: string };
const site = "http://localhost:3002", gatewayOrigin = "https://payments.example.invalid";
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
const tokens = { manager: "", reader: "", stale: "" };
const orders: number[] = [];
const realFetch = globalThis.fetch;

async function signIn(username: string, extra: Values, fresh = true) {
  const _id = new ObjectId(), sid = new ObjectId(), now = new Date(), until = new Date(Date.now() + 600_000);
  await staff().insertOne({ _id, first_name: username, last_name: "Test", username, email: username + "@example.com", mobile: "+9191234567" + String(10 + orders.length + username.length),
    password: await hashPassword("secure horse candle correct"), status: "Active", encryptedTotp: packSecret(newTotp(), config.DATA_ENCRYPTION_KEY, _id.toHexString()), createdAt: now, ...extra } as never);
  await sessions().insertOne({ _id: sid, staffId: _id, credentialVersion: 0, createdAt: now, digest: raw(), expiresAt: until, idleUntil: until, freshUntil: fresh ? until : new Date(0) } as never);
  return jwt.sign({ sid: sid.toHexString() }, Buffer.from(config.ACCESS_TOKEN_KEY, "hex"), { subject: _id.toHexString(), algorithm: "HS256", issuer: "ngt-staff", audience: "ngt-admin", expiresIn: 600 });
}

before(async () => {
  memory = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  await mongoose.connect(memory.getUri("ngt_form_settings_test"));
  await secureIndexes();
  const reader = new ObjectId(), manager = new ObjectId(), read = ["contact.read", "ayushProvider.read"], now = new Date();
  await roles().insertMany([
    { _id: reader, name: "Reader", slug: "reader", status: "ACTIVE", permissionIds: read, createdAt: now, deletedAt: null },
    { _id: manager, name: "Manager", slug: "manager", status: "ACTIVE", permissionIds: [...read, "contact.manage", "ayushProvider.manage", "content.read", "content.update"], createdAt: now, deletedAt: null },
  ]);
  tokens.manager = await signIn("manager", { roleId: manager });
  tokens.stale = await signIn("stalecode", { roleId: manager }, false);
  tokens.reader = await signIn("readeronly", { roleId: reader });
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.origin !== gatewayOrigin) return realFetch(input, init);
    if (url.pathname !== "/v1/orders") return Response.json({ items: [] });
    const { amount } = JSON.parse(String(init?.body));
    return Response.json({ id: "order_set" + orders.push(amount), amount, currency: "INR" });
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
beforeEach(async () => { await counters().deleteMany({}); });

const read = async (response: Response) => ({ status: response.status, body: await response.json().catch(() => null) });
const get = async (path: string) => read(await fetch(base + path, { headers: { Origin: site } }));
const post = async (path: string, body: unknown) => read(await fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json", Origin: site }, body: JSON.stringify(body) }));
const admin = async (method: string, path: string, body?: unknown, token = tokens.manager) => read(await fetch(base + path, { method,
  headers: { ...(token && { Authorization: "Bearer " + token }), Origin: "http://localhost:3003", "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }));
const settings = "/form-settings/admin/";
async function formOf(group: string, key: string): Promise<FormView> {
  const { status, body } = await admin("GET", settings + group);
  assert.equal(status, 200, JSON.stringify(body));
  return body.forms.find((form: FormView) => form.key === key);
}
async function save(group: string, key: string, change: Values) {
  const { mode, opensAt, closesAt, version } = await formOf(group, key);
  const saved = await admin("PUT", settings + group + "/" + key, { mode, opensAt, closesAt, version, ...change });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  return saved.body.forms.find((form: FormView) => form.key === key) as FormView;
}
/** A minute-precise India time some hours from now, as the admin's date field gives it */
const india = (hours: number) => new Date(Date.now() + 330 * 60_000 + hours * 3_600_000).toISOString().slice(0, 16);
const past = india(-48), future = india(48);
async function guard(kind: string) {
  const { body } = await get("/forms/" + kind + "/ticket");
  return { formTicket: body.formTicket as string, website: "" };
}
// A form ticket is accepted three seconds after it was issued; one per kind serves the whole file
const guards = new Map<string, Awaited<ReturnType<typeof guard>>>();
async function submit(path: string, kind: string, fields: unknown) {
  if (!guards.has(kind)) { guards.set(kind, await guard(kind)); await new Promise(resolve => setTimeout(resolve, 3050)); }
  return post(path, { guard: guards.get(kind), fields });
}

const provider = (person: string) => ({ fullName: person, mobile: "9812345672", email: person.split(" ")[0].toLowerCase() + "@example.com", area: "Pune", services: "Yoga", qualifications: "RYT 200", whatsappOptIn: false, consent: true });
const filmmaker = (person: string) => ({ submissionType: "registration", name: person, email: person.split(" ")[0].toLowerCase() + "@example.com", phone: "9812345673", city: "Lucknow", whatsappOptIn: false, feeTerms: true });
const member = (person: string) => ({ form: "membership", idempotencyKey: randomUUID(), consent: true, whatsappOptIn: false, values: { name: person, email: person.split(" ")[0].toLowerCase() + "@example.com",
  phone: "9812345674", country: "India", city: "Kochi", category: "AYUSH Student", discipline: "Ayurveda", organisation: "Test College" } });

test("a window opens and closes at its exact minute, one side may be empty, and a fixed state ignores the dates", () => {
  const opens = "2027-01-01T00:00:00+05:30", closes = "2027-06-01T23:59:00+05:30", at = (iso: string) => Date.parse(iso);
  assert.equal(windowState("auto", opens, closes, at(opens) - 1), "pre");
  assert.equal(windowState("auto", opens, closes, at(opens)), "open");
  assert.equal(windowState("auto", opens, closes, at(closes) - 1), "open");
  assert.equal(windowState("auto", opens, closes, at(closes)), "closed");
  assert.equal(windowState("auto", "", "", 0), "open");
  assert.equal(windowState("auto", "", closes, 0), "open");
  assert.equal(windowState("auto", opens, "", at("2030-01-01T00:00:00Z")), "open");
  for (const mode of ["pre", "open", "closed"] as const) assert.equal(windowState(mode, opens, closes, at(opens) - 1), mode);
});

test("only staff with the permission and a fresh code can change a form, and every change is recorded once", async () => {
  const path = settings + "ayush-mitra", change = { mode: "closed", opensAt: "", closesAt: "", feeRupees: 2100, version: 0 };
  assert.equal((await admin("GET", path, undefined, "")).status, 401);
  assert.equal((await admin("PUT", path + "/ayushProvider", change, "")).status, 401);
  assert.equal((await admin("GET", path, undefined, tokens.reader)).status, 200);
  assert.equal((await admin("PUT", path + "/ayushProvider", change, tokens.reader)).status, 403);
  assert.equal((await admin("PUT", path + "/ayushProvider", change, tokens.stale)).status, 403);
  assert.equal((await admin("GET", settings + "nothing")).status, 404);
  assert.equal(await formSettingsCollection().countDocuments(), 0);

  for (const bad of [{ mode: "later" }, { opensAt: "2027-01-01" }, { opensAt: "2027-02-01T10:00", closesAt: "2027-02-01T10:00" }, { opensAt: "2027-02-01T10:00", closesAt: "2027-01-01T10:00" },
    { feeRupees: 0 }, { feeRupees: 10.5 }, { feeRupees: 100_001 }, { version: -1 }, { state: "open" }]) {
    assert.equal((await admin("PUT", path + "/ayushProvider", { ...change, ...bad })).status, 400, JSON.stringify(bad));
  }
  assert.equal((await admin("PUT", path + "/filmRegistration", change)).status, 400, "a form of another page");
  assert.equal((await admin("PUT", settings + "icoa/icoaMembership", { ...change, feeRupees: 1 })).status, 400, "a fixed fee");
  assert.equal((await admin("PUT", settings + "film-festival/filmAttendee", { ...change, feeRupees: 1 })).status, 400, "a form without a fee");
  assert.equal(await formSettingsCollection().countDocuments(), 0);

  const saved = await save("ayush-mitra", "ayushProvider", { mode: "auto", opensAt: past, closesAt: future, feeRupees: 2100 });
  assert.deepEqual([saved.state, saved.opensAt, saved.closesAt, saved.version], ["open", past, future, 1]);
  // two people had the page open: the second save does not overwrite the first
  assert.equal((await admin("PUT", path + "/ayushProvider", { ...change, version: 0 })).status, 409);
  assert.equal((await formOf("ayush-mitra", "ayushProvider")).mode, "auto");
  const events = await database().collection("ngt_audit_events").find({ action: "FORM_SETTINGS_UPDATED" }).toArray();
  assert.equal(events.length, 1);
  assert.equal(events[0].entityId, "ayushProvider");
});

test("Ayush Mitra: the dates and the fee apply to the form and to the payment", async () => {
  await save("ayush-mitra", "ayushProvider", { mode: "auto", opensAt: "", closesAt: "", feeRupees: 2100 });
  const applied = await submit("/ayush-mitra/providers", "ayushProvider", provider("Kavita Rao"));
  assert.equal(applied.status, 201, JSON.stringify(applied.body));
  const { referenceNumber, paymentToken, editToken } = applied.body.data;
  const order = () => post("/ayush-mitra/providers/" + referenceNumber + "/payment/order", { token: paymentToken });
  const first = (await order()).body;
  assert.deepEqual([first.amountPaise, first.checkout.amountPaise, orders.at(-1)], [210_000, 210_000, 210_000]);

  // a new fee is shown at once and charged with a new order
  await save("ayush-mitra", "ayushProvider", { feeRupees: 2500 });
  const status = await get("/ayush-mitra/providers/" + referenceNumber + "/payment?token=" + paymentToken);
  assert.equal(status.body.amountPaise, 250_000);
  const second = (await order()).body;
  assert.deepEqual([second.checkout.amountPaise, orders.at(-1), second.checkout.orderId === first.checkout.orderId], [250_000, 250_000, false]);

  await save("ayush-mitra", "ayushProvider", { opensAt: future });
  const website = await get("/ayush-mitra/registration-status");
  assert.deepEqual(website.body, { state: "pre", opensAt: future + ":00+05:30", closesAt: "", feeRupees: 2500, onlinePayment: true });
  const early = await submit("/ayush-mitra/providers", "ayushProvider", provider("Neha Joshi"));
  assert.deepEqual([early.status, early.body.message], [403, "Registration has not opened yet"]);
  await save("ayush-mitra", "ayushProvider", { opensAt: "", closesAt: past });
  const count = orders.length;
  assert.deepEqual([(await order()).status, orders.length], [403, count]);
  assert.equal((await post("/ayush-mitra/providers/" + referenceNumber + "/details", { token: editToken, fields: { ...provider("Kavita Rao"), area: "Mumbai" } })).status, 403);
  await save("ayush-mitra", "ayushProvider", { mode: "open" });
  assert.equal((await submit("/ayush-mitra/providers", "ayushProvider", provider("Neha Joshi"))).status, 201);
});

test("Film festival: the page's dates apply until staff save, then the saved ones everywhere", async () => {
  await database().collection("ngt_site_pages").insertOne({ key: "arogyaFilmFestival", publish: { status: "Published", visibility: "Public" }, sections: {
    upcoming: { registrationOpensAt: past + ":00+05:30", registrationClosesAt: future + ":00+05:30" }, filmSubmission: { opensAt: "", closesAt: past + ":00+05:30" } } });
  const publicPage = async () => (await get("/site-pages/arogyaFilmFestival")).body.data.sections;
  const start = await formOf("film-festival", "filmRegistration");
  assert.deepEqual([start.opensAt, start.closesAt, start.state, start.feeRupees, start.version], [past, future, "open", 2500, 0]);
  assert.equal((await formOf("film-festival", "filmSubmission")).state, "closed");
  assert.equal((await publicPage()).upcoming.formMode, undefined);

  const applied = await submit("/arogya-film-festival/registrations", "contact", filmmaker("Riya Kapoor"));
  assert.equal(applied.status, 201, JSON.stringify(applied.body));
  const { referenceNumber, paymentToken } = applied.body.data;
  const order = () => post("/arogya-film-festival/registrations/" + referenceNumber + "/payment/order", { token: paymentToken });
  assert.equal((await order()).body.checkout.amountPaise, 250_000);

  await save("film-festival", "filmRegistration", { opensAt: "2027-12-15T09:00", closesAt: "2028-02-29T23:59", mode: "open", feeRupees: 3000 });
  assert.equal((await order()).body.checkout.amountPaise, 300_000);
  const page = await publicPage();
  assert.deepEqual([page.upcoming.registrationOpensAt, page.upcoming.registrationClosesAt, page.upcoming.formMode, page.upcoming.feeRupees],
    ["2027-12-15T09:00:00+05:30", "2028-02-29T23:59:00+05:30", "open", 3000]);
  assert.equal(page.upcoming.registrationDates, "15 December 2027 – 29 February 2028");
  assert.match(JSON.stringify(page), /₹3,000/);
  assert.doesNotMatch(JSON.stringify(page), /₹2,500/);
  assert.equal((await get("/arogya-film-festival/registration-status")).body.state, "open");

  // the page editor shows and changes the same dates
  const editor = async () => (await admin("GET", "/site-pages/arogyaFilmFestival")).body.data.sections.upcoming;
  const upcoming = await editor();
  assert.deepEqual([upcoming.registrationOpensAt, upcoming.formMode, upcoming.feeRupees], ["2027-12-15T09:00:00+05:30", undefined, undefined]);
  const edited = await admin("PUT", "/site-pages/arogyaFilmFestival/section/upcoming", { ...upcoming, registrationClosesAt: "2028-03-15T18:00:00+05:30" });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  const followed = await formOf("film-festival", "filmRegistration");
  assert.deepEqual([followed.opensAt, followed.closesAt, followed.mode, followed.feeRupees], ["2027-12-15T09:00", "2028-03-15T18:00", "open", 3000]);
  assert.equal((await editor()).registrationClosesAt, "2028-03-15T18:00:00+05:30");
  // a form that was never saved in the settings stays only on the page
  const section = (await admin("GET", "/site-pages/arogyaFilmFestival")).body.data.sections.filmSubmission;
  assert.equal((await admin("PUT", "/site-pages/arogyaFilmFestival/section/filmSubmission", { ...section, closesAt: future + ":00+05:30" })).status, 200);
  const open = await formOf("film-festival", "filmSubmission");
  assert.deepEqual([open.closesAt, open.state, open.version], [future, "open", 0]);

  await save("film-festival", "filmRegistration", { mode: "closed" });
  assert.equal((await get("/arogya-film-festival/registration-status")).body.state, "closed");
  assert.equal((await submit("/arogya-film-festival/registrations", "contact", filmmaker("Dev Malhotra"))).status, 403);
  assert.equal((await order()).status, 403);

  // the two free forms have their own dates
  const visitor = { submissionType: "attendee", name: "Asha Nair", email: "asha@example.com", phone: "9812345674", city: "Kochi" };
  await save("film-festival", "filmAttendee", { mode: "closed", opensAt: "", closesAt: "" });
  assert.equal((await submit("/arogya-film-festival/submissions", "contact", visitor)).status, 403);
  await save("film-festival", "filmAttendee", { mode: "auto", opensAt: past });
  assert.equal((await submit("/arogya-film-festival/submissions", "contact", visitor)).status, 201);

  // a page that is not published keeps its forms closed, and the admin says so
  await database().collection("ngt_site_pages").updateOne({ key: "arogyaFilmFestival" }, { $set: { "publish.status": "Draft" } });
  assert.equal((await formOf("film-festival", "filmAttendee")).closedBy, "page");
  assert.equal((await submit("/arogya-film-festival/submissions", "contact", visitor)).status, 403);
});

test("ICOA membership: closed for new applications and payments; the other ICOA forms stay open", async () => {
  const applied = await submit("/icoa/submissions", "contact", member("Meera Iyer"));
  assert.equal(applied.status, 201, JSON.stringify(applied.body));
  const { reference, token } = applied.body.data;
  await save("icoa", "icoaMembership", { mode: "auto", closesAt: past });
  assert.equal((await get("/icoa/membership/fee")).body.state, "closed");
  assert.equal((await submit("/icoa/submissions", "contact", member("Tara Sen"))).status, 403);
  const count = orders.length;
  assert.deepEqual([(await post("/icoa/membership/order", { reference, token })).status, orders.length], [403, count]);
  const general = { form: "general", idempotencyKey: randomUUID(), consent: true, whatsappOptIn: false, values: { name: "Tara Sen", email: "tara@example.com" } };
  assert.notEqual((await submit("/icoa/submissions", "contact", general)).status, 403);
  const view = await save("icoa", "icoaMembership", { closesAt: "" });
  assert.deepEqual([view.state, view.feeRupees, view.feeFixed], ["open", 2000, true]);
  assert.equal((await post("/icoa/membership/order", { reference, token })).body.checkout.orderId, "order_set" + orders.length);
});

test("AcharyaJi: provider applications can be scheduled", async () => {
  const vendor = { form: "vendor", idempotencyKey: randomUUID(), consent: true, whatsappOptIn: false, feeAcknowledged: true, values: { name: "Ravi Shastri", phone: "9812345675" } };
  assert.equal((await get("/acharyaji-online/fee")).body.provider.state, "open");
  await save("acharyaji-online", "ajoProvider", { opensAt: future });
  assert.deepEqual((await get("/acharyaji-online/fee")).body.provider, { state: "pre", opensAt: future + ":00+05:30", closesAt: "" });
  const complete = (await import("../src/secure/ajoForms.json", { with: { type: "json" } })).default.vendor.fields as { key: string; type: string; options: string[] }[];
  const filled: Record<string, string | number> = { name: "Ravi Shastri", phone: "9812345675", email: "ravi@example.com", experience: 12, languages: "Hindi" };
  const values = Object.fromEntries(complete.map(field => [field.key, filled[field.key] ?? field.options[0] ?? "Delhi NCR"]));
  const early = await submit("/acharyaji-online/submissions", "contact", { ...vendor, values });
  assert.deepEqual([early.status, early.body.message], [403, "Registration has not opened yet"]);
  await save("acharyaji-online", "ajoProvider", { mode: "open" });
  assert.equal((await submit("/acharyaji-online/submissions", "contact", { ...vendor, values })).status, 201);
});

test("reading the settings and the public states writes nothing", async () => {
  await formSettingsCollection().updateMany({}, { $set: { mode: "auto" } });
  clearFormSettingsCache();
  const before = JSON.stringify(await formSettingsCollection().find().sort({ _id: 1 }).toArray());
  for (const path of ["/ayush-mitra/registration-status", "/icoa/membership/fee", "/acharyaji-online/fee", "/arogya-film-festival/registration-status"]) {
    const { status, body } = await get(path);
    assert.equal(status, 200, path);
    assert.doesNotMatch(JSON.stringify(body), /updatedBy|version|closedBy/);
  }
  assert.equal((await get("/ayush-mitra/registration-status?x=1")).status, 400);
  assert.equal(JSON.stringify(await formSettingsCollection().find().sort({ _id: 1 }).toArray()), before);
});
