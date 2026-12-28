import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import jwt from "jsonwebtoken";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { boePath, boeTopic } from "../src/secure/boeIntake.ts";
import { buildBoeMessage, initialBoeDelivery } from "../src/secure/boeNotifications.ts";
import { loadConfig } from "../src/secure/env.ts";
import { formIndexes } from "../src/secure/forms.ts";
import { hmac } from "../src/secure/donations.ts";
import { newTotp, packSecret, randomToken } from "../src/secure/crypto.ts";
import { counters, secureIndexes, sessions, staff } from "../src/secure/store.ts";
// @ts-expect-error The Express entry point is JavaScript.
import { createApp } from "../server.js";

const publicOrigin = "http://localhost:3002";
const adminOrigin = "http://localhost:3003";
const config = loadConfig({
  WEBSITE_URL: "https://site.example.test",
  NODE_ENV: "test", HOST: "127.0.0.1", PORT: "8000", MONGO_URL: "mongodb://localhost/unused",
  ADMIN_ORIGIN: adminOrigin, CORS_ORIGINS: publicOrigin + "," + adminOrigin, COOKIE_NAME: "ngt-boe-test",
  COOKIE_SECURE: "false", COOKIE_SAME_SITE: "strict", ACCESS_TOKEN_KEY: randomBytes(32).toString("hex"),
  DATA_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
});
let memory: MongoMemoryServer;
let server: { close(): void; address(): { port: number } };
let api: string;
let token: string;

before(async () => {
  memory = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  await mongoose.connect(memory.getUri("ngt_boe_test"));
  await Promise.all([secureIndexes(), formIndexes()]);
  const staffId = new ObjectId(), sid = new ObjectId(), now = new Date(), expiresAt = new Date(now.getTime() + 120_000);
  await staff().insertOne({ _id: staffId, first_name: "Expo", last_name: "Desk", username: "expo-staff",
    email: "staff@example.test", mobile: "+919123456701", password: "unused", status: "Active", superAdmin: true,
    encryptedTotp: packSecret(newTotp(), config.DATA_ENCRYPTION_KEY, staffId.toHexString()), createdAt: now });
  await sessions().insertOne({ _id: sid, staffId, credentialVersion: 0, createdAt: now,
    digest: randomToken(), expiresAt, idleUntil: expiresAt, freshUntil: expiresAt });
  token = jwt.sign({ sid: sid.toHexString() }, Buffer.from(config.ACCESS_TOKEN_KEY, "hex"), {
    subject: staffId.toHexString(), algorithm: "HS256", issuer: "ngt-staff", audience: "ngt-admin", expiresIn: 120,
  });
  server = await new Promise(resolve => {
    const running = createApp(config).listen(0, "127.0.0.1", () => resolve(running));
  });
  api = "http://127.0.0.1:" + server.address().port + "/api/v1";
});

after(async () => {
  server?.close();
  await mongoose.disconnect();
  await memory?.stop();
});

function admin(path: string, method = "GET", body?: unknown) {
  return fetch(api + path, { method, headers: { Authorization: "Bearer " + token, Origin: adminOrigin, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body) });
}

const dates = ["19 August 2027", "20 August 2027", "21 August 2027"];
const common = { full_name: "Test Visitor", mobile_number: "98765 43219", consent: true };
const visitor = { ...common, email_address: "visitor@example.test", country: "India", city: "Delhi", visitor_category: "Buyer",
  purpose_of_visit: "Sourcing", visit_date: dates[0] };

function submit(screen: string, fields: Record<string, unknown>, idempotencyKey = randomUUID(), origin = publicOrigin) {
  const timestamp = Date.now() - 3100, nonce = randomToken();
  const signature = hmac(config.ACCESS_TOKEN_KEY, "form:contact:" + publicOrigin + ":" + timestamp + ":" + nonce);
  const guard = { formTicket: timestamp + "." + nonce + "." + signature, website: "" };
  return fetch(api + "/boe/2027/" + (screen === "28" ? "registrations" : "enquiries"), {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ guard, fields: { screen, idempotencyKey, fields } }),
  });
}

test("seeds and publishes the CMS page, exposes editor SEO and saves updated content", async () => {
  const path = "/site-pages/bharatOrganicExpo";
  const { data: page } = await (await fetch(api + path)).json();
  assert.equal(page.path, boePath);
  assert.equal(page.definition.sections.length, 19);
  assert.equal(page.sections.faq.items.length, 10);
  assert.equal(page.sections.gallery.items.length, 5);
  const section = { ...page.sections.faq, items: [{ title: "Test question", text: "Test answer" }, ...page.sections.faq.items] };
  assert.equal((await admin(path + "/section/faq", "PUT", section)).status, 200);
  const { data: updated } = await (await fetch(api + path)).json();
  assert.equal(updated.sections.faq.items[0].title, "Test question");
  assert.equal((await admin(path + "/seo", "PUT", { metaTitle: "BOE editor SEO test" })).status, 200);
  const seo = await (await fetch(api + "/seo/page/" + encodeURIComponent(boePath))).json();
  assert.equal(seo.data?.metaTitle, "BOE editor SEO test");
  assert.equal((await admin(path + "/publish", "PUT", { status: "Draft", visibility: "Private" })).status, 200);
  const { data: draft } = await (await fetch(api + path)).json();
  assert.deepEqual(draft.sections, {});
  assert.equal((await admin(path + "/publish", "PUT", { status: "Published", visibility: "Public" })).status, 200);
});

