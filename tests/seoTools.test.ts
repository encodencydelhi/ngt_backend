import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import jwt from "jsonwebtoken";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { newTotp, packSecret, randomToken } from "../src/secure/crypto.ts";
import { loadConfig } from "../src/secure/env.ts";
import { configureSeo } from "../src/secure/seo/runtime.ts";
import { generateAiText } from "../src/secure/seo/ai.ts";
import { getSiteOrigin } from "../src/secure/seo/audit/seoSite.ts";
import { seoIndexes } from "../src/secure/seo/store.ts";
import { audits, database, secureIndexes, sessions, staff } from "../src/secure/store.ts";
import { readPageSeo } from "../src/secure/seo/pageSeo.ts";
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
  COOKIE_NAME: "ngt-seo-tools-test",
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
  await mongoose.connect(memory.getUri("ngt_seo_tools_test"));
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

const link = { targetUrl: "https://site.example.test/donate", sourceUrl: "https://news.example.test/story", anchorText: "Donate", type: "dofollow", daScore: 40, status: "active", notes: "" };

test("admin SEO tool routes need a login and the seo permission", async () => {
  const routes: Array<[string, string, unknown?]> = [
    ["/seo/backlinks", "GET"],
    ["/seo/backlinks/create", "POST", link],
    ["/seo/broken-links", "GET"],
    ["/seo/insights", "GET"],
    ["/seo/alerts", "GET"],
    ["/seo/recommendations/site", "POST", {}],
    ["/seo/keyword-planner", "POST", { seedKeyword: "ganga cleaning" }],
    ["/seo/update", "POST", { page: "home", metaTitle: "A title" }],
    ["/seo/fixes?pageKey=home", "GET"],
    ["/pagespeed?url=https%3A%2F%2Fsite.example.test%2F", "GET"],
    ["/seo-settings/advanced", "GET"],
    ["/seo-settings/scripts", "PUT", { ga4MeasurementId: "G-ABCDEF1234" }],
  ];
  for (const [path, method, body] of routes) {
    assert.equal((await call(path, null, method, body)).status, 401, `${method} ${path} without login`);
    assert.equal((await call(path, viewerToken, method, body)).status, 403, `${method} ${path} without permission`);
  }
});

test("backlinks: bad input is refused, a new one is saved, listed with stats, exported and archived (never deleted)", async () => {
  assert.equal((await call("/seo/backlinks/create", editorToken, "POST", { ...link, targetUrl: "javascript:alert(1)" })).status, 400);
  assert.equal((await call("/seo/backlinks/create", editorToken, "POST", { ...link, role: "admin" })).status, 400);
  assert.equal((await call("/seo/backlinks?status=deleted", editorToken)).status, 400);

  const created = await call("/seo/backlinks/create", editorToken, "POST", link);
  assert.equal(created.status, 201);
  const { data } = await created.json();
  assert.equal(data.targetUrl, link.targetUrl);
  assert.equal((await lastAudit("SEO_BACKLINK_CREATED"))?.entityId, data._id);

  const listed = await (await call("/seo/backlinks?search=news.example&status=active", editorToken)).json();
  assert.equal(listed.data.items.length, 1);
  assert.deepEqual(listed.data.stats, { total: 1, active: 1, lost: 0, broken: 0, dofollow: 1, nofollow: 0 });
  assert.equal(listed.data.meta.totalPages, 1);

  const csv = "Target URL,Source URL,Anchor Text,Type,DA,Status\nhttps://site.example.test/,https://blog.example.test/a,Home,nofollow,20,lost\nnot-a-url,https://x.example.test,,,,\n";
  const imported = await call("/seo/backlinks/upload-excel", editorToken, "POST", { csv });
  assert.equal(imported.status, 200);
  assert.deepEqual((await imported.json()).data, { count: 1, skipped: 1 });
  assert.equal((await lastAudit("SEO_BACKLINKS_IMPORTED"))?.action, "SEO_BACKLINKS_IMPORTED");

  const exported = await call("/seo/backlinks/export", editorToken);
  assert.equal(exported.status, 200);
  assert.match(exported.headers.get("content-type") ?? "", /text\/csv/);
  assert.match(await exported.text(), /blog\.example\.test/);

  assert.equal((await call("/seo/backlinks/not-an-id", editorToken, "DELETE")).status, 400);
  const archived = await call("/seo/backlinks/" + data._id, editorToken, "DELETE");
  assert.equal(archived.status, 200);
  assert.equal((await lastAudit("SEO_BACKLINK_ARCHIVED"))?.entityId, data._id);
  const row = await database().collection("ngt_seo_backlinks").findOne({ _id: new ObjectId(data._id) });
  assert.ok(row?.deletedAt, "the archived backlink is still stored");
  assert.equal((await call("/seo/backlinks/" + data._id, editorToken, "DELETE")).status, 404);
  const after = await (await call("/seo/backlinks", editorToken)).json();
  assert.equal(after.data.stats.total, 1);
});

