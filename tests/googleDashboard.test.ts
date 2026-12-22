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
      if (String(init.body).includes('"page"')) return Response.json({ rows: [
        { keys: ["https://site.example.test/about?source=fixture"], clicks: 2 },
        { keys: ["https://site.example.test/"], clicks: 7 },
        { keys: ["https://site.example.test/no-clicks"], clicks: 0 },
      ] });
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
  assert.deepEqual(gsc.data?.topPages, [{ path: "/", clicks: 7 }, { path: "/about", clicks: 2 }]);
});

test("PageSpeed keeps visitor percentiles separate from Lighthouse and preserves missing metrics", async t => {
  const { configureSeo } = await import("../src/secure/seo/runtime.ts");
  const { runPageSpeed } = await import("../src/secure/seo/audit/psi.service.ts");
  configureSeo(config);
  const metrics: Record<string, unknown> = {
    INTERACTION_TO_NEXT_PAINT: { percentile: 175 },
    LARGEST_CONTENTFUL_PAINT_MS: { percentile: 2400 },
    CUMULATIVE_LAYOUT_SHIFT_SCORE: { percentile: 3 },
  };
  t.mock.method(globalThis, "fetch", async () => Response.json({
    lighthouseResult: { categories: {}, audits: { "largest-contentful-paint": { numericValue: 4000 } } },
    loadingExperience: { metrics },
  }));
  const run = () => runPageSpeed("https://site.example.test/", "mobile", true);
  const result = await run();
  assert.equal(result.metrics.lcpMs, 4000);
  assert.equal(result.fieldData.lcpMs, 2400);
  assert.equal(result.fieldData.inpMs, 175);
  assert.equal(result.fieldData.cls, 0.03);
  delete metrics.INTERACTION_TO_NEXT_PAINT;
  metrics.CUMULATIVE_LAYOUT_SHIFT_SCORE = { percentile: 0 };
  const partial = await run();
  assert.equal(partial.fieldData.inpMs, null);
  assert.equal(partial.fieldData.cls, 0);
});

test("seven-day reports use seven inclusive dates without overlapping the comparison period", () => {
  const period = resolveRange("7d", new Date("2026-12-22T14:30:00Z"));
  assert.equal(period.start.toISOString(), "2026-12-16T00:00:00.000Z");
  assert.equal(period.prevEnd.toISOString(), "2026-12-15T23:59:59.999Z");
  assert.equal(period.gscStart, "2026-12-14");
  assert.equal(period.gscEnd, "2026-12-20");
  assert.equal(period.gscPrevStart, "2026-12-07");
  assert.equal(period.gscPrevEnd, "2026-12-13");
});
