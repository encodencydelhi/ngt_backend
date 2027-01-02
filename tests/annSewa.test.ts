import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import jwt from "jsonwebtoken";
import { ObjectId } from "mongodb";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import { adminSearchIndexes } from "../src/secure/adminSearch.ts";
import { annSewaInbox, annSewaTopic } from "../src/secure/annSewaIntake.ts";
import definitions from "../src/secure/annSewaForms.json" with { type: "json" };
import { embedEmailArtwork } from "../src/secure/emailLayout.ts";
import { buildAnnSewaMessage, initialAnnSewaDelivery } from "../src/secure/annSewaNotifications.ts";
import copy from "../src/secure/annSewaMessageCopy.json" with { type: "json" };
import { newTotp, packSecret, randomToken } from "../src/secure/crypto.ts";
import { loadConfig } from "../src/secure/env.ts";
import { formIndexes } from "../src/secure/forms.ts";
import { audits, database, secureIndexes, sessions, staff } from "../src/secure/store.ts";
// @ts-expect-error The Express entry point is JavaScript.
import { createApp } from "../server.js";
import { withHeroBanner } from "./withHeroBanner.ts";

const origin = "http://localhost:3003";
const key = "annSewa";
const pagePath = "/activities/missions/ann-sewa";
const endpoint = "/site-pages/" + key;
const config = loadConfig({
  WEBSITE_URL: "https://site.example.test",
  NODE_ENV: "test",
  HOST: "127.0.0.1",
  PORT: "8000",
  MONGO_URL: "mongodb://localhost/unused",
  ADMIN_ORIGIN: origin,
  CORS_ORIGINS: origin,
  COOKIE_NAME: "ngt-ann-sewa-test",
  COOKIE_SECURE: "false",
  COOKIE_SAME_SITE: "strict",
  ACCESS_TOKEN_KEY: randomBytes(32).toString("hex"),
  DATA_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
});
let memory: MongoMemoryServer;
let server: ReturnType<ReturnType<typeof createApp>["listen"]>;
let api: string;
let editorToken: string;
let viewerToken: string;

async function sessionToken(superAdmin: boolean) {
  const staffId = new ObjectId();
  const sid = new ObjectId();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 300_000);
  const username = superAdmin ? "ann-sewa-editor" : "ann-sewa-viewer";
  await staff().insertOne({
    _id: staffId, first_name: "Test", last_name: "Account", username, email: username + "@example.test",
    mobile: superAdmin ? "+910000000001" : "+910000000002", password: "unused", status: "Active", superAdmin,
    encryptedTotp: packSecret(newTotp(), config.DATA_ENCRYPTION_KEY, staffId.toHexString()), createdAt: now,
  });
  await sessions().insertOne({
    _id: sid, staffId, credentialVersion: 0, createdAt: now,
    digest: randomToken(), expiresAt, idleUntil: expiresAt, freshUntil: expiresAt,
  });
  return jwt.sign({ sid: sid.toHexString() }, Buffer.from(config.ACCESS_TOKEN_KEY, "hex"), {
    subject: staffId.toHexString(), algorithm: "HS256", issuer: "ngt-staff", audience: "ngt-admin", expiresIn: 300,
  });
}

before(async () => {
  memory = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  await mongoose.connect(memory.getUri("ngt_ann_sewa_test"));
  await Promise.all([secureIndexes(), formIndexes(), adminSearchIndexes()]);
  [editorToken, viewerToken] = await Promise.all([sessionToken(true), sessionToken(false)]);
  server = await new Promise((resolve) => {
    const running = createApp(config).listen(0, "127.0.0.1", () => resolve(running));
  });
  api = "http://127.0.0.1:" + server.address().port + "/api/v1";
});

after(async () => {
  server?.close();
  await mongoose.disconnect();
  await memory?.stop();
});

