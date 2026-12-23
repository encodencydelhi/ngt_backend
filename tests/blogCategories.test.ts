import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import jwt from "jsonwebtoken";
import { ObjectId } from "mongodb";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import { adminSearchIndexes } from "../src/secure/adminSearch.ts";
import { blogCategoryIndexes } from "../src/secure/blogCategories.ts";
import { blogCommunityIndexes } from "../src/secure/blogCommunity.ts";
import { blogNotificationIndexes } from "../src/secure/blogNotifications.ts";
import { newTotp, packSecret, randomToken } from "../src/secure/crypto.ts";
import { loadConfig } from "../src/secure/env.ts";
import { formIndexes } from "../src/secure/forms.ts";
import { audits, database, secureIndexes, sessions, staff } from "../src/secure/store.ts";
// @ts-expect-error The Express entry point is JavaScript.
import { createApp } from "../server.js";

const origin = "http://localhost:3003";
const config = loadConfig({
  WEBSITE_URL: "https://site.example.test",
  NODE_ENV: "test",
  HOST: "127.0.0.1",
  PORT: "8000",
  MONGO_URL: "mongodb://localhost/unused",
  ADMIN_ORIGIN: origin,
  CORS_ORIGINS: origin,
  COOKIE_NAME: "ngt-blog-category-test",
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
  const username = superAdmin ? "blog-editor" : "blog-viewer";
  await staff().insertOne({
    _id: staffId, first_name: "Test", last_name: "Account", username, email: username + "@example.test",
    mobile: superAdmin ? "+910000000011" : "+910000000012", password: "unused", status: "Active", superAdmin,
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
  await mongoose.connect(memory.getUri("ngt_blog_category_test"));
  await Promise.all([secureIndexes(), formIndexes(), adminSearchIndexes(), blogCategoryIndexes(), blogCommunityIndexes(), blogNotificationIndexes()]);
  [editorToken, viewerToken] = await Promise.all([sessionToken(true), sessionToken(false)]);
  const now = new Date();
  await database().collection("blogs").insertMany([
    { _id: new ObjectId(), title: "Fixture river article", slug: "fixture-river-article", category: "River Notes", author: "Trust", description: "<p>Body</p>", status: "Active", views: 0, createdAt: now, deletedAt: null },
    { _id: new ObjectId(), title: "Draft article", slug: "fixture-draft", category: "river notes", author: "Trust", description: "<p>Draft</p>", status: "Inactive", views: 0, createdAt: now, deletedAt: null },
  ]);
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

function request(path: string, token?: string, method = "GET", body?: unknown, headers: Record<string, string> = {}) {
  return fetch(api + path, {
    method,
    headers: { Origin: origin, ...(token && { Authorization: "Bearer " + token }), ...(body !== undefined && !(body instanceof FormData) && { "Content-Type": "application/json" }), ...headers },
    body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
  });
}

/** A fresh signed form ticket that has passed the minimum fill time */
async function tickets(count: number) {
  const values = await Promise.all(Array.from({ length: count }, async () => (await (await request("/forms/contact/ticket")).json()).formTicket as string));
  await new Promise((resolve) => setTimeout(resolve, 3100));
  return values;
}
const guarded = (ticket: string) => ({ "X-Form-Ticket": ticket });
const categories = () => database().collection("blog_categories");
const base = { name: "River Notes", slug: "river-notes", shortDescription: "Field notes from the river.", image: "/blog/river.webp", order: 1, visibility: "Published", seo: {} };

test("blog categories: admin access, validation, create, duplicates, rename carried to posts, archive rules, public list and search", async () => {
  assert.equal((await request("/blog-categories/admin")).status, 401);
  assert.equal((await request("/blog-categories/admin", viewerToken)).status, 403);
  assert.equal((await request("/blog-categories/admin", viewerToken, "POST", base)).status, 403);
  for (const bad of [{ ...base, name: "x" }, { ...base, slug: "Bad Slug" }, { ...base, image: "javascript:alert(1)" }, { ...base, color: "red" }, { ...base, visibility: "Draft" }, { ...base, postCount: 4 }]) {
    assert.equal((await request("/blog-categories/admin", editorToken, "POST", bad)).status, 400, JSON.stringify(bad));
  }

  const created = await request("/blog-categories/admin", editorToken, "POST", base);
  assert.equal(created.status, 201, await created.clone().text());
  const river = await created.json();
  assert.equal(river.slug, "river-notes");
  assert.equal(river.liveName, undefined);
  assert.ok(await audits().findOne({ action: "BLOG_CATEGORY_CREATED", entityId: river._id }));
  assert.equal((await request("/blog-categories/admin", editorToken, "POST", { ...base, name: "river notes", slug: "other-slug" })).status, 409);
  assert.equal((await request("/blog-categories/admin", editorToken, "POST", { ...base, name: "Other", slug: "river-notes" })).status, 409);

  const hidden = await (await request("/blog-categories/admin", editorToken, "POST", { ...base, name: "Hidden Topic", slug: undefined, visibility: "Hidden", parentCategory: "River Notes" })).json();
  assert.equal(hidden.slug, "hidden-topic");
  assert.equal((await request("/blog-categories/admin", editorToken, "POST", { ...base, name: "Orphan", slug: "orphan", parentCategory: "Missing" })).status, 400);

  const list = await (await request("/blog-categories/admin", editorToken)).json() as { name: string; postCount: number }[];
  assert.equal(list.find(row => row.name === "River Notes")?.postCount, 2);
  // The public list has published categories only, with published posts counted
  const publicList = await (await request("/blog/categories")).json();
  assert.deepEqual(publicList.data.map((row: { name: string }) => row.name), ["River Notes"]);
  assert.equal(publicList.data[0].postCount, 1);
  assert.equal(publicList.data[0].liveSlug, undefined);
  assert.equal((await request("/blog/categories?x=1")).status, 400);

  // A full update: a field left out is cleared; a rename moves posts and sub-categories along
  const renamed = await request("/blog-categories/admin/" + river._id, editorToken, "PUT", { ...base, name: "River Journal", shortDescription: "" });
  assert.equal(renamed.status, 200, await renamed.clone().text());
  const renamedBody = await renamed.json();
  assert.equal(renamedBody.shortDescription, undefined);
  assert.equal(await database().collection("blogs").countDocuments({ category: "River Journal" }), 2);
  assert.equal((await categories().findOne({ name: "Hidden Topic" }))?.parentCategory, "River Journal");
  assert.ok(await audits().findOne({ action: "BLOG_CATEGORY_UPDATED", entityId: river._id }));
  assert.equal((await request("/blog-categories/admin/" + new ObjectId().toHexString(), editorToken, "PUT", base)).status, 404);
  assert.equal((await request("/blog-categories/admin/not-an-id", editorToken)).status, 400);

  // Archive: refused while posts or sub-categories use it; the row stays and frees its name
  assert.equal((await request("/blog-categories/admin/" + river._id, editorToken, "DELETE")).status, 409);
  assert.equal((await request("/blog-categories/admin/" + hidden._id, viewerToken, "DELETE")).status, 403);
  assert.equal((await request("/blog-categories/admin/" + hidden._id, editorToken, "DELETE")).status, 200);
  const archived = await categories().findOne({ _id: new ObjectId(hidden._id) });
  assert.ok(archived?.deletedAt);
  assert.equal(archived?.liveName, undefined);
  assert.ok(await audits().findOne({ action: "BLOG_CATEGORY_ARCHIVED", entityId: hidden._id }));
  assert.equal((await request("/blog-categories/admin/" + hidden._id, editorToken)).status, 404);
  assert.equal((await request("/blog-categories/admin", editorToken, "POST", { ...base, name: "Hidden Topic", slug: "hidden-topic" })).status, 201);

  const search = (token: string, query: string) => request("/admin/search", token, "POST", { query, category: "content" });
  const results = (await (await search(editorToken, "River Journal")).json()).results as { href: string }[];
  assert.ok(results.some(row => row.href === "/blogs/categories/new?id=" + river._id));
  assert.equal((await search(viewerToken, "River Journal")).status, 403);
});

test("public blog forms accept the published categories once staff have published any", async () => {
  const [first, second] = await tickets(2);
  const contributor = {
    fullName: "Test Writer", email: "writer@example.test", profession: "Fixture researcher", primaryCategory: "Nature & Environment",
    bio: "Writes fixture articles about rivers.", consent: true,
  };
  // The five pillars are only the fallback: with published categories, an unpublished name is refused
  const refused = await request("/blog/contributors", undefined, "POST", contributor, guarded(first));
  assert.equal(refused.status, 400);
  assert.match((await refused.json()).message, /primaryCategory/);
  const accepted = await request("/blog/contributors", undefined, "POST", { ...contributor, primaryCategory: "river journal" }, guarded(second));
  assert.equal(accepted.status, 201, await accepted.clone().text());
  const saved = await database().collection("blog_contributors").findOne({});
  assert.equal(saved?.primaryCategory, "River Journal");
});
