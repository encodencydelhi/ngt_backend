import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import jwt from "jsonwebtoken";
import { ObjectId } from "mongodb";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import { adminSearchIndexes } from "../src/secure/adminSearch.ts";
import { blogCommunityIndexes } from "../src/secure/blogCommunity.ts";
import copy from "../src/secure/blogMessageCopy.json" with { type: "json" };
import { blogNotificationIndexes, buildBlogLetter, type BlogCode } from "../src/secure/blogNotifications.ts";
import { newTotp, packSecret, randomToken, sha256 } from "../src/secure/crypto.ts";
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
  COOKIE_NAME: "ngt-blog-test",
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
const slug = "fixture-river-article";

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
  await mongoose.connect(memory.getUri("ngt_blog_test"));
  await Promise.all([secureIndexes(), formIndexes(), adminSearchIndexes(), blogCommunityIndexes(), blogNotificationIndexes()]);
  [editorToken, viewerToken] = await Promise.all([sessionToken(true), sessionToken(false)]);
  const now = new Date();
  await database().collection("blogs").insertMany([
    { _id: new ObjectId(), title: "Fixture river article", slug, category: "Nature & Environment", author: "Trust", description: "<p>Body</p>", status: "Active", views: 0, createdAt: now, deletedAt: null },
    { _id: new ObjectId(), title: "Draft article", slug: "fixture-draft", category: "Nature & Environment", author: "Trust", description: "<p>Draft</p>", status: "Inactive", views: 0, createdAt: now, deletedAt: null },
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
const guarded = (ticket: string, extra: Record<string, string> = {}) => ({ "X-Form-Ticket": ticket, ...extra });
const outbox = () => database().collection("blog_message_outbox");

const comment = { name: "Test Reader", email: "reader@example.test", comment: "A thoughtful fixture comment.", consent: true };
const contributor = {
  fullName: "Test Writer", email: "writer@example.test", profession: "Fixture researcher", primaryCategory: "Nature & Environment",
  bio: "Writes fixture articles about rivers.", portfolioUrl: "https://portfolio.example.test", consent: true,
};

test("comments: guard, validation, idempotent retry, published articles only, moderation and its visitor email", async () => {
  const path = "/blog/slug/" + slug + "/comments";
  const [first, second, third, fourth] = await tickets(4);
  // Bots are dropped silently, a missing ticket too
  assert.equal((await request(path, undefined, "POST", comment, guarded(first, { "X-Form-Honeypot": "filled" }))).status, 204);
  assert.equal((await request(path, undefined, "POST", comment)).status, 204);
  assert.equal((await request(path, undefined, "POST", { ...comment, consent: false }, guarded(first))).status, 400);
  assert.equal((await request(path, undefined, "POST", { ...comment, email: "not-an-email" }, guarded(first))).status, 400);
  assert.equal((await request(path, undefined, "POST", { ...comment, status: "Approved" }, guarded(first))).status, 400);
  assert.equal((await request("/blog/slug/fixture-draft/comments", undefined, "POST", comment, guarded(fourth))).status, 404);

  const created = await request(path, undefined, "POST", comment, guarded(first));
  assert.equal(created.status, 201, await created.clone().text());
  const { data } = await created.json();
  assert.match(data.referenceNumber, /^NGT-BLOG-CMT-\d{4}-[A-Z0-9]{8}$/);
  assert.equal(data.status, "Pending");
  const retry = await request(path, undefined, "POST", comment, guarded(first));
  assert.equal(retry.status, 200);
  assert.equal((await retry.json()).data.referenceNumber, data.referenceNumber);
  assert.equal((await request(path, undefined, "POST", { ...comment, comment: "Another fixture comment." }, guarded(first))).status, 409);
  assert.ok(await audits().findOne({ action: "BLOG_COMMENT_SUBMITTED", entityId: String(data._id) }));
  assert.deepEqual((await outbox().find({ recordId: new ObjectId(data._id) }).toArray()).map(row => row.channel).sort(), ["staffEmail", "staffWhatsApp", "visitorEmail"]);

  // A pending comment is not public, and reading changes nothing
  const before = await database().collection("blog_comments").findOne({ _id: new ObjectId(data._id) });
  const publicList = await (await request(path)).json();
  assert.equal(publicList.data.length, 0);
  assert.deepEqual(await database().collection("blog_comments").findOne({ _id: new ObjectId(data._id) }), before);

  // Moderation: 401, 403, 400, then approval queues the "Comment status" email once
  const moderate = "/blog/admin/comments/" + data._id;
  assert.equal((await request(moderate, undefined, "PUT", { status: "Approved" })).status, 401);
  assert.equal((await request(moderate, viewerToken, "PUT", { status: "Approved" })).status, 403);
  assert.equal((await request(moderate, editorToken, "PUT", { status: "Published" })).status, 400);
  const approved = await request(moderate, editorToken, "PUT", { status: "Approved" });
  assert.equal(approved.status, 200);
  assert.equal((await approved.json()).notified, true);
  assert.equal((await request(moderate, editorToken, "PUT", { status: "Approved" })).status, 200);
  assert.equal(await outbox().countDocuments({ recordId: new ObjectId(data._id), code: "comment-moderation" }), 1);
  assert.ok(await audits().findOne({ action: "BLOG_COMMENT_MODERATED", entityId: String(data._id) }));
  const published = (await (await request(path)).json()).data;
  assert.equal(published.length, 1);
  assert.equal(published[0].email, undefined);

  // Admin list: permission, status filter, no ticket or payload hash
  assert.equal((await request("/blog/admin/comments")).status, 401);
  assert.equal((await request("/blog/admin/comments", viewerToken)).status, 403);
  assert.equal((await request("/blog/admin/comments?status=Unknown", editorToken)).status, 400);
  const listed = await (await request("/blog/admin/comments?status=Approved", editorToken)).json();
  assert.equal(listed.total, 1);
  assert.equal(listed.data[0].ticketHash, undefined);
  assert.equal(listed.data[0].deliveries.length, 4);

  // Archive keeps the row
  assert.equal((await request(moderate, viewerToken, "DELETE")).status, 403);
  assert.equal((await request(moderate, editorToken, "DELETE")).status, 204);
  const archived = await database().collection("blog_comments").findOne({ _id: new ObjectId(data._id) });
  assert.ok(archived?.deletedAt);
  assert.ok(archived?.deletedBy);
  assert.ok(await audits().findOne({ action: "BLOG_COMMENT_ARCHIVED", entityId: String(data._id) }));
  assert.equal((await (await request(path)).json()).data.length, 0);
  void second; void third;
});

test("contributor registration and article submission: references, verified contributor, lifecycle emails, conversion and search", async () => {
  const [a, b, c, d, e, f] = await tickets(6);
  assert.equal((await request("/blog/contributors", undefined, "POST", { ...contributor, primaryCategory: "Cooking" }, guarded(a))).status, 400);
  assert.equal((await request("/blog/contributors", undefined, "POST", { ...contributor, portfolioUrl: "javascript:alert(1)" }, guarded(a))).status, 400);
  const registered = await request("/blog/contributors", undefined, "POST", contributor, guarded(a));
  assert.equal(registered.status, 201, await registered.clone().text());
  const con = (await registered.json()).data;
  assert.match(con.referenceNumber, /^NGT-BLOG-CON-/);
  assert.ok(await audits().findOne({ action: "BLOG_CONTRIBUTOR_SUBMITTED", entityId: String(con._id) }));

  // Clarification needs a reason; approval sends "Contributor verified"
  const update = "/blog/admin/contributors/" + con._id;
  assert.equal((await request(update, editorToken, "PUT", { status: "Clarification Requested" })).status, 400);
  assert.equal((await request(update, editorToken, "PUT", { status: "Clarification Requested", reason: "Please share a published sample." })).status, 200);
  assert.equal((await request(update, editorToken, "PUT", { status: "Approved" })).status, 200);
  const codes = (await outbox().find({ recordId: new ObjectId(con._id), channel: "visitorEmail" }).toArray()).map(row => row.code).sort();
  assert.deepEqual(codes, ["clarification", "contributor", "contributor-verified"]);

  // Article: draft text or a file is required; the approved contributor is matched by email
  const article = { contributorRef: contributor.email, title: "Fixture river notes", category: "Nature & Environment", language: "English", summary: "A summary of the fixture article.", sourcesAndRights: "Own photographs", consent: true };
  assert.equal((await request("/blog/submissions", undefined, "POST", article, guarded(b))).status, 400);
  const form = new FormData();
  for (const [key, value] of Object.entries({ ...article, consent: "true" })) form.append(key, String(value));
  form.append("draftFile", new Blob([Buffer.from("not a pdf")], { type: "application/pdf" }), "draft.pdf");
  assert.equal((await request("/blog/submissions", undefined, "POST", form, guarded(c))).status, 400);
  const submitted = await request("/blog/submissions", undefined, "POST", { ...article, draftText: "Paragraph one.\n\nParagraph two." }, guarded(d));
  assert.equal(submitted.status, 201, await submitted.clone().text());
  const art = (await submitted.json()).data;
  assert.match(art.referenceNumber, /^NGT-BLOG-ART-/);
  const saved = await database().collection("blog_submissions").findOne({ _id: new ObjectId(art._id) });
  assert.equal(saved?.contributorVerified, true);
  assert.equal(saved?.contactEmail, contributor.email);
  assert.equal(saved?.consentWording, "I declare this is original work and confirm my rights to submitted media.");

  // Revision needs a reason; a decision status sends "Editorial decision"; In Review sends nothing
  const sub = "/blog/admin/submissions/" + art._id;
  assert.equal((await request(sub, viewerToken, "PUT", { status: "In Review" })).status, 403);
  assert.equal((await request(sub, editorToken, "PUT", { status: "Revision Requested" })).status, 400);
  assert.equal((await request(sub, editorToken, "PUT", { status: "In Review" })).status, 200);
  assert.equal((await request(sub, editorToken, "PUT", { status: "Revision Requested", reason: "Add sources for the data." })).status, 200);
  assert.equal((await request(sub, editorToken, "PUT", { status: "Approved", notify: false })).status, 200);
  assert.equal((await request(sub, editorToken, "PUT", { status: "Published" })).status, 200);
  const articleCodes = (await outbox().find({ recordId: new ObjectId(art._id), channel: "visitorEmail" }).toArray()).map(row => row.code).sort();
  assert.deepEqual(articleCodes, ["article", "article-decision", "article-revision"]);

  // Conversion makes one draft (inactive) only
  assert.equal((await request(sub + "/convert", viewerToken, "POST", {})).status, 403);
  const converted = await request(sub + "/convert", editorToken, "POST", {});
  assert.equal(converted.status, 201);
  const { blogId } = (await converted.json()).data;
  assert.equal((await request(sub + "/convert", editorToken, "POST", {})).status, 409);
  assert.equal((await database().collection("blogs").findOne({ _id: new ObjectId(blogId) }))?.status, "Inactive");

  // Global search finds the records by reference and opens the right tab; never without read permission
  const search = (token: string | undefined, query: string) => request("/admin/search", token, "POST", { query, category: "content" });
  assert.equal((await search(undefined, con.referenceNumber)).status, 401);
  const conResults = (await (await search(editorToken, con.referenceNumber)).json()).results as { href: string; contact: string }[];
  assert.ok(conResults.some(row => row.href === "/blogs?tab=contributors&open=" + con._id));
  assert.ok(conResults.every(row => !row.contact.includes("writer@")));
  const artResults = (await (await search(editorToken, "Fixture river notes")).json()).results as { href: string }[];
  assert.ok(artResults.some(row => row.href === "/blogs?tab=submissions&open=" + art._id));

  // A registration still under review is not verified, but its reference gives the acknowledgement email an address
  const pendingWriter = await request("/blog/contributors", undefined, "POST", { ...contributor, fullName: "Pending Writer", email: "pending-writer@example.test" }, guarded(e));
  assert.equal(pendingWriter.status, 201, await pendingWriter.clone().text());
  const pendingRef = (await pendingWriter.json()).data.referenceNumber as string;
  const byReference = await request("/blog/submissions", undefined, "POST", { ...article, contributorRef: pendingRef.toLowerCase(), title: "Fixture pending notes", draftText: "Draft text." }, guarded(f));
  assert.equal(byReference.status, 201, await byReference.clone().text());
  const pendingArt = await database().collection("blog_submissions").findOne({ _id: new ObjectId((await byReference.json()).data._id) });
  assert.equal(pendingArt?.contributorVerified, false);
  assert.equal(pendingArt?.contributorId, null);
  assert.equal(pendingArt?.contactEmail, "pending-writer@example.test");
  assert.equal(pendingArt?.contactName, "Pending Writer");
  assert.ok(await outbox().findOne({ recordId: pendingArt?._id, code: "article", channel: "visitorEmail" }));
});

test("newsletter: double opt-in, same answer for every address, confirm, unsubscribe", async () => {
  const [a, b, c] = await tickets(3);
  const body = { email: "subscriber@example.test", topics: ["Kala & Sanskriti"], consent: true };
  assert.equal((await request("/blog/newsletter/subscribe", undefined, "POST", { ...body, topics: ["Unknown"] }, guarded(a))).status, 400);
  const first = await request("/blog/newsletter/subscribe", undefined, "POST", body, guarded(a));
  assert.equal(first.status, 201);
  const firstMessage = (await first.json()).message;
  const row = await database().collection("blog_newsletter_subscribers").findOne({ email: body.email });
  assert.equal(row?.status, "Pending");
  assert.match(String(row?.referenceNumber), /^NGT-BLOG-NEWS-/);
  assert.equal(await outbox().countDocuments({ recordId: row?._id, code: "newsletter" }), 3);
  // A repeat of the same request queues nothing new
  assert.equal((await request("/blog/newsletter/subscribe", undefined, "POST", body, guarded(a))).status, 200);
  assert.equal(await outbox().countDocuments({ recordId: row?._id, code: "newsletter" }), 3);

  assert.equal((await request("/blog/newsletter/confirm", undefined, "POST", { token: "short" })).status, 400);
  assert.equal((await request("/blog/newsletter/confirm", undefined, "POST", { token: randomToken() })).status, 400);
  // The worker stores the hash of the token it puts in the email; simulate it
  const token = randomToken();
  await database().collection("blog_newsletter_subscribers").updateOne({ _id: row?._id }, { $set: { confirmTokenHash: sha256(token), confirmExpiresAt: new Date(Date.now() + 60_000) } });
  assert.equal((await request("/blog/newsletter/confirm", undefined, "POST", { token })).status, 200);
  assert.equal((await request("/blog/newsletter/confirm", undefined, "POST", { token })).status, 400);
  assert.equal((await database().collection("blog_newsletter_subscribers").findOne({ _id: row?._id }))?.status, "Active");
  assert.equal(await outbox().countDocuments({ recordId: row?._id, code: "newsletter-confirmed" }), 1);

  // An active address gets the same answer and no new email
  const again = await request("/blog/newsletter/subscribe", undefined, "POST", body, guarded(b));
  assert.equal(again.status, 200);
  assert.equal((await again.json()).message, firstMessage);
  assert.equal(await outbox().countDocuments({ recordId: row?._id, code: "newsletter" }), 3);

  const unsubscribe = randomToken();
  await database().collection("blog_newsletter_subscribers").updateOne({ _id: row?._id }, { $set: { unsubscribeTokenHash: sha256(unsubscribe) } });
  assert.equal((await request("/blog/newsletter/unsubscribe", undefined, "POST", { token: unsubscribe })).status, 200);
  assert.equal((await database().collection("blog_newsletter_subscribers").findOne({ _id: row?._id }))?.status, "Unsubscribed");
  // Subscribing again starts a new confirmation
  assert.equal((await request("/blog/newsletter/subscribe", undefined, "POST", body, guarded(c))).status, 201);
  assert.equal((await database().collection("blog_newsletter_subscribers").findOne({ _id: row?._id }))?.status, "Pending");

  assert.equal((await request("/blog/admin/newsletter", viewerToken)).status, 403);
  const listed = await (await request("/blog/admin/newsletter", editorToken)).json();
  assert.equal(listed.data[0].confirmTokenHash, undefined);
  assert.equal(listed.counts.Pending, 1);
});

test("article reads write nothing; views are counted once per visitor by POST", async () => {
  const blogs = database().collection("blogs");
  assert.equal((await request("/blog/slug/" + slug)).status, 200);
  assert.equal((await blogs.findOne({ slug }))?.views, 0);
  assert.equal((await request("/blog/slug/fixture-draft")).status, 404);
  assert.equal((await request("/blog/slug/" + slug + "/view", undefined, "POST", {})).status, 204);
  assert.equal((await request("/blog/slug/" + slug + "/view", undefined, "POST", {})).status, 204);
  assert.equal((await blogs.findOne({ slug }))?.views, 1);
  assert.equal((await request("/blog/slug/fixture-draft/view", undefined, "POST", {})).status, 204);
  assert.equal((await blogs.findOne({ slug: "fixture-draft" }))?.views, 0);
});

test("every Blog template from the handoff is in the catalog, fills completely and never leaves a placeholder", async () => {
  assert.deepEqual(Object.keys(copy).sort(), [
    "article", "article-decision", "article-revision", "clarification", "comment", "comment-moderation",
    "contributor", "contributor-verified", "newsletter", "newsletter-confirmed",
  ]);
  const vars = {
    name: "Test Reader", reference_no: "NGT-BLOG-CMT-2026-ABCDEFGH", received_at: "23 Dec 2026, 10:15 am IST", support_email: "info@namogange.org",
    action_url: "https://site.example.test/blog", secure_record_url: "https://admin.example.test/blogs?tab=comments&open=1",
    status: "Approved", reason: "Add sources.", article_title: "Title",
  };
  for (const code of Object.keys(copy) as BlogCode[]) {
    for (const channel of ["visitorEmail", "staffEmail"] as const) {
      const entry = copy[code] as Record<string, unknown>;
      if (!entry[channel]) continue;
      const letter = buildBlogLetter(code, channel, vars);
      assert.ok(letter, code + " " + channel);
      assert.doesNotMatch([letter.subject, letter.spec.greeting, ...letter.spec.intro].join("\n"), /\{\{|\}\}/);
      assert.ok(!letter.spec.intro.some(line => line.includes("\n")));
      assert.doesNotMatch(letter.spec.intro.join(" "), /warm regards/i);
      if (channel === "staffEmail") assert.equal(letter.spec.buttons?.[0].href, vars.secure_record_url);
    }
    // A missing variable stops the email instead of sending it incomplete
    assert.equal(buildBlogLetter(code, "visitorEmail", { ...vars, reference_no: "", action_url: "" }), null);
  }
  const catalog = await (await request("/admin/message-templates", editorToken)).json();
  const items = (catalog.data ?? catalog.templates ?? catalog) as { key: string; serviceLabel?: string; live?: boolean; channel: string }[];
  const blog = items.filter(item => item.serviceLabel === "Blog");
  assert.equal(blog.filter(item => item.channel === "email").length, 14);
  // The blog forms ask for no phone number: only the team alerts are sent on WhatsApp
  assert.ok(blog.filter(item => item.channel === "whatsapp").every(item => item.live === item.key.endsWith(".staff")));
});
