import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import { MongoMemoryServer } from "mongodb-memory-server";
import { loadConfig } from "../src/secure/env.ts";
import { hashPassword, newTotp, packSecret } from "../src/secure/crypto.ts";
import { audits, roles, secureIndexes, sessions, staff } from "../src/secure/store.ts";
import { forgetPosts, mediaIndexes, posts } from "../src/secure/media/store.ts";
import { copyLinkToken } from "../src/secure/media/copy.ts";
// @ts-expect-error The legacy Express entry point is JavaScript.
import { createApp } from "../server.js";

// no background archive / copy / sync, and never a real upload from a test
process.env.NODE_ENV = "test";
for (const name of ["CLOUDINARY_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET", "OPENAI_API_KEY", "PEXELS_API_KEY"]) delete process.env[name];

const admin = "http://localhost:3003";
const raw = () => randomBytes(32).toString("hex");
const config = loadConfig({
  WEBSITE_URL: "https://site.example",
  NODE_ENV: "test", HOST: "127.0.0.1", PORT: "8000", MONGO_URL: "mongodb://localhost/unused",
  ADMIN_ORIGIN: admin, CORS_ORIGINS: admin, TRUST_PROXY: "0", COOKIE_NAME: "ngt-test", COOKIE_SECURE: "false",
  COOKIE_SAME_SITE: "strict", ACCESS_TOKEN_KEY: raw(), DATA_ENCRYPTION_KEY: raw(),
});
process.env.DATA_ENCRYPTION_KEY = config.DATA_ENCRYPTION_KEY;
process.env.WEBSITE_URL = "https://site.example";

let memory: MongoMemoryServer;
let server: ReturnType<ReturnType<typeof createApp>["listen"]>;
let base: string;

before(async () => {
  memory = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  await mongoose.connect(memory.getUri("ngt_media_test"));
  await Promise.all([secureIndexes(), mediaIndexes()]);
  server = await new Promise(resolve => {
    const running = createApp(config).listen(0, "127.0.0.1", () => resolve(running));
  });
  base = "http://127.0.0.1:" + server.address().port + "/api/v1";
});
after(async () => {
  server?.close();
  await mongoose.disconnect();
  await memory?.stop();
});

