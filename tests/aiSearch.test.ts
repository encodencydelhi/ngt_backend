import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import jwt from "jsonwebtoken";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { newTotp, packSecret, randomToken } from "../src/secure/crypto.ts";
import { loadConfig } from "../src/secure/env.ts";
import { seoIndexes } from "../src/secure/seo/store.ts";
import { audits, database, secureIndexes, sessions, staff } from "../src/secure/store.ts";
// @ts-expect-error The Express entry point is JavaScript.
import { createApp } from "../server.js";

const origin = "http://localhost:3003";
const config = loadConfig({
  WEBSITE_URL: "https://site.example.test",
  NGT_SSR_READ_KEY: randomBytes(32).toString("hex"),
  NODE_ENV: "test",
  HOST: "127.0.0.1",
  PORT: "8000",
  MONGO_URL: "mongodb://localhost/unused",
  ADMIN_ORIGIN: origin,
  CORS_ORIGINS: origin,
  COOKIE_NAME: "ngt-ai-search-test",
  COOKIE_SECURE: "false",
  COOKIE_SAME_SITE: "strict",
  ACCESS_TOKEN_KEY: randomBytes(32).toString("hex"),
  DATA_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
});
let memory: MongoMemoryServer;
let server: { close(): void; address(): { port: number } };
let api: string;
let editorToken: string;
let viewerToken: string;

