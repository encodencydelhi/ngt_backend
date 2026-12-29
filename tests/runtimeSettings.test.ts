import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import jwt from "jsonwebtoken";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
// @ts-expect-error The entry point is JavaScript.
import { createApp } from "../server.js";
import { careersModels, openaiJson } from "../src/secure/careers/openai.ts";
import { OPENAI_MODELS } from "../src/secure/openaiModels.ts";
import { newTotp, packSecret, randomToken } from "../src/secure/crypto.ts";
import { loadConfig } from "../src/secure/env.ts";
import { loadRuntimeSettings, resetRuntimeSettingsCache, runtimeEnv, withRuntimeSettings } from "../src/secure/runtimeSettings.ts";
import { audits, database, roles, secureIndexes, sessions, staff } from "../src/secure/store.ts";

const adminOrigin = "http://localhost:3003";
const secret = () => randomBytes(32).toString("hex");
const config = withRuntimeSettings(loadConfig({
  NODE_ENV: "test", WEBSITE_URL: "https://site.example.test", HOST: "127.0.0.1", PORT: "8000",
  MONGO_URL: "mongodb://localhost/unused", CORS_ORIGINS: "http://localhost:3002," + adminOrigin, ADMIN_ORIGIN: adminOrigin,
  COOKIE_NAME: "ngt-runtime-test", COOKIE_SECURE: "false", COOKIE_SAME_SITE: "strict",
  ACCESS_TOKEN_KEY: secret(), DATA_ENCRYPTION_KEY: secret(),
  SMTP_HOST: "smtp.env.example", SMTP_PORT: "587", SMTP_FROM: "env-sender@example.test", FORM_NOTIFY_EMAIL: "env-team@example.test",
}));
// A fixture key in the OpenAI shape; it never reaches OpenAI because fetch is replaced below
const fixtureKey = "sk-test-" + "x".repeat(24) + "fixture";
const realFetch = globalThis.fetch;
const openaiCalls: { url: string; auth: string | null }[] = [];
const completionBodies: Record<string, unknown>[] = [];
const geminiCalls: { url: string; key: string | null }[] = [];
let server: ReturnType<ReturnType<typeof createApp>["listen"]>;
let memory: MongoMemoryServer;
let base = "";
let superToken = "", readerToken = "", staleToken = "", noneToken = "";
// server.js loads the developer's .env; keep its provider keys out of this test so only fixtures are used
const isolated = ["OPENAI_API_KEY", "OPENAI_MODEL", "OPENAI_MODEL_FAST", "PEXELS_API_KEY", "GEMINI_API_KEY", "GEMINI_MODEL"];
const savedEnv = new Map<string, string | undefined>();

async function signIn(username: string, permissionIds?: string[], superAdmin = false, fresh = true) {
  const staffId = new ObjectId(), roleId = new ObjectId(), sid = new ObjectId(), now = new Date(), expiresAt = new Date(now.getTime() + 600_000);
  if (permissionIds) await roles().insertOne({ _id: roleId, name: "Role " + username, slug: "ROLE_" + roleId.toHexString(), status: "ACTIVE", createdAt: now, version: 0, permissionIds } as never);
  await staff().insertOne({
    ...(permissionIds && { roleId }), _id: staffId, first_name: "Keys", last_name: "Desk", username, email: username + "@example.test",
    mobile: "+919123456703", password: "unused", status: "Active", superAdmin,
    encryptedTotp: packSecret(newTotp(), config.DATA_ENCRYPTION_KEY, staffId.toHexString()), createdAt: now,
  } as never);
  await sessions().insertOne({ _id: sid, staffId, credentialVersion: 0, createdAt: now, digest: randomToken(), expiresAt, idleUntil: expiresAt, ...(fresh && { freshUntil: expiresAt }) } as never);
  return jwt.sign({ sid: sid.toHexString() }, Buffer.from(config.ACCESS_TOKEN_KEY, "hex"), { subject: staffId.toHexString(), algorithm: "HS256", issuer: "ngt-staff", audience: "ngt-admin", expiresIn: 600 });
}

