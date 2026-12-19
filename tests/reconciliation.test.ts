import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { ObjectId } from "mongodb";
import { createAuth } from "../src/secure/auth.ts";
import { createDonations, donationIndexes } from "../src/secure/donations.ts";
import { loadConfig, type Config } from "../src/secure/env.ts";
import { database, secureIndexes } from "../src/secure/store.ts";

let mongo: MongoMemoryServer;
let config: Config;

before(async () => {
  mongo = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  const key = () => randomBytes(32).toString("hex");
  config = loadConfig({
    NODE_ENV: "test",
    HOST: "127.0.0.1",
    PORT: "8000",
    MONGO_URL: mongo.getUri(),
    WEBSITE_URL: "https://site.example.test",
    ADMIN_ORIGIN: "http://localhost:3003",
    CORS_ORIGINS: "http://localhost:3003",
    TRUST_PROXY: "0",
    COOKIE_NAME: "ngt-test",
    COOKIE_SECURE: "false",
    COOKIE_SAME_SITE: "strict",
    ACCESS_TOKEN_KEY: key(),
    DATA_ENCRYPTION_KEY: key(),
    RAZORPAY_API_ORIGIN: "https://razorpay.test",
    RAZORPAY_KEY_ID: "rzp_test_key",
    RAZORPAY_KEY_SECRET: "rzp_test_secret",
    RAZORPAY_WEBHOOK_SECRET: "rzp_webhook_secret",
  });
  await mongoose.connect(mongo.getUri());
  await Promise.all([secureIndexes(), donationIndexes()]);
});

after(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

test("reconciliation: API error, authorized, captured, lock contention, and subscriptions", async context => {
  const staleAt = new Date(Date.now() - 25 * 60 * 60_000);
  const donationsCol = database().collection("ngt_donations");
  const paymentsCol = database().collection("ngt_donation_payments");
  const auditsCol = database().collection("ngt_audit_events");
  const locksCol = database().collection("ngt_locks");

  const apiErrId = new ObjectId();
  const authId = new ObjectId();
  const capturedId = new ObjectId();
  const failedId = new ObjectId();
  const activeSubId = new ObjectId();
  const cancelledSubId = new ObjectId();
  const expiredThenPaidId = new ObjectId();

  const baseDoc = {
    missionSlug: "disaster-relief", missionTitle: "Disaster Relief", activityId: "1-1", activityTitle: "Relief",
    amountPaise: 50_000, frequency: "one-time", donorName: "Test Donor", email: "donor@example.com",
    taxReceipt: false, keepPrivate: true, offline: false, accessDigest: "0".repeat(64),
    status: "PENDING", provisioning: "ready", createdAt: staleAt, updatedAt: staleAt, version: 0, deletedAt: null,
  };

  await donationsCol.insertMany([
    { ...baseDoc, _id: apiErrId, requestHash: "h_err", orderId: "order_err" },
    { ...baseDoc, _id: authId, requestHash: "h_auth", orderId: "order_auth" },
    { ...baseDoc, _id: capturedId, requestHash: "h_cap", orderId: "order_cap" },
    { ...baseDoc, _id: failedId, requestHash: "h_fail", orderId: "order_fail" },
    { ...baseDoc, _id: activeSubId, requestHash: "h_sub_act", frequency: "monthly", subscriptionId: "sub_active" },
    { ...baseDoc, _id: cancelledSubId, requestHash: "h_sub_can", frequency: "monthly", subscriptionId: "sub_cancelled" },
    { ...baseDoc, _id: expiredThenPaidId, requestHash: "h_exp_paid", orderId: "order_exp_paid", status: "EXPIRED", updatedAt: new Date() },
  ]);

  let orderCapCalls = 0;
  context.mock.method(globalThis, "fetch", async (url: string | URL | Request) => {
    const u = new URL(String(url));
    if (u.pathname === "/v1/orders/order_err/payments") {
      return new Response("upstream error", { status: 502 });
    }
    if (u.pathname === "/v1/orders/order_auth/payments") {
      return Response.json({ items: [{ id: "pay_auth1", order_id: "order_auth", amount: 50_000, currency: "INR", status: "authorized", created_at: 1700000000 }] });
    }
    if (u.pathname === "/v1/orders/order_cap/payments") {
      orderCapCalls++;
      return Response.json({ items: [{ id: "pay_cap1", order_id: "order_cap", amount: 50_000, currency: "INR", status: "captured", created_at: 1700000000 }] });
    }
    if (u.pathname === "/v1/orders/order_fail/payments") {
      return Response.json({ items: [{ id: "pay_fail1", order_id: "order_fail", amount: 50_000, currency: "INR", status: "failed", created_at: 1700000000 }] });
    }
    if (u.pathname === "/v1/subscriptions/sub_active") {
      return Response.json({ status: "active" });
    }
    if (u.pathname === "/v1/subscriptions/sub_cancelled") {
      return Response.json({ status: "cancelled" });
    }
    if (u.pathname === "/v1/orders/order_exp_paid/payments") {
      return Response.json({ items: [{ id: "pay_expPaid1", order_id: "order_exp_paid", amount: 50_000, currency: "INR", status: "captured", created_at: 1700000000 }] });
    }
    return new Response("not found", { status: 404 });
  });

  const auth = createAuth(config);
  const { reconcilePendingDonations } = createDonations(config, auth);

  // Two instances running concurrently should not double-run
  await Promise.all([reconcilePendingDonations(), reconcilePendingDonations()]);
  // Run a second time to verify idempotency of captured settlement
  await reconcilePendingDonations();

  const byId = async (id: ObjectId) => donationsCol.findOne({ _id: id });
  assert.equal((await byId(apiErrId))?.status, "PENDING", "API error must not expire");
  assert.equal((await byId(authId))?.status, "PENDING", "Authorized payment must not expire");
  assert.equal((await byId(activeSubId))?.status, "PENDING", "Active subscription must not expire");
  assert.equal((await byId(failedId))?.status, "EXPIRED", "All-failed order after window expires");
  assert.equal((await byId(cancelledSubId))?.status, "EXPIRED", "Cancelled subscription expires");

  // Captured payment settled exactly once
  const capPayments = await paymentsCol.find({ donationId: capturedId }).toArray();
  assert.equal(capPayments.length, 1);
  assert.equal(capPayments[0]._id, "pay_cap1");
  assert.ok(orderCapCalls >= 1);

  // EXPIRED record that was captured in Razorpay settles exactly once via reconciliation
  const expPaidPayments = await paymentsCol.find({ donationId: expiredThenPaidId }).toArray();
  assert.equal(expPaidPayments.length, 1);
  assert.equal(expPaidPayments[0]._id, "pay_expPaid1");

  // System actor audit was recorded cleanly without fake Request
  const auditRow = await auditsCol.findOne({ entityId: capturedId.toHexString(), action: "DONATION_PAYMENT_CONFIRMED" });
  assert.equal(auditRow?.actorName, "System (Reconciliation)");

  // Lock was released
  const lockDoc = await locksCol.findOne({ _id: "donation-reconciliation-lock" as unknown as ObjectId });
  assert.equal(lockDoc?.owner, undefined);
});
