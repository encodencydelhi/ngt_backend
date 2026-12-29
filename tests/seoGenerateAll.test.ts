import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { after, before, beforeEach, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import jwt from "jsonwebtoken";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { newTotp, packSecret, randomToken } from "../src/secure/crypto.ts";
import { loadConfig } from "../src/secure/env.ts";
import { findSeoPage, listSeoPages, pageText, type PageOutcome } from "../src/secure/seo/generate.ts";
import { faviconOf, readPageSeo, writePageSeo } from "../src/secure/seo/pageSeo.ts";
import { auditJobs, fixLogs, seoIndexes } from "../src/secure/seo/store.ts";
import { audits, database, secureIndexes, sessions, staff } from "../src/secure/store.ts";
// @ts-expect-error The Express entry point is JavaScript.
import { createApp } from "../server.js";
// @ts-expect-error The legacy routes are JavaScript.
import { seoSource } from "../src/routes/seo/seo.routes.js";

const site = "https://site.example.test";
const origin = "http://localhost:3003";
const config = loadConfig({
  WEBSITE_URL: site, NODE_ENV: "test", HOST: "127.0.0.1", PORT: "8000", MONGO_URL: "mongodb://localhost/unused",
  ADMIN_ORIGIN: origin, CORS_ORIGINS: origin, COOKIE_NAME: "ngt-seo-generate-test", COOKIE_SECURE: "false", COOKIE_SAME_SITE: "strict",
  ACCESS_TOKEN_KEY: randomBytes(32).toString("hex"), DATA_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
});
let memory: MongoMemoryServer;
let server: { close(): void; address(): { port: number } };
let api: string;
let editor: string;
let viewer: string;

async function sessionToken(superAdmin: boolean) {
  const staffId = new ObjectId(), sid = new ObjectId(), now = new Date(), until = new Date(now.getTime() + 600_000);
  const name = superAdmin ? "editor" : "viewer";
  await staff().insertOne({
    _id: staffId, first_name: "Test", last_name: "Account", username: name, email: name + "@example.test", mobile: superAdmin ? "+910000000011" : "+910000000012",
    password: "unused", status: "Active", superAdmin, encryptedTotp: packSecret(newTotp(), config.DATA_ENCRYPTION_KEY, staffId.toHexString()), createdAt: now,
  });
  await sessions().insertOne({ _id: sid, staffId, credentialVersion: 0, createdAt: now, digest: randomToken(), expiresAt: until, idleUntil: until, freshUntil: until });
  return jwt.sign({ sid: sid.toHexString() }, Buffer.from(config.ACCESS_TOKEN_KEY, "hex"), { subject: staffId.toHexString(), algorithm: "HS256", issuer: "ngt-staff", audience: "ngt-admin", expiresIn: 600 });
}

type Answer = Record<string, string>;
const prompts: string[] = [];
let answer: (path: string, prompt: string) => Answer | null | Promise<Answer | null>;
/** A title of its own for every page, in letters only so that it never "invents" a number */
const letters = (path: string) => createHash("sha256").update(path).digest("hex").slice(0, 10).replace(/\d/g, (digit) => "ghijklmnop"[Number(digit)]);
const goodAnswer = (path: string): Answer => ({
  metaTitle: `Seva and work of ${letters(path)} | Namo Gange Trust`,
  metaDescription: "Read what the trust does here, who it serves and how the work is organised, and see how you can take part as a donor or a volunteer.",
  metaKeywords: "ganga seva, volunteer", breadcrumbName: "New crumb", h1Tag: "A new heading",
  shareTitle: "See the work for yourself", shareDescription: "Who the trust serves here and how you can take part.",
});

const realFetch = globalThis.fetch;
before(async () => {
  globalThis.fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.startsWith("https://api.openai.com/")) return realFetch(input, init);
    const body = JSON.parse(String(init?.body)) as { messages: { content: string }[] };
    const prompt = body.messages[1].content;
    prompts.push(prompt);
    const value = await answer(/^Address: (.+)$/m.exec(prompt)?.[1] ?? "", prompt);
    return value ? Response.json({ choices: [{ message: { content: JSON.stringify(value) } }] }) : new Response("no", { status: 500 });
  };
  memory = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  await mongoose.connect(memory.getUri("ngt_seo_generate_test"));
  await Promise.all([secureIndexes(), seoIndexes()]);
  [editor, viewer] = await Promise.all([sessionToken(true), sessionToken(false)]);
  server = await new Promise((resolve) => {
    const running = createApp(config).listen(0, "127.0.0.1", () => resolve(running));
  });
  api = "http://127.0.0.1:" + server.address().port + "/api/v1";
});
after(async () => {
  globalThis.fetch = realFetch;
  server?.close();
  await mongoose.disconnect();
  await memory?.stop();
});
beforeEach(() => {
  prompts.length = 0;
  answer = goodAnswer;
  config.OPENAI_API_KEY = "sk-" + "a".repeat(40);
});