/** A signed-in staff member with exactly these permissions; fresh() switches their recent authenticator code on/off */
async function member(permissionIds: string[]) {
  const staffId = new ObjectId(), sid = new ObjectId(), roleId = new ObjectId(), now = new Date(), until = new Date(Date.now() + 10 * 60_000);
  await roles().insertOne({ _id: roleId, name: "Role " + roleId, slug: "ROLE_" + roleId.toHexString(), status: "ACTIVE", createdAt: now, version: 0, permissionIds });
  await staff().insertOne({ _id: staffId, first_name: "Media", last_name: "Editor", username: "media-" + staffId, email: staffId + "@example.com",
    mobile: "+9191234" + String(Math.floor(Math.random() * 1e5)).padStart(5, "0"), password: await hashPassword("secure horse candle correct"), status: "Active", roleId,
    encryptedTotp: packSecret(newTotp(), config.DATA_ENCRYPTION_KEY, staffId.toHexString()), createdAt: now });
  await sessions().insertOne({ _id: sid, staffId, credentialVersion: 0, createdAt: now, digest: raw(), expiresAt: until, idleUntil: until });
  const token = jwt.sign({ sid: sid.toHexString() }, Buffer.from(config.ACCESS_TOKEN_KEY, "hex"), {
    subject: staffId.toHexString(), algorithm: "HS256", issuer: "ngt-staff", audience: "ngt-admin", expiresIn: 600 });
  const call = (path: string, method = "GET", body?: unknown) => fetch(base + path, { method, redirect: "manual",
    headers: { Authorization: "Bearer " + token, Origin: admin, ...(body !== undefined && { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const fresh = (on: boolean) => sessions().updateOne({ _id: sid }, on ? { $set: { freshUntil: until } } : { $unset: { freshUntil: "" } });
  return { call, fresh, staffId };
}

const editor = () => member(["media.read", "media.create", "media.update", "media.archive", "media.manage"]);

/** An item as the sync or an admin saves it */
async function item(fields: Record<string, unknown>) {
  const _id = new ObjectId();
  const now = new Date();
  await posts().insertOne({
    _id, kind: "news", platform: "news", format: "article", key: "url:" + _id, url: "https://news.example/" + _id, title: "Ganga ghat cleaning drive " + _id,
    publishedAt: now, official: false, tab: "", section: "", featured: false, status: "published", origin: "auto", brandMatches: ["Namo Gange Trust"],
    pinned: false, edited: [], lastSeenAt: now, createdAt: now, updatedAt: now, deletedAt: null, ...fields,
  } as never);
  forgetPosts();
  return _id.toHexString();
}

test("the website feed shows only approved items, only a card's fields, and never plays an article's link as media", async () => {
  await posts().deleteMany({});
  forgetPosts();
  const live = await item({ sourceName: "Times of India", aiVerdict: { relevant: true, tone: "neutral", note: "internal note", at: new Date() },
    reason: "internal reason", decidedBy: "Someone", ownCopy: { savedAt: new Date(), sourceUrl: "x", words: 1, images: 0, files: {}, missing: [] }, image: "https://res.cloudinary.com/x.jpg" });
  const video = await item({ kind: "social", platform: "youtube", format: "video", videoId: "abcdefghijk", url: "https://www.youtube.com/watch?v=abcdefghijk", sourceName: "Aaj Tak" });
  const clip = await item({ kind: "news", platform: "news", section: "radio", mediaUrl: "https://res.cloudinary.com/clip.mp3", mediaType: "audio" });
  await item({ status: "review", title: "Waiting for review" });
  await item({ status: "hidden", title: "Hidden one" });
  await item({ title: "Removed one", deletedAt: new Date() });

  const response = await fetch(base + "/media-press/public");
  assert.equal(response.status, 200);
  const { data } = await response.json();
  assert.deepEqual(Object.keys(data).sort(), ["business", "digital", "featured", "newspaper", "podcast", "radio", "social", "tv"]);
  const all = Object.values(data).flat() as Record<string, unknown>[];
  const titles = all.map(card => card.title);
  assert.ok(!titles.includes("Waiting for review") && !titles.includes("Hidden one") && !titles.includes("Removed one"));
  assert.equal(all.length, 3);
  // featured cards are not repeated in their own section
  assert.equal(new Set(all.map(card => card.key)).size, all.length);
  for (const card of all) {
    for (const field of ["aiVerdict", "reason", "decidedBy", "ownCopy", "brandMatches", "origin", "edited", "deletedAt", "engagement", "rawTitle"]) {
      assert.equal(field in card, false, field + " leaked to the website");
    }
  }
  const byId = new Map(all.map(card => [card.id, card]));
  assert.equal(byId.get(live)?.mediaUrl, undefined);
  assert.equal(byId.get(live)?.thumbnail, "https://res.cloudinary.com/x.jpg");
  assert.equal(byId.get(video)?.section, "tv");
  assert.equal(byId.get(clip)?.mediaUrl, "https://res.cloudinary.com/clip.mp3");
  assert.equal((await fetch(base + "/media-feed?unknown=1")).status, 400);
});

test("admin routes need a session and the right media permission", async () => {
  assert.equal((await fetch(base + "/media-feed/admin/posts")).status, 401);
  const reader = await member(["media.read"]);
  assert.equal((await reader.call("/media-feed/admin/posts")).status, 200);
  const id = await item({});
  assert.equal((await reader.call("/media-feed/admin/posts/" + id, "PATCH", { status: "hidden" })).status, 403);
  assert.equal((await reader.call("/media-feed/admin/posts/" + id, "DELETE")).status, 403);
  assert.equal((await reader.call("/media-feed/admin/sync", "POST")).status, 403);
  const none = await member(["contact.read"]);
  assert.equal((await none.call("/media-feed/admin/settings")).status, 403);
});

test("an editor approves, orders and removes items; removal keeps the record and every change is audited", async () => {
  await posts().deleteMany({});
  forgetPosts();
  const { call, staffId } = await editor();
  const a = await item({ status: "review", title: "First report about the trust" });
  const b = await item({ title: "Second report about the trust" });

  const list = await (await call("/media-feed/admin/posts?status=review")).json();
  assert.equal(list.total, 1);
  assert.equal(list.items[0]._id, a);
  assert.equal(list.counts.review, 1);
  assert.equal((await call("/media-feed/admin/posts?status=bogus")).status, 400);

  const approved = await call("/media-feed/admin/posts/" + a, "PATCH", { status: "published", section: "newspaper", title: "First report, edited" });
  assert.equal(approved.status, 200);
  const saved = await approved.json();
  assert.equal(saved.status, "published");
  assert.deepEqual(saved.edited.sort(), ["section", "title"]);
  assert.equal((await call("/media-feed/admin/posts/" + a, "PATCH", { status: "published", unknown: 1 })).status, 400);

  const ordered = await call("/media-feed/admin/order", "PUT", { section: "newspaper", ids: [a] });
  assert.equal(ordered.status, 200);
  assert.equal((await ordered.json()).positioned, 1);

  const removed = await call("/media-feed/admin/posts/" + b, "DELETE");
  assert.equal(removed.status, 200);
  const kept = await posts().findOne({ _id: new ObjectId(b) });
  assert.ok(kept?.deletedAt, "the record is kept, marked deleted");
  assert.equal(kept?.deletedBy?.toHexString(), staffId.toHexString());
  assert.equal((await call("/media-feed/admin/posts/" + b, "PATCH", { status: "published" })).status, 404);
  const after = await (await call("/media-feed/admin/posts")).json();
  assert.ok(!after.items.some((p: { _id: string }) => p._id === b));
  const settings = await (await call("/media-feed/admin/settings")).json();
  assert.ok(settings.deletedKeys.includes("url:" + b), "an auto item's link is remembered so a sync does not bring it back");

  const actions = (await audits().find({ entityId: { $in: [a, b] } }).toArray()).map(event => event.action).sort();
  assert.deepEqual(actions, ["MEDIA_POST_REMOVED", "MEDIA_POST_UPDATED"]);
});

test("adding without a link needs a title and the outlet; bad links are refused", async () => {
  const { call } = await editor();
  assert.equal((await call("/media-feed/admin/posts", "POST", {})).status, 400);
  assert.equal((await call("/media-feed/admin/posts", "POST", { url: "javascript:alert(1)" })).status, 400);
  assert.equal((await call("/media-feed/admin/posts", "POST", { url: "", image: "http://insecure.example/a.jpg", title: "Cutting" })).status, 400);
  // a private address is never fetched: refused as the admin's input
  const local = await call("/media-feed/admin/posts", "POST", { url: "http://127.0.0.1:8000/api/v1/auth/me" });
  assert.equal(local.status, 400);
  assert.match((await local.json()).message, /non-public address/);
  assert.equal((await call("/media-feed/admin/draft", "POST", { url: "http://169.254.169.254/latest/meta-data" })).status, 400);
  assert.equal((await call("/media-feed/admin/posts", "POST", { url: "", image: "https://localhost/a.jpg", title: "Cutting", sourceName: "Paper" })).status, 400);
});

test("settings: reading is open to media.read, saving always needs a fresh authenticator code", async () => {
  const { call, fresh } = await editor();
  const current = await (await call("/media-feed/admin/settings")).json();
  assert.ok(current.brandTerms.includes("Namo Gange Trust"));
  assert.equal(current.keys.openai, false);
  const body = { enabled: false, intervalHours: 12, brandTerms: current.brandTerms, searchQueries: current.searchQueries, ai: { enabled: false } };
  const denied = await call("/media-feed/admin/settings", "PUT", body);
  assert.equal(denied.status, 403);
  assert.equal((await denied.json()).message, "Fresh authenticator code required");
  await fresh(true);
  assert.equal((await call("/media-feed/admin/settings", "PUT", { ...body, brandTerms: [] })).status, 400);
  assert.equal((await call("/media-feed/admin/settings", "PUT", { ...body, runningUntil: null })).status, 400);
  const saved = await call("/media-feed/admin/settings", "PUT", body);
  assert.equal(saved.status, 200);
  const view = await saved.json();
  assert.equal(view.enabled, false);
  assert.equal(view.intervalHours, 12);
  assert.equal(view.ai.enabled, false);
});

test("visitors' opens and shares are counted on live items only, and the report adds them up", async () => {
  await posts().deleteMany({});
  forgetPosts();
  const id = await item({ url: "https://news.example/story" });
  const hidden = await item({ status: "hidden" });
  const open = await fetch(base + "/media-feed/go/" + id, { redirect: "manual" });
  assert.equal(open.status, 302);
  assert.equal(open.headers.get("location"), "https://news.example/story");
  // the same visitor again within 30 minutes is not counted twice
  await fetch(base + "/media-feed/go/" + id, { redirect: "manual" });
  const away = await fetch(base + "/media-feed/go/" + hidden, { redirect: "manual" });
  assert.equal(away.headers.get("location"), "https://site.example/media-press");
  assert.equal((await fetch(base + "/media-feed/go/not-an-id", { redirect: "manual" })).status, 400);

  const share = (target: string) => fetch(base + "/media-feed/posts/" + target + "/share", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ via: "whatsapp" }) });
  assert.equal((await share(id)).status, 200);
  assert.equal((await share(hidden)).status, 404);

  const { call } = await member(["media.read"]);
  const report = await (await call("/media-feed/admin/engagement?days=7")).json();
  assert.equal(report.perDay.length, 7);
  assert.equal(report.totals.clicks, 1);
  assert.equal(report.totals.shares, 1);
  assert.equal(report.items[0].total.shareVia.whatsapp, 1);
});

test("a saved copy's link must be signed and unexpired", async () => {
  const id = await item({});
  const token = copyLinkToken(id, "reader");
  const [body] = token.split(".");
  assert.equal((await fetch(base + "/media-feed/copy/" + body + ".forged")).status, 404);
  // a valid link to a copy that does not exist is still a plain 404, never an error page
  const missing = await fetch(base + "/media-feed/copy/" + token);
  assert.equal(missing.status, 404);
  assert.match(missing.headers.get("content-type") ?? "", /text\/plain/);
});

test("uploads accept only real pictures, recordings and videos", async () => {
  const form = new FormData();
  form.append("file", new Blob([Buffer.from("<html><script>alert(1)</script></html>")], { type: "image/png" }), "fake.png");
  assert.equal((await fetch(base + "/media-feed/admin/upload", { method: "POST", body: form })).status, 401);
  // an HTML page named .png is refused by its bytes, whatever the browser called it
  assert.equal((await editorUpload(form)).status, 400);
  const png = new FormData();
  png.append("file", new Blob([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13])], { type: "image/png" }), "a.png");
  // a real picture: refused only because no storage is set up in tests (never stored on this server)
  assert.equal((await editorUpload(png)).status, 503);
});