before(async () => {
  memory = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  await mongoose.connect(memory.getUri("ngt_runtime_settings_test"));
  await secureIndexes();
  for (const name of isolated) { savedEnv.set(name, process.env[name]); process.env[name] = ""; }
  resetRuntimeSettingsCache();
  superToken = await signIn("keys-super", undefined, true);
  readerToken = await signIn("keys-reader", ["system.read"]);
  staleToken = await signIn("keys-stale", ["system.read", "system.manage"], false, false);
  noneToken = await signIn("keys-none", ["contact.read"]);
  globalThis.fetch = async (input, options) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.hostname === "generativelanguage.googleapis.com") {
      geminiCalls.push({ url: url.pathname + url.search, key: new Headers(options?.headers).get("x-goog-api-key") });
      return url.pathname.endsWith("/gemini-3.5-flash-lite") ? Response.json({ name: "models/gemini-3.5-flash-lite" }) : Response.json({ error: { code: 404 } }, { status: 404 });
    }
    if (url.hostname !== "api.openai.com") return realFetch(input, options);
    openaiCalls.push({ url: url.pathname, auth: new Headers(options?.headers).get("authorization") });
    if (url.pathname === "/v1/chat/completions") {
      completionBodies.push(JSON.parse(String(options?.body)));
      return Response.json({ choices: [{ message: { content: "{\"ok\":true}" }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5 } });
    }
    return url.pathname.endsWith("/gpt-6-luna") ? Response.json({ error: { message: "not found" } }, { status: 404 }) : Response.json({ id: "gpt-6.2-sol" });
  };
  server = await new Promise(resolve => { const running = createApp(config).listen(0, "127.0.0.1", () => resolve(running)); });
  base = "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/api/v1";
});

after(async () => {
  globalThis.fetch = realFetch;
  for (const [name, value] of savedEnv) process.env[name] = value ?? "";
  resetRuntimeSettingsCache();
  server?.close();
  await mongoose.disconnect();
  await memory?.stop();
});

const call = (method: string, path: string, token?: string, body?: unknown) => fetch(base + path, {
  method, headers: { Origin: adminOrigin, "Content-Type": "application/json", ...(token && { Authorization: "Bearer " + token }) },
  ...(body !== undefined && { body: JSON.stringify(body) }),
});
type Item = { key: string; source: string; value?: string; envValue?: string; fingerprint?: string; envFingerprint?: string; updatedBy?: string; unreadable: boolean };
const list = async (token = superToken) => {
  const response = await call("GET", "/system/runtime-settings", token);
  assert.equal(response.status, 200);
  return (await response.json() as { items: Item[] }).items;
};
const item = async (key: string) => (await list()).find(entry => entry.key === key);

test("keys & integrations: login, permission and a fresh authenticator code are required", async () => {
  assert.equal((await call("GET", "/system/runtime-settings")).status, 401);
  assert.equal((await call("PUT", "/system/runtime-settings/OPENAI_API_KEY", undefined, { value: fixtureKey })).status, 401);
  assert.equal((await call("POST", "/system/runtime-settings/OPENAI_API_KEY/reset", undefined, {})).status, 401);
  assert.equal((await call("POST", "/system/runtime-settings/test/openai", undefined, {})).status, 401);

  assert.equal((await call("GET", "/system/runtime-settings", noneToken)).status, 403);
  assert.equal((await call("GET", "/system/runtime-settings", readerToken)).status, 200);
  assert.equal((await call("PUT", "/system/runtime-settings/OPENAI_API_KEY", readerToken, { value: fixtureKey })).status, 403);
  assert.equal((await call("POST", "/system/runtime-settings/test/openai", readerToken, {})).status, 403);

  const stale = await call("PUT", "/system/runtime-settings/OPENAI_API_KEY", staleToken, { value: fixtureKey });
  assert.equal(stale.status, 403);
  assert.equal((await stale.json() as { message?: string; error?: string }).message ?? "", "Fresh authenticator code required");
  assert.equal(await database().collection("ngt_runtime_settings").countDocuments(), 0);
});

