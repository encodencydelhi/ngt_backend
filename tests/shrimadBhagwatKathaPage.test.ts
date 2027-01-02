// Shrimad Bhagwat Katha page in Pages & CMS: seeded on first read with the approved text, every section saves its own
// approved content unchanged (so the admin editor never rejects the defaults), links and lists are validated, a Draft
// page shows nothing to the public, and a reset returns the approved text.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import jwt from "jsonwebtoken";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { loadConfig } from "../src/secure/env.ts";
import { hashPassword, newTotp, packSecret } from "../src/secure/crypto.ts";
import { sessions, staff } from "../src/secure/store.ts";
// @ts-expect-error The Express entry point is JavaScript.
import { createApp } from "../server.js";
import approved from "../src/models/site_pages/shrimadBhagwatKathaContent.json" with { type: "json" };
import { withHeroBanner } from "./withHeroBanner.ts";

const key = "shrimadBhagwatKatha";
const endpoint = "/site-pages/" + key;
const origin = "http://localhost:3003";
const tokenKey = randomBytes(32).toString("hex");
const config = loadConfig({
  WEBSITE_URL: "https://site.example.test",
  NODE_ENV: "test", HOST: "127.0.0.1", PORT: "8000", MONGO_URL: "mongodb://localhost/unused",
  ADMIN_ORIGIN: origin, CORS_ORIGINS: origin, TRUST_PROXY: "0", COOKIE_NAME: "ngt-katha-page-test",
  COOKIE_SECURE: "false", COOKIE_SAME_SITE: "strict", ACCESS_TOKEN_KEY: tokenKey,
  DATA_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
});
let memory: MongoMemoryServer;
let server: { close(): void; address(): { port: number } };
let api: string;
let token: string;

const pages = () => mongoose.connection.db!.collection("ngt_site_pages");

before(async () => {
  memory = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  await mongoose.connect(memory.getUri("ngt_katha_page_test"));
  const staffId = new ObjectId();
  const sessionId = new ObjectId();
  const now = new Date();
  const until = new Date(now.getTime() + 120_000);
  await staff().insertOne({
    _id: staffId, first_name: "CMS", last_name: "Tester", username: "cms-katha", email: "cms-katha@example.test",
    mobile: "+919123456703", password: await hashPassword("A test account password"), status: "Active", superAdmin: true,
    encryptedTotp: packSecret(newTotp(), config.DATA_ENCRYPTION_KEY, staffId.toHexString()), createdAt: now,
  });
  await sessions().insertOne({
    _id: sessionId, staffId, credentialVersion: 0, createdAt: now, digest: randomBytes(32).toString("hex"),
    expiresAt: until, idleUntil: until, freshUntil: until,
  });
  token = jwt.sign({ sid: sessionId.toHexString() }, Buffer.from(tokenKey, "hex"), {
    subject: staffId.toHexString(), algorithm: "HS256", issuer: "ngt-staff", audience: "ngt-admin", expiresIn: 120,
  });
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

function admin(path: string, method = "GET", body?: unknown) {
  return fetch(api + path, {
    method,
    headers: { Authorization: "Bearer " + token, Origin: origin, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

test("seeds the approved text and every section saves its approved content unchanged", async () => {
  const seeded = await fetch(api + endpoint);
  assert.equal(seeded.status, 200);
  const { data } = await seeded.json();
  assert.equal(data.definition.sections.length, Object.keys(approved).length);
  for (const [section, content] of Object.entries(withHeroBanner("shrimadBhagwatKatha", approved))) {
    assert.deepEqual(data.sections[section], { ...content, ...(data.sections[section].isActive !== undefined && { isActive: data.sections[section].isActive }) }, section);
    const saved = await admin(`${endpoint}/section/${section}`, "PUT", data.sections[section]);
    assert.equal(saved.status, 200, `${section}: ${await saved.text()}`);
  }
});

test("validates links, options and lists, hides a Draft page and resets to the approved text", async () => {
  const { data: page } = await (await admin(endpoint)).json();
  const archives = page.sections.archives;
  assert.equal((await admin(endpoint + "/section/archives", "PUT", { ...archives, photoHref: "javascript:alert(1)" })).status, 400);
  assert.equal((await admin(endpoint + "/section/archives", "PUT", { ...archives, photoImage: "https://evil.example/x.webp" })).status, 400);
  const join = page.sections.join;
  assert.equal((await admin(endpoint + "/section/join", "PUT", { ...join, items: [{ ...join.items[0], flow: "booking" }] })).status, 400);
  assert.equal((await admin(endpoint + "/section/faq", "PUT", { ...page.sections.faq, items: [] })).status, 400);

  const hero = { ...page.sections.hero, when: "May 2027" };
  assert.equal((await admin(endpoint + "/section/hero", "PUT", hero)).status, 200);
  assert.equal((await (await fetch(api + endpoint)).json()).data.sections.hero.when, "May 2027");

  assert.equal((await admin(endpoint + "/publish", "PUT", { status: "Draft", visibility: "Private" })).status, 200);
  assert.deepEqual((await (await fetch(api + endpoint)).json()).data.sections, {});
  assert.equal((await (await admin(endpoint)).json()).data.sections.hero.when, "May 2027");
  assert.equal((await admin(endpoint + "/publish", "PUT", { status: "Published", visibility: "Public" })).status, 200);

  await admin(endpoint + "/reset", "POST");
  assert.equal((await pages().findOne({ key }))?.sections.hero.when, approved.hero.when);
});