test("advanced SEO settings: scripts are refused, tracking IDs are validated, saved, audited and read publicly", async () => {
  assert.equal((await call("/seo-settings/scripts", editorToken, "PUT", { headerScripts: "<script>alert(1)</script>" })).status, 400);
  assert.equal((await call("/seo-settings/scripts", editorToken, "PUT", { ga4MeasurementId: "UA-1" })).status, 400);
  assert.equal((await call("/seo-settings/social-links", editorToken, "PUT", { facebook: "https://evil.example.test/page" })).status, 400);

  assert.equal((await call("/seo-settings/social-links", editorToken, "PUT", { facebook: "https://someone@facebook.com/page" })).status, 400);

  const saved = await call("/seo-settings/scripts", editorToken, "PUT", {
    headerScripts: "",
    footerScripts: "",
    ga4MeasurementId: "g-abcdef1234",
    gtmContainerId: "GTM-ABC1234",
    googleSearchConsoleVerification: '<meta name="google-site-verification" content="abcDEF_1234567890-xyzXYZ" />',
    socialLinks: { facebook: "https://www.facebook.com/namogange", instagram: "", twitter: "https://x.com/namogange", youtube: "", linkedin: "" },
  });
  assert.equal(saved.status, 200);
  const view = (await saved.json()).data;
  assert.equal(view.ga4MeasurementId, "G-ABCDEF1234");
  assert.equal(view.googleSearchConsoleVerification, "abcDEF_1234567890-xyzXYZ");
  assert.equal((await lastAudit("SEO_SITE_SETTINGS_UPDATED"))?.entityId, "site");

  const before = await database().collection("ngt_seo_site_settings").findOne({ _id: "site" as never });
  const publicRead = await fetch(api + "/public/seo-settings");
  assert.equal(publicRead.status, 200);
  const body = (await publicRead.json()).data;
  assert.deepEqual(Object.keys(body).sort(), ["ga4MeasurementId", "googleSearchConsoleVerification", "gtmContainerId", "socialLinks"]);
  assert.equal(body.gtmContainerId, "GTM-ABC1234");
  const afterRead = await database().collection("ngt_seo_site_settings").findOne({ _id: "site" as never });
  assert.deepEqual(afterRead, before, "reading changes nothing");
});

test("public SEO returns saved image descriptions scoped to one route without staff fields", async () => {
  const collection = database().collection<{ _id: string; route: string; alt: string; updatedBy: string }>("ngt_seo_image_alts");
  await collection.insertOne({ _id: "/test.webp", route: "/about", alt: "Community event", updatedBy: "staff" });
  const response = await call("/seo/page/%2Fabout", null);
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).data.imageAlts, [{ src: "/test.webp", alt: "Community event" }]);
  assert.equal((await (await call("/seo/page/%2F", null)).json()).data?.imageAlts, undefined);
});