test("keys & integrations: every value passes its rule, unknown keys and extra fields are refused", async () => {
  const bad: [string, unknown][] = [
    ["OPENAI_API_KEY", { value: "not-a-key" }],
    ["OPENAI_API_KEY", { value: "   " }],
    ["OPENAI_MODEL", { value: "gpt-9-unknown" }],
    ["OPENAI_MODEL_FAST", { value: "gpt-5.5-pro" }],
    ["SMTP_FROM", { value: "Team <a@example.test>\r\nBcc: x@example.test" }],
    ["SMTP_PORT", { value: "99999" }],
    ["SMTP_HOST", { value: "smtp example" }],
    ["FORM_NOTIFY_EMAIL", { value: "not-an-email" }],
    ["ADMIN_WHATSAPP_NUMBERS", { value: "12345" }],
    ["SSBS_STAFF_WHATSAPP", { value: "9876543210" }],
    ["DATA_ENCRYPTION_KEY", { value: secret() }],
    ["MONGO_URL", { value: "mongodb://elsewhere/db" }],
    ["RAZORPAY_KEY_SECRET", { value: "rzp_secret_value" }],
    ["OPENAI_API_KEY", { value: fixtureKey, source: "admin" }],
    ["OPENAI_API_KEY", { value: 42 }],
  ];
  for (const [key, body] of bad) {
    const response = await call("PUT", "/system/runtime-settings/" + key, superToken, body);
    assert.equal(response.status, 400, key + " " + JSON.stringify(body));
  }
  assert.equal(await database().collection("ngt_runtime_settings").countDocuments(), 0);
});

test("keys & integrations: a secret is stored encrypted, never returned, and audited by fingerprint only", async () => {
  const response = await call("PUT", "/system/runtime-settings/OPENAI_API_KEY", superToken, { value: "  " + fixtureKey + "  " });
  assert.equal(response.status, 200);
  const text = await response.text();
  assert.ok(!text.includes(fixtureKey), "the key must not come back");
  const saved = JSON.parse(text) as Item;
  assert.equal(saved.source, "admin");
  assert.match(saved.fingerprint ?? "", /^[\da-f]{4}-[\da-f]{4}$/);
  assert.equal(saved.value, undefined);
  assert.equal(saved.updatedBy, "Keys Desk");

  const row = await database().collection("ngt_runtime_settings").findOne({ _id: "OPENAI_API_KEY" as never });
  assert.ok(row?.packed && !String(row.packed).includes(fixtureKey));
  assert.equal(row?.raw, undefined);
  assert.ok(!JSON.stringify(await (await call("GET", "/system/runtime-settings", superToken)).json()).includes(fixtureKey));

  const entry = await audits().findOne({ action: "RUNTIME_SETTING_UPDATED", entityId: "OPENAI_API_KEY" });
  assert.ok(entry);
  assert.ok(!JSON.stringify(entry).includes(fixtureKey));
  assert.deepEqual(entry.after, { source: "admin", fingerprint: saved.fingerprint });

  // The whole backend reads it at once: careers, Media Feed and SEO, with no restart
  assert.ok(runtimeEnv("OPENAI_API_KEY") === fixtureKey, "runtimeEnv reads the admin key");
  assert.ok(config.OPENAI_API_KEY === fixtureKey, "config reads the admin key");
});

test("keys & integrations: the admin value wins over .env, and reset goes back to .env without deleting the record", async () => {
  const before = await item("SMTP_HOST");
  assert.equal(before?.source, "env");
  assert.equal(before?.value, "smtp.env.example");
  assert.equal(config.SMTP_HOST, "smtp.env.example");

  assert.equal((await call("PUT", "/system/runtime-settings/SMTP_HOST", superToken, { value: "smtp.admin.example" })).status, 200);
  assert.equal((await call("PUT", "/system/runtime-settings/SMTP_PORT", superToken, { value: "465" })).status, 200);
  assert.equal((await call("PUT", "/system/runtime-settings/SMTP_SECURE", superToken, { value: "true" })).status, 200);
  assert.equal((await call("PUT", "/system/runtime-settings/FORM_NOTIFY_EMAIL", superToken, { value: "admin-team@example.test" })).status, 200);
  assert.equal((await call("PUT", "/system/runtime-settings/ADMIN_WHATSAPP_NUMBERS", superToken, { value: "9876500011, +91 98765 00012" })).status, 200);
  assert.equal((await call("PUT", "/system/runtime-settings/OPENAI_MODEL", superToken, { value: "gpt-6-luna" })).status, 200);
  assert.equal((await call("PUT", "/system/runtime-settings/PEXELS_API_KEY", superToken, { value: "pexels-fixture-value" })).status, 200);

  const host = await item("SMTP_HOST");
  assert.equal(host?.source, "admin");
  assert.equal(host?.value, "smtp.admin.example");
  assert.equal(host?.envValue, "smtp.env.example");
  assert.equal(config.SMTP_HOST, "smtp.admin.example");
  assert.equal(config.SMTP_PORT, 465);
  assert.equal(config.SMTP_SECURE, true);
  assert.equal(config.FORM_NOTIFY_EMAIL, "admin-team@example.test");
  assert.deepEqual(config.ADMIN_WHATSAPP_NUMBERS, ["9876500011", "+919876500012"]);
  assert.equal(careersModels.main(), "gpt-6-luna");
  assert.equal(runtimeEnv("PEXELS_API_KEY"), "pexels-fixture-value");

  const audit = await audits().findOne({ action: "RUNTIME_SETTING_UPDATED", entityId: "SMTP_HOST" });
  assert.deepEqual(audit?.before, { source: "env" });
  assert.deepEqual(audit?.after, { source: "admin", value: "smtp.admin.example" });

  const reset = await call("POST", "/system/runtime-settings/SMTP_HOST/reset", superToken, {});
  assert.equal(reset.status, 200);
  assert.equal((await reset.json() as Item).source, "env");
  assert.equal(config.SMTP_HOST, "smtp.env.example");
  const row = await database().collection("ngt_runtime_settings").findOne({ _id: "SMTP_HOST" as never });
  assert.ok(row?.resetAt, "the record stays, marked as reset");
  assert.equal(row?.raw, undefined);
  assert.ok(await audits().findOne({ action: "RUNTIME_SETTING_RESET", entityId: "SMTP_HOST" }));
  assert.equal((await call("POST", "/system/runtime-settings/SMTP_HOST/reset", superToken, {})).status, 404);

  // A setting with no .env value and no admin value reads as not set
  assert.equal((await item("GEMINI_API_KEY"))?.source, "none");
});

