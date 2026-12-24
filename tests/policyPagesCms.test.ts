import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import jwt from "jsonwebtoken";
import { ObjectId } from "mongodb";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import { newTotp, packSecret, randomToken } from "../src/secure/crypto.ts";
import { loadConfig } from "../src/secure/env.ts";
import { audits, database, secureIndexes, sessions, staff } from "../src/secure/store.ts";
// @ts-expect-error The Express entry point is JavaScript.
import { createApp } from "../server.js";

const origin = "http://localhost:3003";
const pages = [
  { key: "cookiePolicy", path: "/cookie-policy", file: "cookiePolicyContent.json" },
  { key: "childSafeguardingPolicy", path: "/child-safeguarding-policy", file: "childSafeguardingPolicyContent.json" },
  { key: "volunteerProtectionPolicy", path: "/volunteer-beneficiary-protection-policy", file: "volunteerProtectionPolicyContent.json" },
  { key: "grievanceRedressalPolicy", path: "/grievance-redressal-policy", file: "grievanceRedressalPolicyContent.json" },
];
const config = loadConfig({
  WEBSITE_URL: "https://site.example.test",
  NODE_ENV: "test",
  HOST: "127.0.0.1",
  PORT: "8000",
  MONGO_URL: "mongodb://localhost/unused",
  ADMIN_ORIGIN: origin,
  CORS_ORIGINS: origin,
  COOKIE_NAME: "ngt-policy-test",
  COOKIE_SECURE: "false",
  COOKIE_SAME_SITE: "strict",
  ACCESS_TOKEN_KEY: randomBytes(32).toString("hex"),
  DATA_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
});
let memory: MongoMemoryServer;
let server: ReturnType<ReturnType<typeof createApp>["listen"]>;
let api: string;
let editorToken: string;
let viewerToken: string;

async function sessionToken(superAdmin: boolean) {
  const staffId = new ObjectId();
  const sid = new ObjectId();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 120_000);
  const username = superAdmin ? "policy-editor" : "policy-viewer";
  await staff().insertOne({
    _id: staffId,
    first_name: "Test",
    last_name: "Account",
    username,
    email: username + "@example.test",
    mobile: superAdmin ? "+910000000001" : "+910000000002",
    password: "unused",
    status: "Active",
    superAdmin,
    encryptedTotp: packSecret(newTotp(), config.DATA_ENCRYPTION_KEY, staffId.toHexString()),
    createdAt: now,
  });
  await sessions().insertOne({
    _id: sid, staffId, credentialVersion: 0, createdAt: now,
    digest: randomToken(), expiresAt, idleUntil: expiresAt, freshUntil: expiresAt,
  });
  return jwt.sign({ sid: sid.toHexString() }, Buffer.from(config.ACCESS_TOKEN_KEY, "hex"), {
    subject: staffId.toHexString(), algorithm: "HS256", issuer: "ngt-staff", audience: "ngt-admin", expiresIn: 120,
  });
}

before(async () => {
  memory = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  await mongoose.connect(memory.getUri("ngt_policy_cms_test"));
  await secureIndexes();
  [editorToken, viewerToken] = await Promise.all([sessionToken(true), sessionToken(false)]);
  server = await new Promise((resolve) => {
    const running = createApp(config).listen(0, "127.0.0.1", () => resolve(running));
  });
  api = "http://127.0.0.1:" + server.address().port + "/api/v1";
});

after(async () => {
  server?.close();
  await mongoose.disconnect();
  await memory?.stop();
});