test("public redirects list only active, live rules and expose no internal fields", async () => {
  const now = new Date();
  await database().collection("ngt_seo_redirects").insertMany([
    { _id: new ObjectId(), fromUrl: "/old-page", toUrl: "/new-page", statusCode: 301, isActive: true, hits: 0, createdBy: "Test", createdAt: now, updatedAt: now, deletedAt: null },
    { _id: new ObjectId(), fromUrl: "/archived", toUrl: "/x", statusCode: 301, isActive: true, hits: 0, createdBy: "Test", createdAt: now, updatedAt: now, deletedAt: now },
    { _id: new ObjectId(), fromUrl: "/inactive", toUrl: "/x", statusCode: 302, isActive: false, hits: 0, createdBy: "Test", createdAt: now, updatedAt: now, deletedAt: null },
  ]);
  const res = await fetch(api + "/public/seo-redirects");
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).data, [{ from: "/old-page", to: "/new-page", status: 301 }]);
});

test("the public SEO settings read is rate limited", async () => {
  let limited = false;
  for (let i = 0; i < 125 && !limited; i += 1) limited = (await fetch(api + "/public/seo-settings")).status === 429;
  assert.ok(limited);
});

test("dashboard tools answer honestly without an audit, Google or AI keys", async () => {
  const broken = await (await call("/seo/broken-links", editorToken)).json();
  assert.deepEqual(broken.data.links, []);
  const insights = await (await call("/seo/insights", editorToken)).json();
  assert.equal(insights.data.available, false);
  assert.equal(insights.data.totals, null);
  const site = await (await call("/seo/recommendations/site", editorToken, "POST", {})).json();
  assert.equal(site.data.status, "no_data");
  const page = await (await call("/seo/recommendations/pages/activities/events", editorToken, "POST", { provider: "openai" })).json();
  assert.equal(page.data.status, "no_data");
  assert.equal((await call("/seo/keyword-planner", editorToken, "POST", { seedKeyword: "x" })).status, 400);
  const plan = await (await call("/seo/keyword-planner", editorToken, "POST", { seedKeyword: "ganga cleaning" })).json();
  assert.equal(plan.data.requiresSetup, true);
  assert.equal(plan.data.keywords, undefined, "no invented keywords");
  assert.equal((await call("/pagespeed?url=https%3A%2F%2Fother.example.test%2F", editorToken)).status, 400);
  assert.equal((await call("/seo/fixes?pageKey=home", editorToken)).status, 200);
});

test("Gemini budget exhaustion does not fall through to an OpenAI request", async context => {
  configureSeo({ ...config, GEMINI_API_KEY: "fixture-gemini-key", OPENAI_API_KEY: "fixture-openai-key" });
  const day = new Date().toISOString().slice(0, 10);
  const month = day.slice(0, 7);
  const counters = database().collection<{ _id: string; calls: number }>("ngt_provider_call_budget");
  await counters.insertMany([
    { _id: `gemini:seo:${day}`, calls: 300 },
    { _id: `gemini:seo:${month}`, calls: 3000 },
  ]);
  let providerRequests = 0;
  context.mock.method(globalThis, "fetch", (() => {
    providerRequests += 1;
    return Promise.resolve(Response.json({}));
  }) as typeof fetch);
  assert.equal(await generateAiText("a bounded test prompt"), null);
  assert.equal(providerRequests, 0);
  configureSeo(config);
});

