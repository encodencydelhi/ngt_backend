import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import express from "express";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { ObjectId } from "mongodb";
import { createAuth } from "../src/secure/auth.ts";
import { readableReference } from "../src/secure/crypto.ts";
import { createDonations, donationIndexes, hmac } from "../src/secure/donations.ts";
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

test("webhooks: bad JSON 400, duplicate delivery, handler failure isolation, refund routing, and receipt collision", async context => {
  const donationsCol = database().collection("ngt_donations");
  const paymentsCol = database().collection("ngt_donation_payments");
  const eventsCol = database().collection("ngt_payment_events");
  const deliveriesCol = database().collection("ngt_donation_receipt_deliveries");

  const donationId = new ObjectId();
  const expiredId = new ObjectId();
  await donationsCol.insertMany([
    {
      _id: donationId,
      requestHash: "wh_test_1",
      missionSlug: "disaster-relief",
      missionTitle: "Disaster Relief",
      activityId: "1-1",
      activityTitle: "Relief",
      amountPaise: 50_000,
      frequency: "one-time",
      donorName: "Webhook Donor",
      email: "wh@example.com",
      taxReceipt: false,
      keepPrivate: true,
      offline: false,
      accessDigest: "0".repeat(64),
      orderId: "order_wh_1",
      status: "PENDING",
      provisioning: "ready",
      createdAt: new Date(),
      updatedAt: new Date(),
      version: 0,
      deletedAt: null,
    },
    {
      _id: expiredId,
      requestHash: "wh_test_exp",
      missionSlug: "disaster-relief",
      missionTitle: "Disaster Relief",
      activityId: "1-1",
      activityTitle: "Relief",
      amountPaise: 50_000,
      frequency: "one-time",
      donorName: "Expired Donor",
      email: "expired@example.com",
      taxReceipt: false,
      keepPrivate: true,
      offline: false,
      accessDigest: "1".repeat(64),
      orderId: "order_wh_exp",
      status: "EXPIRED",
      provisioning: "ready",
      createdAt: new Date(),
      updatedAt: new Date(),
      version: 1,
      deletedAt: null,
    },
  ]);

  // Pre-insert a payment with the exact base receipt to force a receipt collision
  const capturedAt = 1700000000;
  const createdDate = new Date(capturedAt * 1000);
  const collisionReceipt = readableReference("DON", "pay_whCap1", createdDate);
  await paymentsCol.insertOne({
    _id: "pay_existing_other" as unknown as ObjectId,
    donationId: new ObjectId(),
    amountPaise: 10_000,
    currency: "INR",
    capturedAt: createdDate,
    receipt: collisionReceipt,
    kind: "one-time",
  });

  const realFetch = globalThis.fetch;
  context.mock.method(globalThis, "fetch", async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url));
    if (u.hostname === "127.0.0.1") return realFetch(url, init);
    if (u.pathname === "/v1/payments/pay_whCap1") {
      return Response.json({
        id: "pay_whCap1",
        order_id: "order_wh_1",
        amount: 50_000,
        currency: "INR",
        status: "captured",
        created_at: capturedAt,
      });
    }
    if (u.pathname === "/v1/payments/pay_whFailOnce") {
      return new Response("upstream down", { status: 503 });
    }
    if (u.pathname === "/v1/payments/pay_whExp1") {
      return Response.json({
        id: "pay_whExp1",
        order_id: "order_wh_exp",
        amount: 50_000,
        currency: "INR",
        status: "captured",
        created_at: capturedAt,
      });
    }
    return new Response("not found", { status: 404 });
  });

  let secondHandlerCalled = false;
  const throwingHandler = async () => { throw new Error("boom"); };
  let retrySucceeds = false;
  const succeedingHandler = async (_ctx: unknown, payment: { id: string }) => {
    if (payment.id === "pay_retryModule") return retrySucceeds;
    secondHandlerCalled = true;
    return true;
  };

  let unknownRefundCalled = false;
  const refundHandler = async (_req: unknown, refund: { payment_id: string }) => {
    if (refund.payment_id === "pay_otherModule") { unknownRefundCalled = true; return true; }
    return false;
  };

  const auth = createAuth(config);
  const donations = createDonations(config, auth, [throwingHandler, succeedingHandler], [refundHandler]);

  const app = express();
  app.use("/webhook", donations.webhook);
  app.use((err: { status?: number; message?: string }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(err.status ?? 500).json({ message: err.message });
  });

  const server = await new Promise<import("node:http").Server>(resolve => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address();
  assert.ok(addr && typeof addr !== "string");
  const url = `http://127.0.0.1:${addr.port}/webhook`;

  const postHook = (eventId: string, rawBody: string) =>
    fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Razorpay-Event-Id": eventId,
        "X-Razorpay-Signature": hmac(config.RAZORPAY_WEBHOOK_SECRET ?? "", rawBody),
      },
      body: rawBody,
    });

  try {
    // 1. Bad JSON returns 400
    const badRes = await postHook("evt_bad_json", "{not-json");
    assert.equal(badRes.status, 400, await badRes.text());

    // 2. Capture with receipt collision + duplicate delivery
    const capBody = JSON.stringify({
      event: "payment.captured",
      payload: { payment: { entity: { id: "pay_whCap1", order_id: "order_wh_1" } } },
    });
    const cap1 = await postHook("evt_cap_1", capBody);
    assert.equal(cap1.status, 204);
    const cap2 = await postHook("evt_cap_1", capBody);
    assert.equal(cap2.status, 204);
    const conflict = await postHook("evt_cap_1", JSON.stringify({ event: "payment.captured", payload: {} }));
    assert.equal(conflict.status, 409);

    const paidDocs = await paymentsCol.find({ donationId }).toArray();
    assert.equal(paidDocs.length, 1, "Duplicate webhook must settle exactly once");
    assert.match(paidDocs[0].receipt, new RegExp(`^${collisionReceipt}-[A-Z0-9]{4}$`), "Receipt collision must add suffix");

    // 3. Handler failure isolation (throwingHandler fails, succeedingHandler still runs)
    const otherBody = JSON.stringify({
      event: "payment.captured",
      payload: { payment: { entity: { id: "pay_other1", order_id: "order_other_1" } } },
    });
    const otherRes = await postHook("evt_other_1", otherBody);
    assert.equal(otherRes.status, 204);
    assert.equal(secondHandlerCalled, true, "Throwing handler must not block subsequent handlers");

    // All remaining handlers declined after a transient failure: keep the event retryable.
    const retryBody = JSON.stringify({
      event: "payment.captured",
      payload: { payment: { entity: { id: "pay_retryModule", order_id: "order_retry_module" } } },
    });
    assert.equal((await postHook("evt_retry_module", retryBody)).status, 204);
    const retryId = "evt_retry_module" as unknown as ObjectId;
    assert.equal((await eventsCol.findOne({ _id: retryId }))?.state, "failed");
    retrySucceeds = true;
    await eventsCol.updateOne({ _id: retryId }, { $set: { nextRetryAt: new Date(0) } });
    await donations.reprocessPendingWebhooks();
    assert.equal((await eventsCol.findOne({ _id: retryId }))?.state, "processed");

    // 4. Processing failure sets failed state instead of processed
    const failBody = JSON.stringify({
      event: "payment.captured",
      payload: { payment: { entity: { id: "pay_whFailOnce", order_id: "order_wh_1" } } },
    });
    const failRes = await postHook("evt_fail_1", failBody);
    assert.equal(failRes.status, 204);
    const failedEvent = await eventsCol.findOne({ _id: "evt_fail_1" as unknown as ObjectId });
    assert.equal(failedEvent?.state, "failed");
    assert.equal(failedEvent?.processedAt, undefined);

    // 5. Refund routing: known other-module refund and unknown refund both return 204
    const modRefund = await postHook("evt_rfnd_mod", JSON.stringify({
      event: "refund.processed",
      payload: { refund: { entity: { id: "rfnd_1", payment_id: "pay_otherModule" } } },
    }));
    assert.equal(modRefund.status, 204);
    assert.equal(unknownRefundCalled, true);

    const unkRefund = await postHook("evt_rfnd_unk", JSON.stringify({
      event: "refund.processed",
      payload: { refund: { entity: { id: "rfnd_2", payment_id: "pay_unknown999" } } },
    }));
    assert.equal(unkRefund.status, 204);

    // A captured payment persists its delivery intent before any email has been sent.
    assert.equal(paidDocs[0].receiptQueuePending, true);
    assert.equal(await deliveriesCol.countDocuments({ donationId }), 0);
    // A fresh worker instance recovers jobs even after a process restart.
    const restarted = createDonations(config, auth);
    await restarted.processReceiptDeliveries();
    const job = await deliveriesCol.findOne({ donationId, paymentId: "pay_whCap1", channel: "donorEmail" });
    assert.ok(job);
    assert.equal(job.state, "pending");
    assert.equal(job.attempts, 1);
    assert.equal((await paymentsCol.findOne({ _id: "pay_whCap1" as unknown as ObjectId }))?.receiptQueuePending, false);
    await restarted.processReceiptDeliveries();
    assert.equal(await deliveriesCol.countDocuments({ donationId, paymentId: "pay_whCap1", channel: "donorEmail" }), 1);
    assert.equal((await deliveriesCol.findOne({ _id: job._id }))?.attempts, 1);
    await assert.rejects(() => deliveriesCol.insertOne({ ...job, _id: new ObjectId() }), /E11000/);
    const expBody = JSON.stringify({
      event: "payment.captured",
      payload: { payment: { entity: { id: "pay_whExp1", order_id: "order_wh_exp" } } },
    });
    assert.equal((await postHook("evt_exp_1", expBody)).status, 204);
    assert.equal((await postHook("evt_exp_2", expBody)).status, 204);
    const expPaid = await paymentsCol.find({ donationId: expiredId }).toArray();
    assert.equal(expPaid.length, 1, "EXPIRED record must still settle exactly once via webhook");
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
