import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { loadConfig } from "../src/secure/env.ts";
import { unpackSecret } from "../src/secure/crypto.ts";
import { hmac } from "../src/secure/donations.ts";
import { database, secureIndexes } from "../src/secure/store.ts";
// @ts-expect-error The legacy Express entry point is JavaScript.
import { createApp } from "../server.js";

// The careers candidate key travels only in an httpOnly cookie, checked together with a configured Origin.
const site = "http://localhost:3002", admin = "http://localhost:3003";
const secret = () => randomBytes(32).toString("hex");
const config = loadConfig({ WEBSITE_URL: "https://site.example.test", NODE_ENV: "test", HOST: "127.0.0.1", PORT: "8000", MONGO_URL: "mongodb://localhost/unused",
  ADMIN_ORIGIN: admin, CORS_ORIGINS: site + "," + admin, TRUST_PROXY: "0", COOKIE_NAME: "ngt-careers-test", COOKIE_SECURE: "false", COOKIE_SAME_SITE: "strict",
  ACCESS_TOKEN_KEY: secret(), DATA_ENCRYPTION_KEY: secret() });
let memory: MongoMemoryServer;
let server: ReturnType<ReturnType<typeof createApp>["listen"]>;
let base: string;

const jobId = new ObjectId();
const candidates = () => database().collection("ngt_career_candidates");
const keyHash = (key: string) => createHash("sha256").update(key).digest("hex");
const cookieFor = (id: ObjectId, key: string) => `unrelated=1; ngt_career_${id.toHexString()}=${key}`;

/** A synthetic candidate the test holds the key for, with a finished CV check for the test job. */
async function candidateWithKey(rawText: string, extra: Record<string, unknown> = {}) {
  const id = new ObjectId(), key = randomBytes(24).toString("base64url"), now = new Date();
  await candidates().insertOne({ _id: id, editKeyHash: keyHash(key), createdAt: now, updatedAt: now, deletedAt: null,
    cv: { fileId: new ObjectId(), originalFileName: "cv.pdf", fileType: "pdf", fileSize: 10, rawText }, ...extra });
  await database().collection("ngt_career_analyses").insertOne({ _id: new ObjectId(), candidateId: id, jobId, provider: "OpenAI", status: "COMPLETED", matchScore: 70,
    eligibilityThreshold: 40, eligible: true, matchedRequirements: [], missingRequirements: [], strengths: [], gaps: [], explanation: "", createdAt: now, updatedAt: now });
  return { id, key };
}

