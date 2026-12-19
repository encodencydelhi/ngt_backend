// Shrimad Bhagwat Katha (handoff workbook "Form Fields", "Popup Flows"; "WhatsApp and Email Templates"): the three forms
// check their fields on the server, an update request keeps only the contact for its chosen channel, the approved
// wording is filled with no placeholder left, team alerts carry no personal details, and the confirmed date and venue
// announcement reaches each update request once.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import { MongoMemoryServer } from "mongodb-memory-server";
import { formIndexes } from "../src/secure/forms.ts";
import { kathaIndexes } from "../src/secure/katha/ops.ts";
import * as m from "../src/secure/katha/messages.ts";
import { loadConfig } from "../src/secure/env.ts";
import { hashPassword, newTotp, packSecret } from "../src/secure/crypto.ts";
import { counters, database, secureIndexes, sessions, staff } from "../src/secure/store.ts";
// @ts-expect-error The legacy Express entry point is JavaScript.
import { createApp } from "../server.js";

const site = "http://localhost:3002";
const raw = () => randomBytes(32).toString("hex");
const config = loadConfig({
  WEBSITE_URL: "https://site.example.test",
  NODE_ENV: "test", HOST: "127.0.0.1", PORT: "8000", MONGO_URL: "mongodb://localhost/unused",
  ADMIN_ORIGIN: "http://localhost:3003", CORS_ORIGINS: site + ",http://localhost:3003", TRUST_PROXY: "0", COOKIE_NAME: "ngt-test",
  COOKIE_SECURE: "false", COOKIE_SAME_SITE: "strict", ACCESS_TOKEN_KEY: raw(), DATA_ENCRYPTION_KEY: raw(),
});
let memory: MongoMemoryServer;
let server: { close(): void; address(): { port: number } };
let base: string;
let token: string;
const intake = () => database().collection("ngt_public_intake");