test("keys & integrations: saved values reload after a restart, and a value that no longer decrypts falls back to .env", async () => {
  resetRuntimeSettingsCache();
  assert.equal(config.FORM_NOTIFY_EMAIL, "env-team@example.test");
  await loadRuntimeSettings(config.DATA_ENCRYPTION_KEY);
  assert.equal(config.FORM_NOTIFY_EMAIL, "admin-team@example.test");
  assert.ok(runtimeEnv("OPENAI_API_KEY") === fixtureKey, "the admin key reloads");

  // With another encryption key the secret cannot be read: it is skipped, plain values still load
  await loadRuntimeSettings(secret());
  const unreadable = runtimeEnv("OPENAI_API_KEY");
  await loadRuntimeSettings(config.DATA_ENCRYPTION_KEY);
  assert.ok(unreadable === undefined, "an unreadable secret is skipped");
  assert.equal(config.FORM_NOTIFY_EMAIL, "admin-team@example.test");
});

test("keys & integrations: the OpenAI check reads both models for free with the saved key", async () => {
  openaiCalls.length = 0;
  const response = await call("POST", "/system/runtime-settings/test/openai", superToken, {});
  assert.equal(response.status, 200);
  const result = await response.json() as { ok: boolean; checks: { model: string; ok: boolean; message: string }[] };
  assert.equal(result.ok, false);
  // Main model was set to Luna above, and the fast model defaults to Luna: one check
  assert.deepEqual(result.checks.map(check => [check.model, check.ok]), [["gpt-6-luna", false]]);
  assert.deepEqual(openaiCalls.map(entry => entry.url), ["/v1/models/gpt-6-luna"]);
  assert.ok(openaiCalls.every(entry => entry.auth === "Bearer " + fixtureKey), "the check uses the saved key");

  assert.equal((await call("PUT", "/system/runtime-settings/OPENAI_MODEL", superToken, { value: "gpt-6.2-sol" })).status, 200);
  openaiCalls.length = 0;
  const both = await (await call("POST", "/system/runtime-settings/test/openai", superToken, {})).json() as { checks: { model: string; ok: boolean }[] };
  assert.deepEqual(both.checks.map(check => [check.model, check.ok]), [["gpt-6.2-sol", true], ["gpt-6-luna", false]]);
  assert.equal(openaiCalls.length, 2);
  assert.equal((await call("POST", "/system/runtime-settings/test/unknown", superToken, {})).status, 400);
});