function request(path: string, token?: string, method = "GET", body?: unknown) {
  return fetch(api + path, {
    method,
    headers: { Origin: origin, ...(token && { Authorization: "Bearer " + token }), "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

test("Ann Sewa is listed in Pages & CMS, its defaults match the website copy and reading writes nothing", async () => {
  const response = await request(endpoint);
  assert.equal(response.status, 200);
  const { data: page } = await response.json();
  const defaults = JSON.parse(readFileSync(new URL("../src/models/site_pages/annSewaContent.json", import.meta.url), "utf8"));
  assert.equal(page.path, pagePath);
  assert.deepEqual(page.sections, withHeroBanner("annSewa", defaults));
  assert.equal(page.definition.sections.length, Object.keys(defaults).length);
  assert.equal(page.updatedBy, undefined);
  const list = await request("/site-pages", editorToken);
  assert.equal(list.status, 200);
  assert.ok((await list.json()).data.some((item: { key: string; path: string }) => item.key === key && item.path === pagePath));
  assert.equal(await database().collection("ngt_site_pages").countDocuments({ key }), 0);
});

test("Ann Sewa sections validate and save for an authorised editor only", async () => {
  const edit = endpoint + "/section/hero";
  const page = (await (await request(endpoint, editorToken)).json()).data;
  assert.equal((await request(edit, undefined, "PUT", page.sections.hero)).status, 401);
  assert.equal((await request(edit, viewerToken, "PUT", page.sections.hero)).status, 403);
  assert.equal((await request(edit, editorToken, "PUT", { ...page.sections.hero, image: "invalid-image" })).status, 400);
  assert.equal((await request(edit, editorToken, "PUT", { ...page.sections.hero, logoImage: "javascript:alert(1)" })).status, 400);
  for (const [sectionKey, section] of Object.entries(page.sections as Record<string, unknown>)) {
    const result = await request(endpoint + "/section/" + sectionKey, editorToken, "PUT", section);
    assert.equal(result.status, 200, sectionKey + " " + await result.text());
  }
  const description = "Edited Ann Sewa hero copy";
  assert.equal((await request(edit, editorToken, "PUT", { ...page.sections.hero, description })).status, 200);
  assert.equal((await (await request(endpoint)).json()).data.sections.hero.description, description);
  assert.ok(await audits().findOne({ action: "SITE_PAGE_SECTION_UPDATE", entityId: key }));
});

const option = (form: keyof typeof definitions.forms, field: string, index = 0) =>
  (definitions.forms[form].fields as { key: string; options?: string[] }[]).find((item) => item.key === field)!.options![index];
const common = { name: "Test Donor", mobile: "9000000000", city: "Test City", consent: true };
const values = {
  help: { ...common, state: "Test State", role: option("help", "role"), household: "4", need: "Household needs dry ration support" },
  donate: { ...common, mode: "Cash - coordinate with Trust", amount: "1500", frequency: option("donate", "frequency"), email: "donor@example.test" },
  goods: { ...common, items: "Rice and pulses", quantity: "10 kg", frequency: option("goods", "frequency", 2), message: "Expiry March 2027" },
  volunteer: { ...common, area: option("volunteer", "area", 1), availability: option("volunteer", "availability", 1) },
  csr: { ...common, email: "csr@example.test", org: "Test Organisation", type: option("csr", "type", 2), message: "Sponsor quarterly bag drives" },
  bag: { ...common, locality: "Fixture Nagar 201001", address: "House 1, Test Street", frequency: option("bag", "frequency", 1) },
  pickup: { ...common, locality: "Fixture Nagar 201001", bags: "2", address: "House 1, Test Street", message: "Evenings" },
};

test("all seven Ann Sewa forms validate, persist, deduplicate, reach the authorised inbox and global search", async () => {
  const submissionPath = "/ann-sewa/submissions";
  const inbox = "/forms/admin/contact";
  const scope = "?topic=" + encodeURIComponent(annSewaTopic);
  const { formTicket } = await (await request("/forms/contact/ticket")).json();
  const guard = { formTicket, website: "" };
  const submit = (form: string, fields: object, idempotencyKey = randomUUID()) =>
    request(submissionPath, undefined, "POST", { guard, fields: { form, fields, idempotencyKey } });

  // The honeypot is dropped silently; then the minimum fill time must pass
  assert.equal((await request(submissionPath, undefined, "POST", {
    guard: { ...guard, website: "filled" }, fields: { form: "help", idempotencyKey: randomUUID(), fields: values.help },
  })).status, 204);
  await new Promise((resolve) => setTimeout(resolve, 3100));
  assert.equal((await submit("help", { ...values.help, status: "CLOSED" })).status, 422);
  assert.equal((await submit("help", { ...values.help, consent: false })).status, 422);
  assert.equal((await submit("help", { ...values.help, household: "0" })).status, 422);
  assert.equal((await submit("help", { ...values.help, role: "Someone else" })).status, 422);
  assert.equal((await submit("help", { ...values.help, mobile: "12345" })).status, 422);
  assert.equal((await submit("csr", { ...values.csr, email: undefined })).status, 422);
  assert.equal((await submit("unknown", values.help)).status, 422);
  // Online gifts are paid through the donation checkout; this route only records cash enquiries
  const online = await submit("donate", { ...values.donate, mode: "Online payment" });
  assert.equal(online.status, 422);
  assert.match((await online.json()).message, /payment checkout/);

  const references = new Map<string, string>();
  for (const [form, fields] of Object.entries(values)) {
    const idempotencyKey = randomUUID();
    const response = await submit(form, fields, idempotencyKey);
    assert.equal(response.status, 201, form + " " + (response.ok ? "" : await response.text()));
    const { data } = await response.json();
    assert.equal(data.form, form);
    assert.match(data.reference, new RegExp("^NGT-" + definitions.forms[form as keyof typeof values].prefix + "-2026-"));
    references.set(data.reference, form);
    const retry = await submit(form, fields, idempotencyKey);
    assert.equal(retry.status, 200);
    assert.equal((await retry.json()).data.reference, data.reference);
    assert.equal((await submit(form, { ...fields, city: "Another City" }, idempotencyKey)).status, 409);
  }
  assert.equal(references.size, 7);

  assert.equal((await request(inbox + scope)).status, 401);
  assert.equal((await request(inbox + scope, viewerToken)).status, 403);
  const list = await request(inbox + scope, editorToken);
  assert.equal(list.status, 200);
  const records: { id: string; reference: string; requestType: string }[] = (await list.json()).items;
  assert.equal(records.length, 7);
  // Ann Sewa requests stay out of the general contact inbox
  assert.equal((await (await request(inbox, editorToken)).json()).total, 0);
  for (const record of records) {
    const entry = await (await request(inbox + "/" + record.id, editorToken)).json();
    const form = entry.data.form as keyof typeof values;
    const fields = values[form] as Record<string, unknown>;
    assert.equal(references.get(record.reference), form);
    assert.equal(entry.name, fields.name);
    assert.equal(entry.mobile, "+91" + fields.mobile);
    assert.equal(entry.email, fields.email ?? "");
    assert.equal(entry.data.consentWording, definitions.consent);
    for (const [field, value] of Object.entries(fields)) {
      if (["name", "email", "mobile"].includes(field)) continue;
      assert.deepEqual(entry.data[field], ["household", "bags", "amount"].includes(field) ? Number(value) : value, form + " " + field);
    }
    assert.ok(await audits().findOne({ action: "FORM_SUBMITTED", entityId: record.id }));
  }

  // Global header search: by reference and by locality, opening the Ann Sewa inbox; never without read permission
  const search = (token: string | undefined, query: string) =>
    request("/admin/search", token, "POST", { query, category: "forms" });
  assert.equal((await search(undefined, "Fixture Nagar")).status, 401);
  assert.equal((await search(viewerToken, "Fixture Nagar")).status, 403);
  const [reference] = references.keys();
  const byReference = (await (await search(editorToken, reference)).json()).results as { href: string; module: string; contact: string }[];
  const record = records.find((item) => item.reference === reference)!;
  assert.ok(byReference.some((row) => row.href === annSewaInbox + "?open=" + record.id && row.module === annSewaTopic));
  assert.ok(byReference.every((row) => !row.contact.includes("9000000000")));
  const byLocality = (await (await search(editorToken, "Fixture Nagar")).json()).results as { href: string }[];
  assert.equal(byLocality.length, 2);
  assert.ok(byLocality.every((row) => row.href.startsWith(annSewaInbox + "?open=")));

  // 15 accepted requests an hour from one address, then the limit applies
  for (let index = 0; index < 8; index++) assert.equal((await submit("help", values.help)).status, 201);
  assert.equal((await submit("help", values.help)).status, 429);
});

const row = (form: string, extra: Record<string, unknown> = {}) => ({
  _id: new ObjectId(),
  name: "Test Donor",
  reference: "NGT-AS-HLP-2026-ABCDEFGH",
  data: { form, consent: true, city: "Test City", ...extra },
});

test("every Ann Sewa form has its receipt and team alert, and the templates name only required answers", () => {
  assert.deepEqual(Object.keys(copy).sort(), Object.keys(definitions.forms).sort());
  const ids = new Set<string>();
  for (const [form, template] of Object.entries(copy)) {
    const fields = definitions.forms[form as keyof typeof definitions.forms].fields;
    const allowed = new Set(["name", "reference_no", ...fields.filter((field) => field.required).map((field) => field.key)]);
    for (const [part, text] of Object.entries(template)) {
      // Only the team's WhatsApp prints the link of the record; the email has a button
      for (const [, name] of text.matchAll(/\{\{([a-z_]+)\}\}/g)) assert.ok(allowed.has(name) || (part === "staffWhatsApp" && name === "record_url"), form + " uses " + name);
    }
    ids.add(template.visitorEmailId).add(template.staffEmailId);
  }
  assert.equal(ids.size, 14);
});

test("the 14 Ann Sewa emails fill completely in the shared layout and escape visitor text", () => {
  for (const form of Object.keys(copy)) {
    const visitor = buildAnnSewaMessage(row(form), "visitorEmail", config);
    assert.ok(visitor?.html, form + " visitor email");
    assert.doesNotMatch(visitor.subject + visitor.text + visitor.html, /\{\{[a-z_]*\}\}/, form);
    assert.match(visitor.subject, /NGT-AS-HLP-2026-ABCDEFGH/);
    assert.match(visitor.text, /^Dear Test Donor,/);
    assert.match(visitor.html, /Ann Sewa/);

    const staffMail = buildAnnSewaMessage(row(form, { mobile: "+919000000000" }), "staffEmail", config);
    assert.ok(staffMail?.html, form + " staff email");
    for (const html of [visitor.html, staffMail.html]) {
      const embedded = embedEmailArtwork(html);
      assert.equal(embedded.attachments.length, 2, form);
      for (const image of embedded.attachments) assert.ok(embedded.html.includes("cid:" + image.cid), form);
    }
    assert.match(staffMail.text, /City: Test City/);
    assert.doesNotMatch(staffMail.text + staffMail.html, /9000000000/, form);
    assert.match(staffMail.html, /\/ann-sewa-submissions\?open=[a-f\d]{24}/);

    const toVisitor = buildAnnSewaMessage(row(form), "visitorWhatsApp", config)!.text;
    assert.match(toVisitor, /^Dear Test Donor,[^{]*Reference: NGT-AS-HLP-2026-ABCDEFGH/, form);
    const toTeam = buildAnnSewaMessage(row(form, { mobile: "+919000000000" }), "staffWhatsApp", config)!.text;
    assert.match(toTeam, /NGT-AS-HLP-2026-ABCDEFGH[^{]*City: Test City[^{]*\/ann-sewa-submissions\?open=[a-f\d]{24}$/, form);
    assert.doesNotMatch(toTeam, /Test Donor|9000000000/, form);
  }
  assert.equal(buildAnnSewaMessage(row("help", { city: "" }), "staffEmail", config), null);
  assert.equal(buildAnnSewaMessage({ ...row("help"), name: "" }, "visitorEmail", config), null);
  assert.equal(buildAnnSewaMessage({ ...row("help"), data: { form: "unknown" } }, "visitorEmail", config), null);
  const html = buildAnnSewaMessage({ ...row("volunteer"), name: "<b>Ravi</b>" }, "visitorEmail", config)!.html ?? "";
  assert.doesNotMatch(html, /<b>Ravi<\/b>/);
  assert.match(html, /&lt;b&gt;Ravi&lt;\/b&gt;/);
});

test("Ann Sewa emails are queued only when enabled, with a visitor address, and with a staff recipient", () => {
  const now = new Date();
  const settings = { visitorEmail: true, visitorWhatsApp: true, teamEmail: true, teamWhatsApp: true };
  const live = { ...config, NODE_ENV: "development" as const, SMTP_HOST: "smtp.example.test", SMTP_FROM: "noreply@example.test", ANN_SEWA_STAFF_EMAIL: "team@example.test" };
  const job = { state: "pending", attempts: 0, nextAt: now };
  assert.deepEqual(initialAnnSewaDelivery(live, settings, { email: "donor@example.test", mobile: "", data: { consent: true } }, now), { visitorEmail: job, staffEmail: job });
  assert.deepEqual(initialAnnSewaDelivery(live, settings, { email: "", mobile: "", data: { consent: true } }, now), { staffEmail: job });
  assert.deepEqual(initialAnnSewaDelivery({ ...live, ANN_SEWA_STAFF_EMAIL: undefined, FORM_NOTIFY_EMAIL: undefined }, settings, { email: "donor@example.test", mobile: "", data: { consent: true } }, now), { visitorEmail: job });
  assert.deepEqual(initialAnnSewaDelivery(live, { ...settings, visitorEmail: false }, { email: "donor@example.test", mobile: "", data: { consent: true } }, now), { staffEmail: job });
  assert.deepEqual(initialAnnSewaDelivery({ ...live, SMTP_HOST: undefined }, settings, { email: "donor@example.test", mobile: "", data: { consent: true } }, now), {});
  assert.deepEqual(initialAnnSewaDelivery({ ...live, ANN_SEWA_NOTIFICATIONS_ENABLED: false }, settings, { email: "donor@example.test", mobile: "", data: { consent: true } }, now), {});
  assert.deepEqual(initialAnnSewaDelivery(config, settings, { email: "donor@example.test", mobile: "", data: { consent: true } }, now), {});

  const whatsapp = { ...live, SMTP_HOST: undefined, OPUS_API_KEY: "test-fixture", ANN_SEWA_STAFF_WHATSAPP: undefined, ADMIN_WHATSAPP_NUMBERS: ["9876543210"] };
  const request = { email: "", mobile: "+919123456780", data: { consent: true } };
  assert.deepEqual(initialAnnSewaDelivery(whatsapp, settings, request, now), { visitorWhatsApp: job, staffWhatsApp: job });
  assert.deepEqual(initialAnnSewaDelivery(whatsapp, settings, { ...request, mobile: "" }, now), { staffWhatsApp: job });
  assert.deepEqual(initialAnnSewaDelivery(whatsapp, settings, { ...request, data: {} }, now), { staffWhatsApp: job });
  assert.deepEqual(initialAnnSewaDelivery({ ...whatsapp, ADMIN_WHATSAPP_NUMBERS: [] }, settings, request, now), { visitorWhatsApp: job });
  assert.deepEqual(initialAnnSewaDelivery({ ...whatsapp, ADMIN_WHATSAPP_NUMBERS: [], ANN_SEWA_STAFF_WHATSAPP: "+919000000001" }, settings, request, now), { visitorWhatsApp: job, staffWhatsApp: job });
  assert.deepEqual(initialAnnSewaDelivery(whatsapp, { ...settings, visitorWhatsApp: false, teamWhatsApp: false }, request, now), {});
});
