import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import jwt from "jsonwebtoken";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { loadConfig } from "../src/secure/env.ts";
import { newTotp, packSecret, randomToken } from "../src/secure/crypto.ts";
import { secureIndexes, sessions, staff } from "../src/secure/store.ts";
// @ts-expect-error The Express entry point is JavaScript.
import { createApp } from "../server.js";

// Moksha Sewa mission page: information and direct redirection to mokshasewa.org only (Direct Redirection Handoff).

const publicOrigin = "http://localhost:3002";
const adminOrigin = "http://localhost:3003";
const config = loadConfig({
  WEBSITE_URL: "https://site.example.test",
  NODE_ENV: "test",
  HOST: "127.0.0.1",
  PORT: "8000",
  MONGO_URL: "mongodb://localhost/unused",
  ADMIN_ORIGIN: adminOrigin,
  CORS_ORIGINS: publicOrigin + "," + adminOrigin,
  TRUST_PROXY: "127.0.0.1",
  COOKIE_NAME: "ngt-moksha-test",
  COOKIE_SECURE: "false",
  COOKIE_SAME_SITE: "strict",
  ACCESS_TOKEN_KEY: randomBytes(32).toString("hex"),
  DATA_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
});
let memory: MongoMemoryServer;
let server: { close(): void; address(): { port: number } };
let api: string;
let token: string;
let limitedToken: string;

