import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test, type TestContext } from "node:test";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { ObjectId } from "mongodb";
import { donationIndexes } from "../src/secure/donations.ts";
import { loadConfig } from "../src/secure/env.ts";
import { database, secureIndexes } from "../src/secure/store.ts";
// @ts-expect-error The legacy Express entry point is JavaScript.
import { createApp } from "../server.js";

const providerOrigin = "https://razorpay.provisioning.test";
const raw = () => randomBytes(32).toString("hex");
let mongo: MongoMemoryServer;
let server: { close(): void; address(): { port: number } };
let base: string;
let config: ReturnType<typeof loadConfig>;
const orders = new Map<string, { id: string; amount: number; currency: string; receipt: string }>();
const subscriptions = new Map<string, { id: string; plan_id: string; created_at: number; notes: Record<string, unknown> }>();
const plans = new Map<number, string>();
let orderPosts = 0;
let subscriptionPosts = 0;
let orderSequence = 0;
let subscriptionSequence = 0;
let nextOrderStatus = 0;
let requestIp = 1;
let pauseOrderPost: (() => Promise<void>) | null = null;
const realFetch = globalThis.fetch;

before(async () => {
  mongo = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  const key = () => raw();
  config = loadConfig({
    NODE_ENV: "test", HOST: "127.0.0.1", PORT: "8000", MONGO_URL: mongo.getUri(), WEBSITE_URL: "https://site.example.test",
    ADMIN_ORIGIN: "http://localhost:3003", CORS_ORIGINS: "http://localhost:3003", TRUST_PROXY: "127.0.0.1", COOKIE_NAME: "ngt-test",
    COOKIE_SECURE: "false", COOKIE_SAME_SITE: "strict", ACCESS_TOKEN_KEY: key(), DATA_ENCRYPTION_KEY: key(),
    RAZORPAY_API_ORIGIN: providerOrigin, RAZORPAY_KEY_ID: "rzp_fixture", RAZORPAY_KEY_SECRET: "fixture-secret", RAZORPAY_WEBHOOK_SECRET: "fixture-webhook",
  });
  await mongoose.connect(mongo.getUri());
  await Promise.all([secureIndexes(), donationIndexes()]);
  server = await new Promise(resolve => { const running = createApp(config).listen(0, "127.0.0.1", () => resolve(running)); });
  const address = server.address();
  base = `http://127.0.0.1:${address.port}/api/v1`;
});

after(async () => {
  server?.close();
  await mongoose.disconnect();
  await mongo?.stop();
});

function resetProvider() {
  orders.clear();
  subscriptions.clear();
  plans.clear();
  orderPosts = 0;
  subscriptionPosts = 0;
  nextOrderStatus = 0;
  pauseOrderPost = null;
}

function mockProvider(context: TestContext) {
  context.mock.method(globalThis, "fetch", (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.origin !== providerOrigin) return realFetch(input, init);
    if (url.pathname === "/v1/orders" && init?.method === "GET") {
      const receipt = url.searchParams.get("receipt");
      return Response.json({ items: [...orders.values()].filter(order => order.receipt === receipt) });
    }
    if (url.pathname === "/v1/orders" && init?.method === "POST") {
      orderPosts++;
      if (pauseOrderPost) await pauseOrderPost();
      const body = JSON.parse(String(init.body)) as { amount: number; currency: string; receipt: string };
      if (nextOrderStatus) {
        const status = nextOrderStatus;
        nextOrderStatus = 0;
        if (status >= 500) orders.set(body.receipt, { id: "order_fixture_" + ++orderSequence, ...body });
        return Response.json({ error: { code: "FIXTURE_FAILURE" } }, { status });
      }
      const order = { id: "order_fixture_" + ++orderSequence, ...body };
      orders.set(body.receipt, order);
      return Response.json(order);
    }
    if (url.pathname === "/v1/plans" && init?.method === "POST") {
      const body = JSON.parse(String(init.body)) as { item: { amount: number } };
      let id = plans.get(body.item.amount);
      if (!id) { id = "plan_fixture_" + body.item.amount; plans.set(body.item.amount, id); }
      return Response.json({ id });
    }
    if (url.pathname === "/v1/subscriptions" && init?.method === "GET") {
      const planId = url.searchParams.get("plan_id");
      const from = Number(url.searchParams.get("from"));
      const to = Number(url.searchParams.get("to"));
      const skip = Number(url.searchParams.get("skip"));
      const items = [...subscriptions.values()].filter(sub => sub.plan_id === planId && sub.created_at >= from && sub.created_at <= to).slice(skip, skip + 100);
      return Response.json({ items });
    }
    if (url.pathname === "/v1/subscriptions" && init?.method === "POST") {
      subscriptionPosts++;
      const body = JSON.parse(String(init.body)) as { plan_id: string; notes: Record<string, unknown> };
      const subscription = { id: "sub_fixture_" + ++subscriptionSequence, plan_id: body.plan_id, notes: body.notes, created_at: Math.floor(Date.now() / 1000) };
      subscriptions.set(String(body.notes.donation_id), subscription);
      return Response.json({ id: subscription.id });
    }
    return Response.json({ items: [] });
  }) as typeof fetch);
}

function input(requestKey: string, frequency: "one-time" | "monthly" = "one-time") {
  return { missionSlug: "disaster-relief", activityId: "1-1", amount: 500, frequency, name: "Synthetic Donor", email: requestKey + "@example.test",
    confirmed: true, privacyConsent: true, requestKey: randomBytes(32).toString("base64url") };
}

