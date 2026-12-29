import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import jwt from "jsonwebtoken";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { bdweConsent, bdweConsentVersion, bdweDefinitions, bdweForms, bdwePath, bdweTopic, type BdweForm } from "../src/secure/bdweIntake.ts";
import { loadIhexVisitDays } from "../src/secure/ihexEvent.ts";
import { parseIhexSubmission } from "../src/secure/ihexIntake.ts";
import { buildBdweMessage, initialBdweDelivery } from "../src/secure/bdweNotifications.ts";
import copy from "../src/secure/bdweMessageCopy.json" with { type: "json" };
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
  ADMIN_ORIGIN: adminOrigin, CORS_ORIGINS: publicOrigin + "," + adminOrigin, COOKIE_NAME: "ngt-bdwe-test",
  COOKIE_SECURE: "false", COOKIE_SAME_SITE: "strict", ACCESS_TOKEN_KEY: randomBytes(32).toString("hex"),
  DATA_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
});
let memory: MongoMemoryServer;
let server: { close(): void; address(): { port: number } };
let api: string;
let token: string;

before(async () => {
  memory = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  await mongoose.connect(memory.getUri("ngt_bdwe_test"));
  await Promise.all([secureIndexes(), formIndexes()]);
  const staffId = new ObjectId(), sid = new ObjectId(), now = new Date(), expiresAt = new Date(now.getTime() + 120_000);
  await staff().insertOne({ _id: staffId, first_name: "Expo", last_name: "Desk", username: "bdwe-staff",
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

type Upload = { field: string; name: string; content: Buffer };
async function submit(form: BdweForm, fields: Record<string, unknown>, options: { key?: string; file?: Upload; origin?: string } = {}) {
  await counters().deleteMany({});
  const timestamp = Date.now() - 3100, nonce = randomToken();
  const ticket = timestamp + "." + nonce + "." + hmac(config.ACCESS_TOKEN_KEY, "form:contact:" + publicOrigin + ":" + timestamp + ":" + nonce);
  const body = new FormData();
  body.set("fields", JSON.stringify({ form, idempotencyKey: options.key ?? randomUUID(), fields }));
  if (options.file) body.set(options.file.field, new Blob([new Uint8Array(options.file.content)]), options.file.name);
  return fetch(api + "/bdwe/submissions", {
    method: "POST", headers: { Origin: options.origin ?? publicOrigin, "X-Form-Ticket": ticket, "X-Form-Honeypot": "" }, body,
  });
}

const person = { email_address: "visitor@example.test", mobile_number: "+91 98765-43210", country: "India", consent: true };
/** One valid enquiry per form: every required field and a few optional ones */
const valid: Record<BdweForm, Record<string, unknown>> = {
  exhibitor: { ...person, full_name: "Asha Verma", organisation_brand: "Gram Udyog", exhibition_sector: "Women Empowerment",
    preferred_stall_area: "10–18 sq m", website: "www.example.org", exhibition_requirements: "Two tables and power." },
  visitor: { ...person, full_name: "Asha Verma", city: "Delhi", state_ut: "Delhi", purpose_of_interest: "Welfare awareness" },
  partnership: { ...person, full_name: "Asha Verma", organisation: "Example CSR", enquiry_type: "Sponsorship" },
  institutional: { ...person, full_name: "Asha Verma", company_institution: "Example Foundation",
    institution_type: "NGO / foundation", sector_of_interest: "Health & Social Welfare" },
  group: { ...person, coordinator_name: "Asha Verma", institution_group: "Mahila SHG", city: "Agra", group_type: "Self-help group", expected_group_size: "25" },
  general: { ...person, full_name: "Asha Verma", subject: "Stall question", enquiry_type: "General", message: "When is the next edition?" },
  knowledge: { ...person, full_name: "Asha Verma", delegate_category: bdweDefinitions.knowledge.fields.find(f => f.key === "delegate_category")!.options![0] },
  speaker: { ...person, full_name: "Asha Verma", organisation_institution: "Example University", proposed_session_topic: "Digital inclusion",
    expertise_area: "Education & Digital Inclusion", proposed_session_summary: "A session on access to digital services." },
  startup: { ...person, founder_contact_name: "Asha Verma", startup_organisation: "Example Labs", innovation_category: "MSME & Entrepreneurship",
    stage_of_development: "Pilot", innovation_summary: "Low-cost water filters for villages." },
};
const pdf = Buffer.from("%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n");

test("CMS page: seeded, every section saves unchanged, card actions are limited, publish gate", async () => {
  const path = "/site-pages/bharatDevelopmentWelfareExpo";
  const { data: page } = await (await fetch(api + path)).json();
  assert.equal(page.path, bdwePath);
  assert.equal(page.definition.sections.length, 18);
  assert.equal(page.sections.faqs.items.length, 10);
  assert.equal(page.sections.sectors.items.length, 8);
  // nothing in the defaults states a future date or the old wrong venue
  assert.ok(!/2026|2027|Bharat Mandapam/.test(JSON.stringify(page.sections)));
  for (const [key, section] of Object.entries(page.sections as Record<string, unknown>)) {
    const response = await admin(path + "/section/" + key, "PUT", section);
    assert.equal(response.status, 200, key + " " + await response.text());
  }
  const card = { ...page.sections.highlights.items[0], action: "javascript:alert(1)" };
  assert.equal((await admin(path + "/section/highlights", "PUT", { ...page.sections.highlights, items: [card] })).status, 400);
  const edited = { ...page.sections.highlights.items[0], title: "Exhibition Hall", action: "form:visitor" };
  assert.equal((await admin(path + "/section/highlights", "PUT", { ...page.sections.highlights, items: [edited] })).status, 200);
  const { data: updated } = await (await fetch(api + path)).json();
  assert.equal(updated.sections.highlights.items[0].action, "form:visitor");
  assert.equal((await admin(path + "/publish", "PUT", { status: "Draft", visibility: "Private" })).status, 200);
  assert.deepEqual((await (await fetch(api + path)).json()).data.sections, {});
  assert.equal((await admin(path + "/publish", "PUT", { status: "Published", visibility: "Public" })).status, 200);
});

test("expo pages: staff can change the date and contacts, and the forms' days follow the date", async () => {
  for (const [page, checksDate] of [["agritechInnovateIndia", true], ["indoHimalayanExpo", true], ["punjabHealthWellnessExpo", false], ["bharatDevelopmentWelfareExpo", false]] as const) {
    const path = "/site-pages/" + page;
    const { hero } = (await (await fetch(api + path)).json()).data.sections;
    assert.deepEqual([hero.phone, hero.email], ["+91 96549 00525", "info@namogange.org"]);
    const save = async (change: object) => (await admin(path + "/section/hero", "PUT", { ...hero, ...change })).status;
    assert.equal(await save({}), 200, page);
    assert.equal(await save({ phone: "", email: "" }), 200, page);
    assert.equal(await save({ phone: "12345" }), 400, page);
    assert.equal(await save({ email: "not-an-email" }), 400, page);
    if (checksDate) assert.equal(await save({ dates: "soon" }), 400, page);
    assert.equal(await save({ phone: "+91 91234 56789", email: "expo@example.test", ...(checksDate && { dates: "9–10 March 2028" }) }), 200, page);
    const saved = (await (await fetch(api + path)).json()).data.sections.hero;
    assert.deepEqual([saved.phone, saved.email], ["+91 91234 56789", "expo@example.test"]);
    assert.equal(await save({}), 200, page);
  }
  const group = (preferred_day: string) => ({ screen: "24", idempotencyKey: randomUUID(), fields: {
    full_name: "Asha Verma", email_address: "asha@example.test", mobile_number: "9123456789", city: "Agra", state_ut: "Uttar Pradesh", consent: true, preferred_day } });
  assert.deepEqual(await loadIhexVisitDays(), ["19 October 2027", "20 October 2027", "21 October 2027"]);
  assert.equal(parseIhexSubmission(group("20 October 2027")).data.preferred_day, "20 October 2027");
  const { hero } = (await (await fetch(api + "/site-pages/indoHimalayanExpo")).json()).data.sections;
  assert.equal((await admin("/site-pages/indoHimalayanExpo/section/hero", "PUT", { ...hero, dates: "9–10 March 2028" })).status, 200);
  const days = await loadIhexVisitDays();
  assert.deepEqual(days, ["9 March 2028", "10 March 2028"]);
  assert.equal(parseIhexSubmission(group("9 March 2028"), days).data.preferred_day, "9 March 2028");
  assert.throws(() => parseIhexSubmission(group("20 October 2027"), days), /preferred_day/);
});

test("nine forms: server rules name the invalid fields; origin and consent are enforced", async () => {
  const cases: Array<[BdweForm, Record<string, unknown>, string]> = [
    ["exhibitor", { ...valid.exhibitor, exhibition_sector: "Space travel" }, "exhibition_sector"],
    ["visitor", { ...valid.visitor, mobile_number: "12345" }, "mobile_number"],
    ["visitor", { ...valid.visitor, email_address: "not-an-email" }, "email_address"],
    ["partnership", { ...valid.partnership, website: "ftp://example.org" }, "website"],
    ["group", { ...valid.group, expected_group_size: "0" }, "expected_group_size"],
    ["group", { ...valid.group, expected_group_size: "10001" }, "expected_group_size"],
    ["general", { ...valid.general, message: "   " }, "message"],
    ["general", { ...valid.general, consent: false }, "consent"],
    ["visitor", { ...valid.visitor, unexpected: "x" }, "unexpected"],
    ["speaker", { ...valid.speaker, proposed_session_summary: "x".repeat(1501) }, "proposed_session_summary"],
  ];
  for (const [form, fields, key] of cases) {
    const response = await submit(form, fields);
    assert.equal(response.status, 422, form + " " + key);
    assert.match((await response.json()).message, new RegExp("Invalid fields: .*" + key));
  }
  assert.equal((await submit("visitor", valid.visitor, { origin: "http://localhost:9999" })).status, 403);
  // a file only on a form that has a file field, in that field, of an allowed type
  assert.equal((await submit("visitor", valid.visitor, { file: { field: "profile_supporting_file", name: "a.pdf", content: pdf } })).status, 422);
  assert.equal((await submit("speaker", valid.speaker, { file: { field: "presentation_brochure", name: "a.pdf", content: pdf } })).status, 422);
  assert.equal((await submit("speaker", valid.speaker, { file: { field: "profile_supporting_file", name: "a.exe", content: pdf } })).status, 422);
  assert.equal((await submit("speaker", valid.speaker, { file: { field: "profile_supporting_file", name: "a.pdf", content: Buffer.alloc(5 * 1024 * 1024 + 1) } })).status, 413);
});

test("each form saves with a sequential BDWE-ENQ reference; retries return the original", async () => {
  const references: string[] = [];
  for (const form of bdweForms) {
    const response = await submit(form, valid[form]);
    const body = await response.json();
    assert.equal(response.status, 201, form + " " + JSON.stringify(body));
    assert.match(body.data.reference, /^BDWE-ENQ-\d{5,}$/);
    assert.equal(body.data.enquiryType, bdweDefinitions[form].name);
    references.push(body.data.reference);
  }
  const numbers = references.map(reference => Number(reference.slice(9)));
  assert.deepEqual(numbers, numbers.map((_, index) => numbers[0] + index));

  const key = randomUUID();
  const responses = await Promise.all([submit("visitor", valid.visitor, { key }), submit("visitor", valid.visitor, { key })]);
  assert.deepEqual(responses.map(response => response.status).sort(), [200, 201]);
  const [first, second] = await Promise.all(responses.map(response => response.json()));
  assert.equal(first.data.reference, second.data.reference);
  assert.equal((await submit("visitor", { ...valid.visitor, city: "Mumbai" }, { key })).status, 409);
});

test("speaker file is stored privately; own inbox, consent record, kept out of the general inbox", async () => {
  const response = await submit("speaker", { ...valid.speaker, whatsappOptIn: true }, { file: { field: "profile_supporting_file", name: "profile.pdf", content: pdf } });
  assert.equal(response.status, 201);
  const { data } = await response.json();
  const topic = "?topic=" + encodeURIComponent(bdweTopic);
  const list = await (await admin("/forms/admin/contact" + topic + "&limit=50")).json();
  const item = list.items.find((entry: { reference: string }) => entry.reference === data.reference);
  assert.ok(item);
  const detail = await (await admin("/forms/admin/contact/" + item.id)).json();
  assert.equal(detail.data.requestType, "Speaker Enquiry");
  assert.equal(detail.data.queue, "Speaker Coordination");
  assert.equal(detail.data.profile_supporting_file_name, "profile.pdf");
  assert.equal(detail.data.mobile_number, "+919876543210");
  assert.equal(detail.data.consentVersion, bdweConsentVersion);
  assert.equal(detail.data.consentWording, bdweConsent);
  assert.equal(detail.data.whatsappOptIn, true);
  assert.equal(detail.files.length, 1);
  const general = await (await admin("/forms/admin/contact?limit=50")).json();
  assert.ok(!general.items.some((entry: { reference: string }) => entry.reference.startsWith("BDWE-")));
});

test("the 36 templates fill completely; staff alerts carry no personal details", () => {
  const row = { _id: new ObjectId(), name: "Asha Verma", reference: "BDWE-ENQ-00042", data: {} as Record<string, unknown> };
  let count = 0;
  for (const form of bdweForms) {
    row.data = { form };
    for (const channel of ["visitorEmail", "visitorWhatsApp", "staffEmail", "staffWhatsApp"] as const) {
      const message = buildBdweMessage(row, channel, config);
      assert.ok(message, form + " " + channel);
      assert.ok(!/\{\{|\}\}/.test(message.subject + message.text));
      assert.ok(message.text.includes(row.reference));
      assert.ok(!/enquiry enquiry/i.test(message.subject + message.text));
      if (channel.startsWith("staff")) assert.ok(!message.text.includes("Asha"));
      if (channel === "staffEmail") assert.ok(message.text.includes("/bharat-development-welfare-expo-submissions?open=" + row._id.toHexString()));
      if (channel.startsWith("visitor")) assert.ok(message.text.includes("Asha Verma"));
      assert.equal(message.id, copy[form][(channel + "Id") as "visitorEmailId"]);
      count++;
    }
  }
  assert.equal(count, 36);
});

test("visitor WhatsApp is queued only with the separate opt-in", () => {
  const live = { ...config, NODE_ENV: "production" as const, BDWE_NOTIFICATIONS_ENABLED: true, SMTP_HOST: "smtp.example.test", SMTP_FROM: "web@example.test",
    OPUS_API_KEY: "key", BDWE_STAFF_EMAIL: "expo@example.test", BDWE_STAFF_WHATSAPP: "+919000000000" };
  const settings = { visitorEmail: true, visitorWhatsApp: true, teamEmail: true, teamWhatsApp: true };
  const now = new Date();
  const without = initialBdweDelivery(live, settings, { email: "a@example.test", data: { consent: true, whatsappOptIn: false } }, now);
  assert.deepEqual(Object.keys(without).sort(), ["staffEmail", "staffWhatsApp", "visitorEmail"]);
  const withOptIn = initialBdweDelivery(live, settings, { email: "a@example.test", data: { consent: true, whatsappOptIn: true } }, now);
  assert.ok(withOptIn.visitorWhatsApp);
});