test("alerts: unknown ids are refused and acknowledging is audited", async () => {
  assert.equal((await call("/seo/alerts/bad/acknowledge", editorToken, "POST", {})).status, 400);
  assert.equal((await call("/seo/alerts/" + new ObjectId().toHexString() + "/acknowledge", editorToken, "POST", {})).status, 404);
  const id = new ObjectId();
  await database().collection("ngt_seo_alerts").insertOne({ _id: id, type: "score_drop", severity: "warning", title: "SEO score dropped 6 points", message: "x", acknowledgedAt: null, createdAt: new Date() });
  const open = await (await call("/seo/alerts", editorToken)).json();
  assert.equal(open.data.length, 1);
  assert.equal((await call("/seo/alerts/" + id.toHexString() + "/acknowledge", editorToken, "POST", {})).status, 200);
  assert.equal((await lastAudit("SEO_ALERT_ACKNOWLEDGED"))?.entityId, id.toHexString());
  assert.equal((await (await call("/seo/alerts", editorToken)).json()).data.length, 0);
});

test("the website's 404 report refuses bad input and is rate limited", async () => {
  const report = (body: unknown) => fetch(api + "/seo/404-report", { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify(body) });
  assert.equal((await report({ path: 42 })).status, 400);
  let limited = false;
  for (let i = 0; i < 40 && !limited; i += 1) limited = (await report({ path: "/missing-" + i })).status === 429;
  assert.ok(limited);
});

test("SEO audit admin routes need a login and the seo permission", async () => {
  for (const path of ["/seo-audit/overview", "/seo-audit/pending", "/seo-audit/schedule", "/seo-audit/tasks"]) {
    assert.equal((await call(path, null)).status, 401, path);
    assert.equal((await call(path, viewerToken)).status, 403, path);
  }
  const overview = await (await call("/seo-audit/overview", editorToken)).json();
  assert.equal(overview.hasData, false);
  assert.equal((await call("/seo-audit/schedule", editorToken, "POST", { frequency: "hourly" })).status, 400);
});

test("applied internal links appear only on their source and disappear on undo", async () => {
  const rows = database().collection("ngt_seo_internal_links");
  const suggestion = { fromPath: "/about", toPath: "/contact", anchorText: "Contact our team", anchorPlaced: true, status: "suggested" };
  const { insertedId } = await rows.insertOne({ ...suggestion });
  await rows.insertOne({ ...suggestion, toPath: "//outside.example", status: "applied" });
  const read = async (path: string) => (await (await call("/seo/page/" + encodeURIComponent(path), null)).json()).data?.internalLinks;
  const change = async (status: string) => assert.equal((await call("/seo-audit/internal-links/" + insertedId + "/status", editorToken, "POST", { status })).status, 200);
  assert.equal(await read("/about"), undefined);
  await change("applied");
  assert.deepEqual(await read("/about"), [{ toPath: "/contact", anchorText: "Contact our team" }]);
  assert.equal(await read("/contact"), undefined);
  await change("suggested");
  assert.equal(await read("/about"), undefined);
  await change("applied");
  await change("dismissed");
  assert.equal(await read("/about"), undefined);
});

test("audit overview exposes only recent scores for the current origin in chronological order", async () => {
  const snapshots = database().collection("ngt_seo_audit_snapshots");
  const origin = "https://site.example.test";
  const createdAt = new Date();
  const capturedAt = createdAt.toISOString();
  const report = {
    generatedAt: capturedAt, seoScore: 88, categories: [], issues: [],
    site: { origin, routesCrawled: 2 }, routeSummaries: [{ indexable: true }, { indexable: false }],
  };
  await snapshots.insertMany([
    { origin, report, createdAt, deletedAt: null },
    { origin, report, createdAt, deletedAt: createdAt },
    { origin: "https://other.example.test", report, createdAt: new Date(0), deletedAt: null },
    { origin, report: { ...report, generatedAt: new Date(0).toISOString(), seoScore: 72 }, createdAt: new Date(0), deletedAt: null },
  ]);
  const { data } = await (await call("/seo-audit/overview", editorToken)).json();
  assert.equal(data.counts.indexablePages, 1);
  assert.deepEqual(data.scoreTrend, [{ capturedAt: new Date(0).toISOString(), score: 72 }, { capturedAt, score: 88 }]);
});