async function create(body: ReturnType<typeof input>) {
  const currentIp = requestIp++;
  return fetch(base + "/donations/orders", { method: "POST", headers: { "Content-Type": "application/json", Origin: "http://localhost:3003", "X-Forwarded-For": `192.0.2.${currentIp}` }, body: JSON.stringify(body) });
}

test("a definitive provider failure retries safely and duplicate request keys create one order", async context => {
  resetProvider();
  mockProvider(context);
  nextOrderStatus = 400;
  const body = input("retry_" + raw().slice(0, 20));
  const failed = await create(body);
  const first = await failed.json() as { id: string; checkout?: unknown; onlineAvailable: boolean };
  assert.equal(failed.status, 201);
  assert.equal(first.checkout, undefined);
  const retry = await create(body);
  const ready = await retry.json() as { id: string; checkout?: { orderId?: string } };
  assert.equal(retry.status, 200);
  assert.equal(ready.id, first.id);
  assert.ok(ready.checkout?.orderId);
  const duplicate = await create(body);
  const duplicateBody = await duplicate.json() as { id: string; checkout?: { orderId?: string } };
  assert.equal(duplicateBody.id, first.id);
  assert.equal(duplicateBody.checkout?.orderId, ready.checkout?.orderId);
  assert.equal(orderPosts, 2);
});

test("ambiguous order timeout is reconciled by receipt without a second provider create", async context => {
  resetProvider();
  mockProvider(context);
  nextOrderStatus = 500;
  const expectedOrderId = "order_fixture_" + (orderSequence + 1);
  const body = input("ambiguous_" + raw().slice(0, 20));
  const failed = await create(body);
  const pending = await failed.json() as { id: string; checkout?: unknown };
  assert.equal(pending.checkout, undefined);
  const stored = await database().collection("ngt_donations").findOne({ _id: new ObjectId(pending.id) });
  assert.equal(stored?.provisioning, "reconciling");
  const recovered = await create(body);
  const ready = await recovered.json() as { checkout?: { orderId?: string } };
  assert.equal(ready.checkout?.orderId, expectedOrderId);
  assert.equal(orderPosts, 1);
});

test("provider order survives a Mongo linkage failure and is recovered without a duplicate", async context => {
  resetProvider();
  mockProvider(context);
  const blocker = new ObjectId();
  const expectedOrderId = "order_fixture_" + (orderSequence + 1);
  await database().collection("ngt_donations").insertOne({ _id: blocker, requestHash: "blocker_" + raw(), orderId: expectedOrderId, createdAt: new Date(), deletedAt: null });
  const body = input("persist_" + raw().slice(0, 20));
  const failed = await create(body);
  const pending = await failed.json() as { id: string; checkout?: unknown };
  assert.equal(failed.status, 201);
  assert.equal(pending.checkout, undefined);
  const stored = await database().collection("ngt_donations").findOne({ _id: new ObjectId(pending.id) });
  assert.equal(stored?.provisioning, "reconciling");
  assert.equal(orders.size, 1);
  await database().collection("ngt_donations").deleteOne({ _id: blocker });
  const recovered = await create(body);
  const ready = await recovered.json() as { checkout?: { orderId?: string } };
  assert.equal(recovered.status, 200);
  assert.equal(ready.checkout?.orderId, expectedOrderId);
  assert.equal(orderPosts, 1);
});

test("concurrent same-key donation retries create a single external order", async context => {
  resetProvider();
  mockProvider(context);
  const body = input("concurrent_" + raw().slice(0, 16));
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  pauseOrderPost = async () => { await gate; };
  const one = create(body);
  await new Promise(resolve => setTimeout(resolve, 25));
  const two = create(body);
  await new Promise(resolve => setTimeout(resolve, 25));
  release();
  const responses = await Promise.all([one, two]);
  const bodies = await Promise.all(responses.map(response => response.json() as Promise<{ id: string }>));
  assert.equal(bodies[0].id, bodies[1].id);
  assert.equal(orderPosts, 1);
  assert.equal((await create(body)).status, 200);
  assert.equal(orderPosts, 1);
});

test("orphan provider subscription is found by plan and stored donation note", async context => {
  resetProvider();
  mockProvider(context);
  await database().collection<{ _id: string; minimum: number; maximum: number; oneTime: boolean; monthly: boolean; taxReceipt: boolean; offline: boolean; version: number; updatedAt: Date }>("ngt_donation_settings")
    .insertOne({ _id: "donations", minimum: 100, maximum: 100_000, oneTime: true, monthly: true, taxReceipt: false, offline: false, version: 0, updatedAt: new Date() });
  const blocker = new ObjectId();
  const expectedSubscriptionId = "sub_fixture_" + (subscriptionSequence + 1);
  await database().collection("ngt_donations").insertOne({ _id: blocker, requestHash: "blocker_" + raw(), subscriptionId: expectedSubscriptionId, createdAt: new Date(), deletedAt: null });
  const body = input("sub_link_" + raw().slice(0, 18), "monthly");
  const failed = await create(body);
  const pending = await failed.json() as { id: string; checkout?: unknown };
  assert.equal(failed.status, 201);
  assert.equal(pending.checkout, undefined);
  assert.equal(subscriptionPosts, 1);
  await database().collection("ngt_donations").deleteOne({ _id: blocker });
  const recovered = await create(body);
  const ready = await recovered.json() as { checkout?: { subscriptionId?: string } };
  assert.equal(recovered.status, 200);
  assert.equal(ready.checkout?.subscriptionId, expectedSubscriptionId);
  assert.equal(subscriptionPosts, 1);
});