async function editorUpload(form: FormData) {
  const staffId = new ObjectId(), sid = new ObjectId(), roleId = new ObjectId(), now = new Date(), until = new Date(Date.now() + 10 * 60_000);
  await roles().insertOne({ _id: roleId, name: "Uploader " + roleId, slug: "UP_" + roleId.toHexString(), status: "ACTIVE", createdAt: now, version: 0, permissionIds: ["media.create"] });
  await staff().insertOne({ _id: staffId, first_name: "Up", last_name: "Loader", username: "up-" + staffId, email: "up" + staffId + "@example.com",
    mobile: "+9198765" + String(Math.floor(Math.random() * 1e5)).padStart(5, "0"), password: await hashPassword("secure horse candle correct"), status: "Active", roleId,
    encryptedTotp: packSecret(newTotp(), config.DATA_ENCRYPTION_KEY, staffId.toHexString()), createdAt: now });
  await sessions().insertOne({ _id: sid, staffId, credentialVersion: 0, createdAt: now, digest: raw(), expiresAt: until, idleUntil: until });
  const token = jwt.sign({ sid: sid.toHexString() }, Buffer.from(config.ACCESS_TOKEN_KEY, "hex"), {
    subject: staffId.toHexString(), algorithm: "HS256", issuer: "ngt-staff", audience: "ngt-admin", expiresIn: 600 });
  return fetch(base + "/media-feed/admin/upload", { method: "POST", body: form, headers: { Authorization: "Bearer " + token, Origin: admin } });
}
