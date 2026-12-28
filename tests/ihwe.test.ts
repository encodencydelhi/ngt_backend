// IHWE 2027 (handoff "IHWE 2027-Developer hand off.xlsx": Form Fields, Choices, Submission Flow, QA; and
// "IHWE 2027-WhatsApp and Email.docx"): the nine forms save with a server reference, the field rules and file rules are
// enforced on the server, files are stored privately and opened only by staff, the records have their own admin inbox,
// and the applicant and staff messages carry the submitted values.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { hmac } from "../src/secure/donations.ts";
import { randomBytes, randomInt } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import sharp from "sharp";
import { MongoMemoryServer } from "mongodb-memory-server";
import { formIndexes } from "../src/secure/forms.ts";
import { buildIhweNotifications, ihweDate, isIhweRow } from "../src/secure/ihweMessages.ts";
import { ihweChoices, ihweTopic } from "../src/secure/ihweIntake.ts";
import { loadConfig } from "../src/secure/env.ts";
import { hashPassword, newTotp, packSecret } from "../src/secure/crypto.ts";
import { counters, secureIndexes, sessions, staff } from "../src/secure/store.ts";
// @ts-expect-error The legacy Express entry point is JavaScript.
import { createApp } from "../server.js";

const site = "http://localhost:3002";
const raw = () => randomBytes(32).toString("hex");
const config = loadConfig({
  WEBSITE_URL: "https://site.example.test",
  NODE_ENV: "test", HOST: "127.0.0.1", PORT: "8000", MONGO_URL: "mongodb://localhost/unused",
  ADMIN_ORIGIN: "http://localhost:3003", CORS_ORIGINS: site + ",http://localhost:3003", TRUST_PROXY: "0", COOKIE_NAME: "ngt-ihwe-test",
  COOKIE_SECURE: "false", COOKIE_SAME_SITE: "strict", ACCESS_TOKEN_KEY: raw(), DATA_ENCRYPTION_KEY: raw(),
});
let memory: MongoMemoryServer;
let server: { close(): void; address(): { port: number } };
let base: string;
let token: string;