function send(path: string, method: string, headers: Record<string, string>, body?: unknown) {
  return fetch(base + path, { method, headers: { "Content-Type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
}

const patchName = (id: ObjectId, headers: Record<string, string>) => send(`/careers/candidates/${id.toHexString()}`, "PATCH", headers, { name: "Synthetic Person" });

/** A one-page text PDF built by hand, so the upload runs the real type check and text extraction. */
function textPdf(text: string) {
  const stream = `BT /F1 10 Tf 40 760 Td (${text}) Tj ET`;
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = pdf.length;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` + offsets.map(offset => String(offset).padStart(10, "0") + " 00000 n \n").join("");
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

before(async () => {
  memory = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  await mongoose.connect(memory.getUri("ngt_careers_session_test"));
  await secureIndexes();
  await database().collection("ngt_career_jobs").insertOne({ _id: jobId, slug: "synthetic-role", title: "Synthetic Role", status: "OPEN", deletedAt: null, createdAt: new Date(), eligibilityThreshold: 40 });
  server = createApp(config).listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
});

after(async () => {
  await new Promise(resolve => server.close(resolve));
  await mongoose.disconnect();
  await memory.stop();
});

test("CV upload sets the candidate cookie, returns no key and stores the CV text encrypted", async () => {
  const stamp = Date.now() - 5_000, nonce = randomBytes(32).toString("base64url");
  const ticket = `${stamp}.${nonce}.${hmac(config.ACCESS_TOKEN_KEY, `form:career:${site}:${stamp}:${nonce}`)}`;
  const text = "Synthetic Candidate. Experience: eight years of river conservation fieldwork, community outreach and project reporting.";
  const form = new FormData();
  form.append("cv", new Blob([textPdf(text)], { type: "application/pdf" }), "cv.pdf");
  const response = await fetch(base + "/careers/cv/upload", { method: "POST", body: form, headers: { Origin: site, "X-Form-Ticket": ticket, "X-Form-Honeypot": "" } });
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(body.data.candidateKey, undefined);
  const id = String(body.data.candidateId);
  const cookie = response.headers.getSetCookie().find(value => value.startsWith(`ngt_career_${id}=`));
  assert.ok(cookie, "the upload sets the candidate cookie");
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=Strict/i);
  assert.match(cookie, /Path=\/api\/v1\/careers/);
  assert.match(cookie, /Max-Age=7200/);
  assert.doesNotMatch(cookie, /;\s*Secure/i, "COOKIE_SECURE=false leaves Secure off for local http");
  const stored = await candidates().findOne({ _id: new ObjectId(id) });
  assert.ok(String(stored?.cv.rawText).startsWith("v1."));
  assert.match(unpackSecret(String(stored?.cv.rawText), config.DATA_ENCRYPTION_KEY, "career-cv-text:" + id), /river conservation/);

  const key = cookie.slice(`ngt_career_${id}=`.length).split(";")[0];
  assert.equal((await patchName(new ObjectId(id), { Cookie: cookieFor(new ObjectId(id), key), Origin: site })).status, 200);
});

test("keyed routes need this candidate's cookie and a configured Origin, and renew the cookie", async () => {
  const { id, key } = await candidateWithKey("Synthetic CV text ".repeat(10));
  const { id: other } = await candidateWithKey("Another synthetic CV ".repeat(10));
  const ok = await patchName(id, { Cookie: cookieFor(id, key), Origin: site });
  assert.equal(ok.status, 200);
  const renewed = ok.headers.getSetCookie().find(value => value.startsWith(`ngt_career_${id.toHexString()}=${key};`));
  assert.ok(renewed, "a keyed request renews the cookie");
  assert.match(renewed, /Max-Age=7200/);

  assert.equal((await patchName(id, { Cookie: cookieFor(id, key) })).status, 403, "no Origin");
  assert.equal((await patchName(id, { Cookie: cookieFor(id, key), Origin: "https://other.example.test" })).status, 403, "foreign Origin");
  assert.equal((await patchName(id, { "X-Candidate-Key": key, Origin: site })).status, 403, "the retired header is ignored");
  assert.equal((await patchName(id, { Cookie: cookieFor(id, "w".repeat(32)), Origin: site })).status, 403, "wrong key");
  assert.equal((await patchName(other, { Cookie: cookieFor(id, key), Origin: site })).status, 403, "another candidate's cookie");
  const ended = await patchName(id, { Origin: site });
  assert.equal(ended.status, 403);
  assert.match((await ended.json()).message, /session has ended/i);
});

test("the first CV check encrypts a legacy plain-text CV in place and still answers", async () => {
  const plain = "Legacy synthetic CV text ".repeat(8);
  const { id, key } = await candidateWithKey(plain);
  const check = () => send("/careers/cv/analyze", "POST", { Cookie: cookieFor(id, key), Origin: site }, { candidateId: id.toHexString(), jobId: "synthetic-role" });
  assert.equal((await check()).status, 200);
  const stored = await candidates().findOne({ _id: id });
  assert.ok(String(stored?.cv.rawText).startsWith("v1."));
  assert.equal(unpackSecret(String(stored?.cv.rawText), config.DATA_ENCRYPTION_KEY, "career-cv-text:" + id.toHexString()), plain);
  assert.equal((await check()).status, 200, "an encrypted CV keeps working");
});

test("a submitted application clears the candidate cookie", async () => {
  const { id, key } = await candidateWithKey("Submitting synthetic CV ".repeat(8),
    { name: "Synthetic Person", email: "synthetic@example.invalid", verifiedPhone: "+910000000000" });
  const now = new Date();
  await database().collection("ngt_career_applications").insertOne({ _id: new ObjectId(), applicationId: "NGT2026-900001", candidateId: id, jobId,
    status: "APPLICATION_IN_PROGRESS", hrStatus: "Not Forwarded", whyInterested: "", version: 0, deletedAt: null, createdAt: now, updatedAt: now });
  const response = await send("/careers/applications/NGT2026-900001/submit", "POST", { Cookie: cookieFor(id, key), Origin: site }, {});
  assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
  const cookies = response.headers.getSetCookie().filter(value => value.startsWith(`ngt_career_${id.toHexString()}=`));
  assert.ok(cookies.length >= 1);
  assert.match(cookies.at(-1) ?? "", /^ngt_career_[a-f\d]{24}=;.*Expires=Thu, 01 Jan 1970/i, "the last cookie header clears it");
  assert.match(cookies.at(-1) ?? "", /Path=\/api\/v1\/careers/);
});