test("keys & integrations: every listed OpenAI model can be chosen, and older GPT-4 models get no reasoning_effort", async () => {
  const listed = await item("OPENAI_MODEL_FAST") as Item & { options?: { value: string; label: string; group?: string }[] };
  assert.deepEqual(listed.options?.map(option => option.value), OPENAI_MODELS.map(model => model.id));
  assert.ok(listed.options?.every(option => option.label === option.value && option.group && /^\$[\d.]+ \/ \$[\d.]+$/.test((option as { price?: string }).price ?? "")));

  assert.equal((await call("PUT", "/system/runtime-settings/OPENAI_MODEL_FAST", superToken, { value: "gpt-4o-mini" })).status, 200);
  assert.equal(careersModels.fast(), "gpt-4o-mini");
  completionBodies.length = 0;
  await openaiJson("Answer in JSON.", "Say ok.", { model: careersModels.fast(), reasoningEffort: "low", purpose: "test" });
  assert.equal(completionBodies[0]?.model, "gpt-4o-mini");
  assert.equal("reasoning_effort" in (completionBodies[0] ?? {}), false);

  assert.equal((await call("PUT", "/system/runtime-settings/OPENAI_MODEL_FAST", superToken, { value: "gpt-6.1-terra" })).status, 200);
  await openaiJson("Answer in JSON.", "Say ok.", { model: careersModels.fast(), reasoningEffort: "low", purpose: "test" });
  assert.equal(completionBodies[1]?.model, "gpt-6.1-terra");
  assert.equal(completionBodies[1]?.reasoning_effort, "low");
});

test("keys & integrations: Gemini models come from the list, and the Gemini check sends the key in a header only", async () => {
  assert.equal((await call("PUT", "/system/runtime-settings/GEMINI_MODEL", superToken, { value: "gemini-2.5-flash" })).status, 400);
  assert.equal((await call("PUT", "/system/runtime-settings/GEMINI_API_KEY", superToken, { value: "gemini-fixture-key-123456" })).status, 200);
  assert.equal((await call("PUT", "/system/runtime-settings/GEMINI_MODEL", superToken, { value: "gemini-4-neon" })).status, 200);
  assert.equal(config.GEMINI_MODEL, "gemini-4-neon");
  const failed = await (await call("POST", "/system/runtime-settings/test/gemini", superToken, {})).json() as { ok: boolean; checks: { model: string; ok: boolean }[] };
  assert.deepEqual([failed.ok, failed.checks[0]?.model], [false, "gemini-4-neon"]);

  assert.equal((await call("PUT", "/system/runtime-settings/GEMINI_MODEL", superToken, { value: "gemini-3.5-flash-lite" })).status, 200);
  const passed = await (await call("POST", "/system/runtime-settings/test/gemini", superToken, {})).json() as { ok: boolean };
  assert.equal(passed.ok, true);
  assert.ok(geminiCalls.every(entry => !entry.url.includes("key=") && entry.key === "gemini-fixture-key-123456"), "the key travels in the header");
});

const appRead = async (app: string) => {
  const response = await call("GET", "/settings/apps/" + app);
  return { status: response.status, values: response.ok ? (await response.json() as { values: Record<string, string> }).values : undefined };
};