before(async () => {
  memory = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  await mongoose.connect(memory.getUri("ngt_ihwe_test"));
  await Promise.all([secureIndexes(), formIndexes()]);
  const staffId = new ObjectId(), sid = new ObjectId(), now = new Date(), until = new Date(Date.now() + 600_000);
  await staff().insertOne({ _id: staffId, first_name: "Ira", last_name: "Desk", username: "ihweadmin", email: "ihwe-admin@example.com",
    mobile: "+919123456700", password: await hashPassword("secure horse candle correct"), status: "Active", superAdmin: true,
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

const admin = (path: string, method = "GET", body?: unknown) => fetch(base + path, { method,
  headers: { Authorization: "Bearer " + token, Origin: "http://localhost:3003", "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const intake = () => mongoose.connection.db!.collection("ngt_public_intake");

test("IHWE banner and sector photos are editable in Pages & CMS", async () => {
  const url = "/site-pages/healthWellnessExpo";
  const read = async () => {
    const response = await fetch(base + url);
    assert.equal(response.status, 200);
    return (await response.json()).data;
  };
  const initial = await read();
  const heroFields = initial.definition.sections.find((section: { key: string }) => section.key === "hero").fields;
  const sectorFields = initial.definition.sections.find((section: { key: string }) => section.key === "sectors").items.fields;
  assert.ok(heroFields.some(({ key }: { key: string }) => key === "desktopImage"));
  assert.ok(heroFields.some(({ key }: { key: string }) => key === "mobileImage"));
  assert.ok(sectorFields.some(({ key }: { key: string }) => key === "imageAlt"));
  const official = "/event/international-health-wellness-expo/official/";
  assert.equal(initial.sections.hero.desktopImage, official + "expo-banner.webp");
  assert.equal(initial.sections.hero.mobileImage, official + "expo-banner.webp");
  assert.equal(initial.sections.missionVision.missionImage, official + "mission-expo-demo.webp");
  assert.equal(initial.sections.missionVision.visionImage, official + "vision-expo-opening.webp");
  assert.equal(initial.sections.sectors.items[1].image, official + "sector-02.webp");

  const heroPath = url + "/section/hero";
  assert.equal((await admin(heroPath, "PUT", { ...initial.sections.hero, desktopImage: "https://example.test/banner.webp" })).status, 400);
  const desktopImage = "/uploads/ihwe-banner-desktop.webp";
  const mobileImage = "/uploads/ihwe-banner-mobile.webp";
  const mobileImageAlt = "Visitors at the wellness exhibition";
  assert.equal((await admin(heroPath, "PUT", { ...initial.sections.hero, desktopImage, mobileImage, mobileImageAlt })).status, 200);

  const image = "/uploads/ihwe-ayurveda.webp";
  const imageAlt = "Ayurveda products at IHWE";
  const sectors = initial.sections.sectors;
  const items = [...sectors.items];
  items[1] = { ...items[1], image, imageAlt };
  assert.equal((await admin(url + "/section/sectors", "PUT", { ...sectors, items })).status, 200);
  const current = await read();
  assert.equal(current.sections.hero.desktopImage, desktopImage);
  assert.equal(current.sections.hero.mobileImage, mobileImage);
  assert.equal(current.sections.hero.mobileImageAlt, mobileImageAlt);
  assert.equal(current.sections.hero.image, initial.sections.hero.image);
  assert.equal(current.sections.sectors.items[1].image, image);
  assert.equal(current.sections.sectors.items[1].imageAlt, imageAlt);
  assert.equal(current.sections.sectors.items[1].title, sectors.items[1].title);
});

/** A ZIP with stored (uncompressed) entries, enough to stand in for a DOCX */
function zip(entries: Record<string, string>) {
  const locals: Buffer[] = [], centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(entries)) {
    const data = Buffer.from(text), file = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(file.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24); central.writeUInt16LE(file.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, file, data); centrals.push(central, file);
    offset += 30 + file.length + data.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(centrals.length / 2, 8); end.writeUInt16LE(centrals.length / 2, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}
const docx = (extra: Record<string, string> = {}) => zip({ "[Content_Types].xml": "<Types/>", "word/document.xml": "<w:document/>", ...extra });
const pdf = Buffer.from("%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n");

test("IHWE 2027: nine forms, server rules, private files, own inbox and messages", async () => {
  const { formTicket } = await (await fetch(base + "/forms/contact/ticket", { headers: { Origin: site } })).json();
  await setTimeout(3050);
  let n = 0;
  const send = async (fields: Record<string, unknown>, file?: { field: string; name: string; content: Buffer }) => {
    await counters().deleteMany({});
    const form = new FormData();
    // a fresh email each time: the per-address daily budget is not what is being tested here
    form.set("fields", JSON.stringify({ ...fields, email: fields.email ?? `visitor${++n}@example.test` }));
    if (file) form.set(file.field, new Blob([new Uint8Array(file.content)]), file.name);
    return fetch(base + "/ihwe/2027/submissions", { method: "POST", headers: { Origin: site, "X-Form-Ticket": formTicket, "X-Form-Honeypot": "" }, body: form });
  };
  const saved = async (fields: Record<string, unknown>, file?: Parameters<typeof send>[1]) => {
    const response = await send(fields, file);
    const body = await response.json().catch(() => null);
    assert.equal(response.status, 201, JSON.stringify(body));
    assert.match(body.data.referenceNumber, /^NGT-IHW-\d{4}-[A-Z0-9]{8}$/);
    return body.data.referenceNumber as string;
  };
  const rejected = async (fields: Record<string, unknown>, expected: string | RegExp, file?: Parameters<typeof send>[1], status = 400) => {
    const response = await send(fields, file);
    const body = await response.json().catch(() => ({}));
    assert.equal(response.status, status, JSON.stringify(body));
    assert.match(body.message ?? "", typeof expected === "string" ? new RegExp(expected) : expected);
  };
  const person = { name: "Asha Rao", mobile: "98765 43210", contactConsent: true };

  // JSON is not accepted: the endpoint takes the handoff's multipart form
  await counters().deleteMany({});
  assert.equal((await fetch(base + "/ihwe/2027/submissions", { method: "POST", headers: { Origin: site, "Content-Type": "application/json" },
    body: JSON.stringify({ fields: {} }) })).status, 415);
  // the old way in (/contact-enquiry with IHWE fields) is closed, so nothing skips these rules
  await counters().deleteMany({});
  assert.equal((await fetch(base + "/contact-enquiry", { method: "POST", headers: { Origin: site, "Content-Type": "application/json" }, body: JSON.stringify({
    guard: { formTicket, website: "" }, fields: { name: "Asha Rao", email: "old@example.test", enquiryType: "General Enquiry", message: "Hello", ihweFormId: "stall", ihweDetails: {} } }) })).status, 400);

  // Form Fields: the nine forms with valid values (optional fields left empty are allowed)
  const stall = { ...person, formId: "stall", organisation: "Herbal Labs", sector: "AYUSH & Traditional Medicine", country: "India",
    stallArea: "10–18 sq m", stallType: "Shell scheme", website: "https://herbal.example", message: "" };
  const stallReference = await saved(stall);
  // an international number keeps its country code; a separator-written Indian mobile becomes +91…
  await saved({ ...person, formId: "visitor", mobile: "+971 50 123 4567", visitDate: "2027-08-20", country: "United Arab Emirates", visitPurpose: "Business networking", city: "Dubai" });
  const partnerReference = await saved({ ...person, formId: "partner", organisation: "Global Wellness Assoc.", enquiryType: "International participation", interest: "Country pavilion" });
  await saved({ ...person, formId: "buyer", organisation: "Ayur Retail", participationType: "Buyer", sector: "Nutrition & Functional Foods", meetingDate: "2027-08-21" });
  const groupReference = await saved({ ...person, name: "Coordinator Nair", formId: "group", organisation: "Govt. Ayurveda College", groupSize: 45, visitDate: "2027-08-20", groupType: "School or college" });
  await saved({ ...person, formId: "general", subject: "Parking at Pragati Maidan", topic: "Venue and access", existingReference: stallReference, message: "Is parking available?" });
  await saved({ ...person, formId: "delegate", delegateCategory: "Researcher", discipline: "Unani", organisation: "AIIA" });
  const abstractReference = await saved({ ...person, formId: "abstract", affiliation: "AIIA New Delhi", track: "Ayurveda in Practice",
    abstractTitle: "Dinacharya and metabolic health", presentation: "Poster presentation" }, { field: "abstractFile", name: "abstract.docx", content: docx() });
  const png = await sharp({ create: { width: 40, height: 40, channels: 3, background: "#a63b21" } }).png().toBuffer();
  const awardReference = await saved({ ...person, formId: "award", nominee: "Dr. Meera Sen", awardCategory: "Research & Academia",
    nominationType: "Third-party nomination", nomineeWebsite: "http://meera.example", message: "Decades of research." }, { field: "supportingFile", name: "photo.png", content: png });
  await saved({ ...person, formId: "abstract", affiliation: "BHU", track: "Other", abstractTitle: "A PDF abstract" }, { field: "abstractFile", name: "paper.pdf", content: pdf });

  const visitor = await intake().findOne({ "data.formId": "visitor" });
  assert.equal(visitor?.mobile, "+971501234567");
  assert.equal(visitor?.data.enquiryType, ihweTopic);
  const stallRow = await intake().findOne({ reference: stallReference });
  assert.equal(stallRow?.mobile, "+919876543210");
  assert.equal(stallRow?.data.message, undefined);
  // the partner form's "Enquiry Type" is kept apart from the inbox topic
  const partner = await intake().findOne({ reference: partnerReference });
  assert.equal(partner?.data.partnerEnquiryType, "International participation");
  assert.equal(partner?.data.enquiryType, ihweTopic);

  // Field rules (QA sheet: missing fields, invalid input and consent, out-of-window dates, group size, files, website scheme)
  await rejected({ ...stall, contactConsent: false }, "contactConsent");
  await rejected({ ...stall, consent: false }, "consent");
  await rejected({ ...stall, organisation: "" }, "organisation");
  await rejected({ ...stall, sector: "Fashion" }, "sector");
  await rejected({ ...stall, country: "Atlantis" }, "country");
  await rejected({ ...stall, website: "ftp://herbal.example" }, "website");
  await rejected({ ...stall, mobile: "12345" }, "mobile");
  await rejected({ ...stall, mobile: "+1234567890123456" }, "mobile");
  await rejected({ ...person, formId: "visitor", visitDate: "2027-08-22" }, "visitDate");
  for (const groupSize of [0, 2.5, 10_001]) {
    await rejected({ ...person, formId: "group", organisation: "College", groupSize, visitDate: "2027-08-19" }, "groupSize");
  }
  await rejected({ ...person, formId: "general", subject: "Hello" }, "message");
  await rejected({ ...person, formId: "expo" }, "formId");
  await rejected({ ...stall, unknownField: "x" }, /Invalid fields/);
  const abstract = { ...person, formId: "abstract", affiliation: "AIIA", track: "Other", abstractTitle: "Title" };
  await rejected(abstract, "abstractFile");
  await rejected({ ...stall }, "abstractFile", { field: "abstractFile", name: "a.pdf", content: pdf });
  await rejected(abstract, "PDF, DOC or DOCX", { field: "abstractFile", name: "notes.txt", content: Buffer.from("plain text") });
  await rejected(abstract, "PDF, DOC or DOCX", { field: "abstractFile", name: "photo.png", content: png });
  await rejected(abstract, "complete PDF", { field: "abstractFile", name: "abstract.doc", content: pdf });
  await rejected(abstract, "macros", { field: "abstractFile", name: "abstract.docx", content: docx({ "word/vbaProject.bin": "VBA" }) });
  await rejected(abstract, "empty", { field: "abstractFile", name: "abstract.pdf", content: Buffer.alloc(0) });
  await rejected(abstract, "10 MB", { field: "abstractFile", name: "big.pdf", content: Buffer.concat([pdf, Buffer.alloc(10 * 1024 * 1024)]) }, 413);

  // Admin: IHWE has its own inbox; the Contact Us inbox does not mix it in; files open only through a signed staff link
  const topic = "?topic=" + encodeURIComponent(ihweTopic);
  assert.equal((await fetch(base + "/forms/admin/contact" + topic)).status, 401);
  const list = await (await admin("/forms/admin/contact" + topic)).json();
  assert.equal(list.total, 10);
  const general = await (await admin("/forms/admin/contact")).json();
  assert.equal(general.items.length, 0);
  const abstractRow = await intake().findOne({ reference: abstractReference });
  const detail = await (await admin("/forms/admin/contact/" + abstractRow!._id.toHexString())).json();
  assert.equal(detail.data.abstractFileName, "abstract.docx");
  assert.equal(detail.files.length, 1);
  const fileLink = "/forms/admin/contact/" + abstractRow!._id.toHexString() + "/files/" + detail.files[0];
  assert.equal((await fetch(base + fileLink, { method: "POST", headers: { Origin: "http://localhost:3003", "Content-Type": "application/json" }, body: "{}" })).status, 401);
  const { url } = await (await admin(fileLink, "POST", {})).json();
  const download = await fetch(base.replace(/\/api\/v1$/, "") + url);
  assert.equal(download.status, 200);
  assert.equal(download.headers.get("content-type"), "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  assert.match(download.headers.get("content-disposition") ?? "", /\.docx"$/);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), docx());
  const stored = await mongoose.connection.db!.collection("ngt_private_files").findOne({ _id: new ObjectId(detail.files[0]) });
  assert.match(stored?.encrypted, /^v1\./);
  // award images are re-encoded, so only pixels are kept
  const awardRow = await intake().findOne({ reference: awardReference });
  const image = await mongoose.connection.db!.collection("ngt_private_files").findOne({ _id: awardRow?.fileIds[0] });
  assert.equal(image?.contentType, "image/webp");

  // Messages: the approved copy with the submitted values; the staff link opens the record in the IHWE inbox
  const group = await intake().findOne({ reference: groupReference });
  assert.ok(group && isIhweRow(group as never));
  const messages = buildIhweNotifications(group as never, "https://admin.example");
  assert.equal(messages.applicantLetter.subject, `Group visit enquiry received | IHWE 2027 | ${groupReference}`);
  assert.match(messages.applicantWhatsapp, /group visit enquiry for Govt\. Ayurveda College at IHWE 2027\. You requested 20 August 2027 for 45 visitors\./);
  assert.match(messages.applicantWhatsapp, /Reference number NGT-IHW-/);
  assert.match(messages.staffWhatsapp, /Govt\. Ayurveda College requested a visit for 45 people on 20 August 2027\./);
  assert.match(messages.staffWhatsapp, new RegExp("Open submission https://admin\\.example/ihwe-2027\\?open=" + group!._id.toHexString()));
  assert.equal(messages.staffLetter.subject, `New group visit enquiry | ${groupReference}`);
  const partnerMessages = buildIhweNotifications(partner as never, "https://admin.example");
  assert.match(partnerMessages.applicantWhatsapp, /review your international participation request/);
  // empty optional staff fields are left out of the staff email
  const stallMessages = buildIhweNotifications({ ...stallRow, data: { ...stallRow!.data, stallArea: undefined } } as never, "https://admin.example");
  const stallRows = stallMessages.staffLetter.spec.sections?.[0]?.rows.flat().map(([label]) => label);
  assert.ok(stallRows && !stallRows.includes("Preferred stall area") && stallRows.includes("Stall type"));
  const delegate = await intake().findOne({ "data.formId": "delegate" });
  assert.match(buildIhweNotifications(delegate as never, "https://admin.example").applicantLetter.subject, /^Delegate registration received \| Arogya Sangoshthi \| NGT-IHW-/);
  assert.equal(ihweDate("2027-08-19"), "19 August 2027");
  // the bell links to the IHWE inbox
  const bell = await mongoose.connection.db!.collection("ngt_admin_notifications").findOne({ "entity.id": group!._id });
  assert.match(bell?.link ?? "", /^\/ihwe-2027\?open=/);
  assert.equal(bell?.title, "New IHWE 2027 group visit enquiry");
  // the shared choices file is the handoff's (249 countries, India first; 36 states and union territories)
  assert.equal(ihweChoices.country.length, 249);
  assert.equal(ihweChoices.country[0], "India");
  assert.equal(ihweChoices.state.length, 36);

  await mongoose.connection.db!.collection("ngt_site_pages").updateOne({ key: "healthWellnessExpo" },
    { $set: { "sections.upcomingEvent": { dates: "2–4 May 2028", venue: "Test Pavilion" } } }, { upsert: true });
  await rejected({ ...person, formId: "visitor", visitDate: "2027-08-19" }, "visitDate");
  const ref = await saved({ ...person, formId: "visitor", consent: true, visitDate: "2028-05-03" });
  const row = await intake().findOne({ reference: ref });
  assert.ok(row);
  const letter = buildIhweNotifications({ _id: row._id, reference: ref, name: person.name, kind: "contact", data: row.data }, "https://admin.example");
  assert.match(letter.applicantWhatsapp, /Test Pavilion/);
  assert.match(letter.applicantLetter.subject, /IHWE 2028/);
  assert.doesNotMatch(letter.applicantWhatsapp, /2027|Pragati/);
});

test("website sign-in binds a single-use challenge to a private profile and rejects stale edits", async () => {
  const post = (path: string, body: unknown, session = "", origin = site) => fetch(base + path, {
    method: "POST", headers: { Origin: origin, Cookie: session, "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const account = (action: string, session = "", body = {}) => post("/account/" + action, body, session);
  const number = "9000000001";
  const ticket = await fetch(base + "/forms/login/ticket", { headers: { Origin: site } });
  const { formTicket } = await ticket.json();
  const input = { formKind: "login", guard: { formTicket, website: "" }, mobile: number };
  assert.equal((await post("/otp/send-mobile-otp", input)).status, 200);
  assert.equal((await post("/otp/send-mobile-otp", input)).status, 429);
  const id = hmac(config.ACCESS_TOKEN_KEY, "website-login:+91" + number);
  const rows = mongoose.connection.db!.collection<{ _id: string; codeHash: string; verifiedAt?: Date; sentAt: Date; expiresAt: Date }>("ngt_public_otp");
  const code = String(randomInt(100000, 1000000));
  const login = { mobile: number, otp: code };
  const prepare = () => rows.updateOne({ _id: id }, { $set: { codeHash: hmac(config.ACCESS_TOKEN_KEY, id + ":" + code), sentAt: new Date() }, $unset: { verifiedAt: "" } });
  assert.equal((await prepare()).matchedCount, 1);
  assert.equal((await account("profile")).status, 401);
  assert.equal((await account("save")).status, 401);
  assert.equal((await post("/account/login", login, "", "")).status, 403);
  assert.equal((await account("login", "", { ...login, otp: "000000" })).status, 400);
  assert.equal((await post("/otp/verify-otp", login)).status, 400);
  const replies = await Promise.all([account("login", "", login), account("login", "", login)]);
  assert.deepEqual(replies.map(r => r.status).sort(), [200, 400]);
  const rawCookie = replies.find(r => r.ok)?.headers.get("set-cookie") ?? "";
  assert.match(rawCookie, /HttpOnly.*SameSite=Strict/i);
  const session = rawCookie.split(";")[0];
  const profile = await account("profile", session);
  assert.match(profile.headers.get("cache-control") ?? "", /no-store/);
  assert.deepEqual(await profile.json(), { name: "", city: "", version: 0 });
  const inputProfile = { name: "Test Visitor", city: "Test City", version: 0 };
  assert.equal((await account("save", session, { ...inputProfile, role: "staff" })).status, 400);
  assert.equal((await account("save", session, inputProfile)).status, 200);
  assert.equal((await account("save", session, inputProfile)).status, 409);
  assert.equal((await account("logout", session)).status, 200);
  assert.equal((await account("profile", session)).status, 401);
  await prepare();
  const next = await account("login", "", login);
  const newSession = next.headers.get("set-cookie")?.split(";")[0];
  assert.deepEqual(await (await account("profile", newSession)).json(), { ...inputProfile, version: 1 });
  await mongoose.connection.db!.collection("ngt_website_accounts").updateOne({}, { $set: { expiresAt: new Date(0) } });
  assert.equal((await account("profile", newSession)).status, 401);
  await prepare();
  await rows.updateOne({ _id: id }, { $set: { expiresAt: new Date(0) } });
  assert.equal((await account("login", "", login)).status, 400);
  let status = 0;
  for (let i = 0; i < 61 && status !== 429; i++) status = (await account("profile")).status;
  assert.equal(status, 429);
});
