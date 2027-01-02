import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import jwt from "jsonwebtoken";
import { ObjectId } from "mongodb";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import { newTotp, packSecret, randomToken } from "../src/secure/crypto.ts";
import { loadConfig } from "../src/secure/env.ts";
import { formIndexes } from "../src/secure/forms.ts";
import { audits, database, secureIndexes, sessions, staff } from "../src/secure/store.ts";
// @ts-expect-error The Express entry point is JavaScript.
import { createApp } from "../server.js";
import { withHeroBanner } from "./withHeroBanner.ts";

const origin = "http://localhost:3003";
const key = "icoa";
const pagePath = "/activities/missions/icoa";
const endpoint = "/site-pages/" + key;
const config = loadConfig({
  WEBSITE_URL: "https://site.example.test",
  NODE_ENV: "test",
  HOST: "127.0.0.1",
  PORT: "8000",
  MONGO_URL: "mongodb://localhost/unused",
  ADMIN_ORIGIN: origin,
  CORS_ORIGINS: origin,
  COOKIE_NAME: "ngt-icoa-cms-test",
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
  const username = superAdmin ? "icoa-editor" : "icoa-viewer";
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
  await mongoose.connect(memory.getUri("ngt_icoa_cms_test"));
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

test("ICOA is listed in Pages & CMS, its defaults match the website copy and reading writes nothing", async () => {
  const response = await request(endpoint);
  assert.equal(response.status, 200);
  const { data: page } = await response.json();
  const defaults = JSON.parse(readFileSync(new URL("../src/models/site_pages/icoaContent.json", import.meta.url), "utf8"));
  assert.equal(page.path, pagePath);
  assert.deepEqual(page.sections, withHeroBanner("icoa", defaults));
  assert.equal(page.definition.sections.length, Object.keys(defaults).length);
  assert.equal(page.updatedBy, undefined);
  const list = await request("/site-pages", editorToken);
  assert.equal(list.status, 200);
  assert.ok((await list.json()).data.some((item: { key: string; path: string }) => item.key === key && item.path === pagePath));
  assert.equal(await database().collection("ngt_site_pages").countDocuments({ key }), 0);
});

test("ICOA sections validate, save for an authorised editor only and respect visibility", async (t) => {
  const edit = endpoint + "/section/hero";
  const page = (await (await request(endpoint, editorToken)).json()).data;
  assert.equal((await request(edit, undefined, "PUT", page.sections.hero)).status, 401);
  assert.equal((await request(edit, viewerToken, "PUT", page.sections.hero)).status, 403);
  assert.equal((await request(edit, editorToken, "PUT", { ...page.sections.hero, image: "invalid-image" })).status, 400);
  assert.equal((await request(edit, editorToken, "PUT", { ...page.sections.hero, logoImage: "javascript:alert(1)" })).status, 400);
  assert.equal((await request(edit, editorToken, "PUT", { ...page.sections.hero, heading: "" })).status, 400);
  const links = page.sections.quickLinks;
  assert.equal((await request(endpoint + "/section/quickLinks", editorToken, "PUT",
    { ...links, items: [{ ...links.items[0], target: "javascript:alert(1)" }, ...links.items.slice(1)] })).status, 400);
  for (const [sectionKey, section] of Object.entries(page.sections as Record<string, unknown>)) {
    const result = await request(endpoint + "/section/" + sectionKey, editorToken, "PUT", section);
    assert.equal(result.status, 200, sectionKey + " " + await result.text());
  }
  await t.test("the public page refreshes old AYUSH card copy and keeps editor changes", async () => {
    const pages = database().collection("ngt_site_pages");
    const oldText = "Indian traditional system of medicine";
    const editedText = "Custom copy for the Yoga and Naturopathy card";
    await pages.updateOne({ key }, { $set: {
      "sections.systems.items.0.text": oldText,
      "sections.systems.items.1.text": editedText,
    } });
    const response = await request(endpoint);
    assert.equal(response.status, 200);
    const { data } = await response.json();
    assert.equal(data.sections.systems.items[0].text, page.sections.systems.items[0].text);
    assert.equal(data.sections.systems.items[1].text, editedText);
    assert.equal((await pages.findOne({ key }))?.sections.systems.items[0].text, oldText);
  });
  const lead = "Edited ICOA hero copy";
  assert.equal((await request(edit, editorToken, "PUT", { ...page.sections.hero, lead })).status, 200);
  assert.equal((await (await request(endpoint)).json()).data.sections.hero.lead, lead);
  assert.ok(await audits().findOne({ action: "SITE_PAGE_SECTION_UPDATE", entityId: key }));

  assert.equal((await request(edit, editorToken, "PUT", { ...page.sections.hero, lead, isActive: false })).status, 200);
  assert.deepEqual((await (await request(endpoint)).json()).data.sections.hero, { isActive: false });
  assert.equal((await (await request(endpoint, editorToken)).json()).data.sections.hero.lead, lead);

  assert.equal((await request(endpoint + "/publish", editorToken, "PUT", { status: "Draft", visibility: "Private" })).status, 200);
  assert.deepEqual((await (await request(endpoint)).json()).data.sections, {});
});
