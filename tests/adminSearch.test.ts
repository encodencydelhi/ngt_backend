import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import jwt from "jsonwebtoken";
import { loadConfig } from "../src/secure/env.ts";
import { database, roles, secureIndexes, sessions, staff } from "../src/secure/store.ts";
import { hashPassword, newTotp, packSecret } from "../src/secure/crypto.ts";
import { adminSearchIndexes, type AdminSearchRecord } from "../src/secure/adminSearch.ts";
// @ts-expect-error The Express entry point is JavaScript.
import { createApp } from "../server.js";

const origin = "http://localhost:3003";
const secret = () => randomBytes(32).toString("hex");
const config = loadConfig({ WEBSITE_URL: "https://site.example.test", NODE_ENV: "test", HOST: "127.0.0.1", PORT: "8000", MONGO_URL: "mongodb://localhost/unused",
  ADMIN_ORIGIN: origin, CORS_ORIGINS: origin, TRUST_PROXY: "0", COOKIE_NAME: "ngt-search-test", COOKIE_SECURE: "false", COOKIE_SAME_SITE: "strict",
  ACCESS_TOKEN_KEY: secret(), DATA_ENCRYPTION_KEY: secret() });
let memory: MongoMemoryServer;
let server: ReturnType<ReturnType<typeof createApp>["listen"]>;
let base: string;
let superToken: string;
let contactToken: string;
let emptyToken: string;
const phone = "+0000000123";
const fixtureEmail = "search-fixture@example.invalid";
const contactId = new ObjectId();
const donationId = new ObjectId();

async function makeToken(label: string, permissionIds: string[], superAdmin = false) {
  const _id = new ObjectId(), roleId = new ObjectId(), sid = new ObjectId(), now = new Date();
  if (!superAdmin) await roles().insertOne({ _id: roleId, name: label, slug: label.toUpperCase(), permissionIds, status: "ACTIVE", createdAt: now });
  await staff().insertOne({ _id, first_name: label, last_name: "Fixture", username: label, email: `${label}@example.invalid`, mobile: "+0000000000", password: await hashPassword("fixture credentials only"),
    status: "Active", superAdmin, ...(!superAdmin && { roleId }), encryptedTotp: packSecret(newTotp(), config.DATA_ENCRYPTION_KEY, _id.toHexString()), createdAt: now });
  await sessions().insertOne({ _id: sid, staffId: _id, credentialVersion: 0, digest: secret(), createdAt: now, expiresAt: new Date(Date.now() + 600_000), idleUntil: new Date(Date.now() + 600_000) });
  return jwt.sign({ sid: sid.toHexString() }, Buffer.from(config.ACCESS_TOKEN_KEY, "hex"), { subject: _id.toHexString(), algorithm: "HS256", issuer: "ngt-staff", audience: "ngt-admin", expiresIn: 600 });
}

