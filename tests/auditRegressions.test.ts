import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { ObjectId } from "mongodb";
import nodemailer from "nodemailer";
import { loadConfig, type Config } from "../src/secure/env.ts";
import { database, secureIndexes } from "../src/secure/store.ts";
import { recordEmailSuppression } from "../src/secure/deliveryWebhooks.ts";
import { mail } from "../src/secure/mail.ts";
import { purgeExpiredDonations } from "../src/secure/retentionPurge.ts";
import { abandonOpenAIBudget, checkOpenAIBudget, getOpenAIBudgetSummary, getOpenAIUsageStats, reconcileOpenAIBudget, recordOpenAIUsage, reserveOpenAIBudget } from "../src/secure/openaiBudget.ts";
import { reserveProviderCall } from "../src/secure/providerCallBudget.ts";

let mongo: MongoMemoryServer;
let config: Config;
before(async () => {
  mongo = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  config = loadConfig({
    NODE_ENV: "test", HOST: "127.0.0.1", PORT: "8000", MONGO_URL: mongo.getUri(),
    WEBSITE_URL: "https://site.example.test", ADMIN_ORIGIN: "http://localhost:3003",
    CORS_ORIGINS: "http://localhost:3003", TRUST_PROXY: "0", COOKIE_NAME: "ngt-test",
    COOKIE_SECURE: "false", COOKIE_SAME_SITE: "strict",
    ACCESS_TOKEN_KEY: randomBytes(32).toString("hex"), DATA_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
    SMTP_HOST: "smtp.example.test", SMTP_PORT: "2525", SMTP_FROM: "sender@example.test",
  });
  await mongoose.connect(mongo.getUri());
  await secureIndexes();
});
after(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

test("unsubscribe suppresses optional mail while essential mail continues, and hard bounces remain blocked", async t => {
  const transport = nodemailer.createTransport({ streamTransport: true });
  const sent: Array<{ to: string; headers?: Record<string, string> }> = [];
  t.mock.method(transport, "sendMail", async (message: { to: string; headers?: Record<string, string> }) => { sent.push(message); });
  t.mock.method(nodemailer, "createTransport", () => transport);
  await recordEmailSuppression("optout@example.test", "unsubscribe");
  await mail(config, "optout@example.test", "Optional update", "Update", { purpose: "optional" });
  assert.equal(sent.length, 0);
  await mail(config, "optout@example.test", "Verification code", "Verification");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].headers?.["List-Unsubscribe"], undefined);
  await mail(config, "subscribed@example.test", "Optional update", "Update", { purpose: "optional" });
  assert.ok(sent[1].headers?.["List-Unsubscribe"]);
  await recordEmailSuppression("bounce@example.test", "bounce");
  await recordEmailSuppression("bounce@example.test", "unsubscribe");
  await assert.rejects(mail(config, "bounce@example.test", "Receipt", "Receipt"), { status: 503 });
  assert.equal(sent.length, 2);
});

test("retention archives only expired donations without financial records or payable gateway identifiers", async () => {
  const donations = database().collection("ngt_donations");
  const payments = database().collection("ngt_donation_payments");
  const [eligible, captured, gateway, subscription, offline, recent] = Array.from({ length: 6 }, () => new ObjectId());
  const old = new Date("2020-01-01"), cutoff = new Date("2025-01-01");
  const base = { status: "EXPIRED", deletedAt: null, createdAt: old, updatedAt: old };
  await donations.insertMany([
    { ...base, _id: eligible }, { ...base, _id: captured }, { ...base, _id: gateway, orderId: "order_test" },
    { ...base, _id: subscription, subscriptionId: "sub_test" }, { ...base, _id: offline, offline: true },
    { ...base, _id: recent, createdAt: new Date("2026-01-01") },
  ]);
  await payments.insertOne({ donationId: captured, amountPaise: 100 });
  assert.deepEqual(await purgeExpiredDonations(cutoff, false), { eligible: 1, archived: 0 });
  assert.deepEqual(await purgeExpiredDonations(cutoff, true), { eligible: 1, archived: 1 });
  assert.ok((await donations.findOne({ _id: eligible }))?.deletedAt instanceof Date);
  for (const _id of [captured, gateway, subscription, offline, recent]) {
    assert.equal((await donations.findOne({ _id }))?.deletedAt, null);
  }
  assert.equal(await database().collection("ngt_audit_events").countDocuments({ action: "DONATION_RETENTION_ARCHIVED", entityId: eligible.toHexString() }), 1);
});

