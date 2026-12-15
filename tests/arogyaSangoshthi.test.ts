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

const key = "arogyaSangoshthi";
const pagePath = "/event/arogya-sangoshthi";
const endpoint = "/site-pages/" + key;
const origin = "http://localhost:3003";
const tokenKey = randomBytes(32).toString("hex");
const config = loadConfig({
  NODE_ENV: "test", HOST: "127.0.0.1", PORT: "8000", MONGO_URL: "mongodb://localhost/unused",
  ADMIN_ORIGIN: origin, CORS_ORIGINS: origin, TRUST_PROXY: "0", COOKIE_NAME: "ngt-arogya-test",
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
  await mongoose.connect(memory.getUri("ngt_arogya_test"));
  const staffId = new ObjectId();
  const sessionId = new ObjectId();
  const now = new Date();
  const until = new Date(now.getTime() + 120_000);
  await staff().insertOne({
    _id: staffId, first_name: "CMS", last_name: "Tester", username: "cms-tester", email: "cms@example.test",
    mobile: "+919123456702", password: await hashPassword("A test account password"), status: "Active", superAdmin: true,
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

test("seeds and migrates the event, preserves admin edits and serves the new page definition", async () => {
  const seeded = await fetch(api + endpoint);
  assert.equal(seeded.status, 200);
  const { data } = await seeded.json();
  assert.equal(data.definition.sections.length, 10);
  assert.equal(data.sections.hero.upcomingDates, "19–21 August 2027");
  assert.equal(data.sections.galleryRecap.items.length, 5);
  assert.equal(data.sections.faq.items.length, 10);
  assert.deepEqual((await pages().findOne({ key }))?.sections, data.sections);

  const previousHero = {
    isActive: true, title: "Arogya Sangoshthi", upcomingDates: "19–21 February 2027",
    image: "/event/arogya-sangoshthi/seminar-panel.webp", outdatedField: "Old default",
  };
  await pages().updateOne({ key }, {
    $set: {
      "sections.hero": { ...previousHero, title: "Edited conference title" },
      "defaults.hero": previousHero,
    },
    $unset: { "sections.faq": "" },
  });

  const { data: migrated } = await (await fetch(api + endpoint)).json();
  assert.equal(migrated.sections.hero.title, "Edited conference title");
  assert.equal(migrated.sections.hero.upcomingDates, "19–21 August 2027");
  assert.equal(
    migrated.sections.hero.image,
    "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797249251/site_pages/defaults/event/arogya-sangoshthi/hero-panel.webp",
  );
  assert.equal(migrated.sections.hero.outdatedField, undefined);
  assert.equal(migrated.sections.faq.items.length, 10);
  const { data: reread } = await (await fetch(api + endpoint)).json();
  assert.deepEqual(reread.sections, migrated.sections);
  assert.equal(reread.updatedAt, migrated.updatedAt);
});

test("saves CMS content and SEO, validates administrator requests and resets to the supplied website content", async () => {
  const { data: page } = await (await admin(endpoint)).json();
  const newQuestion = { category: "Registration", question: "Can I check the test programme?", answer: "This is a saved CMS answer." };
  const changed = { ...page.sections.faq, items: [newQuestion, ...page.sections.faq.items] };
  assert.equal((await fetch(api + endpoint + "/section/faq", {
    method: "PUT", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify(changed),
  })).status, 401);
  assert.equal((await admin(endpoint + "/section/faq", "PUT", { items: [] })).status, 400);
  assert.equal((await admin(endpoint + "/section/participation", "PUT", { deadlineDate: "2027-02-31" })).status, 400);
  assert.equal((await admin(endpoint + "/section/hero", "PUT", { primaryCtaHref: "javascript:void(0)" })).status, 400);
  assert.equal((await admin(endpoint + "/section/faq", "PUT", changed)).status, 200);
  assert.deepEqual((await pages().findOne({ key }))?.sections.faq.items[0], newQuestion);
  assert.deepEqual((await pages().findOne({ key }))?.sections.galleryRecap, page.sections.galleryRecap);

  const seo = {
    page_name: "Arogya Sangoshthi", page_path: pagePath, metaTitle: "Arogya Sangoshthi test",
    metaDescription: "Seminar information and registration.",
    open_graph: "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797249251/site_pages/defaults/event/arogya-sangoshthi/hero-panel.webp",
  };
  const createdSeo = await admin("/seo/create", "POST", seo);
  assert.equal(createdSeo.status, 201);
  const { data: savedSeo } = await createdSeo.json();
  assert.equal(savedSeo.open_graph, seo.open_graph);
  assert.equal((await admin("/seo/" + savedSeo._id, "PUT", { ...seo, metaTitle: "Arogya Sangoshthi updated" })).status, 200);

  assert.equal((await admin(endpoint + "/publish", "PUT", { status: "Draft", visibility: "Private" })).status, 200);
  const { data: unpublished } = await (await fetch(api + endpoint)).json();
  assert.deepEqual(unpublished.sections, {});
  assert.deepEqual((await (await admin(endpoint)).json()).data.sections.faq.items[0], newQuestion);
  assert.equal((await admin(endpoint + "/publish", "PUT", { status: "Published", visibility: "Public" })).status, 200);

  const { data: defaults } = await (await admin(endpoint + "/defaults")).json();
  const { data: reset } = await (await admin(endpoint + "/reset", "POST")).json();
  assert.deepEqual(reset, defaults.sections);
  assert.equal((await pages().findOne({ key }))?.sections.faq.items.length, 10);
});