test("a slow PageSpeed report returns pending and reuses the same run on the next request", async t => {
  const request = globalThis.fetch;
  let calls = 0;
  let finish!: () => void;
  const ready = new Promise<void>(resolve => { finish = resolve; });
  t.mock.method(globalThis, "fetch", async (url: string) => {
    assert.ok(url.startsWith("https://www.googleapis.com/pagespeedonline/"));
    calls++;
    await ready;
    return Response.json({ lighthouseResult: { categories: { performance: { score: 0.82 } } } });
  });
  const address = api + "/pagespeed?url=" + encodeURIComponent("https://site.example.test/about") + "&strategy=mobile";
  const headers = { Origin: origin, Authorization: "Bearer " + editorToken, Prefer: "respond-async" };
  const pending = await request(address + "&refresh=1", { headers });
  finish();
  assert.equal(pending.status, 202);
  assert.equal(pending.headers.get("retry-after"), "1");
  const response = await request(address, { headers });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.scores.performance, 82);
  assert.equal(result.strategy, "mobile");
  assert.equal(calls, 1);
});

test("metadata validation rejects the whole update before a title or log is written", async () => {
  const update = (metaTitle: string, metaDescription: string) => call("/seo/update", editorToken, "POST", { page: "home", metaTitle, metaDescription });
  const title = "Original title for a Namo Gange Trust test";
  const description = "A".repeat(155);
  assert.equal((await update(title, description)).status, 200);
  const read = async () => (await (await call("/seo/page/%2F", editorToken)).json()).data;
  const before = await read();
  const logs = database().collection("ngt_seo_fix_logs");
  const count = await logs.countDocuments();
  assert.equal((await update("This title must not be saved", description + "x")).status, 400);
  assert.equal((await read()).metaTitle, title);
  assert.equal((await read()).metaDescription, before.metaDescription);
  assert.equal(await logs.countDocuments(), count);
});

test("missing page reports cannot fall back to the home report", async () => {
  assert.equal((await call("/seo-audit/report?route=missing-page", editorToken)).status, 404);
});

test("website reads have a separate bounded budget and no staff access", async () => {
  const headers = { "x-ngt-website-read": config.NGT_SSR_READ_KEY ?? "" };
  const response = await fetch(api + "/seo-audit/pages", { headers });
  assert.equal(response.status, 401);
  for (let i = 0; i < 310; i++) {
    const result = await fetch(api + "/seo/page/%2F", { headers });
    assert.equal(result.status, 200);
    await result.text();
  }
  assert.equal((await fetch(api + "/seo/page/%2F")).status, 200);
});

test("development audits use only the configured loopback origin and ignore production snapshots", async () => {
  const local = "http://localhost:3002";
  const canonical = (canonicalUrl?: string) => call("/seo-audit/auto-fix", editorToken, "POST", {
    route: "/", issueType: "canonical", options: { canonicalUrl }, dryRun: true,
  });
  try {
    assert.equal((await canonical(local)).status, 400);
    configureSeo({ ...config, NODE_ENV: "development", WEBSITE_URL_LOCAL: local });
    assert.equal(getSiteOrigin(), local);
    assert.equal((await (await call("/seo-audit/overview", editorToken)).json()).hasData, false);
    assert.equal((await canonical()).status, 200);
    assert.equal((await canonical(local + "/")).status, 200);
    for (const bad of ["http://localhost:4000", "http://other.example.test", "http://user@localhost:3002"]) {
      assert.equal((await canonical(bad)).status, 400);
    }
  } finally {
    configureSeo(config);
  }
});