before(async () => {
  memory = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  await mongoose.connect(memory.getUri("ngt_moksha_test"));
  await secureIndexes();
  const sign = async (superAdmin: boolean, username: string) => {
    const staffId = new ObjectId(),
      sid = new ObjectId(),
      now = new Date(),
      expiresAt = new Date(now.getTime() + 120_000);
    await staff().insertOne({
      _id: staffId,
      first_name: "Sewa",
      last_name: "Desk",
      username,
      email: username + "@example.test",
      mobile: "+919123456702",
      password: "unused",
      status: "Active",
      superAdmin,
      encryptedTotp: packSecret(newTotp(), config.DATA_ENCRYPTION_KEY, staffId.toHexString()),
      createdAt: now,
    });
    await sessions().insertOne({ _id: sid, staffId, credentialVersion: 0, createdAt: now, digest: randomToken(), expiresAt, idleUntil: expiresAt, freshUntil: expiresAt });
    return jwt.sign({ sid: sid.toHexString() }, Buffer.from(config.ACCESS_TOKEN_KEY, "hex"), {
      subject: staffId.toHexString(),
      algorithm: "HS256",
      issuer: "ngt-staff",
      audience: "ngt-admin",
      expiresIn: 120,
    });
  };
  token = await sign(true, "moksha-staff");
  limitedToken = await sign(false, "moksha-no-role");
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

function admin(path: string, method = "GET", body?: unknown, bearer = token) {
  return fetch(api + path, {
    method,
    headers: { Authorization: "Bearer " + bearer, Origin: adminOrigin, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const path = "/site-pages/mokshaSewa";
const sectionKeys = [
  "about",
  "commitment",
  "donation",
  "eligibility",
  "faqs",
  "helpBar",
  "helpCentre",
  "hero",
  "join",
  "ourWork",
  "partnerships",
  "process",
  "quickLinks",
  "serviceArea",
  "services",
  "unclaimed",
  "volunteer",
];

/** Every link value in the content, at any depth */
function links(value: unknown, key = ""): string[] {
  if (typeof value === "string") return /(?:Href|Target)$/.test(key) ? [value] : [];
  if (Array.isArray(value)) return value.flatMap(item => links(item, key));
  if (value && typeof value === "object") return Object.entries(value).flatMap(([name, item]) => links(item, name));
  return [];
}

test("the website fallback copy is byte-identical to the CMS defaults", () => {
  const backend = readFileSync(new URL("../src/models/site_pages/mokshaSewaContent.json", import.meta.url), "utf8");
  const website = new URL("../../ngt_frontend/components/missions/moksha-sewa/mokshaSewaContent.json", import.meta.url);
  let copy: string;
  try {
    copy = readFileSync(website, "utf8");
  } catch {
    return; // The website repository is not checked out beside this one (CI)
  }
  assert.equal(copy, backend);
});

test("Pages & CMS serves every section of the Moksha Sewa page; reading it writes nothing", async () => {
  const response = await fetch(api + path);
  assert.equal(response.status, 200);
  const { data: page } = await response.json();
  assert.equal(page.path, "/activities/missions/moksha-sewa");
  assert.deepEqual(Object.keys(page.sections).sort(), sectionKeys);
  assert.equal(page.definition.sections.length, sectionKeys.length);
  assert.equal(page.sections.faqs.items.length, 10);
  assert.ok(!/illustrative/i.test(JSON.stringify(page.sections)));
  assert.equal(await mongoose.connection.db!.collection("ngt_site_pages").countDocuments({ key: "mokshaSewa" }), 0);
  const list = await (await admin("/site-pages")).json();
  assert.ok(list.data.some((item: { key: string; path: string }) => item.key === "mokshaSewa" && item.path === "/activities/missions/moksha-sewa"));
});

test("direct redirection: every link goes to mokshasewa.org, the helpline or a page anchor; no form or message settings", async () => {
  const { data: page } = await (await fetch(api + path)).json();
  const all = links(page.sections);
  assert.equal(all.length, 35);
  for (const href of all) assert.match(href, /^(?:https:\/\/mokshasewa\.org(?:\/[a-z/-]*)?|tel:\+919220147229|#[a-z-]+)$/, href);
  assert.ok(all.includes("https://mokshasewa.org/request-help"));
  assert.ok(all.includes("https://mokshasewa.org/donation"));
  assert.ok(all.includes("https://mokshasewa.org/partnership"));
  // The handoff forbids local forms, confirmations and NGT messages on this page
  const text = JSON.stringify(page.sections);
  assert.ok(!/"form"|"forms"|consent|whatsapp|reference_no/i.test(text));
  assert.equal(page.sections.forms, undefined);
});

test("staff save each section unchanged; unsafe links, photos and empty required text are refused", async () => {
  const { data: page } = await (await fetch(api + path)).json();
  assert.equal((await fetch(api + path + "/section/hero", { method: "PUT", headers: { Origin: adminOrigin, "Content-Type": "application/json" }, body: "{}" })).status, 401);
  assert.equal((await admin(path + "/section/hero", "PUT", page.sections.hero, limitedToken)).status, 403);
  for (const key of sectionKeys) {
    const response = await admin(path + "/section/" + key, "PUT", page.sections[key]);
    assert.equal(response.status, 200, key + " " + (await response.text()));
  }
  assert.ok(await mongoose.connection.db!.collection("ngt_audit_events").findOne({ action: "SITE_PAGE_SECTION_UPDATE", entityId: "mokshaSewa" }));

  const save = (section: string, value: unknown) => admin(path + "/section/" + section, "PUT", value);
  const { hero, eligibility, faqs, helpBar } = page.sections;
  assert.equal((await save("hero", { ...hero, requestCtaHref: "javascript:alert(1)" })).status, 400);
  assert.equal((await save("hero", { ...hero, donateCtaHref: "//evil.example/donate" })).status, 400);
  assert.equal((await save("hero", { ...hero, donateCtaHref: "https://user:pass@mokshasewa.org/donation" })).status, 400);
  assert.equal((await save("hero", { ...hero, image: "https://example.com/photo.webp" })).status, 400);
  assert.equal((await save("helpBar", { ...helpBar, ctaHref: "data:text/html,hi" })).status, 400);
  assert.equal((await save("eligibility", { ...eligibility, items: [{ ...eligibility.items[0], ctaHref: "javascript:void(0)" }] })).status, 400);
  assert.equal((await save("eligibility", { ...eligibility, heading: "   " })).status, 400);
  assert.equal((await save("faqs", { ...faqs, items: [faqs.items[0], faqs.items[0]] })).status, 400);

  assert.equal((await save("hero", { ...hero, subtitle: "A dignified farewell for every life" })).status, 200);
  assert.equal((await (await fetch(api + path)).json()).data.sections.hero.subtitle, "A dignified farewell for every life");
});