const call = (path: string, token: string | null, method = "GET", body?: unknown) =>
  fetch(api + path, { method, headers: { Origin: origin, "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
const read = async (path: string, token: string | null = null) => (await (await call("/seo/by-path?path=" + encodeURIComponent(path), token)).json()).data;

type JobStatus = { state: string; progress: number; step: string; error?: string; result?: { totalPages: number; pages: PageOutcome[] } };
async function runAll(mode: "all" | "empty") {
  const started = await call("/seo-audit/generate-all", editor, "POST", { mode });
  assert.equal(started.status, 202, await started.clone().text());
  const { data: { jobId } } = await started.json();
  for (let tries = 0; tries < 600; tries++) {
    const status = (await (await call("/seo-audit/status/" + jobId, editor)).json()).data as JobStatus;
    if (["completed", "failed", "cancelled"].includes(status.state)) return status;
    await sleep(100);
  }
  throw new Error("the job did not finish");
}

test("a page's SEO is read by its address in the query, with the rules of the older path", async () => {
  for (const path of ["/", "/contact", "/event/arogya-film-festival", "/donate/ann-sewa"]) {
    const [byQuery, byPath] = await Promise.all([call("/seo/by-path?path=" + encodeURIComponent(path), null), call("/seo/page/" + encodeURIComponent(path), null)]);
    assert.equal(byQuery.status, 200, path);
    assert.deepEqual((await byQuery.json()).data, (await byPath.json()).data, path);
  }
  for (const query of ["", "?path=", "?path=contact", "?path=/a%252Fb", "?path=/a?b", "?path=/contact&path=/about", "?path=/contact&extra=1", "?path=/" + "a".repeat(600)]) {
    assert.equal((await call("/seo/by-path" + query, null)).status, 400, query || "no path");
  }
  assert.equal((await call("/seo/by-path?path=/not-a-page", null)).status, 404);
  await database().collection("ngt_site_pages").insertOne({ key: "volunteer", path: "/volunteer", title: "Volunteer", sections: {}, publish: { status: "Draft" } });
  const page = (await findSeoPage(seoSource, "volunteer"))?.path ?? "";
  await database().collection("ngt_site_pages").updateOne({ key: "volunteer" }, { $set: { path: page } });
  try {
    assert.equal((await call("/seo/by-path?path=" + page, null)).status, 404, "visitors do not see a draft page");
    assert.equal((await call("/seo/by-path?path=" + page, editor)).status, 200, "staff with seo.read do");
  } finally {
    await database().collection("ngt_site_pages").deleteMany({ key: "volunteer" });
  }
});

test("a page icon can be the site's logo or an uploaded picture, never another website's", async () => {
  const tags = (favicon: string) => `<meta property="og:title" content="Contact"><!--ngt-editor:${JSON.stringify({ favicon })}-->`;
  const icon = `https://res.cloudinary.com/${config.CLOUDINARY_NAME ?? "x"}/image/upload/v1/namo-gange/seo/icon.png`;
  const record = { page_name: "Contact", page_path: "/contact", metaTitle: "Contact", metaDescription: "Write to us" };
  for (const bad of ["https://icons.example.test/a.png", "http://res.cloudinary.com/x/image/upload/a.png", "javascript:alert(1)", "/uploads/a.png"]) {
    assert.equal((await call("/seo/create", editor, "POST", { ...record, openGraphTags: tags(bad) })).status, 400, bad);
  }
  const created = await call("/seo/create", editor, "POST", { ...record, openGraphTags: tags(icon) });
  assert.equal(created.status, 201, await created.clone().text());
  const { data } = await created.json();
  assert.equal(faviconOf((await read("/contact")).openGraphTags), icon);
  assert.equal((await readPageSeo("/contact")).seo.favicon, icon);
  // The SEO tools rewrite the marker: the icon has to survive that
  await writePageSeo("/contact", { metaTitle: "Contact the trust" }, "test");
  assert.equal(faviconOf((await read("/contact")).openGraphTags), icon);
  assert.equal((await call("/seo/" + data._id, editor, "PUT", { openGraphTags: tags("https://icons.example.test/a.png") })).status, 400);
  assert.equal((await call("/seo/" + data._id, editor, "PUT", { openGraphTags: tags("/logo.png") })).status, 200);
  assert.equal(faviconOf((await read("/contact")).openGraphTags), "/logo.png");
  await database().collection("seos").deleteMany({});
});

test("the page list has every public page once, with its own text, and no blog post", async () => {
  const pages = await listSeoPages(seoSource);
  const paths = pages.map((page) => page.path);
  assert.equal(new Set(paths).size, paths.length);
  assert.equal(paths[0], "/");
  for (const path of ["/about", "/contact", "/event", "/event/arogya-film-festival", "/donate", "/donate/ann-sewa", "/blog", "/career"]) assert.ok(paths.includes(path), path);
  assert.ok(paths.length > 60, `only ${paths.length} pages`);
  assert.ok(!paths.some((path) => /^\/(?:blog|communication\/blog)\/./.test(path)));
  // Every built-in page has something to write from. /about is stored in its own collection, empty in this test.
  assert.deepEqual(pages.filter((page) => page.text.length < 20).map((page) => page.path), ["/about"]);
  const festival = pages.find((page) => page.path === "/event/arogya-film-festival");
  assert.doesNotMatch(festival?.text ?? "", /\{\w+\}/, "the festival's {dates} are filled in");
  assert.equal(pageText({ a: { title: "Shown here", image: "https://x.example.test/a.png", href: "/contact" }, b: { isActive: false, title: "Hidden text" }, c: [{ text: "<b>And</b> this?" }] }), "Shown here. And this?");
});

test("SEO for all pages needs a login, the permission, a valid choice and an OpenAI key", async () => {
  assert.equal((await call("/seo-audit/generate-all", null)).status, 401);
  assert.equal((await call("/seo-audit/generate-all", viewer)).status, 403);
  assert.equal((await call("/seo-audit/generate-all", null, "POST", { mode: "all" })).status, 401);
  assert.equal((await call("/seo-audit/generate-all", viewer, "POST", { mode: "all" })).status, 403);
  for (const body of [{}, { mode: "everything" }, { mode: "all", page: "/" }]) assert.equal((await call("/seo-audit/generate-all", editor, "POST", body)).status, 400);
  config.OPENAI_API_KEY = undefined;
  const info = await (await call("/seo-audit/generate-all", editor)).json();
  assert.equal(info.data.ready, false);
  assert.equal(info.data.pages, (await listSeoPages(seoSource)).length);
  assert.equal((await call("/seo-audit/generate-all", editor, "POST", { mode: "all" })).status, 503);
  assert.equal(await auditJobs().countDocuments({ kind: "generate_all" }), 0);
});

test("one run writes every page's SEO from its own content, keeps what staff chose, and can be undone page by page", async () => {
  const seos = database().collection("seos"), pages = database().collection("ngt_site_pages");
  const icon = "https://res.cloudinary.com/x/image/upload/v1/namo-gange/seo/icon.png", share = "https://res.cloudinary.com/x/image/upload/v1/namo-gange/seo/share.png";
  const eventSchema = JSON.stringify({ "@context": "https://schema.org", "@type": "Event", name: "A real event" });
  const marker = (extra: object) => `<!--ngt-editor:${JSON.stringify(extra)}-->`;
  await seos.insertMany([
    { page_path: "/contact", page_name: "Contact", metaTitle: "Old title", metaDescription: "Old description", h1tag: "Our heading", schemaMarkup: eventSchema, open_graph: share, status: "Active", deletedAt: null,
      openGraphTags: `<meta property="og:title" content="Old"><meta property="og:image" content="${share}"><meta name="twitter:card" content="summary">` + marker({ favicon: icon, robotsIndex: false, canonicalUrl: "https://old.example.test/contact" }) },
    { page_path: "/career", page_name: "Career", metaTitle: "Career title", metaDescription: "", status: "Active", deletedAt: null, openGraphTags: marker({ canonicalUrl: site + "/volunteer" }) },
  ]);
  await pages.insertOne({ key: "eventLanding", path: "/event", title: "Events", publish: { visibility: "Private" } });
  // The first answer for one page names a number the page does not have: it is asked again, and never saved
  let asked = 0;
  answer = (path) => path === "/contact" && ++asked === 1 ? { ...goodAnswer(path), metaDescription: goodAnswer(path).metaDescription.replace("Read what", "9999 people see what") } : goodAnswer(path);

  const job = await runAll("all");
  assert.equal(job.state, "completed", job.error);
  assert.equal(job.progress, 100);
  const outcomes = new Map(job.result?.pages.map((page) => [page.path, page]));
  assert.equal(outcomes.size, job.result?.totalPages);
  assert.deepEqual([...outcomes.values()].filter((page) => page.status !== "written").map((page) => [page.path, page.status]), [["/about", "failed"], ["/event", "skipped"]]);
  assert.equal(asked, 2);
  assert.match(prompts.find((prompt) => prompt.includes("Address: /contact") && prompt.includes("cannot be used")) ?? "", /9999/);
  assert.ok(prompts.every((prompt) => prompt.includes("<<<page_content")));
  assert.deepEqual((await audits().findOne({ action: "SEO_GENERATE_ALL_STARTED" }))?.after, { mode: "all" });

  // A page that had no SEO record: every field is there
  const plain = await read("/activities/missions/ann-sewa");
  const written = goodAnswer("/activities/missions/ann-sewa");
  assert.equal(plain.metaTitle, written.metaTitle);
  assert.equal(plain.metaDescription, written.metaDescription);
  assert.equal(plain.metaKeywords, written.metaKeywords);
  assert.match(plain.openGraphTags, /og:title" content="See the work for yourself"/);
  assert.doesNotMatch(plain.openGraphTags, /og:image/);
  const { seo } = await readPageSeo("/activities/missions/ann-sewa");
  assert.equal(seo.canonicalUrl, site + "/activities/missions/ann-sewa");
  assert.equal(seo.canonicalTag, `<link rel="canonical" href="${site}/activities/missions/ann-sewa" />`);
  assert.equal(seo.breadcrumbName, "New crumb");
  const schema = JSON.parse(seo.schemaMarkup);
  assert.equal(schema["@type"], "WebPage");
  assert.equal(schema.name, written.metaTitle);
  assert.equal(schema.breadcrumb, undefined, "the website adds the trail itself, from the breadcrumb name");

  // What staff chose stays: heading, noindex, share image, icon, an Event schema
  const contact = await readPageSeo("/contact");
  assert.equal(contact.seo.metaTitle, goodAnswer("/contact").metaTitle);
  assert.equal(contact.seo.h1Heading, "Our heading");
  assert.equal(contact.seo.robotsIndex, false);
  assert.equal(contact.seo.ogImage, share);
  assert.equal(contact.seo.favicon, icon);
  assert.equal(contact.seo.schemaMarkup, eventSchema);
  assert.equal(contact.seo.canonicalUrl, site + "/contact", "the same page on an old domain is this page");
  assert.match(contact.seo.openGraphTags, new RegExp(`og:image" content="${share}`));
  assert.match(contact.seo.openGraphTags, /twitter:card/);
  assert.doesNotMatch(contact.seo.openGraphTags, /content="Old"/);
  assert.equal((await readPageSeo("/career")).seo.canonicalUrl, site + "/volunteer", "a canonical that names another page");
  // A page that is not indexed by default stays that way when it gets its first record
  for (const page of (await listSeoPages(seoSource)).filter(({ seo, hidden }) => seo.robotsIndex === false && !hidden)) assert.equal((await readPageSeo(page.path)).seo.robotsIndex, false, page.path);

  // Undo one page
  const undone = await call("/seo-audit/rollback", editor, "POST", { fixLogId: outcomes.get("/contact")?.fixLogId });
  assert.equal(undone.status, 200, await undone.clone().text());
  const before = await readPageSeo("/contact");
  assert.equal(before.seo.metaTitle, "Old title");
  assert.equal(before.seo.canonicalUrl, "https://old.example.test/contact");
  assert.match(before.seo.openGraphTags, /content="Old"/);

  // The second choice fills only what is empty: one page has an empty field, and only that page is asked about
  prompts.length = 0;
  await seos.updateOne({ page_path: "/blog" }, { $set: { metaDescription: "" } });
  const title = (await readPageSeo("/contact")).seo.metaTitle;
  const again = await runAll("empty");
  assert.equal(again.state, "completed", again.error);
  assert.deepEqual([...new Set(prompts.map((prompt) => /^Address: (.+)$/m.exec(prompt)?.[1]))].sort(), ["/blog", "/contact"]);
  assert.equal((await readPageSeo("/blog")).seo.metaDescription, goodAnswer("/blog").metaDescription);
  assert.equal((await readPageSeo("/contact")).seo.metaTitle, title, "a filled field is not replaced");
  assert.equal(again.result?.pages.find((page) => page.path === "/career")?.status, "unchanged");
  await pages.deleteMany({ key: "eventLanding" });
});

test("a change saved by staff during the run is kept, and only one run goes on at a time", async () => {
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => { release = resolve; });
  answer = async (path) => {
    if (path === "/") {
      await held;
      return goodAnswer("/a different home");
    }
    return { ...goodAnswer(path), metaTitle: goodAnswer(path).metaTitle.replace("work", "Work") };
  };
  const started = await call("/seo-audit/generate-all", editor, "POST", { mode: "all" });
  const { data: { jobId } } = await started.json();
  while (!prompts.length) await sleep(20);
  assert.equal((await call("/seo-audit/generate-all", editor, "POST", { mode: "all" })).status, 409);
  await writePageSeo("/", { metaTitle: "Written by a person" }, "someone");
  release();
  let status: JobStatus;
  do {
    await sleep(100);
    status = (await (await call("/seo-audit/status/" + jobId, editor)).json()).data;
  } while (!status.result?.pages.length);
  assert.equal(status.result.pages[0].status, "failed");
  assert.match(status.result.pages[0].note ?? "", /Someone changed/);
  assert.equal((await readPageSeo("/")).seo.metaTitle, "Written by a person");

  // Stop: the pages that are done stay done, and the list of them is still there
  assert.equal((await call("/seo-audit/cancel", editor, "POST", {})).status, 200);
  do {
    await sleep(100);
    status = (await (await call("/seo-audit/status/" + jobId, editor)).json()).data;
  } while (["active", "waiting", "queued"].includes(status.state));
  assert.notEqual(status.state, "completed");
  assert.ok((status.result?.pages.length ?? 0) < (status.result?.totalPages ?? 0));
});

test("when OpenAI does not answer the run stops early, says why and changes nothing", async () => {
  answer = () => null;
  const seos = database().collection("seos");
  const before = await seos.find({}).sort({ page_path: 1 }).toArray();
  const applied = await fixLogs().countDocuments({ status: "applied" });
  const job = await runAll("all");
  assert.equal(job.state, "failed");
  assert.match(job.error ?? "", /OpenAI did not answer for 3 pages in a row/);
  assert.deepEqual(job.result?.pages.map((page) => page.status), ["failed", "failed", "failed", "failed"], "/about has no text in this test, so it is not one of the three");
  assert.deepEqual(await seos.find({}).sort({ page_path: 1 }).toArray(), before);
  assert.equal(await fixLogs().countDocuments({ status: "applied" }), applied);
});

test("Auto Generate for one page saves nothing and works without OpenAI", async () => {
  const generate = async (page: string) => (await (await call("/seo/generate", editor, "POST", { page })).json()).data;
  const written = await generate("contactUs");
  assert.equal(written.source, "openai");
  assert.equal(written.metaTitle, goodAnswer("/contact").metaTitle);
  assert.equal(written.canonicalUrl, site + "/contact");
  assert.equal(JSON.parse(written.schemaMarkup)["@type"], "ContactPage");
  config.OPENAI_API_KEY = undefined;
  const records = await database().collection("seos").countDocuments();
  for (const page of ["home2", "/career", "eventLanding"]) {
    const built = await generate(page);
    assert.equal(built.source, "content", page);
    assert.ok(built.metaTitle && built.metaTitle.length <= 65 && built.metaDescription && built.metaDescription.length <= 155, page);
  }
  assert.equal((await call("/seo/generate", editor, "POST", { page: "no-such-page" })).status, 404);
  assert.equal((await call("/seo/generate", viewer, "POST", { page: "home2" })).status, 403);
  assert.equal(await database().collection("seos").countDocuments(), records);
});