test("website and admin .env values: separate groups, stored encrypted, never shown again, and read live by each app", async () => {
  assert.deepEqual((await appRead("website")).values, {});
  const site = "website.NEXT_PUBLIC_CLIENT_URL", key = "website.NEXT_PUBLIC_TURNSTILE_SITE_KEY", hosts = "admin.ADMIN_EXTRA_MEDIA_HOSTS";
  assert.equal((await call("PUT", "/system/runtime-settings/" + site, undefined, { value: "http://localhost:3002" })).status, 401);
  assert.equal((await call("PUT", "/system/runtime-settings/" + site, readerToken, { value: "http://localhost:3002" })).status, 403);
  assert.equal((await call("PUT", "/system/runtime-settings/" + site, staleToken, { value: "http://localhost:3002" })).status, 403);

  for (const [name, value] of [[site, "https://site.example.test"], [key, "1x00000000000000000000AA"], [hosts, "https://cdn.example.test, https://*.media.example.test"]]) {
    const response = await call("PUT", "/system/runtime-settings/" + name, superToken, { value });
    const text = await response.text();
    assert.equal(response.status, 200, text);
    const saved = JSON.parse(text) as Item;
    assert.equal(saved.value, undefined);
    assert.equal(saved.source, "admin");
    assert.match(saved.fingerprint ?? "", /^[\da-f]{4}-[\da-f]{4}$/);
    const row = await database().collection("ngt_runtime_settings").findOne({ _id: name as never });
    assert.ok(row?.packed && row.raw === undefined && !JSON.stringify(row).includes(value), name + " is stored encrypted");
    const entry = await audits().findOne({ action: "RUNTIME_SETTING_UPDATED", entityId: name });
    assert.ok(entry && !JSON.stringify(entry).includes(value), name + " is not in the audit trail");
  }

  assert.deepEqual((await appRead("website")).values, { NEXT_PUBLIC_CLIENT_URL: "https://site.example.test", NEXT_PUBLIC_TURNSTILE_SITE_KEY: "1x00000000000000000000AA" });
  // The admin panel has no address of its own, so it follows the website's
  assert.deepEqual((await appRead("admin")).values, { NEXT_PUBLIC_CLIENT_URL: "https://site.example.test", ADMIN_EXTRA_MEDIA_HOSTS: "https://cdn.example.test, https://*.media.example.test" });
  // This server's own WEBSITE_URL is an origin: it stays as in .env, whatever is saved for the website
  assert.equal((await call("PUT", "/system/runtime-settings/" + site, superToken, { value: "http://localhost:3002" })).status, 200);
  assert.equal((await appRead("admin")).values?.NEXT_PUBLIC_CLIENT_URL, "http://localhost:3002");
  assert.equal(config.WEBSITE_URL, "https://site.example.test");
  assert.equal((await call("PUT", "/system/runtime-settings/" + site, superToken, { value: "https://site.example.test" })).status, 200);
  assert.equal((await call("PUT", "/system/runtime-settings/admin.NEXT_PUBLIC_CLIENT_URL", superToken, { value: "http://localhost:3002" })).status, 200);
  assert.equal((await appRead("admin")).values?.NEXT_PUBLIC_CLIENT_URL, "http://localhost:3002");
  assert.equal((await call("POST", "/system/runtime-settings/admin.NEXT_PUBLIC_CLIENT_URL/reset", superToken, {})).status, 200);
  assert.equal((await appRead("backend")).status, 400);

  // After a restart the values are still there, and an address the backend no longer allows is not handed out
  resetRuntimeSettingsCache();
  await loadRuntimeSettings(config.DATA_ENCRYPTION_KEY);
  assert.equal((await appRead("website")).values?.NEXT_PUBLIC_CLIENT_URL, "https://site.example.test");
  await database().collection("ngt_runtime_settings").updateOne({ _id: site as never },
    { $set: { packed: packSecret("https://elsewhere.example.test", config.DATA_ENCRYPTION_KEY, "runtime-setting:" + site) } });
  await loadRuntimeSettings(config.DATA_ENCRYPTION_KEY);
  assert.deepEqual((await appRead("website")).values, { NEXT_PUBLIC_TURNSTILE_SITE_KEY: "1x00000000000000000000AA" });
  assert.equal((await appRead("admin")).values?.NEXT_PUBLIC_CLIENT_URL, undefined);

  // Going back to the app's own .env
  const reset = await call("POST", "/system/runtime-settings/" + key + "/reset", superToken, {});
  assert.equal(((await reset.json()) as Item).source, "env");
  assert.deepEqual((await appRead("website")).values, {});
});