test("validates the seven forms, consent, dropdown values, dates and request origin", async () => {
  const invalid = [
    ["21", { ...common, product_category: "Unknown" }],
    ["22", { ...common, preferred_contact: "Email" }],
    ["23", { ...common, interest: "Sponsorship", country_region: "India" }],
    ["24", { ...common, participation_type: "Buyer" }],
    ["25", { ...common, institution_group: "School", number_of_visitors: "1.2", preferred_visit_date: dates[0] }],
    ["26", { ...common, subject: "Question", message: " ", consent: false }],
    ["28", { ...visitor, visit_date: "22 August 2027" }],
  ] as const;
  for (const [screen, fields] of invalid) assert.equal((await submit(screen, fields)).status, 422);
  assert.equal((await submit("22", common, randomUUID(), "http://localhost:9999")).status, 403);
  const valid = [
    ["21", { ...common, product_category: "Organic food", stall_area_m2: "2.50" }],
    ["22", { ...common, profession: "Teacher" }],
    ["23", { ...common, interest: "Partnership", organisation: "Example", country_region: "India" }],
    ["23", { ...common, interest: "International Participation", organisation: "Example", country_region: "France" }],
    ["23", { ...common, interest: "Sponsorship", organisation: "Example", country_region: "India" }],
    ["24", { ...common, participation_type: "Buyer", product_interest: "Organic rice" }],
    ["25", { ...common, institution_group: "School", number_of_visitors: "20", preferred_visit_date: dates[1] }],
    ["26", { ...common, subject: "Question", message: "How do I hire an accessible stall?" }],
  ] as const;
  for (const [screen, fields] of valid) {
    const response = await submit(screen, fields);
    assert.equal(response.status, 201);
    const { data } = await response.json();
    assert.match(data.reference, /^BOE-ENQ-2027-/);
    assert.equal(data.visitor_id, undefined);
  }
});

test("keeps one durable visitor ID across concurrent retries and hides IDs from duplicate contacts", async () => {
  const key = randomUUID();
  const responses = await Promise.all([submit("28", visitor, key), submit("28", visitor, key)]);
  assert.deepEqual(responses.map(response => response.status).sort(), [200, 201]);
  const results = await Promise.all(responses.map(response => response.json()));
  assert.deepEqual(results[0], results[1]);
  assert.match(results[0].data.visitor_id, /^BOE-VIS-2027-/);
  assert.equal(results[0].data.visit_date, dates[0]);
  assert.equal((await submit("28", { ...visitor, visit_date: dates[1] }, key)).status, 409);
  for (const fields of [{ ...visitor, email_address: "other@example.test" }, { ...visitor, mobile_number: "+919876543210" }]) {
    const response = await submit("28", fields);
    assert.equal(response.status, 409);
    assert.ok(!(await response.text()).includes(results[0].data.visitor_id));
  }
  assert.equal((await submit("28", { ...visitor, visit_date: dates[1] })).status, 201);
});

test("BOE staff inbox and export are authenticated and scoped, with consent recorded", async () => {
  const base = "/forms/admin/contact";
  const scoped = base + "?topic=" + encodeURIComponent(boeTopic);
  assert.equal((await fetch(api + scoped)).status, 401);
  assert.equal((await (await admin(base)).json()).total, 0);
  const { total, items } = await (await admin(scoped)).json();
  assert.equal(total, 10);
  const registration = items.find((item: { reference: string }) => item.reference.startsWith("BOE-VIS"));
  const detail = await (await admin(base + "/" + registration.id)).json();
  assert.equal(detail.mobile, "+919876543219");
  assert.equal(detail.data.consentVersion, "boe-2027-v1");
  assert.ok(detail.data.consentAt);
  assert.equal(detail.data.messageId, "BOE-09");
  const csv = await (await admin(base + "/export?topic=" + encodeURIComponent(boeTopic))).text();
  assert.match(csv, /BOE-VIS-2027-/);
  assert.doesNotMatch(await (await admin(base + "/export")).text(), /BOE-/);
});