test("a save is pending until the page is crawled again", async () => {
  const createdAt = new Date(Date.now() - 1000);
  const origin = getSiteOrigin();
  const issue = { route: "/", testId: "meta-title" };
  await database().collection("ngt_seo_audit_snapshots").insertOne({
    origin, createdAt, deletedAt: null, report: { route: "/", issues: [issue], seoScore: 65 },
    crawls: [{ requestedPath: "/", ok: true, httpStatus: 200, title: "Old", indexable: true }],
  });
  const metaTitle = "Saved title still awaiting website verification";
  assert.equal((await call("/seo/update", editorToken, "POST", { page: "home", metaTitle })).status, 200);
  const report = (await (await call("/seo-audit/report?route=home", editorToken)).json()).data;
  assert.ok(report.issues[0].savedAfterAudit);
  assert.equal(report.issues[0].fixedAfterAudit, undefined);
  const state = (await (await call("/seo-audit/pending", editorToken)).json()).data;
  assert.ok(state.resolved.some((item: { issueType: string; awaitingDeploy: boolean }) => item.issueType === "title" && item.awaitingDeploy));
  assert.equal(state.healthScore, state.healthScoreAtAudit);
});

test("staff can edit fixed public routes before a crawl, but cannot invent a page", async () => {
  const metaTitle = "Updated cookie preferences for Namo Gange Trust";
  const metaDescription = "Review the cookies used by Namo Gange Trust and manage the preferences that apply when you visit our website.";
  const save = (page: string) => call("/seo/update", editorToken, "POST", { page, metaTitle, metaDescription });
  assert.equal((await save("cookie-policy")).status, 200);
  const { data } = await (await call("/seo/page/%2Fcookie-policy", null)).json();
  assert.equal(data.metaTitle, metaTitle);
  assert.equal(data.metaDescription, metaDescription);
  assert.equal((await save("fake-route-not-in-audit")).status, 400);
  assert.equal((await save("auth/profile")).status, 400);
});

test("a mission can reuse and clear its own default social image", async () => {
  const path = "/activities/missions/icoa";
  const open_graph = "/missions/icoa/hero.webp";
  const record = { page_path: path, page_name: "ICOA", metaTitle: "ICOA", metaDescription: "About ICOA", open_graph };
  const created = await call("/seo/create", editorToken, "POST", record);
  assert.equal(created.status, 201);
  const { data } = await created.json();
  const update = (image: string) => call("/seo/" + data._id, editorToken, "PUT", { open_graph: image });
  assert.equal((await update("/missions/ann-sewa/hero.webp")).status, 400);
  assert.equal((await update("")).status, 200);
  const read = () => call("/seo/page/" + encodeURIComponent(path), null);
  assert.equal((await (await read()).json()).data.open_graph, "");
  // The page's built-in image is not a choice: the page is shared with the hero it has now
  assert.equal((await update(open_graph)).status, 200);
  const builtIn = (await (await read()).json()).data;
  assert.equal(builtIn.open_graph, "");
  assert.equal(builtIn.page_image, open_graph);
  // The site icon is one, on any page
  assert.equal((await update("/logo.png")).status, 200);
  assert.equal((await (await read()).json()).data.open_graph, "/logo.png");
  assert.equal((await update("")).status, 200);
});

