import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import jwt from "jsonwebtoken";
import { ObjectId } from "mongodb";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import { newTotp, packSecret, randomToken } from "../src/secure/crypto.ts";
import { loadConfig } from "../src/secure/env.ts";
import { formIndexes } from "../src/secure/forms.ts";
import { icaTopic } from "../src/secure/icaIntake.ts";
import forms from "../src/secure/icaForms.json" with { type: "json" };
import { audits, database, secureIndexes, sessions, staff } from "../src/secure/store.ts";
// @ts-expect-error The Express entry point is JavaScript.
import { createApp } from "../server.js";
import { withHeroBanner } from "./withHeroBanner.ts";

const origin = "http://localhost:3003";
const key = "indianFolkTribalArt";
const pagePath = "/activities/missions/indian-folk-tribal-art";
const endpoint = "/site-pages/" + key;
const config = loadConfig({
  WEBSITE_URL: "https://site.example.test",
  NODE_ENV: "test",
  HOST: "127.0.0.1",
  PORT: "8000",
  MONGO_URL: "mongodb://localhost/unused",
  ADMIN_ORIGIN: origin,
  CORS_ORIGINS: origin,
  COOKIE_NAME: "ngt-ica-test",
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
  const expiresAt = new Date(now.getTime() + 120_000);
  const username = superAdmin ? "ica-editor" : "ica-viewer";
  await staff().insertOne({
    _id: staffId,
    first_name: "Test",
    last_name: "Account",
    username,
    email: username + "@example.test",
    mobile: superAdmin ? "+910000000001" : "+910000000002",
    password: "unused",
    status: "Active",
    superAdmin,
    encryptedTotp: packSecret(newTotp(), config.DATA_ENCRYPTION_KEY, staffId.toHexString()),
    createdAt: now,
  });
  await sessions().insertOne({
    _id: sid, staffId, credentialVersion: 0, createdAt: now,
    digest: randomToken(), expiresAt, idleUntil: expiresAt, freshUntil: expiresAt,
  });
  return jwt.sign({ sid: sid.toHexString() }, Buffer.from(config.ACCESS_TOKEN_KEY, "hex"), {
    subject: staffId.toHexString(), algorithm: "HS256", issuer: "ngt-staff", audience: "ngt-admin", expiresIn: 120,
  });
}

before(async () => {
  memory = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  await mongoose.connect(memory.getUri("ngt_ica_cms_test"));
  await Promise.all([secureIndexes(), formIndexes()]);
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

test("ICA is listed in Pages & CMS and public defaults are read-only", async () => {
  const response = await request(endpoint);
  assert.equal(response.status, 200);
  const { data: page } = await response.json();
  const defaults = JSON.parse(readFileSync(new URL("../src/models/site_pages/indianFolkTribalArtContent.json", import.meta.url), "utf8"));
  assert.equal(page.path, pagePath);
  assert.deepEqual(page.sections, withHeroBanner("indianFolkTribalArt", defaults));
  assert.equal(page.definition.sections.length, 18);
  assert.equal(page.updatedBy, undefined);
  assert.equal(page.defaults, undefined);
  const list = await request("/site-pages", editorToken);
  assert.equal(list.status, 200);
  assert.ok((await list.json()).data.some((item: { key: string; path: string }) => item.key === key && item.path === pagePath));
  assert.equal(await database().collection("ngt_site_pages").countDocuments({ key }), 0);
});

test("ICA sections validate, save and respect section and page visibility", async () => {
  const edit = endpoint + "/section/hero";
  const page = (await (await request(endpoint, editorToken)).json()).data;
  assert.equal((await request(edit, undefined, "PUT", page.sections.hero)).status, 401);
  assert.equal((await request(edit, viewerToken, "PUT", page.sections.hero)).status, 403);
  assert.equal((await request(edit, editorToken, "PUT", { ...page.sections.hero, image: "invalid-image" })).status, 400);
  for (const [sectionKey, section] of Object.entries(page.sections as Record<string, unknown>)) {
    const result = await request(endpoint + "/section/" + sectionKey, editorToken, "PUT", section);
    assert.equal(result.status, 200, sectionKey + " " + await result.text());
  }
  const description = "Edited ICA content";
  assert.equal((await request(edit, editorToken, "PUT", { ...page.sections.hero, description })).status, 200);
  assert.equal((await (await request(endpoint)).json()).data.sections.hero.description, description);
  assert.ok(await audits().findOne({ action: "SITE_PAGE_SECTION_UPDATE", entityId: key }));

  assert.equal((await request(edit, editorToken, "PUT", { ...page.sections.hero, description, isActive: false })).status, 200);
  assert.deepEqual((await (await request(endpoint)).json()).data.sections.hero, { isActive: false });
  assert.equal((await (await request(endpoint, editorToken)).json()).data.sections.hero.description, description);

  assert.equal((await request(endpoint + "/publish", editorToken, "PUT", { status: "Draft", visibility: "Private" })).status, 200);
  assert.deepEqual((await (await request(endpoint)).json()).data.sections, {});
  assert.equal((await (await request(endpoint, editorToken)).json()).data.sections.hero.description, description);
});

test("all six ICA forms persist their fields and appear in the authorised admin inbox", async () => {
  const submissionPath = pagePath.replace("/activities/missions", "") + "/submissions";
  const inbox = "/forms/admin/contact";
  const scope = "?topic=" + encodeURIComponent(icaTopic);
  const ticketResponse = await request("/forms/contact/ticket");
  assert.equal(ticketResponse.status, 200);
  const { formTicket } = await ticketResponse.json();
  const guard = { formTicket, website: "" };
  const common = { name: "Test Artist", phone: "9000000000", state: "Test State", district: "Test District", consent: true };
  const portfolio = "https://example.test/portfolio";
  const values = {
    artist: { ...common, art: "Folk painting", experience: "Learning / emerging", support: "Market access / livelihood",
      details: "Portfolio notes\nSecond line", portfolio },
    group: { ...common, group: "Test Collective", art: "Puppetry", members: "12", details: "Group profile", portfolio },
    opportunity: { ...common, org: "Test Event", kind: forms.opportunity.fields.find((field) => field.key === "kind")!.options![0],
      date: "2027-01-15", details: "Event requirements", email: "ica.fixture@office.example.test" },
    partner: { ...common, org: "Test Organisation", kind: forms.partner.fields.find((field) => field.key === "kind")!.options![0],
      details: "Partnership proposal" },
    volunteer: { ...common, interest: forms.volunteer.fields.find((field) => field.key === "interest")!.options![0],
      availability: forms.volunteer.fields.find((field) => field.key === "availability")!.options![0], details: "Volunteer experience" },
    support: { ...common, kind: forms.support.fields.find((field) => field.key === "kind")!.options![0], amount: "500", details: "Support details" },
  };
  const submit = (form: string, fields: object, idempotencyKey = randomUUID()) =>
    request(submissionPath, undefined, "POST", { guard, fields: { form, fields, idempotencyKey } });

  assert.equal((await request(submissionPath, undefined, "POST", {
    guard: { ...guard, website: "filled" }, fields: { form: "artist", idempotencyKey: randomUUID(), fields: values.artist },
  })).status, 204);
  await new Promise((resolve) => setTimeout(resolve, 3100));
  assert.equal((await submit("artist", { ...values.opportunity, email: "artist@example" })).status, 422);
  assert.equal((await submit("artist", { ...values.artist, status: "CLOSED" })).status, 422);
  assert.equal((await submit("artist", { ...values.artist, consent: false })).status, 422);
  assert.equal((await submit("opportunity", { ...values.opportunity, date: "2027-02-31" })).status, 422);
  assert.equal((await submit("group", { ...values.group, members: "0" })).status, 422);

  const references: string[] = [];
  for (const [form, fields] of Object.entries(values)) {
    const idempotencyKey = randomUUID();
    const response = await submit(form, fields, idempotencyKey);
    assert.equal(response.status, 201, form + " " + (response.ok ? "" : await response.text()));
    const { data } = await response.json();
    assert.equal(data.form, form);
    assert.match(data.reference, /^NGT-ICA-/);
    references.push(data.reference);
    const retry = await submit(form, fields, idempotencyKey);
    assert.equal(retry.status, 200);
    assert.equal((await retry.json()).data.reference, data.reference);
    assert.equal((await submit(form, { ...fields, district: "Updated District" }, idempotencyKey)).status, 409);
  }
  assert.equal(new Set(references).size, 6);
  assert.equal((await request(inbox + scope)).status, 401);
  assert.equal((await request(inbox + scope, viewerToken)).status, 403);
  assert.equal((await request(inbox + "?topic=Invalid", editorToken)).status, 400);
  const list = await request(inbox + scope, editorToken);
  assert.equal(list.status, 200);
  const records: { id: string; reference: string; requestType: string }[] = (await list.json()).items;
  assert.equal(records.length, 6);
  assert.deepEqual(new Set(records.map((record) => record.reference)), new Set(references));
  assert.equal((await (await request(inbox, editorToken)).json()).total, 0);
  for (const record of records) {
    assert.equal((await request(inbox + "/" + record.id, viewerToken)).status, 403);
    const entry = await (await request(inbox + "/" + record.id, editorToken)).json();
    const form = entry.data.form as keyof typeof values;
    const fields = values[form] as Record<string, unknown>;
    assert.equal(record.requestType, forms[form].title);
    assert.equal(entry.email, fields.email ?? "");
    assert.equal(entry.name, fields.name);
    assert.equal(entry.mobile, "+91" + fields.phone);
    for (const [key, value] of Object.entries(fields)) {
      if (["name", "email", "phone"].includes(key)) continue;
      assert.deepEqual(entry.data[key], ["members", "amount"].includes(key) ? Number(value) : value, form + " " + key);
    }
    assert.ok(await audits().findOne({ action: "FORM_SUBMITTED", entityId: record.id }));
  }

  for (let index = 0; index < 9; index++) {
    assert.equal((await submit("artist", values.artist)).status, 201);
  }
  assert.equal((await submit("artist", values.artist)).status, 429);
});
