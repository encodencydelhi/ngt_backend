import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { loadConfig } from "../src/secure/env.ts";
import { secureIndexes } from "../src/secure/store.ts";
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
  COOKIE_NAME: "ngt-gate-test",
  COOKIE_SECURE: "false",
  COOKIE_SAME_SITE: "strict",
  ACCESS_TOKEN_KEY: randomBytes(32).toString("hex"),
  DATA_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
});
let memory: MongoMemoryServer;
let server: { close(): void; address(): { port: number } };
let api: string;

before(async () => {
  memory = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  await mongoose.connect(memory.getUri("ngt_gate_test"));
  await secureIndexes();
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

const arrayReads = { galleryimage: "gallery", blog: "data", faq: "data", objectives: "data", initiatives: "data", "social-media/get": "data" };
const removed = [
  "gallery-video",
  "category-image",
  "events",
  "published",
  "recent-updates",
  "newsletters",
  "jobs/list",
  "banner",
  "trust-bodies",
  "category-video",
  "status-option",
  "members",
  "categories",
  "occupations",
  "designations",
  "departments",
  "professions",
  "universities",
  "enquiries",
  "data",
  "obj-name",
  "testimonials",
  "achievements",
  "organization",
  "sources",
  "call-target",
  "coordinator-status",
  "banks",
  "enquire-list",
  "support",
  "ip",
  "role",
  "sidebar",
  "role-rights",
  "volunteers",
  "ags-delegates",
  "ags-events",
  "colleges",
  "client-status",
  "ags-payment",
  "heroes",
  "about-us",
  "job-apply",
  "click-analytics",
  "otp",
  "csr-partnerships",
];

test("kept public reads retain their pre-unmount status and response shape", async () => {
  for (const [path, key] of Object.entries(arrayReads)) {
    const response = await fetch(api + "/" + path);
    assert.equal(response.status, 200, path);
    const body = await response.json();
    assert.deepEqual(Object.keys(body).sort(), [key, "success"].sort(), path);
    assert.equal(body.success, true, path);
    assert(Array.isArray(body[key]), path);
  }
  for (const path of ["about-page", "seo/page/%2F", "site-pages/home"]) {
    const response = await fetch(api + "/" + path);
    assert.equal(response.status, 200, path);
    const body = await response.json();
    assert.deepEqual(Object.keys(body).sort(), ["data", "success"], path);
    assert.equal(body.success, true, path);
    assert(body.data && typeof body.data === "object" && !Array.isArray(body.data), path);
  }
  for (const [path, status] of [
    ["seo", 401],
    ["site-pages/unknownPage", 404],
  ] as const) {
    const response = await fetch(api + "/" + path);
    assert.equal(response.status, status, path);
    assert.deepEqual(Object.keys(await response.json()).sort(), ["message", "requestId", "success"]);
  }
});

test("all removed base paths and unclassified blog reads and writes stay closed", async () => {
  const unavailable = async (path: string, method: string) => {
    const response = await fetch(api + "/" + path, { method });
    assert.equal(response.status, 404, method + " " + path);
    const body = await response.json();
    assert.equal(typeof body.requestId, "string");
    assert.deepEqual(body, { success: false, message: "Route unavailable", requestId: body.requestId });
  };
  for (const path of removed) for (const method of ["GET", "POST"]) await unavailable(path, method);
  await unavailable("blog/507f1f77bcf86cd799439011", "GET");
  await unavailable("blog/create", "POST");
});
