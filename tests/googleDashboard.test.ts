import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import test from "node:test";
import { loadConfig } from "../src/secure/env.ts";
import { fetchAnalytics, fetchSearchConsole, resolveRange } from "../src/secure/seo/dashboard.ts";

const config = loadConfig({
  NODE_ENV: "test", HOST: "127.0.0.1", PORT: "8000", COOKIE_NAME: "fixture", COOKIE_SAME_SITE: "strict", MONGO_URL: "mongodb://localhost/unused", WEBSITE_URL: "https://site.example.test",
  ADMIN_ORIGIN: "http://localhost:3003", CORS_ORIGINS: "http://localhost:3003", COOKIE_SECURE: "false",
  ACCESS_TOKEN_KEY: randomBytes(32).toString("hex"), DATA_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
});
const range = resolveRange("7d", new Date("2026-12-20T00:00:00Z"));

test("missing Google settings leave both reports disconnected without traffic estimates", async () => {
  for (const result of await Promise.all([fetchAnalytics(config, range), fetchSearchConsole(config, range)])) {
    assert.equal(result.status, "not_connected");
    assert.equal(result.data, null);
  }
});

test("Google reports use the requested property, keep dates separate and never substitute traffic on errors", async t => {
  const account = {
    ...config, GA4_PROPERTY_ID: "1234567", GSC_SITE_URL: "https://site.example.test/",
    GOOGLE_SERVICE_ACCOUNT_EMAIL: "fixture@example.test",
    GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  };
  let fail = false;
  let previousOnly = false;
  const row = (label: string, ...values: number[]) => ({
    dimensionValues: [{ value: label }], metricValues: values.map(value => ({ value: String(value) })),
  });
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url === "https://oauth2.googleapis.com/token") return Response.json({ access_token: "fixture" });
    if (url === "https://analyticsdata.googleapis.com/v1beta/properties/1234567:runReport") {
      if (fail) return Response.json({}, { status: 403 });
      const body = String(init.body);
      if (body.includes('"pagePath"')) return Response.json({ rows: [row("/about", 31, 14, 42, 0.25)] });
      if (body.includes('"date"')) return Response.json({ rows: [row("20261219", 14, 31)] });
      const rows = [row("date_range_1", 7, 10, 15, 20, 0.2, 1)];
      if (!previousOnly) rows.push(row("date_range_0", 14, 20, 31, 42, 0.25, 4));
      return Response.json({ rows });
    }
    if (url.endsWith("/sites/https%3A%2F%2Fsite.example.test%2F/searchAnalytics/query")) {
      return Response.json({ rows: [{ keys: ["2026-12-17"], clicks: 9, impressions: 90, ctr: 0.1, position: 2 }] });
    }
    throw new Error("Unexpected request");
  });
  const ga = await fetchAnalytics(account, range);
  assert.equal(ga.data?.users, 14);
  assert.equal(ga.data?.conversions, 4);
  assert.equal(ga.data?.growth.users, 100);
  assert.equal(ga.data?.pages[0]?.path, "/about");
  assert.equal(ga.data?.daily[0]?.pageViews, 31);
  previousOnly = true;
  assert.equal((await fetchAnalytics(account, range)).data?.users, 0);
  fail = true;
  const denied = await fetchAnalytics(account, range);
  assert.equal(denied.status, "error");
  assert.equal(denied.data, null);
  const gsc = await fetchSearchConsole(account, range);
  assert.equal(gsc.data?.clicks, 9);
  assert.equal(gsc.data?.ctr, 10);
});