before(async () => {
  memory = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  await mongoose.connect(memory.getUri("ngt_katha_test"));
  await Promise.all([secureIndexes(), formIndexes(), kathaIndexes()]);
  const staffId = new ObjectId(), sid = new ObjectId(), now = new Date(), until = new Date(Date.now() + 600_000);
  await staff().insertOne({ _id: staffId, first_name: "Kiran", last_name: "Ops", username: "kathaadmin", email: "katha-admin@example.com",
    mobile: "+919123456798", password: await hashPassword("secure horse candle correct"), status: "Active", superAdmin: true,
    encryptedTotp: packSecret(newTotp(), config.DATA_ENCRYPTION_KEY, staffId.toHexString()), createdAt: now } as never);
  await sessions().insertOne({ _id: sid, staffId, credentialVersion: 0, createdAt: now, digest: raw(), expiresAt: until, idleUntil: until, freshUntil: until } as never);
  token = jwt.sign({ sid: sid.toHexString() }, Buffer.from(config.ACCESS_TOKEN_KEY, "hex"), {
    subject: staffId.toHexString(), algorithm: "HS256", issuer: "ngt-staff", audience: "ngt-admin", expiresIn: 600 });
  server = await new Promise(resolve => { const running = createApp(config).listen(0, "127.0.0.1", () => resolve(running)); });
  base = "http://127.0.0.1:" + server.address().port + "/api/v1";
});
after(async () => {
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
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

test("messages: approved wording, first name, no placeholder left, no personal data in team alerts", () => {
  const all = [
    m.updateReceived({ name: "Ananya Sharma", reference: "NGT-KTU-2027-AAAAAAAA" }),
    m.hostingReceived({ name: "Ravi Kumar", reference: "NGT-KTH-2027-BBBBBBBB", cityOrDistrict: "Ghaziabad" }),
    m.sewaReceived({ name: "Meera", reference: "NGT-KTS-2027-CCCCCCCC" }),
    m.announcement("Ananya Sharma", "NGT-KTU-2027-AAAAAAAA", { eventDates: "10–16 April 2027", venueName: "Ramlila Maidan", venueAddress: "Kavi Nagar, Ghaziabad", programmeUrl: "https://namogange.org/event/shrimad-bhagwat-katha" }),
  ];
  for (const message of all) {
    assert.doesNotMatch(message.whatsapp + JSON.stringify(message.email), /\{\{|undefined|NaN/);
    assert.match(message.whatsapp, /Namo Gange Trust$/);
  }
  assert.match(all[0].whatsapp, /^Namo Gange Namaskar, Ananya ji\. We’ve received your request for updates on the Shrimad Bhagwat Katha planned for April 2027 in Ghaziabad\./);
  assert.equal(all[0].email.subject, "We received your Bhagwat Katha update request");
  assert.equal(all[0].email.spec.greeting, "Namo Gange Namaskar, Ananya ji,");
  assert.match(all[1].whatsapp, /host a Shrimad Bhagwat Katha in Ghaziabad\./);
  assert.equal(all[1].email.subject, "We received your Bhagwat Katha hosting enquiry");
  assert.match(all[2].whatsapp, /^Namo Gange Namaskar, Meera ji\./);
  assert.equal(all[2].email.subject, "We received your Bhagwat Katha sewa interest");
  assert.match(all[3].whatsapp, /Dates — 10–16 April 2027\nVenue — Ramlila Maidan, Kavi Nagar, Ghaziabad\nProgramme and attendance details — https:\/\/namogange\.org/);
  assert.equal(all[3].email.subject, "Bhagwat Katha dates and venue confirmed for Ghaziabad");

  const link = "https://admin.example/forms/kathaSewa?open=1";
  const alerts = [m.updateAlert({ reference: "R1", channel: "WhatsApp" }, link), m.hostingAlert({ reference: "R2", cityOrDistrict: "Noida" }, link),
    m.sewaAlert({ reference: "R3", city: "Delhi", support: "Yajman Support" }, link)];
  assert.equal(alerts[0].whatsapp, "New Bhagwat Katha update request.\nPreferred channel — WhatsApp\nOpen the request — " + link);
  assert.equal(alerts[1].email.subject, "New Bhagwat Katha hosting enquiry for Noida");
  assert.equal(alerts[2].whatsapp, "New Bhagwat Katha sewa offer in Delhi.\nSupport offered — Yajman Support\nReview the request — " + link);
});

test("forms: server-side rules, the chosen channel's contact only, references and acknowledgement history", async () => {
  const guards = { kathaUpdate: await ticket("kathaUpdate"), kathaHosting: await ticket("kathaHosting"), kathaSewa: await ticket("kathaSewa") };
  await wait(3100); // a ticket used within 3 seconds is treated as a bot

  // Updates: the contact must match the channel; WhatsApp keeps a mobile, email keeps an address
  const bad = [
    { fullName: "Ananya Sharma", city: "Ghaziabad", channel: "Email", contact: "9812345678", consent: true },
    { fullName: "Ananya Sharma", city: "Ghaziabad", channel: "WhatsApp", contact: "ananya@example.com", consent: true },
    { fullName: "Ananya Sharma", city: "Ghaziabad", channel: "WhatsApp", contact: "12345", consent: true },
    { fullName: "Ananya Sharma", city: "Ghaziabad", channel: "SMS", contact: "9812345678", consent: true },
    { fullName: "Ananya Sharma", city: "Ghaziabad", channel: "Email", contact: "ananya@example.com", consent: false },
    { fullName: "   ", city: "Ghaziabad", channel: "Email", contact: "ananya@example.com", consent: true },
  ];
  for (const fields of bad) assert.equal((await post("/bhagwat-katha/updates", { guard: guards.kathaUpdate, fields })).status, 400, JSON.stringify(fields));
  const viaWhatsApp = await json(await post("/bhagwat-katha/updates", { guard: guards.kathaUpdate,
    fields: { fullName: "Ananya Sharma", city: "Ghaziabad", channel: "WhatsApp", contact: "98123 45678", consent: true } }));
  assert.equal(viaWhatsApp.status, 201, JSON.stringify(viaWhatsApp.body));
  assert.match(viaWhatsApp.body.data.referenceNumber, /^NGT-KTU-/);
  const viaEmail = await json(await post("/bhagwat-katha/updates", { guard: guards.kathaUpdate,
    fields: { fullName: "Rohit Verma", city: "Noida", channel: "Email", contact: "Rohit@Example.com", consent: true } }));
  assert.equal(viaEmail.status, 201, JSON.stringify(viaEmail.body));
  const whatsappRow = await intake().findOne({ reference: viaWhatsApp.body.data.referenceNumber });
  assert.equal(whatsappRow?.mobile, "+919812345678");
  assert.equal(whatsappRow?.email, "");
  assert.equal(whatsappRow?.data.contact, undefined);
  const emailRow = await intake().findOne({ reference: viaEmail.body.data.referenceNumber });
  assert.equal(emailRow?.email, "rohit@example.com");
  assert.equal(emailRow?.mobile ?? null, null);

  // Hosting: 8–15 digits with separators and a leading +; the request text is required
  const hosting = { fullName: "Ravi Kumar", mobile: "+44 (20) 7946-0958", cityDistrict: "Ghaziabad", request: "A seven-day Katha for our society, about 300 people.", consent: true };
  assert.equal((await post("/bhagwat-katha/hosting", { guard: guards.kathaHosting, fields: { ...hosting, mobile: "1234567" } })).status, 400);
  assert.equal((await post("/bhagwat-katha/hosting", { guard: guards.kathaHosting, fields: { ...hosting, request: "  " } })).status, 400);
  assert.equal((await post("/bhagwat-katha/hosting", { guard: guards.kathaHosting, fields: { ...hosting, venue: "x".repeat(161) } })).status, 400);
  const hosted = await json(await post("/bhagwat-katha/hosting", { guard: guards.kathaHosting, fields: { ...hosting, group: "Shanti Nagar RWA", preferredDates: "April 2027" } }));
  assert.equal(hosted.status, 201, JSON.stringify(hosted.body));
  assert.match(hosted.body.data.referenceNumber, /^NGT-KTH-/);
  assert.equal((await intake().findOne({ reference: hosted.body.data.referenceNumber }))?.mobile, "+442079460958");

  // Sewa: support type from the list; a malformed optional email is refused, a blank one is left out
  const sewa = { fullName: "Meera Joshi", mobile: "9876543210", city: "Delhi", support: "Yajman Support", consent: true };
  assert.equal((await post("/bhagwat-katha/sewa", { guard: guards.kathaSewa, fields: { ...sewa, support: "Catering" } })).status, 400);
  assert.equal((await post("/bhagwat-katha/sewa", { guard: guards.kathaSewa, fields: { ...sewa, email: "meera@" } })).status, 400);
  const offered = await json(await post("/bhagwat-katha/sewa", { guard: guards.kathaSewa, fields: sewa }));
  assert.equal(offered.status, 201, JSON.stringify(offered.body));
  assert.match(offered.body.data.referenceNumber, /^NGT-KTS-/);

  // Acknowledgements are kept on the record (delivery is off in tests: no mail or WhatsApp keys)
  await wait(300);
  const acknowledged = await intake().findOne({ reference: offered.body.data.referenceNumber });
  assert.equal(acknowledged?.katha?.history?.[0]?.action, "ACKNOWLEDGED");
  const history = await json(await admin("GET", "/bhagwat-katha/admin/kathaSewa/" + acknowledged?._id + "/history"));
  assert.equal(history.status, 200, JSON.stringify(history.body));
  assert.equal(history.body.history[0].action, "ACKNOWLEDGED");

  // Staff see the three lists
  for (const kind of ["kathaUpdate", "kathaHosting", "kathaSewa"]) {
    const list = await json(await admin("GET", "/forms/admin/" + kind));
    assert.equal(list.status, 200, kind);
    assert.ok(list.body.total >= 1, kind);
  }
});

test("announcement: each update request once, never to hosting or sewa records", async () => {
  const before = await json(await admin("GET", "/bhagwat-katha/admin/announcement"));
  assert.equal(before.status, 200, JSON.stringify(before.body));
  assert.equal(before.body.subscribers, 2);
  assert.equal(before.body.pending, 2);
  const details = { eventDates: "10–16 April 2027", venueName: "Ramlila Maidan", venueAddress: "Kavi Nagar, Ghaziabad", programmeUrl: "https://namogange.org/event/shrimad-bhagwat-katha" };
  assert.equal((await admin("POST", "/bhagwat-katha/admin/announcement", { ...details, programmeUrl: "http://insecure.example" })).status, 400);
  const started = await json(await admin("POST", "/bhagwat-katha/admin/announcement", details));
  assert.equal(started.status, 202, JSON.stringify(started.body));
  assert.equal(started.body.queued, 2);
  await wait(500);
  const afterwards = await json(await admin("GET", "/bhagwat-katha/admin/announcement"));
  assert.equal(afterwards.body.announced, 2);
  assert.equal(afterwards.body.last.venueName, "Ramlila Maidan");
  assert.equal((await admin("POST", "/bhagwat-katha/admin/announcement", details)).status, 409);
  assert.equal(await intake().countDocuments({ kind: { $in: ["kathaHosting", "kathaSewa"] }, "katha.sent.ANNOUNCED": { $exists: true } }), 0);
});