before(async () => {
  memory = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  await mongoose.connect(memory.getUri("ngt_search_test"));
  await Promise.all([secureIndexes(), adminSearchIndexes()]);
  superToken = await makeToken("superfixture", [], true);
  contactToken = await makeToken("contactfixture", ["contact.read"]);
  emptyToken = await makeToken("emptyfixture", []);
  const createdAt = new Date();
  const common = { name: "GlobalSearchFixture Example", email: fixtureEmail, mobile: phone, status: "NEW", notes: "", version: 0, createdAt, updatedAt: createdAt, deletedAt: null, protectedPan: "encrypted-fixture" };
  await database().collection("ngt_public_intake").insertMany([
    { ...common, _id: contactId, kind: "contact", reference: "SSBS-FIXTURE-001", data: { enquiryType: "Swachh & Swasth Bharat Sankalp", requestType: "Propose a Community Activity", organisation: "Fixture Green Valley RWA", panMask: "masked-fixture" } },
    ...Array.from({ length: 32 }, (_, index) => ({ ...common, _id: new ObjectId(), kind: "contact", reference: `SEARCH-FIXTURE-${index + 10}`, data: { enquiryType: "General Enquiry" } })),
    { ...common, _id: new ObjectId(), kind: "volunteer", reference: "VOL-FIXTURE-001", data: {} },
    { ...common, _id: new ObjectId(), name: "Expo Fixture Person", email: "expo-fixture@example.invalid", mobile: "+0000000456", kind: "contact", reference: "EXPO-FIXTURE-001",
      data: { enquiryType: "General Enquiry", organisation_brand: "Fixture Lotus Agro Brand", session_title: "Fixture Soil Health Session" } },
    { ...common, _id: new ObjectId(), kind: "contact", reference: "ARCHIVED-FIXTURE", data: {}, deletedAt: new Date() },
  ]);
  await database().collection("ngt_donations").insertOne({ _id: donationId, donorName: "GlobalSearchFixture Donor", email: fixtureEmail, phone, amountPaise: 100000, missionTitle: "Fixture mission", activityTitle: "Fixture activity", deletedAt: null, createdAt, updatedAt: createdAt, status: "PENDING", accessDigest: "private-fixture" });
  // Razorpay payment ids are strings, as in donations.ts
  await database().collection<{ _id: string; [field: string]: unknown }>("ngt_donation_payments").insertOne({ _id: "pay_fixture", donationId, receipt: "RECEIPT-FIXTURE", amountPaise: 100000, capturedAt: createdAt, kind: "one-time" });
  const candidateId = new ObjectId(), jobId = new ObjectId();
  await database().collection("ngt_career_candidates").insertOne({ _id: candidateId, name: "Fixture Candidate", email: fixtureEmail, phone, currentCompany: "Fixture Company", deletedAt: null, createdAt, updatedAt: createdAt, editKeyHash: "private-fixture" });
  await database().collection("ngt_career_jobs").insertOne({ _id: jobId, title: "Fixture Job", jobCode: "FIXTURE-JOB", department: "Fixture department", status: "ACTIVE", deletedAt: null, createdAt });
  await database().collection("ngt_career_applications").insertOne({ _id: new ObjectId(), applicationId: "NGT2026-999999", candidateId, jobId, status: "SUBMITTED", hrStatus: "Not Forwarded", deletedAt: null, createdAt, updatedAt: createdAt });
  server = await new Promise(resolve => { const running = createApp(config).listen(0, "127.0.0.1", () => resolve(running)); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
});
after(async () => { server?.close(); await mongoose.disconnect(); await memory?.stop(); });

type SearchPage = { results: AdminSearchRecord[]; cursor: Record<string, number> | null; partial: boolean; more: string[] };
const search = (token: string | undefined, body: unknown) => fetch(base + "/admin/search", { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) });

async function allMatches(token: string, query: string, category: string) {
  const rows: AdminSearchRecord[] = [];
  let cursor: SearchPage["cursor"] = null;
  let pages = 0;
  do {
    const response = await search(token, { query, category, ...(cursor && { cursor }) });
    assert.equal(response.status, 200);
    const page = await response.json() as SearchPage;
    assert.equal(page.partial, false); assert.ok(page.results.length <= 60);
    // With no failed source, a next cursor exists exactly when some record type has more matches.
    assert.equal(page.more.length > 0, Boolean(page.cursor));
    rows.push(...page.results); cursor = page.cursor;
    assert.ok(++pages < 30);
  } while (cursor);
  assert.equal(new Set(rows.map(row => row.id)).size, rows.length);
  return { rows, pages };
}

test("global record search authenticates, validates and respects the current module read permissions", async () => {
  assert.equal((await search(undefined, { query: "fixture" })).status, 401);
  assert.equal((await search(emptyToken, { query: "fixture" })).status, 403);
  assert.equal((await search(contactToken, { query: "fixture", category: "donations" })).status, 403);
  assert.equal((await search(superToken, { query: "a" })).status, 400);
  assert.equal((await search(superToken, { query: { $ne: "" } })).status, 400);
  assert.equal((await search(superToken, { query: "fixture", cursor: { ngt_public_intake: -1 } })).status, 400);
  const restricted = await allMatches(contactToken, "GlobalSearchFixture", "all");
  assert.ok(restricted.pages > 1);
  assert.equal(restricted.rows.length, 33);
  assert.ok(restricted.rows.every(row => row.category === "forms" && row.reference !== "ARCHIVED-FIXTURE" && row.reference !== "VOL-FIXTURE-001"));
  assert.ok(restricted.rows.some(row => row.href === `/swachh-swasth-bharat-submissions?open=${contactId}`));
  const firstPage = await (await search(contactToken, { query: "GlobalSearchFixture" })).json() as SearchPage;
  assert.deepEqual(firstPage.more, ["forms"]);
  const hidden = await search(contactToken, { query: "fixture", cursor: { ngt_donations: 0 } });
  assert.deepEqual((await hidden.json()).results, []);
});

test("global search finds phone, email, receipt, candidate and reference across sources, with masked previews", async () => {
  const number = await allMatches(superToken, "000 000 0123", "all");
  assert.ok(number.rows.some(row => row.href === `/donations?open=${donationId}`));
  assert.ok(number.rows.some(row => row.href === "/applications-ai-response?open=NGT2026-999999"));
  assert.ok(number.rows.some(row => row.reference === "VOL-FIXTURE-001"));
  assert.ok(number.rows.every(row => !row.href.includes(phone) && !row.contact.includes(phone) && !row.contact.includes(fixtureEmail)));
  const email = await allMatches(superToken, fixtureEmail, "forms");
  assert.equal(email.rows.length, 34);
  const receipt = await allMatches(superToken, "RECEIPT-FIXTURE", "donations");
  assert.ok(receipt.rows.some(row => row.reference === "RECEIPT-FIXTURE" && row.href === `/donations?open=${donationId}`));
  const candidate = await allMatches(superToken, "fixture candidate", "careers");
  assert.ok(candidate.rows.some(row => row.href === "/applications-ai-response?open=NGT2026-999999"));
  // Mission and expo forms keep the organisation in data.organisation (Swachh & Swasth Bharat, Aviral Ganga, BDWE, BOE)
  const organisation = await allMatches(contactToken, "Fixture Green Valley", "forms");
  assert.equal(organisation.rows.length, 1);
  assert.equal(organisation.rows[0].href, `/swachh-swasth-bharat-submissions?open=${contactId}`);
  assert.ok(organisation.rows[0].detail.includes("Fixture Green Valley RWA"));
  assert.equal(JSON.stringify(organisation.rows).includes("masked-fixture"), false, "no PAN, not even masked, in a search preview");
  // Expo forms (BDWE, BOE, PHWE, IHEX, AII) name the organisation and the session in their own keys
  const brand = await allMatches(contactToken, "Lotus Agro", "forms");
  assert.equal(brand.rows.length, 1);
  assert.equal(brand.rows[0].reference, "EXPO-FIXTURE-001");
  assert.ok(brand.rows[0].detail.includes("Fixture Lotus Agro Brand"));
  assert.equal((await allMatches(contactToken, "Soil Health Session", "forms")).rows[0]?.reference, "EXPO-FIXTURE-001");
  const detail = await fetch(base + `/forms/admin/contact/${contactId}`, { headers: { Authorization: `Bearer ${superToken}` } });
  assert.equal(detail.status, 200);
  assert.equal((await detail.json()).reference, "SSBS-FIXTURE-001");
  const stored = await database().collection("ngt_audit_events").find({ action: "ADMIN_GLOBAL_SEARCH" }).toArray();
  assert.ok(stored.length > 0); assert.ok(stored.some(row => row.after?.resultCount > 0));
  const serialized = JSON.stringify(stored);
  assert.equal(serialized.includes(fixtureEmail), false); assert.equal(serialized.includes(phone), false);
  assert.equal(JSON.stringify(number.rows).includes("private-fixture"), false);
  assert.equal(JSON.stringify(number.rows).includes("encrypted-fixture"), false);
});


test("ICOA requests resolve to their scoped inbox for staff with contact read access", async () => {
  const id = new ObjectId(), now = new Date();
  await database().collection("ngt_public_intake").insertOne({
    _id: id, kind: "contact", reference: "ICOA-TRD-FIXTURE", name: "ICOA Test Participant",
    email: "icoa-search@example.invalid", mobile: "+0000000299", status: "NEW", createdAt: now, deletedAt: null,
    data: { enquiryType: "International Council of AYUSH (ICOA)", requestType: "Industry & Trade Enquiry",
      organisation: "ICOA Example Organisation", type: "International delegate", icosensitive: "private-fixture" },
  });
  for (const query of ["ICOA-TRD-FIXTURE", "icoa-search@example.invalid", "+0000000299", "ICOA Example Organisation", "International delegate"]) {
    const { rows } = await allMatches(contactToken, query, "forms");
    assert.ok(rows.some(row => row.href === "/icoa-submissions?open=" + id.toHexString()));
    assert.doesNotMatch(JSON.stringify(rows), /private-fixture|icoa-search@example\.invalid/);
  }
  assert.equal((await search(emptyToken, { query: "ICOA-TRD-FIXTURE", category: "forms" })).status, 403);
});