test("website read key: saved from the admin, used at once for website reads, and never handed out", async () => {
  const path = "/system/runtime-settings/NGT_SSR_READ_KEY", first = secret(), second = secret();
  const read = (key?: string) => fetch(base + "/seo/page/%2F", { headers: key ? { "x-ngt-website-read": key } : {} });
  const check = async () => {
    const response = await call("POST", "/system/runtime-settings/test/website", superToken, {});
    assert.equal(response.status, 200);
    return await response.json() as { ok: boolean; message: string };
  };
  assert.equal((await call("PUT", path, undefined, { value: first })).status, 401);
  assert.equal((await call("PUT", path, readerToken, { value: first })).status, 403);
  assert.equal((await call("PUT", path, staleToken, { value: first })).status, 403);
  assert.equal((await call("POST", "/system/runtime-settings/test/website", readerToken, {})).status, 403);
  for (const value of ["", "short", first.slice(1), first + "0", "G" + first.slice(1)]) {
    assert.equal((await call("PUT", path, superToken, { value })).status, 400, "refused: length " + value.length);
  }
  assert.equal((await item("NGT_SSR_READ_KEY"))?.source, "none");
  assert.match((await check()).message, /^No website read key/);

  const saved = await call("PUT", path, superToken, { value: first });
  const body = await saved.text();
  assert.equal(saved.status, 200, body);
  assert.equal(config.NGT_SSR_READ_KEY, first);
  const row = await database().collection("ngt_runtime_settings").findOne({ _id: "NGT_SSR_READ_KEY" as never });
  const audited = await audits().findOne({ action: "RUNTIME_SETTING_UPDATED", entityId: "NGT_SSR_READ_KEY" });
  assert.ok(row?.packed && row.raw === undefined && audited);
  const shown = [body, JSON.stringify(row), JSON.stringify(audited), JSON.stringify(await list()), JSON.stringify((await appRead("website")).values), JSON.stringify((await appRead("admin")).values)];
  assert.ok(shown.every(text => !text.includes(first)), "the key is in no response, record or audit entry");

  // Only a read that carries the saved key counts as the website, and it passes the 300 visitor reads
  assert.equal((await check()).ok, false);
  assert.equal((await read()).status, 200);
  assert.equal((await read(second)).status, 200);
  assert.equal((await check()).ok, false);
  for (let done = 0; done < 310; done += 31) {
    const statuses = await Promise.all(Array.from({ length: 31 }, async () => { const response = await read(first); await response.text(); return response.status; }));
    assert.ok(statuses.every(status => status === 200));
  }
  assert.equal((await check()).ok, true);

  // A replaced key stops the old one at once, and the check says so until the website sends the new one
  assert.equal((await call("PUT", path, superToken, { value: second })).status, 200);
  await read(first);
  assert.equal((await check()).ok, false);
  await read(second);
  assert.equal((await check()).ok, true);

  // Saved across a restart; "Use .env" goes back to the server value (none in this test)
  resetRuntimeSettingsCache();
  await loadRuntimeSettings(config.DATA_ENCRYPTION_KEY);
  assert.equal(config.NGT_SSR_READ_KEY, second);
  assert.equal((await call("POST", path + "/reset", superToken, {})).status, 200);
  assert.equal(config.NGT_SSR_READ_KEY, undefined);
});

test("website and admin .env values: other sites, foreign scripts and server secrets are refused", async () => {
  const count = () => database().collection("ngt_runtime_settings").countDocuments();
  const before = await count();
  const bad: [string, string][] = [
    ["website.NEXT_PUBLIC_CLIENT_URL", "https://elsewhere.example.test"],
    ["website.NEXT_PUBLIC_CLIENT_URL", adminOrigin],
    ["website.NEXT_PUBLIC_ADMIN_APP_URL", "http://localhost:3002"],
    ["website.NEXT_PUBLIC_IMAGE_BASE_URL", "http://images.example.test"],
    ["website.NEXT_PUBLIC_RAZORPAY_CHECKOUT_URL", "https://checkout.razorpay.com.example.test/v1/checkout.js"],
    ["website.NEXT_PUBLIC_RAZORPAY_CHECKOUT_URL", "https://user@checkout.razorpay.com/v1/checkout.js"],
    ["website.NEXT_PUBLIC_TURNSTILE_SCRIPT_URL", "http://challenges.cloudflare.com/turnstile/v0/api.js"],
    ["website.GA4_MEASUREMENT_ID", "UA-12345-1"],
    ["admin.ADMIN_EXTRA_MEDIA_HOSTS", "https://*"],
    ["admin.ADMIN_EXTRA_MEDIA_HOSTS", "https://cdn.example.test; script-src *"],
    ["website.NGT_SSR_READ_KEY", secret()],
    ["website.NEXT_PUBLIC_API_BASE_URL", "https://site.example.test/api/v1"],
    ["admin.NGT_BACKEND_ORIGIN", "https://site.example.test"],
    ["admin.ADMIN_SESSION_COOKIE", "other-cookie"],
  ];
  for (const [key, value] of bad) {
    assert.equal((await call("PUT", "/system/runtime-settings/" + key, superToken, { value })).status, 400, key + " " + value);
  }
  assert.equal(await count(), before);

  const address = await item("website.NEXT_PUBLIC_CLIENT_URL") as Item & { options?: { value: string }[] };
  assert.deepEqual(address.options?.map(option => option.value), ["http://localhost:3002", "https://site.example.test"]);
  const admin = await item("website.NEXT_PUBLIC_ADMIN_APP_URL") as Item & { options?: { value: string }[] };
  assert.deepEqual(admin.options?.map(option => option.value), [adminOrigin]);
});