test("monthly budget counts every day in the current month and corrects legacy per-token USD estimates", async () => {
  const today = new Date().toISOString().slice(0, 10);
  const month = today.slice(0, 7);
  const dayOne = month + "-01", dayTwo = month + "-02";
  const previousMonth = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 2, 1)).toISOString().slice(0, 10);
  const purpose = "audit-budget";
  type BudgetFixture = { _id: string; date: string; calls: number; promptTokens: number; completionTokens: number; totalTokens: number; estimatedCostUsd: number; costUnitVersion?: number };
  const budget = database().collection<BudgetFixture>("ngt_openai_budget");
  const base = { calls: 1, promptTokens: 100, completionTokens: 100, totalTokens: 200, estimatedCostUsd: 0.001 };
  await budget.insertMany([
    { ...base, _id: dayOne + ":" + purpose, date: dayOne },
    { ...base, _id: dayTwo + ":" + purpose, date: dayTwo },
    { ...base, _id: previousMonth + ":" + purpose, date: previousMonth, calls: 99 },
    { ...base, _id: dayOne + ":other-purpose", date: dayOne, costUnitVersion: 2, estimatedCostUsd: 3 },
  ]);
  assert.equal((await checkOpenAIBudget(purpose, { monthlyCalls: 2 })).allowed, false);
  assert.equal((await checkOpenAIBudget(purpose, { monthlyCostUsd: 1.5 })).allowed, false);
  assert.equal((await checkOpenAIBudget(purpose, { monthlyCalls: 3 })).allowed, true);
  const summary = await getOpenAIBudgetSummary();
  assert.equal(summary.month.calls, 3);
  assert.equal(summary.month.cost, 5);

  const writePurpose = "audit-current";
  await budget.insertOne({ ...base, _id: today + ":" + writePurpose, date: today });
  await recordOpenAIUsage("gpt-4o", 1000, 0, writePurpose);
  const saved = await budget.findOne({ _id: today + ":" + writePurpose });
  assert.equal(saved?.costUnitVersion, 2);
  assert.equal(saved?.calls, 2);
  // 1 legacy USD + 1000 gpt-4o input tokens at OpenAI's current $2.50 per 1M (src/secure/openaiModels.ts)
  assert.ok(Math.abs((saved?.estimatedCostUsd ?? 0) - 1.0025) < 1e-9);
});

test("shared Gemini provider budget enforces daily limits atomically across concurrent requests", async () => {
  const purpose = "audit-provider-budget-" + randomBytes(8).toString("hex");
  const results = await Promise.all(Array.from({ length: 12 }, () => reserveProviderCall("gemini", purpose, 3, 10)));
  assert.equal(results.filter(Boolean).length, 3);
  const stored = await database().collection<{ _id: string; calls: number }>("ngt_provider_call_budget").findOne({ _id: `gemini:${purpose}:${new Date().toISOString().slice(0, 10)}` });
  assert.equal(stored?.calls, 3);
});

test("OpenAI spend reservations enforce concurrent caps and reconcile actual usage exactly once", async () => {
  const purpose = "audit-openai-reservation-" + randomBytes(8).toString("hex");
  const limits = { dailyCostUsd: 0.005, monthlyCostUsd: 0.005 };
  const attempts = await Promise.all(Array.from({ length: 8 }, () => reserveOpenAIBudget("gpt-4o", 1000, 0, purpose, limits)));
  const accepted = attempts.filter((value): value is NonNullable<typeof value> => value !== null);
  assert.equal(accepted.length, 2);
  await reconcileOpenAIBudget(accepted[0], 400, 0);
  await reconcileOpenAIBudget(accepted[0], 400, 0);
  await abandonOpenAIBudget(accepted[1]);
  assert.equal(await reserveOpenAIBudget("gpt-4o", 1000, 0, purpose, limits), null);
  const stats = await getOpenAIUsageStats(purpose, 1);
  assert.equal(stats[0]?.calls, 2);
  assert.equal(stats[0]?.promptTokens, 1400);
  assert.ok(Math.abs((stats[0]?.estimatedCostUsd ?? 0) - 0.0035) < 1e-9);
  assert.equal((await checkOpenAIBudget(purpose, { dailyCostUsd: 0.003 })).allowed, false);
});

test("expired abandoned OpenAI reservations are conservatively accounted before new spend", async () => {
  const purpose = "audit-openai-expired-" + randomBytes(8).toString("hex");
  const limits = { dailyCostUsd: 0.0025, monthlyCostUsd: 0.0025 };
  const first = await reserveOpenAIBudget("gpt-4o", 1000, 0, purpose, limits);
  assert.ok(first);
  await database().collection<{ _id: string }>("ngt_openai_budget_reservations").updateOne({ _id: first.id }, { $set: { expiresAt: new Date(Date.now() - 1) } });
  assert.equal(await reserveOpenAIBudget("gpt-4o", 1000, 0, purpose, limits), null);
  const usage = await getOpenAIUsageStats(purpose, 1);
  assert.equal(usage[0]?.calls, 1);
  assert.equal(usage[0]?.estimatedCostUsd, 0.0025);
});