async function sessionToken(superAdmin: boolean) {
  const staffId = new ObjectId();
  const sid = new ObjectId();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 120_000);
  const username = superAdmin ? "seo-editor" : "seo-viewer";
  await staff().insertOne({
    _id: staffId,
    first_name: "Test",
    last_name: "Account",
    username,
    email: username + "@example.test",
    mobile: superAdmin ? "+910000000011" : "+910000000012",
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
}

before(async () => {
  memory = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  await mongoose.connect(memory.getUri("ngt_ai_search_test"));
  await Promise.all([secureIndexes(), seoIndexes()]);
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

function call(path: string, token: string | null, method = "GET", body?: unknown) {
  const headers: Record<string, string> = { Origin: origin, "Content-Type": "application/json" };
  if (token) headers.Authorization = "Bearer " + token;
  return fetch(api + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}
const lastAudit = (action: string) => audits().findOne({ action }, { sort: { at: -1 } });


import { asOwnPage, ownAddress, withoutServerChecks } from "../src/secure/seo/audit/localSite.ts";
import { parseHtml } from "../src/secure/seo/audit/crawler.service.ts";
import { pageFindings } from "../src/secure/seo/audit/pageFindings.service.ts";
import { sitemapHost } from "../src/secure/seo/audit/sitemapRoutes.ts";
import { currentSearchText } from "../src/secure/seo/searchText.ts";
// @ts-expect-error The page defaults are JavaScript.
import { SITE_PAGE_DEFAULTS } from "../src/models/site_pages/sitePageDefaults.js";

const data = async (path: string, token: string | null = null) => (await (await call(path, token)).json()).data;
const pages = () => database().collection("ngt_site_pages");

test("only staff with the right permission see or change what AI assistants may read", async () => {
  const body = { blockedBots: [], llmsTxt: "", revision: 0 };
  for (const [method, sent] of [["GET", undefined], ["PUT", body]] as const) {
    assert.equal((await call("/seo-settings/ai-search", null, method, sent)).status, 401);
    assert.equal((await call("/seo-settings/ai-search", viewerToken, method, sent)).status, 403);
  }
  for (const wrong of [{ ...body, blockedBots: ["UnknownBot"] }, { ...body, extra: true }, { ...body, revision: -1 }, { ...body, llmsTxt: "x".repeat(60_000) }]) {
    assert.equal((await call("/seo-settings/ai-search", editorToken, "PUT", wrong)).status, 400, JSON.stringify(wrong).slice(0, 80));
  }
});

test("every AI bot may read the site until staff block one, and an outdated save is refused", async () => {
  const first = await data("/public/ai-bots");
  assert.deepEqual(first.blocked, []);
  for (const bot of ["GPTBot", "OAI-SearchBot", "ClaudeBot", "PerplexityBot", "Google-Extended"]) assert.ok(first.allowed.includes(bot), bot);

  const saved = await call("/seo-settings/ai-search", editorToken, "PUT", { blockedBots: ["GPTBot"], llmsTxt: "", revision: 0 });
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).data.revision, 1);
  const now = await data("/public/ai-bots");
  assert.deepEqual(now.blocked, ["GPTBot"]);
  assert.ok(!now.allowed.includes("GPTBot") && now.allowed.length === first.allowed.length - 1);
  assert.equal((await lastAudit("SEO_AI_SEARCH_UPDATED"))?.entityId, "site");

  assert.equal((await call("/seo-settings/ai-search", editorToken, "PUT", { blockedBots: [], llmsTxt: "", revision: 0 })).status, 409);
  assert.deepEqual((await data("/public/ai-bots")).blocked, ["GPTBot"]);
  assert.equal((await call("/seo-settings/ai-search", editorToken, "PUT", { blockedBots: [], llmsTxt: "# Our own guide\n\n- [About us](/about)\n", revision: 1 })).status, 200);
  assert.match((await data("/public/llms-txt")).text, /^# Our own guide/);
  assert.equal((await call("/seo-settings/ai-search", editorToken, "PUT", { blockedBots: [], llmsTxt: "", revision: 2 })).status, 200);
});

test("the automatic llms.txt and the sitemap data leave out drafts and pages kept out of search", async () => {
  await pages().insertMany([
    { key: "career", path: "/career", title: "Careers", publish: { status: "Draft" }, seo: { metaTitle: "Hidden careers" } },
    { key: "terms", path: "/terms", title: "Terms", publish: { status: "Published" }, seo: { robotsIndex: false } },
  ]);
  try {
    const { automatic } = await data("/seo-settings/ai-search", editorToken);
    assert.match(automatic, /^# Namo Gange Trust\n\n> /);
    assert.match(automatic, /## Missions\n\n(?:- .*\n)*- \[Ann Sewa[^\]]*\]\(\/activities\/missions\/ann-sewa\)/);
    assert.doesNotMatch(automatic, /\]\(\/career\)|\]\(\/terms\)|Hidden careers/);

    const listed = await data("/public/sitemap-pages");
    assert.deepEqual(listed.pages.career, { publish: { status: "Draft" } });
    assert.equal(listed.seo["/career"], undefined);
    assert.equal(listed.seo["/terms"].robotsIndex, false);
    assert.match(String(listed.pages.contactUs.seo.canonicalUrl), /\/contact$/);
  } finally {
    await pages().deleteMany({ key: { $in: ["career", "terms"] } });
  }
});

test("built-in search texts have a length Google shows, and a saved copy of an older one follows them", async () => {
  const seen = new Set<string>();
  for (const [key, page] of Object.entries<{ path?: string; seo?: { metaTitle?: string; metaDescription?: string } }>(SITE_PAGE_DEFAULTS)) {
    const { metaTitle = "", metaDescription = "" } = page.seo ?? {};
    if (!["home", "career", "annSewa", "ngtFarms", "donateAnnSewa", "media", "contactUs", "globalHealthcareAwards"].includes(key)) continue;
    assert.ok(metaTitle.length >= 30 && metaTitle.length <= 65, `${key} title ${metaTitle.length}`);
    assert.ok(metaDescription.length >= 120 && metaDescription.length <= 155, `${key} description ${metaDescription.length}`);
    assert.ok(!seen.has(metaDescription), key);
    seen.add(metaDescription);
  }
  const old = "Explore opportunities to work with Namo Gange Trust.", now = SITE_PAGE_DEFAULTS.career.seo.metaDescription;
  assert.deepEqual(currentSearchText("/career", { metaDescription: old, ogDescription: "Written by staff", openGraphTags: `<meta property="og:description" content="${old}" />` }),
    { metaDescription: now, ogDescription: "Written by staff", openGraphTags: `<meta property="og:description" content="${now}" />` });
  assert.equal(currentSearchText("/about", { metaDescription: old }).metaDescription, old, "another page's text is not touched");

  await pages().insertOne({ key: "career", path: "/career", title: "Careers", publish: { status: "Published" }, seo: { metaTitle: "Work with us at the Trust", metaDescription: old } });
  try {
    const seo = await data("/seo/by-path?path=/career");
    assert.equal(seo.metaDescription, now);
    assert.equal(seo.metaTitle, "Work with us at the Trust", "a title written by staff stays");
    assert.equal(seo.page_key, "career", "the website finds the page's FAQ with it");
  } finally {
    await pages().deleteOne({ key: "career" });
  }
});

test("an audit of a local copy reads the public address as its own and skips what only the live server can answer", () => {
  const local = "http://localhost:3002", live = "https://namogange.org";
  const entry = (loc: string) => ({ loc, lastmod: null, priority: null, changefreq: null });
  assert.equal(sitemapHost([entry(live + "/about")], local), "namogange.org");
  assert.equal(sitemapHost([entry(live + "/about"), entry("https://other.example.test/")], local), "localhost", "two sites: neither is this one");
  const read = ownAddress([entry(live + "/about")], local);
  const page = (canonical: string) => asOwnPage(parseHtml("/about", {
    body: `<html><head><title>About</title><link rel="canonical" href="${canonical}"><link rel="alternate" hreflang="en-IN" href="${canonical}"></head><body><h1>About</h1></body></html>`,
    finalUrl: local + "/about", status: 200, headers: {}, redirects: [], ttfbMs: 1, totalMs: 1, bytes: 1, uncompressedBytes: 1,
  } as unknown as Parameters<typeof parseHtml>[1]), read);
  const own = page(live + "/about");
  assert.equal(own.canonicalStatus, "self");
  assert.equal(own.canonical, local + "/about");
  assert.equal(own.hreflang[0].href, local + "/about");
  assert.equal(page(live + "/contact").canonicalStatus, "points_elsewhere", "a wrong page is still an issue");
  assert.equal(page("https://other.example.test/about").canonicalStatus, "points_elsewhere");

  const slow = (url: string) => pageFindings({ ...own, url, ttfbMs: 6000 }).items.some(({ ruleId }) => ruleId === "server_response");
  assert.equal(slow(live + "/about"), true);
  assert.equal(slow(local + "/about"), false, "a development copy is slow for another reason");

  const tests = ["ssl", "canonical", "ttfb"].map((id) => ({ id, name: id, status: "failed" as const }));
  assert.deepEqual(withoutServerChecks([{ id: "a", name: "A", tests }, { id: "b", name: "B", tests: tests.slice(0, 1) }], () => 5)
    .map((group) => [group.id, group.score, group.tests.map(({ id }) => id)]), [["a", 5, ["canonical"]]]);
});
