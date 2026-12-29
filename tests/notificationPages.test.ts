// The numbers beside the admin's menu: unread submissions by page, counted per person and per role.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import jwt from "jsonwebtoken";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { newTotp, packSecret, randomToken } from "../src/secure/crypto.ts";
import { loadConfig } from "../src/secure/env.ts";
import { notificationIndexes, pushNotification } from "../src/secure/notifications.ts";
import { database, roles, secureIndexes, sessions, staff } from "../src/secure/store.ts";
// @ts-expect-error The Express entry point is JavaScript.
import { createApp } from "../server.js";

const origin = "http://localhost:3003";
const config = loadConfig({
  WEBSITE_URL: "https://site.example.test", NGT_SSR_READ_KEY: randomBytes(32).toString("hex"), NODE_ENV: "test",
  HOST: "127.0.0.1", PORT: "8000", MONGO_URL: "mongodb://localhost/unused", ADMIN_ORIGIN: origin, CORS_ORIGINS: origin,
  COOKIE_NAME: "ngt-notification-test", COOKIE_SECURE: "false", COOKIE_SAME_SITE: "strict",
  ACCESS_TOKEN_KEY: randomBytes(32).toString("hex"), DATA_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
});
let memory: MongoMemoryServer;
let server: { close(): void; address(): { port: number } };
let api: string;
let manager: string;
let desk: string;

async function sessionToken(username: string, mobile: string, access: { superAdmin: true } | { roleId: ObjectId }) {
  const staffId = new ObjectId(), sid = new ObjectId(), now = new Date(), expiresAt = new Date(now.getTime() + 120_000);
  await staff().insertOne({ _id: staffId, first_name: "Test", last_name: "Account", username, email: username + "@example.test", mobile,
    password: "unused", status: "Active", ...access, encryptedTotp: packSecret(newTotp(), config.DATA_ENCRYPTION_KEY, staffId.toHexString()), createdAt: now });
  await sessions().insertOne({ _id: sid, staffId, credentialVersion: 0, createdAt: now, digest: randomToken(), expiresAt, idleUntil: expiresAt, freshUntil: expiresAt });
  return jwt.sign({ sid: sid.toHexString() }, Buffer.from(config.ACCESS_TOKEN_KEY, "hex"), {
    subject: staffId.toHexString(), algorithm: "HS256", issuer: "ngt-staff", audience: "ngt-admin", expiresIn: 120 });
}
function call(path: string, token: string | null, method = "GET", body?: unknown) {
  const headers: Record<string, string> = { Origin: origin, "Content-Type": "application/json", ...(token && { Authorization: "Bearer " + token }) };
  return fetch(api + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}
const numbers = async (token: string): Promise<{ newByPage: Record<string, number>; unreadCount: number }> =>
  (await call("/notifications/admin", token)).json();
const open = async (token: string | null, page: unknown) => (await call("/notifications/admin/read-page", token, "PATCH", { page })).status;

before(async () => {
  memory = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  await mongoose.connect(memory.getUri("ngt_notification_test"));
  await Promise.all([secureIndexes(), notificationIndexes()]);
  const roleId = new ObjectId();
  await roles().insertOne({ _id: roleId, name: "Contact desk", slug: "CONTACT_DESK", status: "ACTIVE", permissionIds: ["contact.read"], createdAt: new Date(), version: 0 });
  [manager, desk] = await Promise.all([sessionToken("manager", "+910000000021", { superAdmin: true }), sessionToken("desk", "+910000000022", { roleId })]);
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

test("each page shows how many submissions are new, and opening it clears them for that person only", async () => {
  const alert = (link: string, permission: "contact.read" | "donation.read", id = new ObjectId()) => pushNotification({
    type: "ENQUIRY", title: "Fixture", message: "Fixture", team: "Fixture", link, permission, entity: { collection: "forms", id } });
  assert.deepEqual((await numbers(manager)).newByPage, {});
  const film = new ObjectId();
  await alert("/forms/contact?open=" + new ObjectId().toHexString(), "contact.read");
  await alert("/forms/contact?open=" + new ObjectId().toHexString(), "contact.read");
  await alert("/ihwe-2027?open=" + new ObjectId().toHexString(), "contact.read");
  await alert("/donations?open=" + new ObjectId().toHexString(), "donation.read");
  // A film is received and then paid: two alerts, one new registration
  await alert("/film-festival-submissions?open=" + film.toHexString(), "contact.read", film);
  await alert("/film-festival-submissions?open=" + film.toHexString(), "contact.read", film);

  const contactPages = { "/forms/contact": 2, "/ihwe-2027": 1, "/film-festival-submissions": 1 };
  assert.deepEqual((await numbers(manager)).newByPage, { ...contactPages, "/donations": 1 });
  assert.deepEqual((await numbers(desk)).newByPage, contactPages);

  assert.equal(await open(manager, "/forms/contact"), 204);
  const { newByPage, unreadCount } = await numbers(manager);
  assert.deepEqual(newByPage, { "/ihwe-2027": 1, "/film-festival-submissions": 1, "/donations": 1 });
  assert.equal(unreadCount, 4);
  assert.deepEqual((await numbers(desk)).newByPage, contactPages);

  // The next submission counts from one again
  await alert("/forms/contact?open=" + new ObjectId().toHexString(), "contact.read");
  assert.equal((await numbers(manager)).newByPage["/forms/contact"], 1);
  assert.equal((await numbers(desk)).newByPage["/forms/contact"], 3);

  // A page the role does not cover stays unread, and part of an address clears nothing
  assert.equal(await open(desk, "/donations"), 204);
  assert.equal(await open(manager, "/forms"), 204);
  assert.equal((await numbers(manager)).newByPage["/donations"], 1);
  assert.equal((await numbers(manager)).newByPage["/forms/contact"], 1);
  assert.equal(await database().collection("ngt_admin_notifications").countDocuments({}), 7);
});

test("opening a page needs a signed-in account and a plain page address", async () => {
  assert.equal(await open(null, "/forms/contact"), 401);
  for (const page of ["", "forms", "/", "/forms/.*", "/forms/contact?open=1", "//example.test", "/" + "a".repeat(130), 5, { $ne: "" }]) assert.equal(await open(manager, page), 400, String(page));
});
