import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { access, readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import jwt from "jsonwebtoken";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import sharp from "sharp";
import { loadConfig } from "../src/secure/env.ts";
import { newTotp, packSecret, randomToken, sha256 } from "../src/secure/crypto.ts";
import { audits, counters, roles, secureIndexes, sessions, staff } from "../src/secure/store.ts";
import type { CmsUploadDeps } from "../src/secure/cmsUploads.ts";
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
  COOKIE_NAME: "ngt-upload-test",
  COOKIE_SECURE: "false",
  COOKIE_SAME_SITE: "strict",
  ACCESS_TOKEN_KEY: randomBytes(32).toString("hex"),
  DATA_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
});
type Upload = NonNullable<CmsUploadDeps["upload"]>;
const calls: Array<{ source: Parameters<Upload>[0]; options: Parameters<Upload>[1]; bytes: Buffer }> = [];
const upload: Upload = async (source, options) => {
  calls.push({ source, options, bytes: Buffer.isBuffer(source) ? source : await readFile(source.path) });
  if (failUpload) throw new Error("Provider message should never reach the caller");
  return { secure_url: "https://example.test/upload", public_id: "generated-id" };
};
let failUpload = false;
let memory: MongoMemoryServer;
let server: { close(): void; address(): { port: number } };
let api: string;
let token: string;
let deniedToken: string;
let adminId: ObjectId;
let image: Buffer;

async function makeStaff(superAdmin: boolean) {
  const staffId = new ObjectId(),
    sid = new ObjectId(),
    now = new Date(),
    expiresAt = new Date(now.getTime() + 300_000);
  const roleId = new ObjectId();
  await roles().insertOne({ _id: roleId, name: "Upload Test", slug: "role-" + roleId, status: "ACTIVE", permissionIds: ["contact.read"], createdAt: now });
  await staff().insertOne({
    _id: staffId,
    first_name: "Test",
    last_name: "Staff",
    username: "staff-" + staffId,
    email: staffId + "@example.test",
    mobile: "+919123456701",
    password: "unused",
    status: "Active",
    superAdmin,
    roleId,
    encryptedTotp: packSecret(newTotp(), config.DATA_ENCRYPTION_KEY, staffId.toHexString()),
    createdAt: now,
  });
  await sessions().insertOne({ _id: sid, staffId, credentialVersion: 0, createdAt: now, digest: randomToken(), expiresAt, idleUntil: expiresAt, freshUntil: expiresAt });
  return {
    staffId,
    token: jwt.sign({ sid: sid.toHexString() }, Buffer.from(config.ACCESS_TOKEN_KEY, "hex"), {
      subject: staffId.toHexString(),
      algorithm: "HS256",
      issuer: "ngt-staff",
      audience: "ngt-admin",
      expiresIn: 300,
    }),
  };
}

before(async () => {
  memory = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  await mongoose.connect(memory.getUri("ngt_cms_upload_test"));
  await secureIndexes();
  const admin = await makeStaff(true);
  token = admin.token;
  adminId = admin.staffId;
  deniedToken = (await makeStaff(false)).token;
  image = await sharp({ create: { width: 32, height: 32, channels: 3, background: "red" } })
    .jpeg()
    .withMetadata({ orientation: 6 })
    .toBuffer();
  server = await new Promise(resolve => {
    const running = createApp(config, { cmsUploads: { upload } }).listen(0, "127.0.0.1", () => resolve(running));
  });
  api = "http://127.0.0.1:" + server.address().port + "/api/v1/uploads";
});
after(async () => {
  server?.close();
  await mongoose.disconnect();
  await memory?.stop();
});

function post(query: string, bytes: Buffer, filename: string, type: string, bearer: string | null = token) {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(bytes)], { type }), filename);
  return fetch(api + query, { method: "POST", headers: { Origin: origin, ...(bearer && { Authorization: "Bearer " + bearer }) }, body: form });
}
const folder = (name: string) => "?folder=" + encodeURIComponent("namo-gange/" + name);
const pdf = Buffer.from("%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n");
const video = Buffer.from([0, 0, 0, 12, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);

test("authentication and folder permission precede the multipart parser", async () => {
  for (const [bearer, status] of [
    [null, 401],
    [deniedToken, 403],
  ] as const) {
    const response = await fetch(api + folder("avatars"), {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "multipart/form-data", ...(bearer && { Authorization: "Bearer " + bearer }) },
      body: "malformed multipart",
    });
    assert.equal(response.status, status);
  }
  assert.equal(calls.length, 0);
});

