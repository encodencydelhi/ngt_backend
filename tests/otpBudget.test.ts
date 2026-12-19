import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { loadConfig, type Config } from "../src/secure/env.ts";
import { database, secureIndexes } from "../src/secure/store.ts";
import { formIndexes } from "../src/secure/forms.ts";
import { donationIndexes } from "../src/secure/donations.ts";
// @ts-expect-error The legacy Express entry point is JavaScript.
import { createApp } from "../server.js";

let mongo: MongoMemoryServer;
let baseConfig: Config;

before(async () => {
  mongo = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  const key = () => randomBytes(32).toString("hex");
  baseConfig = loadConfig({
    NODE_ENV: "test",
    HOST: "127.0.0.1",
    PORT: "8000",
    MONGO_URL: mongo.getUri(),
    WEBSITE_URL: "https://site.example.test",
    ADMIN_ORIGIN: "http://localhost:3003",
    CORS_ORIGINS: "http://localhost:3003,https://site.example.test",
    TRUST_PROXY: "0",
    COOKIE_NAME: "ngt-test",
    COOKIE_SECURE: "false",
    COOKIE_SAME_SITE: "strict",
    ACCESS_TOKEN_KEY: key(),
    DATA_ENCRYPTION_KEY: key(),
    TURNSTILE_SECRET: "test-captcha-secret",
    TURNSTILE_VERIFY_URL: "https://turnstile.example.test/verify",
    OTP_DAILY_EMAIL_CAP: "2",
    OTP_DAILY_MOBILE_CAP: "5",
    OTP_MOBILE_ALLOWED_COUNTRY_CODES: "+91",
  });
  await mongoose.connect(mongo.getUri());
  await Promise.all([secureIndexes(), formIndexes(), donationIndexes()]);
});

after(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

test("OTP daily cap enforces limit with 429 and country code check rejects non-Indian numbers", async context => {
  const request = globalThis.fetch;
  context.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input) === baseConfig.TURNSTILE_VERIFY_URL) return Response.json({ success: true });
    return request(input, init);
  });
  const server = await new Promise<import("node:http").Server>(resolve => {
    const s = createApp(baseConfig).listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address();
  assert.ok(addr && typeof addr !== "string");
  const base = `http://127.0.0.1:${addr.port}/api/v1`;
  const post = (path: string, body: unknown) =>
    fetch(base + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://site.example.test" },
      body: JSON.stringify(body),
    });

  try {
    const origin = "https://site.example.test";
    const tickets: Record<string, string> = {};
    for (const kind of ["support", "career", "member"]) {
      const response = await fetch(base + "/forms/" + kind + "/ticket", { headers: { Origin: origin } });
      assert.equal(response.status, 200);
      tickets[kind] = (await response.json()).formTicket;
    }
    await new Promise(resolve => setTimeout(resolve, 3100));
    const guardedPost = (path: string, fields: object, formKind = "support", token = randomBytes(32).toString("hex")) =>
      post(path, { ...fields, formKind, guard: { formTicket: tickets[formKind], website: "", turnstileToken: token } });
    assert.equal((await post("/otp/send-email-otp", { email: "unguarded@example.test" })).status, 400);
    assert.equal((await post("/otp/send-mobile-otp", { mobile: "9123456780" })).status, 400);
    const usedToken = randomBytes(32).toString("hex");

    // Email daily cap = 2
    assert.equal((await guardedPost("/otp/send-email-otp", { email: "cap1@example.com" }, "support", usedToken)).status, 200);
    assert.equal((await guardedPost("/otp/send-email-otp", { email: "cap2@example.com" }, "member")).status, 200);
    const capped = await guardedPost("/otp/send-email-otp", { email: "cap3@example.com" });
    assert.equal(capped.status, 429);

    // Mobile accepts 10-digit, 91xxxxxxxxxx, and +91xxxxxxxxxx; cap = 5 (80% warning at 4)
    assert.equal((await guardedPost("/otp/send-mobile-otp", { mobile: "9876543210" }, "career")).status, 200);
    assert.equal((await guardedPost("/otp/send-mobile-otp", { mobile: "919876543211" })).status, 200);
    assert.equal((await guardedPost("/otp/send-mobile-otp", { mobile: "+919876543212" })).status, 200);
    assert.equal((await guardedPost("/otp/send-mobile-otp", { mobile: "9876543213" })).status, 200);
    assert.equal((await guardedPost("/otp/send-mobile-otp", { mobile: "9876543214" })).status, 200);
    const mobileCapped = await guardedPost("/otp/send-mobile-otp", { mobile: "9876543215" });
    assert.equal(mobileCapped.status, 429);

    // Non-allowed country codes / invalid formats rejected
    assert.equal((await guardedPost("/otp/send-mobile-otp", { mobile: "+14155552671" })).status, 400);
    assert.equal((await guardedPost("/otp/send-mobile-otp", { mobile: "0123456789" })).status, 400);


    const replay = await guardedPost("/otp/send-mobile-otp", { mobile: "9123456789" }, "support", usedToken);
    assert.equal(replay.status, 400, "Previously verified challenge cannot issue another OTP");
    assert.match((await replay.json()).message, /already used/i);

    // Verify budget collection recorded today's counts
    const today = new Date().toISOString().slice(0, 10);
    const emailBudget = await database().collection("ngt_otp_budget").findOne({ _id: `${today}:email` as unknown as import("mongodb").ObjectId });
    assert.equal(emailBudget?.count, 2);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