test("the date, venue, contacts and consent wording saved in Pages & CMS reach the forms and messages", async () => {
  await counters().deleteMany({});
  const path = "/site-pages/bharatOrganicExpo", dialogs = "/site-pages/uibharatOrganicExpo";
  const { data: { sections: { hero } } } = await (await fetch(api + path)).json();
  assert.equal(hero.dates, "19–21 August 2027");
  for (const wrong of [{ dates: "soon" }, { dates: "31 February 2028" }, { dates: "" }, { phone: "12345" }, { phone: "call us" }, { email: "nobody" }]) {
    assert.equal((await admin(path + "/section/hero", "PUT", { ...hero, ...wrong })).status, 400, JSON.stringify(wrong));
  }
  const saved = { dates: "9–10 March 2028", venue: "Hall 5, Yashobhoomi, Dwarka, New Delhi", phone: "+91 91234 56789", email: "expo@example.test" };
  assert.equal((await admin(path + "/section/hero", "PUT", { ...hero, ...saved })).status, 200);
  const consentWording = "I agree to be contacted about the 2028 expo.";
  const { data: ui } = await (await fetch(api + dialogs)).json();
  assert.equal((await admin(dialogs + "/section/BharatOrganicExpoDialogs", "PUT",
    { ...ui.sections.BharatOrganicExpoDialogs, labelConsentText: consentWording })).status, 200);

  const group = { ...common, institution_group: "School", preferred_visit_date: "9 March 2028" };
  assert.equal((await submit("28", visitor)).status, 422, "the original dates are closed");
  for (const number_of_visitors of ["0", "10001", "999999999999999"]) assert.equal((await submit("25", { ...group, number_of_visitors })).status, 422);
  assert.equal((await submit("25", { ...group, number_of_visitors: "10000" })).status, 201);
  const response = await submit("28", { ...visitor, visit_date: "10 March 2028" });
  assert.equal(response.status, 201);
  const { data: { visitor_id } } = await response.json();
  const row = await mongoose.connection.db!.collection("ngt_public_intake").findOne({ reference: visitor_id });
  assert.ok(row);
  assert.deepEqual([row.data.expoDates, row.data.expoVenue, row.data.expoPhone, row.data.expoEmail], Object.values(saved));
  assert.deepEqual([row.data.consentWording, row.data.consentVersion], [consentWording, "boe-2027-v1-edited"]);

  const originals = /19–21 August 2027|Hall No\. 12A|96549 00525|info@namogangewellness\.com/;
  const now = await Promise.all((["visitorEmail", "visitorWhatsApp"] as const).map(channel => buildBoeMessage(row as never, channel, config)!.text));
  for (const text of now) {
    assert.doesNotMatch(text, originals);
    assert.ok(text.includes(saved.dates) && text.includes(saved.venue), text);
  }
  const { expoDates: _dates, expoVenue: _venue, expoPhone: _phone, expoEmail: _email, ...older } = row.data;
  assert.match(buildBoeMessage({ ...row, data: older } as never, "visitorEmail", config)!.text, /19–21 August 2027/);
  assert.equal((await admin(path + "/section/hero", "PUT", hero)).status, 200);
});

test("message templates use persisted IDs, staff-only CRM links and explicit channel permissions", () => {
  const row = { _id: new ObjectId(), reference: "BOE-ENQ-2027-SAMPLE", name: "Test Visitor", email: visitor.email_address,
    mobile: "+919876543219", createdAt: new Date(), boeDelivery: {}, deletedAt: null, data: { messageId: "BOE-02" } };
  const production = { ...config, ADMIN_ORIGIN: "https://admin.example.test", WEBSITE_URL: "https://site.example.test" };
  const visitorMessage = buildBoeMessage(row, "visitorWhatsApp", production)!;
  assert.match(visitorMessage.text, /site\.example\.test.*register=1/);
  assert.match(visitorMessage.text, /Hall No\. 12A/);
  assert.doesNotMatch(visitorMessage.text, /\/bharat-organic-expo-submissions/);
  assert.match(buildBoeMessage(row, "staffEmail", production)!.text, /admin\.example\.test.*open=/);
  assert.equal(buildBoeMessage(row, "visitorEmail", { ...production, WEBSITE_URL: undefined }), null);
  const enabled = { ...production, NODE_ENV: "production" as const, BOE_NOTIFICATIONS_ENABLED: true,
    OPUS_API_KEY: "fixture", SMTP_HOST: "example.test", SMTP_FROM: "noreply@example.test" };
  const opts = { visitorEmail: true, visitorWhatsApp: true, teamEmail: true, teamWhatsApp: true };
  const dates = new Date();
  assert.deepEqual(Object.keys(initialBoeDelivery(enabled, opts, { ...row, data: {} }, dates)), ["visitorEmail"]);
  assert.deepEqual(Object.keys(initialBoeDelivery(enabled, opts, { ...row, data: { whatsappOptIn: true } }, dates)), ["visitorEmail", "visitorWhatsApp"]);
});