function request(path: string, token?: string, method = "GET", body?: unknown) {
  return fetch(api + path, {
    method,
    headers: { Origin: origin, ...(token && { Authorization: "Bearer " + token }), "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}


type Section = Record<string, unknown> & { items?: Record<string, unknown>[] };

test("policy pages are listed in Pages & CMS and public defaults are read-only", async () => {
  const list = await request("/site-pages", editorToken);
  assert.equal(list.status, 200);
  const rows: { key: string; path: string }[] = (await list.json()).data;
  for (const { key, path, file } of pages) {
    const response = await request("/site-pages/" + key);
    assert.equal(response.status, 200);
    const { data: page } = await response.json();
    const defaults = JSON.parse(readFileSync(new URL("../src/models/site_pages/" + file, import.meta.url), "utf8"));
    const frontend = new URL("../../ngt_frontend/components/legal/policies/" + file, import.meta.url);
    if (existsSync(frontend)) assert.equal(readFileSync(frontend, "utf8"), readFileSync(new URL("../src/models/site_pages/" + file, import.meta.url), "utf8"));
    assert.equal(page.path, path);
    assert.deepEqual(page.sections, defaults);
    assert.deepEqual(page.definition.sections.map((section: { key: string }) => section.key), ["hero", "document", "policy", "enquiry"]);
    assert.ok(page.seo.metaTitle.length <= 65 && page.seo.metaDescription.length <= 155);
    assert.equal(page.updatedBy, undefined);
    assert.equal(page.defaults, undefined);
    assert.ok(rows.some((row) => row.key === key && row.path === path));
    assert.equal(await database().collection("ngt_site_pages").countDocuments({ key }), 0);
  }
});

test("public policy SEO matches the CMS defaults before any editor saves", async () => {
  const policies = [
    ...pages,
    { key: "donationFundUtilisationPolicy", path: "/donation-fund-utilisation-policy" },
  ];
  for (const { key, path } of policies) {
    const { data: page } = await (await request("/site-pages/" + key)).json();
    const response = await request("/seo/page/" + encodeURIComponent(path));
    assert.equal(response.status, 200, path);
    const { data } = await response.json();
    assert.equal(data.metaTitle, page.seo.metaTitle, path);
    assert.equal(data.metaDescription, page.seo.metaDescription, path);
    assert.ok(data.metaTitle.length >= 30 && data.metaTitle.length <= 65, path);
    assert.ok(data.metaDescription.length >= 120 && data.metaDescription.length <= 155, path);
  }
});

test("the shared CMS serves all policy routes and isolates edits by key", async () => {
  const keys = ["privacyPolicy", "terms", "refundPolicy", "donationFundUtilisationPolicy", ...pages.map(({ key }) => key)];
  const read = async (key: string) => {
    const response = await request("/site-pages/" + key, editorToken);
    assert.equal(response.status, 200);
    return (await response.json()).data;
  };
  const [privacy, terms, refund, ...others] = await Promise.all(keys.map(read));
  const paths = [privacy, terms, refund, ...others].map(page => page.path).sort();
  for (const menu of [privacy.sections.ourPolicies, terms.sections.sidebar, refund.sections.sidebar]) {
    assert.deepEqual(menu.items.map((item: { href: string }) => item.href).filter(Boolean).sort(), paths);
  }
  const donationKey = "donationFundUtilisationPolicy";
  const donation = await read(donationKey);
  const updated = { ...donation.sections.hero, title: "Donation test title" };
  assert.equal((await request("/site-pages/" + donationKey + "/section/hero", editorToken, "PUT", updated)).status, 200);
  assert.equal((await read(donationKey)).sections.hero.title, updated.title);
  const endpoint = "/site-pages/privacyPolicy/section/hero";
  const hero = { ...privacy.sections.hero, title: "Privacy test title" };
  assert.equal((await request(endpoint, viewerToken, "PUT", hero)).status, 403);
  assert.equal((await request(endpoint, editorToken, "PUT", hero)).status, 200);
  assert.equal((await read("privacyPolicy")).sections.hero.title, hero.title);
  assert.deepEqual((await read("terms")).sections, terms.sections);
  assert.deepEqual((await read("refundPolicy")).sections, refund.sections);
});

test("policy sections validate, save, audit and respect section and page visibility", async () => {
  for (const { key } of pages) {
    const endpoint = "/site-pages/" + key;
    const page = (await (await request(endpoint, editorToken)).json()).data;
    const sections = page.sections as Record<string, Section>;
    const policy = endpoint + "/section/policy";
    const enquiry = endpoint + "/section/enquiry";
    assert.equal((await request(policy, undefined, "PUT", sections.policy)).status, 401);
    assert.equal((await request(policy, viewerToken, "PUT", sections.policy)).status, 403);
    assert.equal((await request(policy, editorToken, "PUT", { items: [] })).status, 400);
    assert.equal((await request(policy, editorToken, "PUT", { items: [sections.policy.items![0], sections.policy.items![0]] })).status, 400);
    assert.equal((await request(policy, editorToken, "PUT", { items: [{ ...sections.policy.items![0], extra: "x" }] })).status, 400);
    assert.equal((await request(policy, editorToken, "PUT", { items: [{ heading: "", text: "Text" }] })).status, 400);
    assert.equal((await request(policy, editorToken, "PUT", { items: [{ heading: "Long", text: "x".repeat(1501) }] })).status, 400);
    assert.equal((await request(enquiry, editorToken, "PUT", { ...sections.enquiry, heading: "" })).status, 400);
    for (const [sectionKey, section] of Object.entries(sections)) {
      const result = await request(endpoint + "/section/" + sectionKey, editorToken, "PUT", section);
      assert.equal(result.status, 200, sectionKey + " " + await result.text());
    }

    const items = [...sections.policy.items!, { heading: "Added section", text: "Added policy text" }];
    assert.equal((await request(policy, editorToken, "PUT", { ...sections.policy, items })).status, 200);
    assert.deepEqual((await (await request(endpoint)).json()).data.sections.policy.items.at(-1), { heading: "Added section", text: "Added policy text" });
    assert.ok(await audits().findOne({ action: "SITE_PAGE_SECTION_UPDATE", entityId: key }));

    assert.equal((await request(enquiry, editorToken, "PUT", { ...sections.enquiry, isActive: false })).status, 200);
    assert.deepEqual((await (await request(endpoint)).json()).data.sections.enquiry, { isActive: false });
    assert.equal((await (await request(endpoint, editorToken)).json()).data.sections.enquiry.heading, sections.enquiry.heading);

    assert.equal((await request(endpoint + "/publish", editorToken, "PUT", { status: "Draft", visibility: "Private" })).status, 200);
    assert.deepEqual((await (await request(endpoint)).json()).data.sections, {});
    assert.equal((await (await request(endpoint, editorToken)).json()).data.sections.policy.items.length, items.length);
  }
});

test("every section of every policy opens in the editor with all its fields and saves", async () => {
  const keys = ["privacyPolicy", "terms", "refundPolicy", "donationFundUtilisationPolicy", ...pages.map(({ key }) => key)];
  type Meta = { key: string; fields: { key: string }[]; items: unknown };
  for (const key of keys) {
    const page = (await (await request("/site-pages/" + key, editorToken)).json()).data;
    const sections = page.sections as Record<string, Section>;
    for (const meta of page.definition.sections as Meta[]) {
      const { isActive: _active, items, ...values } = sections[meta.key] as Record<string, unknown>;
      // A value without a field cannot be edited, and a field without a value opens empty
      assert.deepEqual(Object.keys(values).sort(), meta.fields.map((field) => field.key).sort(), `${key} ${meta.key}`);
      if (items) assert.ok(meta.items, `${key} ${meta.key} list`);
      const saved = await request(`/site-pages/${key}/section/${meta.key}`, editorToken, "PUT", sections[meta.key]);
      assert.equal(saved.status, 200, `${key} ${meta.key} ${await saved.text()}`);
    }
  }
});

test("a donation record saved with the retired field names still saves from the editor", async () => {
  const endpoint = "/site-pages/donationFundUtilisationPolicy";
  await database().collection("ngt_site_pages").updateOne({ key: "donationFundUtilisationPolicy" }, {
    $set: { "sections.enquiry.organisation": "Old name", "sections.enquiry.emailSubject": "Old subject" },
  });
  const { sections } = (await (await request(endpoint, editorToken)).json()).data;
  const saved = await request(endpoint + "/section/enquiry", editorToken, "PUT", { ...sections.enquiry, orgName: "New name" });
  assert.equal(saved.status, 200, await saved.text());
  const enquiry = (await (await request(endpoint)).json()).data.sections.enquiry;
  assert.equal(enquiry.orgName, "New name");
  // The value edited under the old name moved to the field the editor shows
  assert.equal(enquiry.mailtoSubject, "Old subject");
  assert.ok(!("organisation" in enquiry) && !("emailSubject" in enquiry));
});