test("an old built-in share image never hides the page's hero, and an uploaded one stays", async () => {
  const path = "/career", old = "https://res.cloudinary.com/x/image/upload/v1/site_pages/defaults/career_gallery-a1.jpg";
  const hero = "https://res.cloudinary.com/x/image/upload/v2/namo-gange/content/hero.webp";
  const upload = "https://res.cloudinary.com/x/image/upload/v2/namo-gange/seo/share.webp";
  const pages = database().collection("ngt_site_pages"), records = database().collection("seos");
  const title = '<meta property="og:title" content="Career">', marker = '<!--ngt-editor:{"breadcrumbName":"Career"}-->';
  const read = async (token: string | null = null) => (await (await call("/seo/page/" + encodeURIComponent(path), token)).json()).data;
  await pages.insertOne({ key: "career", path, title: "Career", seo: { metaTitle: "Career", ogImage: old }, sections: { hero: { isActive: true, image: hero, backgroundImage: hero, heroImage: hero, bannerImage: hero } } });
  try {
    // Without an SEO record, then with one that holds the old image in both places
    assert.equal((await read()).open_graph, "");
    assert.equal((await read()).page_image, hero);
    await records.insertOne({ page_path: path, page_name: "Career", metaTitle: "Career", metaDescription: "Work with us", status: "Active", deletedAt: null,
      open_graph: old, openGraphTags: title + `<meta property="og:image" content="${old}"><meta property="og:image:width" content="800">` + marker });
    for (const token of [null, editorToken]) {
      const saved = await read(token);
      assert.equal(saved.open_graph, "");
      assert.equal(saved.openGraphTags, title + marker);
      assert.equal(saved.page_image, hero);
    }
    const tags = title + `<meta property="og:image" content="${upload}">`;
    await records.updateOne({ page_path: path }, { $set: { open_graph: upload, openGraphTags: tags } });
    assert.equal((await read()).open_graph, upload);
    assert.equal((await read()).openGraphTags, tags);

    // Auto Generate names no image, so it cannot fix the page to the hero of that day
    const generated = (await (await call("/seo/generate", editorToken, "POST", { page: "career" })).json()).data;
    assert.doesNotMatch(generated.openGraphTags, /og:image/);
    assert.equal(JSON.parse(generated.schemaMarkup).primaryImageOfPage, hero);
  } finally {
    await pages.deleteMany({ key: "career" });
    await records.deleteMany({ page_path: path });
  }
});

test("a page's share images are the saved Featured Image and its own picture, without reviving a cleared OG image", async () => {
  const read = async (path: string, token: string | null = null) =>
    (await (await call("/seo/page/" + encodeURIComponent(path), token)).json()).data;
  const icoa = "/activities/missions/icoa";
  assert.equal((await read(icoa)).page_image, "/missions/icoa/hero.webp");
  assert.equal((await read(icoa)).featured_image, undefined);

  // No default share image: the first photo of the first visible section, never a logo or the phone version
  const expo = "/event/bharat-organic-expo-2027";
  assert.equal((await read(expo)).page_image, "/event/bharat-organic-expo/official/hero.webp");
  const pages = database().collection("ngt_site_pages");
  await pages.insertOne({
    key: "bharatOrganicExpo", path: expo, title: "Expo",
    publish: { status: "Published", visibility: "Public", featuredImage: "/uploads/featured.webp" },
    sections: { hero: { isActive: true, logoImage: "/logo.png", mobileImage: "/phone.webp", image: "/uploads/new-hero.webp" } },
  });
  // The contact footer shares the contact page's address but is not the page
  await pages.insertOne({ key: "contactUsFooter", path: "/contact", title: "Footer", publish: { featuredImage: "/uploads/footer.webp" } });
  try {
    for (const token of [null, editorToken]) {
      const saved = await read(expo, token);
      assert.equal(saved.featured_image, "/uploads/featured.webp");
      assert.equal(saved.page_image, "/uploads/new-hero.webp");
    }
    assert.equal((await read("/contact")).featured_image, undefined);
    await pages.updateOne({ key: "bharatOrganicExpo" }, { $set: { "sections.hero.isActive": false } });
    assert.notEqual((await read(expo)).page_image, "/uploads/new-hero.webp");
  } finally {
    await pages.deleteMany({ key: { $in: ["bharatOrganicExpo", "contactUsFooter"] } });
  }
});