test("strict folder allowlist and content signatures reject invalid requests", async () => {
  for (const query of ["?folder=unknown", "?folder=a&folder=b", folder("content") + "&extra=1"]) {
    const response = await post(query, image, "a.jpg", "image/jpeg");
    assert.equal(response.status, 400);
    assert.equal((await response.json()).message, "Invalid upload folder");
  }
  assert.equal((await post(folder("content"), Buffer.from("<html>bad</html>"), "fake.png", "image/png")).status, 400);
  assert.equal((await post(folder("brochures"), Buffer.from("%PDF-1.4\n/JavaScript\n%%EOF"), "active.pdf", "application/pdf")).status, 400);
  assert.equal((await post(folder("videos"), Buffer.from("html"), "fake.mp4", "video/mp4")).status, 400);
  assert.equal((await post(folder("content"), Buffer.alloc(5 * 1024 * 1024 + 1), "large.png", "image/png")).status, 413);
  assert.equal(calls.length, 0);
});

test("valid images preserve format, strip metadata and rasterize SVG", async () => {
  assert((await sharp(image).metadata()).exif);
  const response = await post("", image, "foo.jpg", "text/plain");
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { success: true, data: { url: "https://example.test/upload", publicId: "generated-id" } });
  const call = calls.at(-1)!;
  assert.deepEqual(call.options, { folder: "namo-gange/content", resource_type: "image", timeout: 120_000, overwrite: false });
  const meta = await sharp(call.bytes).metadata();
  assert.equal(meta.format, "jpeg");
  assert.equal(meta.exif, undefined);
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><script>alert(1)</script><rect width="32" height="32" fill="red"/></svg>');
  assert.equal((await post(folder("content"), svg, "icon.svg", "image/svg+xml")).status, 200);
  assert.equal((await sharp(calls.at(-1)!.bytes).metadata()).format, "webp");
  const row = await audits().findOne({ userId: adminId.toHexString(), action: "CMS_FILE_UPLOADED", entityId: "generated-id" });
  assert(row);
  assert.equal(row.entityType, "cms_upload");
});

test("PDF and disk-backed video uploads preserve the contract and clean files on success or error", async () => {
  for (const [target, bytes, file, type, resource] of [
    ["downloads", pdf, "report.pdf", "application/pdf", "image"],
    ["videos", video, "clip.mp4", "video/mp4", "video"],
  ] as const) {
    const response = await post(folder(target), bytes, file, type);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { success: true, data: { url: "https://example.test/upload", publicId: "generated-id" } });
    const call = calls.at(-1)!;
    assert.equal(call.options.folder, "namo-gange/" + target);
    assert.equal(call.options.resource_type, resource);
    assert.deepEqual(call.bytes, bytes);
    if (!Buffer.isBuffer(call.source)) await assert.rejects(access(call.source.path), { code: "ENOENT" });
  }
  failUpload = true;
  try {
    const response = await post(folder("videos"), video, "clip.mp4", "video/mp4");
    assert.equal(response.status, 502);
    assert.equal((await response.json()).message, "Upload failed");
    const call = calls.at(-1)!;
    assert(!Buffer.isBuffer(call.source));
    await assert.rejects(access(call.source.path), { code: "ENOENT" });
  } finally {
    failUpload = false;
  }
});

test("the 61st authorized upload is rate limited for the actor", async () => {
  const scope = sha256("cms-upload:" + adminId.toHexString());
  const count = (await counters().findOne({ _id: scope }))?.hits.length ?? 0;
  for (let i = count; i < 60; i++) assert.equal((await post(folder("content"), Buffer.from("bad"), "x.png", "image/png")).status, 400);
  const before = calls.length;
  assert.equal((await post(folder("content"), image, "image.jpg", "image/jpeg")).status, 429);
  assert.equal(calls.length, before);
});