test("a donation page keeps its own title and SEO, not those of the older programme card at the same address", async () => {
  const path = "/donate/ann-sewa";
  const read = async (token: string | null = null) => (await (await call("/seo/page/" + encodeURIComponent(path), token)).json()).data;
  const pages = database().collection("ngt_site_pages");
  const sections = (...keys: string[]) => ({ sections: keys.map((key) => ({ key })) });
  // The programme card was saved first, so a plain lookup by address finds it
  await pages.insertOne({ key: "programme4", path, title: "Annadaan Seva", definition: sections("hero"),
    seo: { h1Tag: "Annadaan Seva", metaTitle: "Annadaan Seva" }, publish: { status: "Draft" } });
  await pages.insertOne({ key: "donateAnnSewa", path, title: "Donate: Ann Sewa", definition: sections("hero", "supportSection", "helpSection"),
    seo: { h1Tag: "Ann Sewa", metaTitle: "Donate for Ann Sewa" }, publish: { status: "Published" } });
  try {
    const saved = await read();
    assert.equal(saved.page_name, "Donate: Ann Sewa");
    assert.equal(saved.metaTitle, "Donate for Ann Sewa");
    assert.equal((await readPageSeo(path)).seo.h1Heading, "Ann Sewa");
    // Built-in headings do not replace the Hero title; one chosen by staff does
    assert.equal(saved.headingOverride, undefined);
    await pages.updateOne({ key: "donateAnnSewa" }, { $set: { "seo.h1Tag": "Feed a family" } });
    assert.equal((await read()).headingOverride, "Feed a family");

    const record = { page_path: path, page_name: "Ann Sewa", metaTitle: "Ann Sewa", metaDescription: "Dry rations", h1tag: "Annadaan Seva" };
    const created = await (await call("/seo/create", editorToken, "POST", record)).json();
    for (const token of [null, editorToken]) assert.equal((await read(token)).h1tag, "");
    assert.equal((await call("/seo/" + created.data._id, editorToken, "PUT", { h1tag: "Feed a family" })).status, 200);
    for (const token of [null, editorToken]) assert.equal((await read(token)).h1tag, "Feed a family");
  } finally {
    await pages.deleteMany({ path });
    await database().collection("seos").deleteMany({ page_path: path });
  }
});

test("location SEO requires management access, protects drafts and publishes only live city links", async () => {
  const path = "/seo-audit/locations";
  const page = { slug: "clean-water-in-test-city", service: "Clean water", city: "Test City", title: "Clean water in Test City",
    description: "Local programme details for Test City", content: "The programme information is provided for this test only.", published: false, revision: 0 };
  const save = (changes = {}) => call(path, editorToken, "POST", { ...page, ...changes });
  const read = () => call("/public/locations/" + page.slug, null);
  const listed = async () => (await (await call("/public/sitemap-entries", null)).json()).entries.some((row: { path: string }) => row.path === "/locations/" + page.slug);
  assert.equal((await call(path, null)).status, 401);
  assert.equal((await call(path, viewerToken, "POST", page)).status, 403);
  assert.equal((await save({ slug: "../invalid" })).status, 400);
  assert.equal((await save({ content: "x".repeat(8001) })).status, 400);
  assert.equal((await save({ unknown: true })).status, 400);
  assert.equal((await save()).status, 200);
  assert.equal((await save()).status, 409);
  assert.equal((await read()).status, 404);
  assert.equal(await listed(), false);
  assert.equal((await save({ revision: 1, published: true })).status, 200);
  assert.equal((await save({ slug: "second-city", city: "Second City", published: true })).status, 200);
  assert.equal((await save({ slug: "private-city" })).status, 200);
  const { data } = await (await read()).json();
  assert.equal(data.title, page.title);
  assert.deepEqual(data.related, [{ slug: "second-city", city: "Second City" }]);
  assert.equal(await listed(), true);
  const route = "/locations/" + page.slug;
  const readSeo = () => call("/seo/page/" + encodeURIComponent(route), null);
  const editSeo = () => call("/seo/update", editorToken, "POST", { page: route.slice(1), metaTitle: "Test City community water programme" });
  assert.equal((await editSeo()).status, 200);
  assert.equal((await readSeo()).status, 200);
  assert.equal((await save({ revision: 2 })).status, 200);
  assert.equal((await readSeo()).status, 404);
  assert.equal((await editSeo()).status, 400);
  assert.equal((await read()).status, 404);
  assert.equal(await listed(), false);
  assert.ok(await lastAudit("SEO_LOCATION_SAVED"));
});
