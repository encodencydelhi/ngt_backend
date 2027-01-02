import { log } from "../src/secure/log.ts";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer, type AddressInfo } from "node:net";
import { deflateSync } from "node:zlib";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { donationIndexes, hmac } from "../src/secure/donations.ts";
import { formIndexes } from "../src/secure/forms.ts";
import { notificationIndexes } from "../src/secure/notifications.ts";
import { cleanUpload } from "../src/secure/uploads.ts";
import { virusScan } from "../src/secure/fileScan.ts";
import { loadConfig } from "../src/secure/env.ts";
import { hashPassword, totpAt } from "../src/secure/crypto.ts";
import { database, secureIndexes, staff } from "../src/secure/store.ts";
// @ts-expect-error The legacy Express entry point is JavaScript.
import { createApp } from "../server.js";

const admin = "http://localhost:3003";
let memory: MongoMemoryServer;
let server: ReturnType<ReturnType<typeof createApp>["listen"]>;
let base: string;
const password = "secure horse candle correct";
const raw = () => randomBytes(32).toString("hex");
const config = loadConfig({
  WEBSITE_URL: "https://site.example.test",
  NODE_ENV: "test", HOST: "127.0.0.1", PORT: "8000", MONGO_URL: "mongodb://localhost/unused",
  ADMIN_ORIGIN: admin, CORS_ORIGINS: admin, TRUST_PROXY: "0", COOKIE_NAME: "ngt-test", COOKIE_SECURE: "false",
  COOKIE_SAME_SITE: "strict", ACCESS_TOKEN_KEY: raw(), DATA_ENCRYPTION_KEY: raw(),
});

before(async () => {
  memory = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  await mongoose.connect(memory.getUri("ngt_security_test"));
  await Promise.all([secureIndexes(), donationIndexes(), formIndexes(), notificationIndexes()]);
  await staff().insertOne({ _id: new ObjectId(), email: "test@example.com", username: "test", mobile: "+919123456789",
    first_name: "Example", last_name: "Account", password: await hashPassword(password), status: "Active", createdAt: new Date(), superAdmin: true, selfEnrollment: true });
  server = await new Promise(resolve => {
    const running = createApp(config).listen(0, "127.0.0.1", () => resolve(running));
  });
  base = "http://127.0.0.1:" + server.address().port + "/api/v1";
});
after(async () => {
  server?.close();
  await mongoose.disconnect();
  await memory?.stop();
});

function post(path: string, body: unknown, origin = admin, cookies?: string) {
  return fetch(base + path, {
    method: "POST", headers: { "Content-Type": "application/json", Origin: origin, ...(cookies && { Cookie: cookies }) }, body: JSON.stringify(body),
  });
}

test("legacy staff OTP and donation writes are unavailable; protected routes require an access token", async () => {
  assert.equal((await fetch(base + "/users")).status, 404);
  assert.equal((await post("/auth/resend-otp", {})).status, 404);
  assert.equal((await fetch(base + "/donations/admin")).status, 401);
  assert.equal((await fetch(base + "/users/admin/staff")).status, 401);
});

test("browser origin, CSRF and Mongo operator checks", async () => {
  const denied = await post("/auth/login", { identifier: "test", password }, "https://unknown.example");
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get("access-control-allow-origin"), null);
  assert.equal(denied.headers.get("cache-control"), "no-store");
  assert.equal((await post("/auth/login", { identifier: { $ne: "" }, password })).status, 400);
  assert.equal((await post("/auth/login", { identifier: "test", password, extra: "deny" })).status, 400);
});

test("2FA enrolment policy, recovery codes, refresh replay and session revocation", async () => {
  const response = await post("/auth/login", { identifier: "test", password });
  assert.equal(response.status, 200);
  const login = await response.json();
  assert.equal(login.accessToken, undefined);
  assert.equal((await post("/auth/verify-2fa", { challenge: login.challenge, code: "111111" })).status, 401);
  const setup = await (await post("/auth/setup-2fa", { challenge: login.challenge })).json();
  assert.match(setup.provisioningUri, /^otpauth:\/\/totp\/NamoGange:/);
  const code = totpAt(setup.secret, Math.floor(Date.now() / 30_000));
  const verified = await post("/auth/verify-2fa", { challenge: login.challenge, code });
  assert.equal(verified.status, 200);
  const initial = await verified.json();
  const cookies = verified.headers.getSetCookie();
  assert.equal(initial.backupCodes.length, 10);
  const refresh = cookies.find(item => item.startsWith("ngt-test="))!;
  assert.match(refresh, /Path=\/api\/v1\/auth/i);
  assert.match(refresh, /HttpOnly/i);
  assert.match(refresh, /SameSite=Strict/i);
  assert.equal((await post("/auth/verify-2fa", { challenge: login.challenge, code })).status, 401);
  const loginAgain = await (await post("/auth/login", { identifier: "test", password })).json();
  assert.equal((await post("/auth/verify-2fa", { challenge: loginAgain.challenge, code })).status, 401);
  const cookie = refresh.split(";")[0];
  const rotated = await post("/auth/refresh", {}, admin, cookie);
  assert.equal(rotated.status, 200);
  assert.equal((await post("/auth/refresh", {}, admin, cookie)).status, 401);
  const rotatedToken = (await rotated.json()).accessToken;
  assert.equal((await fetch(base + "/auth/me", { headers: { Authorization: "Bearer " + rotatedToken } })).status, 401);
});

let adminToken: string;
function authFetch(path: string, method = "GET", body?: unknown) {
  return fetch(base + path, { method, headers: { Authorization: "Bearer " + adminToken, Origin: admin,
    ...(body !== undefined && { "Content-Type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) });
}

test("all six forms persist into admin, support needs both OTP proofs and private files need a signed URL", async context => {
  const user = await staff().findOne({ superAdmin: true });
  assert.ok(user?.encryptedTotp);
  const { unpackSecret } = await import("../src/secure/crypto.ts");
  const secret = unpackSecret(user.encryptedTotp, config.DATA_ENCRYPTION_KEY, user._id.toHexString());
  const challenge = (await (await post("/auth/login", { identifier: "test", password })).json()).challenge;
  const login = await post("/auth/verify-2fa", { challenge, code: totpAt(secret, Math.floor(Date.now() / 30_000) + 1) });
  assert.equal(login.status, 200);
  adminToken = (await login.json()).accessToken;

  assert.equal((await fetch(base + "/forms/admin/contact")).status, 401);
  const contactFields = { name: "Aditi Sharma", email: "aditi@example.com", enquiryType: "General Enquiry", message: "Please share contact details", consent: true };
  const ticket = async (kind: string) => {
    const response = await fetch(base + "/forms/" + kind + "/ticket", { headers: { Origin: admin } });
    assert.equal(response.status, 200);
    return (await response.json()).formTicket as string;
  };
  const formTypes = ["contact", "csr", "support", "volunteer", "member", "campus"];
  const tickets = Object.fromEntries(await Promise.all(formTypes.map(async kind => [kind, await ticket(kind)])));
  const guard = (kind: string) => ({ formTicket: tickets[kind], website: "" });
  const immediateContact = await post("/contact-enquiry", { guard: guard("contact"), fields: contactFields });
  assert.equal(immediateContact.status, 201);
  const immediateReference = (await immediateContact.json()).data.referenceNumber;
  assert.equal((await post("/contact-enquiry", { guard: { ...guard("contact"), website: "spam" }, fields: contactFields })).status, 204);
  const created = await post("/contact-enquiry", { guard: guard("contact"), fields: contactFields });
  assert.equal(created.status, 201);
  const contactReference = (await created.json()).data.referenceNumber;
  assert.equal(contactReference, immediateReference);
  const duplicate = await post("/contact-enquiry", { guard: guard("contact"), fields: contactFields });
  assert.equal((await duplicate.json()).data.referenceNumber, contactReference);

  // Dropdown options come from the admin, so a new one is accepted; a name without a letter and over-long text are not
  const csr = { purpose: "Discuss a partnership", project: "Village Library", organisationName: "Example Foundation",
    organisationType: "Company or foundation", contactName: "Gita Sharma", workEmail: "gita@example.com", consent: true };
  for (const wrong of [{ organisationName: "12345" }, { project: "x".repeat(121) }, { project: "Other mission" }, { consent: false }]) {
    assert.equal((await post("/csr-partnerships/create", { guard: guard("csr"), fields: { ...csr, ...wrong } })).status, 400, JSON.stringify(wrong).slice(0, 60));
  }
  assert.equal((await post("/csr-partnerships/create", { guard: guard("csr"), fields: csr })).status, 201);
  const support = { name: "Kiran Nair", email: "kiran@example.com", mobile: "9123456788", gender: "Female", dob: "2000-01-01",
    supportType: "Individual", fullAddress: "Example address", city: "Delhi", state: "Delhi",
    prefferedContribution: "Time", message: "I can volunteer on weekends", consent: true };
  assert.equal((await post("/support/create", { guard: guard("support"), fields: support })).status, 400);
  const { sha256, randomToken } = await import("../src/secure/crypto.ts");
  const proofs = [randomToken(), randomToken()];
  const destinations = [support.email, "+91" + support.mobile];
  const code = "612302";
  const otp = database().collection<{ _id: string; codeHash: string; sentAt: Date; expiresAt: Date; attempts: number; destination: string; proofDigest?: string }>("ngt_public_otp");
  const now = new Date(), expiresAt = new Date(Date.now() + 5 * 60_000);
  for (let index = 0; index < destinations.length; index++) {
    const _id = hmac(config.ACCESS_TOKEN_KEY, "otp:" + destinations[index]);
    await otp.insertOne({ _id, codeHash: hmac(config.ACCESS_TOKEN_KEY, _id + ":" + code), sentAt: now, expiresAt, attempts: 0, destination: destinations[index] });
    const body = index === 0 ? { email: support.email, otp: code } : { mobile: support.mobile, otp: code };
    const proof = await post("/otp/verify-otp", body);
    assert.equal(proof.status, 200);
    proofs[index] = (await proof.json()).proof;
    assert.equal((await post("/otp/verify-otp", body)).status, 400);
    assert.ok(await otp.findOne({ proofDigest: sha256(proofs[index]) }));
  }
  assert.equal((await post("/support/create", { guard: guard("support"), fields: { ...support, emailProof: proofs[0], mobileProof: proofs[1] } })).status, 201);

  assert.equal((await post("/volunteers/create", { guard: guard("volunteer"), fields: {
    firstName: "Riya", lastName: "Nair", email: "riya@example.com", mobile: "9123456787", isAdult: true,
    stateUt: "Delhi", district: "Central Delhi", city: "Delhi", locality: "Example Road", pinCode: "110001",
    sewaInterests: ["Tree Plantation"], availability: ["Weekends"], consentAccurate: true, consentCode: true, consentData: true,
  } })).status, 201);

  // Student & Campus Engagement: an institution registers (the other two ways to join are checked after the list)
  assert.equal((await post("/campus-engagement/create", { guard: guard("campus"), fields: {
    formType: "institution", institutionName: "Example Public School", institutionType: "School", contactPerson: "Anita Rao",
    city: "Varanasi", email: "anita@example.com", phone: "9123456785", programme: "Workshops & Talks", groupSize: "120", consent: true,
  } })).status, 201);

  const sharp = (await import("sharp")).default;
  const image = await sharp({ create: { width: 8, height: 8, channels: 3, background: "red" } }).png().toBuffer();
  const fields = { firstName: "Meena", lastName: "Nair", email: "meena@example.com", mobile: "9123456786", address: "Example housing", pinCode: "110001", membership: "1year", consent: true };
  function memberForm(file: Blob) {
    const form = new FormData();
    form.set("fields", JSON.stringify(fields));
    form.set("profileImage", file, "profile.png");
    return fetch(base + "/members/create", { method: "POST", body: form, headers: { Origin: admin, "X-Form-Ticket": tickets.member } });
  }
  assert.equal((await memberForm(new Blob(["not an image"], { type: "image/png" }))).status, 400);
  assert.equal((await memberForm(new Blob([Uint8Array.from(image)], { type: "image/png" }))).status, 201);

  for (const kind of formTypes) {
    const response = await authFetch("/forms/admin/" + kind);
    assert.equal(response.status, 200);
    const page = await response.json();
    assert.equal(page.total, 1);
    if (kind === "contact") {
      const item = page.items[0];
      assert.equal(item.reference, contactReference);
      const detail = await authFetch("/forms/admin/contact/" + item.id);
      assert.equal((await detail.json()).data.message, contactFields.message);
      assert.equal((await authFetch("/forms/admin/contact/" + item.id, "PATCH", { version: item.version, notes: "Reviewed", status: "IN_PROGRESS" })).status, 200);
      assert.equal((await authFetch("/forms/admin/contact/" + item.id, "PATCH", { version: item.version, notes: "Stale" })).status, 409);
      assert.equal((await authFetch("/forms/admin/contact/" + item.id, "DELETE", { version: item.version + 1 })).status, 200);
      assert.equal((await authFetch("/forms/admin/contact/" + item.id + "/restore", "POST", { version: item.version + 2 })).status, 403);
      assert.equal((await (await authFetch("/forms/admin/contact?archived=true")).json()).total, 1);
    }
    if (kind === "member") {
      const item = page.items[0];
      const { files } = await (await authFetch("/forms/admin/member/" + item.id)).json();
      assert.equal(files.length, 1);
      assert.equal((await fetch(base + "/files/" + files[0])).status, 400);
      const link = await authFetch("/forms/admin/member/" + item.id + "/files/" + files[0], "POST", {});
      assert.equal(link.status, 200);
      const url = (await link.json()).url as string;
      const asset = await fetch(new URL(url, base));
      assert.equal(asset.status, 200);
      assert.equal(asset.headers.get("content-type"), "image/webp");
    }
  }
  await context.test("membership needs consent and accepts an application without private files or address", async () => {
    const applicant = {
      firstName: "Riya", lastName: "Verma", email: "membership-qa@example.com", mobile: "9123456784", membership: "1year",
    };
    const submitMembership = async (consent: boolean) => {
      const form = new FormData();
      form.set("fields", JSON.stringify({ ...applicant, consent }));
      return fetch(base + "/members/create", {
        method: "POST", body: form, headers: { Origin: admin, "X-Form-Ticket": await ticket("member") },
      });
    };
    assert.equal((await submitMembership(false)).status, 400);
    const submitted = await submitMembership(true);
    assert.equal(submitted.status, 201);
    const { data: { referenceNumber } } = await submitted.json();
    const record = await database().collection("ngt_public_intake").findOne({ reference: referenceNumber });
    assert.ok(record?.consentAt instanceof Date);
    assert.equal(record.data.address, undefined);
    assert.equal(record.data.pinCode, undefined);
    assert.equal(record.fileIds, undefined);
  });

  // a student needs a programme; a chapter enquiry needs a faculty contact and no programme field
  assert.equal((await post("/campus-engagement/create", { guard: guard("campus"), fields: {
    formType: "student", fullName: "Rahul Verma", city: "Delhi", email: "rahul@example.com", consent: true,
  } })).status, 400);
  assert.equal((await post("/campus-engagement/create", { guard: guard("campus"), fields: {
    formType: "student", fullName: "Rahul Verma", city: "Delhi", email: "rahul@example.com", programme: "Yoga & Wellness", consent: true,
  } })).status, 201);
  const chapter = await post("/campus-engagement/create", { guard: guard("campus"), fields: {
    formType: "chapter", institutionName: "Example University", facultyContact: "Dr. Meera Iyer", city: "Pune", email: "meera@example.com",
    groupSize: "15", details: "We would like to start a chapter.", consent: true,
  } });
  assert.equal(chapter.status, 201);
  assert.match((await chapter.json()).data.referenceNumber, /^NGT-CMP-/);
  const campus = await (await authFetch("/forms/admin/campus")).json();
  assert.equal(campus.total, 3);
  const chapterRow = campus.items.find((item: { name: string }) => item.name === "Dr. Meera Iyer");
  assert.ok(chapterRow);
  assert.equal((await (await authFetch("/forms/admin/campus/" + chapterRow.id)).json()).data.formType, "chapter");

  const archive = (await (await authFetch("/forms/admin/contact?archived=true")).json()).items[0];
  const clock = Date.now.bind(Date);
  const shift = context.mock.method(Date, "now", () => clock() + 31_000);
  try {
    const currentCode = totpAt(secret, Math.floor(Date.now() / 30_000) + 1);
    assert.equal((await authFetch("/auth/step-up", "POST", { code: currentCode })).status, 204);
    assert.equal((await authFetch("/auth/step-up", "POST", { code: currentCode })).status, 401);
    assert.equal((await authFetch("/forms/admin/contact/" + archive.id + "/restore", "POST", { version: archive.version })).status, 200);
    assert.equal((await (await authFetch("/forms/admin/contact?archived=true")).json()).total, 0);
    assert.equal((await (await authFetch("/forms/admin/contact")).json()).total, 1);
    // Media Enquiries page: contact enquiries filtered by enquiry type; other forms refuse the filter
    assert.equal((await (await authFetch("/forms/admin/contact?topic=" + encodeURIComponent("General Enquiry"))).json()).total, 1);
    assert.equal((await (await authFetch("/forms/admin/contact?topic=" + encodeURIComponent("Media & Press"))).json()).total, 0);
    assert.equal((await authFetch("/forms/admin/contact?topic=Anything")).status, 400);
    assert.equal((await authFetch("/forms/admin/csr?topic=" + encodeURIComponent("Media & Press"))).status, 400);
  } finally { shift.mock.restore(); }

});

test("admin bell: every submission raises an alert for staff who can read it; read and dismiss are per person and nothing is deleted", async () => {
  assert.equal((await fetch(base + "/notifications/admin")).status, 401);
  const list = async (token = adminToken) => (await fetch(base + "/notifications/admin", { headers: { Authorization: "Bearer " + token } })).json();
  const all = await list();
  const types = new Set(all.notifications.map((item: { type: string }) => item.type));
  for (const type of ["ENQUIRY", "CSR", "SUPPORT", "VOLUNTEER", "MEMBER", "CAMPUS"]) assert.ok(types.has(type), type);
  assert.equal(all.unreadCount, all.notifications.length);
  const contact = all.notifications.find((item: { type: string }) => item.type === "ENQUIRY");
  assert.match(contact.link, /^\/forms\/contact\?open=[a-f0-9]{24}$/);
  assert.equal(contact.permission, undefined);
  assert.equal(contact.readBy, undefined);

  // a role with only contact.read sees contact alerts and nothing else
  const { roles, sessions } = await import("../src/secure/store.ts");
  const { newTotp, packSecret } = await import("../src/secure/crypto.ts");
  const jwt = (await import("jsonwebtoken")).default;
  const roleId = new ObjectId(), staffId = new ObjectId(), sid = new ObjectId(), now = new Date(), until = new Date(Date.now() + 60_000);
  await roles().insertOne({ _id: roleId, name: "Contact desk", slug: "CONTACT_DESK", status: "ACTIVE", permissionIds: ["contact.read"], createdAt: now, version: 0 });
  await staff().insertOne({ _id: staffId, first_name: "Contact", last_name: "Desk", username: "contactdesk", email: "desk@example.com", mobile: "+919123456701",
    password: await hashPassword(password), status: "Active", roleId, encryptedTotp: packSecret(newTotp(), config.DATA_ENCRYPTION_KEY, staffId.toHexString()), createdAt: now });
  await sessions().insertOne({ _id: sid, staffId, credentialVersion: 0, createdAt: now, digest: raw(), expiresAt: until, idleUntil: until, freshUntil: until });
  const desk = jwt.sign({ sid: sid.toHexString() }, Buffer.from(config.ACCESS_TOKEN_KEY, "hex"), {
    subject: staffId.toHexString(), algorithm: "HS256", issuer: "ngt-staff", audience: "ngt-admin", expiresIn: 60 });
  const deskList = await list(desk);
  assert.ok(deskList.notifications.length > 0);
  assert.ok(deskList.notifications.every((item: { type: string }) => item.type === "ENQUIRY"));
  const csr = all.notifications.find((item: { type: string }) => item.type === "CSR");
  const deskHeaders = { Authorization: "Bearer " + desk, Origin: admin, "Content-Type": "application/json" };
  assert.equal((await fetch(base + "/notifications/admin/" + csr._id + "/read", { method: "PATCH", headers: deskHeaders, body: JSON.stringify({ read: true }) })).status, 404);

  // reading and dismissing only change it for the person who did it
  assert.equal((await authFetch("/notifications/admin/" + contact._id + "/read", "PATCH", { read: true })).status, 204);
  assert.equal((await list()).unreadCount, all.unreadCount - 1);
  assert.equal((await list(desk)).unreadCount, deskList.unreadCount);
  assert.equal((await authFetch("/notifications/admin/" + contact._id + "/read", "PATCH", { read: false })).status, 204);
  assert.equal((await authFetch("/notifications/admin/" + contact._id, "DELETE")).status, 204);
  assert.ok(!(await list()).notifications.some((item: { _id: string }) => item._id === contact._id));
  assert.ok((await list(desk)).notifications.some((item: { _id: string }) => item._id === contact._id));
  assert.equal(await database().collection("ngt_admin_notifications").countDocuments({ _id: new ObjectId(contact._id) }), 1);
  assert.equal((await authFetch("/notifications/admin/read-all", "PATCH", {})).status, 204);
  assert.equal((await list()).unreadCount, 0);
  assert.ok((await list(desk)).unreadCount > 0);
});

test("donation configuration without keys records a pending pledge and does not issue a receipt", async () => {
  const idempotency = randomBytes(32).toString("base64url");
  const donor = { missionSlug: "disaster-relief", activityId: "1-1", amount: 500,
    frequency: "one-time", name: "Anita Singh", email: "anita@example.com", confirmed: true, privacyConsent: true, requestKey: idempotency };
  const create = await post("/donations/orders", donor);
  assert.equal(create.status, 201);
  const saved = await create.json();
  assert.equal(saved.status, "PENDING");
  assert.equal(saved.onlineAvailable, false);
  assert.equal(saved.checkout, undefined);
  assert.equal((await post("/donations/orders", { ...donor, amount: 1000 })).status, 409);
  assert.equal((await fetch(base + "/donations/orders/" + saved.id + "/receipt", { headers: { "X-Donation-Token": saved.accessToken } })).status, 404);
  assert.equal((await fetch(base + "/donations/orders/" + saved.id + "/status", { headers: { "X-Donation-Token": randomBytes(32).toString("hex") } })).status, 404);
  assert.equal((await post("/payments/webhooks/razorpay", {})).status, 401);
});

test("donations above 2,000 rupees require the donor PAN and keep it encrypted", async () => {
  const large = { missionSlug: "disaster-relief", activityId: "1-1", amount: 2001, frequency: "one-time", name: "Ravi Kumar",
    email: "ravi@example.com", confirmed: true, privacyConsent: true, remark: "Custom amount for the relief kits we discussed with the local volunteer team." };
  const missing = await post("/donations/orders", { ...large, requestKey: randomBytes(32).toString("base64url") });
  assert.equal(missing.status, 400);
  assert.match((await missing.json()).message, /PAN is required/);
  assert.equal((await post("/donations/orders", { ...large, pan: "ABCD1234F", requestKey: randomBytes(32).toString("base64url") })).status, 400);
  assert.equal((await post("/donations/orders", { ...large, amount: 2000, pan: "ABCDE1234F", requestKey: randomBytes(32).toString("base64url") })).status, 400);
  const ok = await post("/donations/orders", { ...large, pan: "abcde1234f", requestKey: randomBytes(32).toString("base64url") });
  assert.equal(ok.status, 201);
  const stored = await database().collection("ngt_donations").findOne({ _id: new ObjectId((await ok.json()).id) });
  assert.equal(stored?.panMask, "ABCDE****F");
  assert.ok(stored?.protectedPan && !String(stored.protectedPan).includes("ABCDE1234F"));
  assert.equal(stored?.taxReceipt, false);
});

test("password IP throttling remains keyed to the socket despite forged forwarded IPs", async () => {
  const headers = { Origin: admin, "Content-Type": "application/json" };
  for (let index = 1; index <= 6; index++) {
    const res = await fetch(base + "/auth/login", { method: "POST", headers: { ...headers, "X-Forwarded-For": "198.51.100." + index },
      body: JSON.stringify({ identifier: "unknown@example.com", password: "incorrect input" }) });
    assert.equal(res.status, index <= 5 ? 401 : 429);
    if (index === 6) assert.ok(res.headers.get("retry-after"));
  }
});

test("upload decoder rejects oversized, incorrect-file and profile-PDF inputs", async () => {
  await assert.rejects(cleanUpload("profileImage", Buffer.alloc(2 * 1024 * 1024 + 1)), { status: 413 });
  await assert.rejects(cleanUpload("profileImage", Buffer.from("bad")), { status: 400 });
  await assert.rejects(cleanUpload("profileImage", Buffer.from("%PDF-1.0\n%%EOF")), { status: 400 });
});

test("ID-proof PDFs with scripts, attachments or encryption are refused; plain and scanned PDFs pass", async () => {
  const pdf = (body: string | Buffer) => Buffer.concat([Buffer.from("%PDF-1.7\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n"),
    Buffer.isBuffer(body) ? body : Buffer.from(body), Buffer.from("\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n")]);
  const stream = (dict: string, data: Buffer) => Buffer.concat([Buffer.from("3 0 obj\n<< " + dict + " /Length " + data.length + " >>\nstream\n"), data, Buffer.from("\nendstream\nendobj")]);
  // A scanned page: binary image bytes that happen to spell /JS must not trip the check.
  const scan = stream("/Type /XObject /Subtype /Image /Filter /DCTDecode", Buffer.concat([randomBytes(4096), Buffer.from("/JS "), randomBytes(4096)]));
  assert.equal((await cleanUpload("identityProof", pdf(scan))).contentType, "application/pdf");
  assert.equal((await cleanUpload("identityProof", pdf("4 0 obj\n<< /Type /Page /Annots [<< /S /URI /URI (https://namogange.org) >>] >>\nendobj"))).contentType, "application/pdf");
  for (const bad of [
    pdf("4 0 obj\n<< /S /JavaScript /JS (app.alert(1)) >>\nendobj"),
    pdf("4 0 obj\n<< /S /J#61vaScript /J#53 (app.alert(1)) >>\nendobj"),
    pdf("4 0 obj\n<< /S /Launch /F (cmd.exe) >>\nendobj"),
    pdf("4 0 obj\n<< /Names << /EmbeddedFiles 5 0 R >> >>\nendobj"),
    pdf(stream("/Type /ObjStm /N 1 /First 4 /Filter /FlateDecode", deflateSync("5 0 << /S /JavaScript /JS (app.alert(1)) >>"))),
  ]) await assert.rejects(cleanUpload("identityProof", bad), { status: 400 });
  await assert.rejects(cleanUpload("identityProof", Buffer.concat([pdf(""), Buffer.from("trailer\n<< /Encrypt 6 0 R >>\n%%EOF\n")])), { status: 400 });
});

test("PDFs with C2PA Content Credentials pass; every other embedded file, however it is linked, is refused", async () => {
  const object = (id: number, body: string) => id + " 0 obj\n" + body + "\nendobj\n";
  const stream = (id: number, dict: string, data: Buffer) =>
    Buffer.concat([Buffer.from(id + " 0 obj\n<< " + dict + " /Length " + data.length + " >>\nstream\n"), data, Buffer.from("\nendstream\nendobj\n")]);
  // A JUMBF superbox whose description box has the type "c2pa", then some CBOR-like bytes
  const jumbf = Buffer.concat([Buffer.from([0, 0, 1, 0]), Buffer.from("jumb"), Buffer.from([0, 0, 0, 0x1e]), Buffer.from("jumdc2pa"), randomBytes(512)]);
  const manifestType = "/Type /EmbeddedFile /Subtype /application#2Fc2pa";
  const credentials = object(6, "<< /Type /Filespec /F (Content Credentials) /AFRelationship /C2PA_Manifest /EF << /F 5 0 R >> >>");
  const document = (...parts: (string | Buffer)[]) => Buffer.concat([
    Buffer.from("%PDF-1.7\n" + object(1, "<< /Type /Catalog /Pages 2 0 R /AF [6 0 R] /Names << /EmbeddedFiles << /Names [(Content Credentials) 6 0 R] >> >> >>")),
    ...parts.map(part => (Buffer.isBuffer(part) ? part : Buffer.from(part))), Buffer.from("trailer\n<< /Root 1 0 R >>\n%%EOF\n"),
  ]);

  assert.equal((await cleanUpload("identityProof", document(stream(5, manifestType, jumbf), credentials))).contentType, "application/pdf");
  assert.equal((await cleanUpload("identityProof", document(stream(5, manifestType + " /Filter /FlateDecode", deflateSync(jumbf)), credentials))).contentType, "application/pdf");

  for (const bad of [
    // Typed as C2PA but the bytes are a program
    document(stream(5, manifestType, Buffer.concat([Buffer.from("MZ"), randomBytes(512)])), credentials),
    // Real C2PA bytes but not typed as C2PA
    document(stream(5, "/Type /EmbeddedFile /Subtype /application#2Foctet-stream", jumbf), credentials),
    // A second, ordinary attachment next to the credentials
    document(stream(5, manifestType, jumbf), stream(7, "/Type /EmbeddedFile", Buffer.from("payload")),
      object(6, "<< /Type /Filespec /F (Content Credentials) /EF << /F 5 0 R /UF 7 0 R >> >>")),
    // The /EF dictionary given by reference, so its target cannot be checked
    document(stream(5, manifestType, jumbf), object(8, "<< /F 5 0 R >>"), object(6, "<< /Type /Filespec /F (Content Credentials) /EF 8 0 R >>")),
    // The manifest's object number defined again later (an incremental update) as an ordinary file
    document(stream(5, manifestType, jumbf), credentials, stream(5, "/Type /EmbeddedFile", Buffer.from("payload"))),
    // Credentials plus a script
    document(stream(5, manifestType, jumbf), credentials, object(9, "<< /S /JavaScript /JS (app.alert(1)) >>")),
    // Another filter hides what the stream is
    document(stream(5, manifestType + " /Filter /ASCIIHexDecode", Buffer.from(jumbf.toString("hex"))), credentials),
  ]) await assert.rejects(cleanUpload("identityProof", bad), { status: 400 });

  // A file attachment annotation carries a file without any /EmbeddedFiles list: that is refused too
  const annotated = Buffer.concat([
    Buffer.from("%PDF-1.7\n" + object(1, "<< /Type /Catalog /Pages 2 0 R >>") + object(4, "<< /Type /Annot /Subtype /FileAttachment /FS << /Type /Filespec /F (a.exe) /EF << /F 5 0 R >> >> >>")),
    stream(5, "/Length1 7", Buffer.from("payload")), Buffer.from("trailer\n<< /Root 1 0 R >>\n%%EOF\n"),
  ]);
  await assert.rejects(cleanUpload("identityProof", annotated), { status: 400 });
});

test("PDF virus scan asks clamd, refuses flagged files and fails closed when the scanner is down", async () => {
  const clamd = (answer: string) => createServer(socket => { socket.on("data", (chunk: Buffer) => { if (chunk.subarray(-4).readUInt32BE(0) === 0) socket.end(answer); }); });
  const listen = (server: ReturnType<typeof createServer>) => new Promise<number>(done => server.listen(0, "localhost", () => done((server.address() as AddressInfo).port)));
  const clean = clamd("stream: OK\0"), infected = clamd("stream: Eicar-Signature FOUND\0");
  const [okPort, badPort] = await Promise.all([listen(clean), listen(infected)]);
  try {
    await virusScan({ CLAMAV_HOST: "localhost", CLAMAV_PORT: okPort }, Buffer.from("%PDF-1.7"));
    await assert.rejects(virusScan({ CLAMAV_HOST: "localhost", CLAMAV_PORT: badPort }, Buffer.from("%PDF-1.7")), { status: 400 });
    await assert.rejects(virusScan({ CLAMAV_HOST: "localhost", CLAMAV_PORT: 1 }, Buffer.from("%PDF-1.7")), { status: 503 });
    await virusScan({ CLAMAV_PORT: 3310 }, Buffer.from("%PDF-1.7"));
  } finally { clean.close(); infected.close(); }
});

test("production startup rejects missing, insecure or default environment values", () => {
  assert.throws(() => loadConfig({ NODE_ENV: "production" }), /Invalid environment/);
  assert.throws(() => loadConfig({ NODE_ENV: "production", PORT: "8000", HOST: "127.0.0.1", MONGO_URL: "mongodb://localhost/test",
    ADMIN_ORIGIN: admin, CORS_ORIGINS: admin, TRUST_PROXY: "0", COOKIE_NAME: "local", COOKIE_SECURE: "false",
    COOKIE_SAME_SITE: "strict", ACCESS_TOKEN_KEY: "0".repeat(64), DATA_ENCRYPTION_KEY: raw() }), /Invalid environment/);
});

test("production website and admin origins must be explicitly configured HTTPS origins", () => {
  const production = {
    NODE_ENV: "production", PORT: "8000", HOST: "127.0.0.1", MONGO_URL: "mongodb://localhost/test",
    ADMIN_ORIGIN: "https://admin.example.test", CORS_ORIGINS: "https://admin.example.test,https://website.example.test",
    WEBSITE_URL: "https://website.example.test/", COOKIE_NAME: "__Secure-ngt-test", COOKIE_SECURE: "true",
    COOKIE_SAME_SITE: "strict", ACCESS_TOKEN_KEY: raw(), DATA_ENCRYPTION_KEY: raw(),
    SMTP_HOST: "smtp.example.test", SMTP_PORT: "587", SMTP_USER: "test@example.test", SMTP_PASS: "test", SMTP_FROM: "test@example.test",
    PASSWORD_BREACH_URL: "https://passwords.example.test",
    TURNSTILE_SECRET: "1x0000000000000000000000000000000AA",
    TURNSTILE_VERIFY_URL: "https://challenges.cloudflare.com/turnstile/v0/siteverify",
    CLAMAV_HOST: "clamav.example.test",
    CLOUDINARY_NAME: "example", CLOUDINARY_API_KEY: "example", CLOUDINARY_API_SECRET: "example",
  };
  assert.equal(loadConfig(production).WEBSITE_URL, "https://website.example.test");
  for (const invalid of ["", "http://localhost:3002", "https://127.0.0.1", "https://website.example.test/path"]) {
    assert.throws(() => loadConfig({ ...production, WEBSITE_URL: invalid }), /WEBSITE_URL/);
  }
  assert.throws(() => loadConfig({ ...production, ADMIN_ORIGIN: "http://localhost:3003" }), /Invalid environment/);
});

test("Razorpay stub checks amount, stored order, replay, duplicate and concurrent signed events", async context => {
  const gatewayOrigin = "https://payments.example.invalid";
  const enabled = { ...config, RAZORPAY_API_ORIGIN: gatewayOrigin, RAZORPAY_KEY_ID: "fixture", RAZORPAY_KEY_SECRET: raw(), RAZORPAY_WEBHOOK_SECRET: raw() };
  const payments = new Map<string, { id: string; order_id: string; amount: number; invoice_id?: string; amount_refunded?: number }>();
  const realFetch = globalThis.fetch;
  let orders = 0, plansCreated = 0, subscriptions = 0, refundAttempts = 0;
  const fixtures = context.mock.method(globalThis, "fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.origin !== gatewayOrigin) return realFetch(input, init);
    if (url.pathname === "/v1/orders") {
      const body = JSON.parse(String(init?.body));
      return Promise.resolve(Response.json({ id: "order_" + ++orders, amount: body.amount, currency: "INR" }));
    }
    if (url.pathname === "/v1/plans") { plansCreated++; return Promise.resolve(Response.json({ id: "plan_audit" })); }
    if (url.pathname === "/v1/subscriptions") return Promise.resolve(Response.json({ id: ++subscriptions === 1 ? "sub_audit" : "sub_audit2" }));
    if (url.pathname.startsWith("/v1/invoices/")) {
      const pay = [...payments.values()].find(item => item.invoice_id === url.pathname.split("/").at(-1));
      return Promise.resolve(pay ? Response.json({ subscription_id: "sub_audit", payment_id: pay.id, amount_paid: pay.amount, currency: "INR" })
        : new Response("", { status: 404 }));
    }
    if (url.pathname.endsWith("/refund")) return Promise.resolve(++refundAttempts === 1 ? new Response("", { status: 502 }) : Response.json({ id: "rfnd_audit" }));
    const payment = payments.get(url.pathname.split("/").at(-1) ?? "");
    if (!payment) return Promise.resolve(new Response("", { status: 404 }));
    return Promise.resolve(Response.json({ ...payment, currency: "INR", status: "captured", created_at: Math.floor(Date.now() / 1000) }));
  });
  const oldBase = base;
  const running = await new Promise<import("node:http").Server>(resolve => {
    const service = createApp(enabled).listen(0, "127.0.0.1", () => resolve(service));
  });
  const address = running.address();
  assert.ok(address && typeof address !== "string");
  base = "http://127.0.0.1:" + address.port + "/api/v1";
  try {
    const newOrder = async (index: number) => {
      const result = await post("/donations/orders", { missionSlug: "disaster-relief", activityId: "1-1", amount: 500, frequency: "one-time",
        name: "Test Donor", email: "payment" + index + "@example.com", confirmed: true, privacyConsent: true, requestKey: randomBytes(32).toString("base64url") });
      assert.equal(result.status, 201);
      return result.json();
    };
    const [a, b] = await Promise.all([newOrder(1), newOrder(2)]);
    const paymentId = "pay_audit1";
    const payment = { id: paymentId, order_id: a.checkout.orderId, amount: 49999 };
    payments.set(paymentId, payment);
    const verify = (order: typeof a, digitalSignature: string) => fetch(base + "/donations/orders/" + order.id + "/verify", {
      method: "POST", headers: { "X-Donation-Token": order.accessToken, "Content-Type": "application/json" },
      body: JSON.stringify({ paymentId, signature: digitalSignature }),
    });
    const signature = hmac(enabled.RAZORPAY_KEY_SECRET, a.checkout.orderId + "|" + paymentId);
    assert.equal((await verify(a, "0".repeat(64))).status, 400);
    assert.equal((await verify(b, signature)).status, 400);
    const rejectedAmount = await verify(a, signature);
    assert.equal((await rejectedAmount.json()).status, "PENDING");
    const wrongAmount = JSON.stringify({ event: "payment.captured", payload: { payment: { entity: payment } } });
    const mismatch = await fetch(base + "/payments/webhooks/razorpay", { method: "POST", body: wrongAmount,
      headers: { "Content-Type": "application/json", "X-Razorpay-Event-Id": "event-mismatch",
        "X-Razorpay-Signature": hmac(enabled.RAZORPAY_WEBHOOK_SECRET, wrongAmount) } });
    assert.equal(mismatch.status, 204);
    assert.ok(await database().collection("ngt_payment_events").findOne({ digest: (await import("../src/secure/crypto.ts")).sha256(Buffer.from(wrongAmount).toString("base64")), processedAt: { $exists: true } }));
    assert.ok(await database().collection("ngt_audit_events").findOne({ action: "DONATION_WEBHOOK_MISMATCH" }));
    const summary = await authFetch("/donations/admin?limit=1");
    assert.ok((await summary.json()).stats.pendingCount >= 2);
    payment.amount = 50000;
    const event = JSON.stringify({ event: "payment.captured", payload: { payment: { entity: payment } } });
    const webhook = () => fetch(base + "/payments/webhooks/razorpay", {
      method: "POST", body: event, headers: { "Content-Type": "application/json", "X-Razorpay-Event-Id": "event-test-1",
        "X-Razorpay-Signature": hmac(enabled.RAZORPAY_WEBHOOK_SECRET, event) },
    });
    const [paid, hook] = await Promise.all([verify(a, signature), webhook()]);
    assert.equal(paid.status, 200);
    assert.equal(hook.status, 204);
    assert.equal((await paid.json()).status, "SUCCESS");
    assert.equal((await webhook()).status, 204);
    assert.equal(await database().collection("ngt_donation_payments").countDocuments({ donationId: new ObjectId(a.id) }), 1);
    assert.ok(await database().collection("ngt_payment_events").findOne({ event: "payment.captured" }));
    const receipt = await fetch(base + "/donations/orders/" + a.id + "/receipt", { headers: { "X-Donation-Token": a.accessToken } });
    assert.equal(receipt.status, 200);
    const receiptPage = await receipt.text();
    assert.match(receiptPage, /DONATION AMOUNT<\/div><div[^>]*>₹500</);
    assert.match(receiptPage, /data:image\/png;base64,/);
    assert.doesNotMatch(receiptPage, /cid:/);
    assert.equal((await verify(b, hmac(enabled.RAZORPAY_KEY_SECRET, b.checkout.orderId + "|" + paymentId))).status, 400);
    await database().collection<{ _id: string } & Record<string, unknown>>("ngt_donation_settings").replaceOne({ _id: "donations" }, {
      _id: "donations", minimum: 1, maximum: 1000000, version: 0, oneTime: true, monthly: true, taxReceipt: true, offline: false,
    }, { upsert: true });
    const setup = await post("/donations/orders", { missionSlug: "disaster-relief", activityId: "1-1", amount: 500, frequency: "monthly",
      name: "Test Monthly", email: "monthly@example.com", confirmed: true, privacyConsent: true, taxReceipt: true, pan: "ABCDE1234F", address: "Example postal address",
      requestKey: randomBytes(32).toString("base64url") });
    assert.equal(setup.status, 201);
    const monthly = await setup.json();
    assert.equal(monthly.checkout.subscriptionId, "sub_audit");
    const second = await post("/donations/orders", { missionSlug: "disaster-relief", activityId: "1-1", amount: 500, frequency: "monthly",
      name: "Recurring Donor", email: "recurring@example.com", confirmed: true, privacyConsent: true, requestKey: randomBytes(32).toString("base64url") });
    assert.equal((await second.json()).checkout.subscriptionId, "sub_audit2");
    assert.equal(plansCreated, 1);
    assert.equal(monthly.status, "PENDING");
    const masked = await authFetch("/donations/admin/" + monthly.id);
    assert.equal((await masked.json()).pan, "ABCDE****F");
    const firstMonthly = { id: "pay_month1", order_id: "order_m1", amount: 50000, invoice_id: "inv_audit1" };
    payments.set(firstMonthly.id, firstMonthly);
    const charge = await fetch(base + "/donations/orders/" + monthly.id + "/verify", {
      method: "POST", headers: { "X-Donation-Token": monthly.accessToken, "Content-Type": "application/json" },
      body: JSON.stringify({ paymentId: firstMonthly.id, signature: hmac(enabled.RAZORPAY_KEY_SECRET, firstMonthly.id + "|sub_audit") }),
    });
    assert.equal((await charge.json()).status, "SUCCESS");
    const nextMonthly = { id: "pay_month2", order_id: "order_m2", amount: 50000, invoice_id: "inv_audit2" };
    payments.set(nextMonthly.id, nextMonthly);
    const recurringEvent = JSON.stringify({ event: "subscription.charged", payload: {
      subscription: { entity: { id: "sub_audit" } }, payment: { entity: nextMonthly },
    } });
    const deliver = (data: string, id: string) => fetch(base + "/payments/webhooks/razorpay", {
      method: "POST", body: data, headers: { "Content-Type": "application/json", "X-Razorpay-Event-Id": id,
        "X-Razorpay-Signature": hmac(enabled.RAZORPAY_WEBHOOK_SECRET, data) },
    });
    assert.equal((await deliver(recurringEvent, "event-monthly")).status, 204);
    assert.equal(await database().collection("ngt_donation_payments").countDocuments({ donationId: new ObjectId(monthly.id) }), 2);
    assert.equal((await authFetch("/donations/admin/" + a.id + "/refund", "POST", { reason: "Test refund" })).status, 503);
    assert.ok(await database().collection("ngt_audit_events").findOne({ action: "DONATION_REFUND_FAILED" }));
    assert.equal((await authFetch("/donations/admin/" + a.id + "/refund", "POST", { reason: "Test refund" })).status, 202);
    payments.set(paymentId, { ...payment, amount_refunded: 50000 });
    const refund = JSON.stringify({ event: "refund.processed", payload: { refund: { entity: { payment_id: paymentId } } } });
    assert.equal((await deliver(refund, "event-refund")).status, 204);
    assert.equal((await fetch(base + "/donations/orders/" + a.id + "/receipt", { headers: { "X-Donation-Token": a.accessToken } })).status, 404);
  } finally {
    base = oldBase;
    fixtures.mock.restore();
    await new Promise<void>((resolve, reject) => running.close(error => error ? reject(error) : resolve()));
  }
});

test("new route code has no hard-delete calls", async () => {
  const { readdir, readFile } = await import("node:fs/promises");
  const files = await readdir(new URL("../src/secure/", import.meta.url), { recursive: true });
  for (const name of files.filter(file => file.endsWith(".ts")).map(file => file.replaceAll("\\", "/"))) {
    const content = await readFile(new URL("../src/secure/" + name, import.meta.url), "utf8");
    assert.doesNotMatch(content, /\.\s*(?:deleteOne|deleteMany|findByIdAndDelete|findOneAndDelete|remove|drop)\s*\(/, name);
  }
});

test("all persisted rate-limit thresholds return 429 with Retry-After", async () => {
  const { limit } = await import("../src/secure/rate.ts");
  const minute = 60_000, hour = 60 * minute, day = 24 * hour;
  const rules = [
    ["global", 300, 15 * minute], ["staff-login", 5, 15 * minute], ["staff-login-ip", 20, hour], ["staff-forgot", 3, hour],
    ["staff-refresh", 30, 15 * minute], ["public-otp-dest-short", 3, 15 * minute], ["public-otp-dest-day", 10, day],
    ["public-otp-ip", 10, hour], ["form-ip-hour:contact", 5, hour], ["form-ip-day:contact", 20, day],
    ["form-destination-day:contact", 3, day], ["donation-create-ip", 10, 15 * minute], ["donation-create-email", 5, 15 * minute],
    ["donation-verify-status", 30, 15 * minute], ["public-file-upload", 10, hour], ["admin-write", 120, minute], ["admin-export", 10, hour],
  ] as const;
  for (const [scope, maximum, window] of rules) {
    const identity = randomBytes(16).toString("hex");
    let retry = 0;
    const request = { res: { setHeader: (_name: string, value: number) => { retry = value; } } } as unknown as import("express").Request;
    const hits = await Promise.allSettled(Array.from({ length: maximum + 2 }, () => limit(request, scope, identity, maximum, window)));
    assert.equal(hits.filter(outcome => outcome.status === "fulfilled").length, maximum, scope);
    assert.equal(hits.filter(outcome => outcome.status === "rejected" && outcome.reason?.status === 429).length, 2, scope);
    assert.ok(retry > 0, scope);
  }
});

test("TOTP and public OTP challenges stop accepting attempts after five failures", async () => {
  const { challenges } = await import("../src/secure/store.ts");
  const { randomToken, sha256 } = await import("../src/secure/crypto.ts");
  const [account] = await staff().find({ superAdmin: true }).limit(1).toArray();
  const loginChallenge = randomToken();
  await challenges().insertOne({ _id: sha256(loginChallenge), staffId: account._id, purpose: "login", credentialVersion: 0,
    attempts: 0, expiresAt: new Date(Date.now() + 300_000) });
  const otpAddress = "bad-code@example.com", otpId = hmac(config.ACCESS_TOKEN_KEY, "otp:" + otpAddress);
  await database().collection<{ _id: string } & Record<string, unknown>>("ngt_public_otp")
    .insertOne({ _id: otpId, codeHash: hmac(config.ACCESS_TOKEN_KEY, otpId + ":000001"), destination: otpAddress,
      sentAt: new Date(), expiresAt: new Date(Date.now() + 300_000), attempts: 0 });
  for (let attempt = 1; attempt <= 6; attempt++) {
    const staffResult = await post("/auth/verify-2fa", { challenge: loginChallenge, code: "qwerty012345asdf" });
    const otpResult = await post("/otp/verify-otp", { email: otpAddress, otp: "000000" });
    assert.equal(staffResult.status, attempt < 6 ? 401 : 429);
    assert.equal(otpResult.status, attempt < 6 ? 400 : 429);
    if (attempt === 6) assert.ok(staffResult.headers.get("retry-after") && otpResult.headers.get("retry-after"));
  }
});

test("expired or forged access is denied and a valid low-role session cannot grant privileges", async () => {
  const { roles, sessions } = await import("../src/secure/store.ts");
  const { newTotp, packSecret } = await import("../src/secure/crypto.ts");
  const jwt = (await import("jsonwebtoken")).default;
  const roleId = new ObjectId(), staffId = new ObjectId(), sid = new ObjectId();
  const now = new Date(), until = new Date(Date.now() + 60_000);
  await roles().insertOne({ _id: roleId, name: "Restricted editor", slug: "RESTRICTED", status: "ACTIVE", permissionIds: ["role.manage"], createdAt: now, version: 0 });
  await staff().insertOne({ _id: staffId, first_name: "Access", last_name: "Test", username: "limited", email: "limited@example.com", mobile: "+919123456700",
    password: await hashPassword(password), status: "Active", roleId, encryptedTotp: packSecret(newTotp(), config.DATA_ENCRYPTION_KEY, staffId.toHexString()), createdAt: now });
  await sessions().insertOne({ _id: sid, staffId, credentialVersion: 0, createdAt: now, digest: raw(), expiresAt: until, idleUntil: until, freshUntil: until });
  const access = (key: string, expiry: number) => jwt.sign({ sid: sid.toHexString() }, Buffer.from(key, "hex"), {
    subject: staffId.toHexString(), algorithm: "HS256", issuer: "ngt-staff", audience: "ngt-admin", expiresIn: expiry,
  });
  const me = (token: string) => fetch(base + "/auth/me", { headers: { Authorization: "Bearer " + token } });
  assert.equal((await me(access(raw(), 60))).status, 401);
  assert.equal((await me(access(config.ACCESS_TOKEN_KEY, -1))).status, 401);
  const token = access(config.ACCESS_TOKEN_KEY, 60);
  assert.equal((await me(token)).status, 200);
  const headers = { Authorization: "Bearer " + token, "Content-Type": "application/json", Origin: admin };
  assert.equal((await fetch(base + "/users/admin/staff", { headers })).status, 403);
  assert.equal((await fetch(base + "/roles/admin", { method: "POST", headers,
    body: JSON.stringify({ name: "Escalate", slug: "escalate", permissionIds: ["donation.manage"] }) })).status, 403);
  assert.equal((await fetch(base + "/roles/admin/" + roleId, { method: "PUT", headers,
    body: JSON.stringify({ name: "Mutate", version: 0, permissionIds: [] }) })).status, 403);
  await staff().updateOne({ _id: staffId }, { $set: { status: "Inactive" } });
  assert.equal((await me(token)).status, 401);
});

test("field conditions reject invalid IDs, emails, names, PIN codes, PAN, phones and pagination", async () => {
  const v = await import("../src/secure/validation.ts");
  assert.equal(v.name.parse("  Ame\u0301lie Nair  "), "Am\u00e9lie Nair");
  assert.equal(v.name.safeParse("Riya73").success, false);
  assert.equal(v.email.parse("  USER@example.com  "), "user@example.com");
  assert.equal(v.email.safeParse("a@example.com\r\nbcc:x").success, false);
  assert.equal(v.mobile.parse("9123456789"), "+919123456789");
  assert.equal(v.mobile.safeParse("5123456789").success, false);
  assert.equal(v.pincode.safeParse("1234").success, false);
  assert.equal(v.pan.parse("ABCDE1234F"), "ABCDE1234F");
  assert.equal(v.pan.safeParse("ABCDE12345").success, false);
  assert.equal(v.text(1, 3).parse("A\u0000B"), "AB");
  assert.equal(v.objectId.safeParse("not-an-object-id").success, false);
  assert.equal(v.pagination.limit.safeParse(101).success, false);
  assert.equal(v.pagination.page.safeParse(10001).success, false);
  assert.equal((await post("/auth/login", { identifier: "x".repeat(105 * 1024), password })).status, 413);
});

test("trusted proxy walks the observed chain and direct forwarding headers do not change IP", async () => {
  const express = (await import("express")).default;
  const { trustedProxies } = await import("../src/secure/env.ts");
  const app = express();
  app.set("trust proxy", trustedProxies(["127.0.0.1", "10.58.0.0/24"]));
  app.get("/", (req, res) => res.json({ ip: req.ip }));
  const server = await new Promise<import("node:http").Server>(resolve => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const chain = await fetch("http://127.0.0.1:" + address.port, { headers: { "X-Forwarded-For": "192.0.2.10, 198.51.100.23, 10.58.0.2" } });
    assert.equal((await chain.json()).ip, "198.51.100.23");
    assert.equal(trustedProxies(["10.58.0.0/24"])("203.0.113.99"), false);
    assert.equal(trustedProxies(["10.58.0.0/24"])("::ffff:10.58.0.2"), true);
  } finally { await new Promise<void>(resolve => { server.close(() => resolve()); }); }
});

test("Turnstile accepts test response outside production and binds production hostname and action", async () => {
  const { turnstileAccepted } = await import("../src/secure/forms.ts");
  const fixture = { success: true, hostname: "example.com", action: "" };
  assert.equal(turnstileAccepted("development", fixture, "contact", "localhost"), true);
  assert.equal(turnstileAccepted("production", fixture, "contact", "namogange.org"), false);
  for (const hostname of ["namogange.org", "www.namogange.org"]) {
    assert.equal(turnstileAccepted("production", { success: true, hostname, action: "contact" }, "contact", hostname), true);
  }
  assert.equal(turnstileAccepted("development", { success: false }, "contact", "localhost"), false);
});

test("public OTP exposes the code only in development and production Opus uses restricted HTTPS GET", async context => {
  const { deliverPublicOtp } = await import("../src/secure/forms.ts");
  const info = context.mock.method(log, "info", () => {});
  const gateway = context.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
    assert.equal(url.protocol, "https:");
    assert.equal(url.searchParams.get("mobile"), "919123456780");
    assert.equal(url.searchParams.get("apikey"), "test-fixture");
    assert.match(url.searchParams.get("msg") ?? "", /^\*132456\* is your verification code for Namo Gange Trust\./);
    assert.equal(init.redirect, "error");
    assert.equal(init.method, "GET");
    return Response.json({ status: "success" });
  });
  const fixture = { ...config, PUBLIC_OTP_WHATSAPP_URL: "https://opus.example.invalid/send", OPUS_API_KEY: "test-fixture" };
  await deliverPublicOtp({ ...fixture, NODE_ENV: "development" }, "email", "otp@example.test", "132456");
  await deliverPublicOtp({ ...fixture, NODE_ENV: "development" }, "mobile", "+919123456780", "132456");
  assert.equal(info.mock.callCount(), 2);
  assert.deepEqual(info.mock.calls.map(call => call.arguments[0]), [
    { event: "dev_otp", channel: "email", developmentCode: "132456" },
    { event: "dev_otp", channel: "mobile", developmentCode: "132456" },
  ]);
  assert.ok(info.mock.calls.every(call => !/otp@example\.test|919123456780/.test(JSON.stringify(call.arguments[0]))));
  await deliverPublicOtp({ ...fixture, NODE_ENV: "test" }, "email", "otp@example.test", "132456");
  assert.equal(info.mock.callCount(), 2);
  assert.equal(gateway.mock.callCount(), 0);
  await deliverPublicOtp({ ...fixture, NODE_ENV: "production" }, "mobile", "+919123456780", "132456");
  assert.equal(gateway.mock.callCount(), 1);
  assert.ok(info.mock.calls.slice(2).every(call => !/132456|developmentCode/.test(JSON.stringify(call.arguments[0]))));
  // The API key travels in the URL, so no log line may contain it.
  assert.ok(info.mock.calls.every(call => !JSON.stringify(call.arguments[0]).includes("test-fixture")));
  await assert.rejects(deliverPublicOtp({ ...fixture, NODE_ENV: "production", OPUS_API_KEY: undefined }, "mobile", "+919123456780", "132456"), { status: 503 });
  // Opus can answer HTTP 200 with a failure in the body: that is not a delivered code.
  context.mock.method(log, "warn", () => {});
  gateway.mock.mockImplementation(async () => Response.json({ status: "failed", message: "bad number" }));
  await assert.rejects(deliverPublicOtp({ ...fixture, NODE_ENV: "production" }, "mobile", "+919123456780", "132456"), { status: 503 });
});

test("WhatsApp messages: plain text without emoji, fixed visitor text, team alerts to every team number", async context => {
  const { formTeamWhatsApp, formVisitorWhatsApp, donationVisitorWhatsApp, donationTeamWhatsApp } = await import("../src/secure/whatsappMessages.ts");
  const { alertTeam } = await import("../src/secure/whatsapp.ts");
  const at = new Date("2026-12-10T09:30:00Z");
  const base = { reference: "NGT-SUP-2026-ABCD1234", name: "Kiran Nair", email: "kiran_nair@example.test", mobile: "+919123456788", createdAt: at };
  const support = { ...base, kind: "support" as const, data: { prefferedContribution: "Time", city: "Delhi", state: "Delhi", message: "I can *help* on weekends." } };
  const contact = { ...base, kind: "contact" as const, reference: "NGT-ENQ-2026-ABCD1234", data: { enquiryType: "General Enquiry", message: "x".repeat(900) } };
  const visitor = formVisitorWhatsApp(support, "+91 96549 00525") ?? "";
  assert.match(visitor, /^\*Namo Gange Namaskar, Kiran Nair ji\*/);
  assert.match(visitor, /• Reference: NGT-SUP-2026-ABCD1234/);
  assert.match(visitor, /\*\+91 96549 00525\*/);
  assert.doesNotMatch(visitor, /weekends/, "visitor copy never echoes free text");
  assert.match(formVisitorWhatsApp(contact) ?? "", /We have \*received your message\*/);
  assert.doesNotMatch(formVisitorWhatsApp(contact) ?? "", /xxxx/, "the visitor message never repeats what was typed");
  assert.equal(formVisitorWhatsApp({ ...contact, kind: "csr" }), null, "CSR has no mobile field, so no visitor message");
  for (const kind of ["volunteer", "member"] as const) assert.match(formVisitorWhatsApp({ ...contact, kind }) ?? "", /^\*Namo Gange Namaskar, Kiran Nair ji\*/);
  const alert = formTeamWhatsApp(contact, "https://admin.namogange.org/");
  assert.match(alert, /^\*NEW CONTACT ENQUIRY\*/);
  assert.match(alert, /• \*Mobile:\* \+91 91234 56788/);
  assert.match(alert, /• \*Email:\* kiran_nair@example\.test/, "underscores inside a word are kept");
  assert.match(alert, /Open in admin panel: https:\/\/admin\.namogange\.org\/forms\/contact/);
  assert.ok(alert.length < 1200, "long messages are shortened");
  assert.match(formTeamWhatsApp(support, "https://admin.namogange.org"), /I can help on weekends\./, "WhatsApp markers in user text are removed");
  const donation = { donorName: "Anita Singh", email: "anita@example.test", phone: "+919123456785", amountPaise: 250000, receipt: "NGT-DON-2026-RRGF67G1", paidAt: at,
    missionTitle: "Disaster Relief", activityTitle: "Emergency dry rations", frequency: "one-time" as const, method: "Online (Razorpay)", paymentId: "pay_x", donationId: "x" };
  assert.match(donationVisitorWhatsApp(donation), /generous donation of \*₹2,500\*/);
  assert.match(donationTeamWhatsApp(donation, "https://admin.namogange.org"), /• \*Payment ID:\* pay_x/);
  for (const text of [visitor, alert, donationVisitorWhatsApp(donation), donationTeamWhatsApp(donation, "https://admin.namogange.org")]) {
    assert.doesNotMatch(text, /\p{Extended_Pictographic}/u, "no emoji");
  }
  context.mock.method(log, "info", () => {});
  const sent: string[] = [];
  context.mock.method(globalThis, "fetch", async (url: URL) => { sent.push(url.searchParams.get("mobile") ?? ""); return Response.json({ status: "success" }); });
  const team = { ...config, OPUS_API_KEY: "test-fixture", ADMIN_WHATSAPP_NUMBERS: ["9876543210", "+919123456780"] };
  alertTeam(team, "CONTACT_TEAM_EMAIL", alert, "test");
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(sent.splice(0).sort(), ["919123456780", "919876543210"]);
  alertTeam({ ...team, CONTACT_TEAM_WHATSAPP: "+919000000001", CSR_TEAM_WHATSAPP: "+919000000002" }, "CONTACT_TEAM_EMAIL", alert, "test");
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(sent, ["919000000001"], "a form's own number replaces the default numbers");
});

test("legacy accounts require an enrollment code and temporary passwords cannot produce a challenge", async () => {
  const { randomToken, sha256 } = await import("../src/secure/crypto.ts");
  const id = new ObjectId();
  await staff().insertOne({ _id: id, first_name: "Legacy", last_name: "Test", username: "legacy-enrollment",
    email: "legacy-enrollment@example.test", mobile: "+919123456781", password: await hashPassword(password),
    status: "Active", createdAt: new Date() });
  const credentials = { identifier: "legacy-enrollment", password };
  assert.equal((await post("/auth/login", credentials)).status, 403);
  const enrollmentToken = randomToken();
  await staff().updateOne({ _id: id }, { $set: { enrollmentDigest: sha256(enrollmentToken), enrollmentExpiresAt: new Date(Date.now() + 60_000), mustChangePassword: true } });
  assert.equal((await post("/auth/login", { ...credentials, enrollmentToken })).status, 403);
  await staff().updateOne({ _id: id }, { $set: { mustChangePassword: false } });
  assert.equal((await post("/auth/login", { ...credentials, enrollmentToken })).status, 200);
  assert.equal((await post("/auth/login", { ...credentials, enrollmentToken })).status, 403);
});

test("site settings close forms, switch step-up per action and always need a fresh code to save", async () => {
  const { roles, sessions } = await import("../src/secure/store.ts");
  const jwt = (await import("jsonwebtoken")).default;
  const staffId = new ObjectId(), sid = new ObjectId(), roleId = new ObjectId(), now = new Date(), until = new Date(Date.now() + 10 * 60_000);
  await roles().insertOne({ _id: roleId, name: "Settings owner", slug: "SETTINGS_OWNER", status: "ACTIVE", createdAt: now, version: 0,
    permissionIds: ["settings.read", "settings.manage", "contact.read", "contact.export", "contact.restore"] });
  const { newTotp, packSecret } = await import("../src/secure/crypto.ts");
  await staff().insertOne({ _id: staffId, first_name: "Settings", last_name: "Owner", username: "settings-owner", email: "settings@example.com",
    mobile: "+919123456701", password: await hashPassword(password), status: "Active", roleId,
    encryptedTotp: packSecret(newTotp(), config.DATA_ENCRYPTION_KEY, staffId.toHexString()), createdAt: now });
  await sessions().insertOne({ _id: sid, staffId, credentialVersion: 0, createdAt: now, digest: raw(), expiresAt: until, idleUntil: until });
  const token = jwt.sign({ sid: sid.toHexString() }, Buffer.from(config.ACCESS_TOKEN_KEY, "hex"), {
    subject: staffId.toHexString(), algorithm: "HS256", issuer: "ngt-staff", audience: "ngt-admin", expiresIn: 600 });
  const call = (path: string, method = "GET", body?: unknown) => fetch(base + path, { method,
    headers: { Authorization: "Bearer " + token, Origin: admin, ...(body !== undefined && { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const fresh = (on: boolean) => sessions().updateOne({ _id: sid }, on ? { $set: { freshUntil: until } } : { $unset: { freshUntil: "" } });

  // Defaults: every form open, every notification and every step-up switch on; the public view hides internal switches.
  const publicView = await (await fetch(base + "/settings/public", { headers: { Origin: admin } })).json();
  assert.deepEqual(Object.keys(publicView).sort(), ["forms", "general"]);
  assert.equal(publicView.forms.contact, true);
  const current = await (await call("/settings/admin")).json();
  assert.equal(current.security.exportData, true);
  assert.equal((await call("/forms/admin/contact/export")).status, 403);

  // Saving always needs a fresh code, even with every step-up switch off.
  const closed = { ...current, forms: { ...current.forms, contact: false }, security: { ...current.security, exportData: false } };
  const denied = await call("/settings/admin", "PUT", closed);
  assert.equal(denied.status, 403);
  assert.equal((await denied.json()).message, "Fresh authenticator code required");
  await fresh(true);
  assert.equal((await call("/settings/admin", "PUT", { ...closed, general: { ...closed.general, supportEmail: "not-an-email" } })).status, 400);
  const saved = await call("/settings/admin", "PUT", closed);
  assert.equal(saved.status, 200);
  const updated = await saved.json();
  assert.equal(updated.version, current.version + 1);
  assert.equal(updated.forms.turnstile, true);
  assert.equal((await call("/settings/admin", "PUT", closed)).status, 409);

  // Export now works without a fresh code; restoring an archived form still needs one.
  await fresh(false);
  assert.equal((await call("/forms/admin/contact/export")).status, 200);
  assert.equal((await call("/forms/admin/contact/" + new ObjectId() + "/restore", "POST", { reason: "Check", version: 0 })).status, 403);

  // A closed form issues no ticket and accepts no submission.
  const ticket = await fetch(base + "/forms/contact/ticket", { headers: { Origin: admin } });
  assert.equal(ticket.status, 403);
  assert.match((await ticket.json()).message, /not accepting submissions/);
  assert.equal((await post("/contact-enquiry", { guard: { formTicket: "1.x.y", website: "" },
    fields: { name: "Aditi Sharma", email: "closed@example.com", enquiryType: "General Enquiry", message: "Closed form" } })).status, 403);
  assert.equal((await fetch(base + "/forms/volunteer/ticket", { headers: { Origin: admin } })).status, 200);
  assert.equal((await (await fetch(base + "/forms/volunteer/ticket", { headers: { Origin: admin } })).json()).turnstileRequired, true);

  // Turnstile has its own switch. Turning it off still issues signed form tickets.
  await fresh(true);
  const turnstileOff = await call("/settings/admin", "PUT", { ...updated, forms: { ...updated.forms, turnstile: false } });
  assert.equal(turnstileOff.status, 200);
  const turnstileOffSettings = await turnstileOff.json();
  const unprotectedTicket = await (await fetch(base + "/forms/volunteer/ticket", { headers: { Origin: admin } })).json();
  assert.equal(unprotectedTicket.turnstileRequired, false);

  // Restore the defaults for the remaining tests.
  await fresh(true);
  assert.equal((await call("/settings/admin", "PUT", { ...turnstileOffSettings, forms: current.forms, security: current.security })).status, 200);
  assert.equal((await fetch(base + "/forms/contact/ticket", { headers: { Origin: admin } })).status, 200);
});

test("authenticated staff continues after the anonymous IP budget is exhausted", async () => {
  const { counters } = await import("../src/secure/store.ts");
  const { sha256 } = await import("../src/secure/crypto.ts");
  const now = Date.now();
  await counters().updateOne({ _id: sha256("global:127.0.0.1") }, {
    $set: { hits: Array.from({ length: 300 }, () => now), lastAccepted: true, expiresAt: new Date(now + 900000) },
  }, { upsert: true });
  const anonymous = await fetch(base + "/donations/config", { headers: { "X-Forwarded-For": "198.51.100.50" } });
  assert.equal(anonymous.status, 429);
  assert.equal((await authFetch("/auth/me")).status, 200);
});

test("new staff: setup code is not a password, activation sets the password that then signs in", async () => {
  const { randomToken, sha256 } = await import("../src/secure/crypto.ts");
  const { challenges, counters } = await import("../src/secure/store.ts");
  await counters().deleteMany({}); // earlier tests share this IP's login allowance
  const id = new ObjectId();
  await staff().insertOne({ _id: id, first_name: "New", last_name: "Member", username: "NEW-001", employeeId: "NEW-001", email: "new-member@example.test",
    mobile: "+919123456702", password: await hashPassword(randomToken()), status: "Active", selfEnrollment: true, mustChangePassword: true, createdAt: new Date() });
  const code = randomToken();
  await challenges().insertOne({ _id: sha256(code), staffId: id, credentialVersion: 0, attempts: 0, purpose: "invite", expiresAt: new Date(Date.now() + 60_000) });

  // Pasting the setup code into the password box points to account setup instead of "Invalid credentials".
  const pasted = await post("/auth/login", { identifier: "new-member@example.test", password: code });
  assert.equal(pasted.status, 409);
  const chosen = "river lantern morning quiet 42";
  assert.equal((await post("/auth/activate", { code, newPassword: chosen })).status, 204);
  assert.equal((await post("/auth/activate", { code, newPassword: chosen })).status, 401, "a setup code works once");
  // The password chosen on the setup page is the one that signs in, by email or staff ID.
  assert.equal((await post("/auth/login", { identifier: "new-member@example.test", password: chosen })).status, 200);
  assert.equal((await post("/auth/login", { identifier: "NEW-001", password: chosen })).status, 200);
  assert.equal((await post("/auth/login", { identifier: "new-member@example.test", password: chosen + "x" })).status, 401);
  // The activate page cannot be used to reset an account that is already set up.
  const later = randomToken();
  await challenges().insertOne({ _id: sha256(later), staffId: id, credentialVersion: 1, attempts: 0, purpose: "reset", expiresAt: new Date(Date.now() + 60_000) });
  assert.equal((await post("/auth/activate", { code: later, newPassword: "another lantern evening 77" })).status, 409);
});

test("archiving staff asks for a fresh authenticator code, keeps the record and can be restored", async () => {
  const { roles, sessions, audits } = await import("../src/secure/store.ts");
  const { newTotp, packSecret } = await import("../src/secure/crypto.ts");
  const jwt = (await import("jsonwebtoken")).default;
  const actorId = new ObjectId(), targetId = new ObjectId(), sid = new ObjectId(), roleId = new ObjectId(), now = new Date(), until = new Date(Date.now() + 10 * 60_000);
  await roles().insertOne({ _id: roleId, name: "Staff keeper", slug: "STAFF_KEEPER", status: "ACTIVE", createdAt: now, version: 0,
    permissionIds: ["staff.read", "staff.archive", "staff.restore"] });
  await staff().insertMany([
    { _id: actorId, first_name: "Staff", last_name: "Keeper", username: "staff-keeper", email: "keeper@example.com", mobile: "+919123456703",
      password: await hashPassword(password), status: "Active", roleId, encryptedTotp: packSecret(newTotp(), config.DATA_ENCRYPTION_KEY, actorId.toHexString()), createdAt: now },
    { _id: targetId, first_name: "Leaving", last_name: "Member", username: "leaving-member", email: "leaving@example.com", mobile: "+919123456704",
      password: await hashPassword(password), status: "Active", createdAt: now, version: 0, deletedAt: null },
  ]);
  await sessions().insertOne({ _id: sid, staffId: actorId, credentialVersion: 0, createdAt: now, digest: raw(), expiresAt: until, idleUntil: until });
  const token = jwt.sign({ sid: sid.toHexString() }, Buffer.from(config.ACCESS_TOKEN_KEY, "hex"), {
    subject: actorId.toHexString(), algorithm: "HS256", issuer: "ngt-staff", audience: "ngt-admin", expiresIn: 600 });
  const call = (path: string, method: string, body?: unknown) => fetch(base + path, { method,
    headers: { Authorization: "Bearer " + token, Origin: admin, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const fresh = (on: boolean) => sessions().updateOne({ _id: sid }, on ? { $set: { freshUntil: until } } : { $unset: { freshUntil: "" } });

  const blocked = await call("/users/admin/staff/" + targetId.toHexString(), "DELETE", { version: 0 });
  assert.equal(blocked.status, 403);
  assert.equal((await blocked.json()).message, "Fresh authenticator code required");
  assert.equal((await staff().findOne({ _id: targetId }))?.deletedAt, null, "nothing changes without the code");

  await fresh(true);
  assert.equal((await call("/users/admin/staff/" + targetId.toHexString(), "DELETE", { version: 0 })).status, 200);
  const archived = await staff().findOne({ _id: targetId });
  assert.ok(archived, "the record is never removed");
  assert.ok(archived.deletedAt instanceof Date);
  assert.ok(archived.deletedBy?.equals(actorId));
  assert.ok(await audits().findOne({ action: "STAFF_ARCHIVED", entityId: targetId.toHexString() }));
  const listed = await (await call("/users/admin/staff?archived=true", "GET")).json();
  assert.ok(listed.some((member: { _id: string }) => member._id === targetId.toHexString()));
  assert.equal((await post("/auth/login", { identifier: "leaving@example.com", password })).status, 401, "an archived account cannot sign in");

  await fresh(false);
  assert.equal((await call("/users/admin/staff/" + targetId.toHexString() + "/restore", "POST", { version: archived.version })).status, 403);
  await fresh(true);
  const restored = await call("/users/admin/staff/" + targetId.toHexString() + "/restore", "POST", { version: archived.version });
  assert.equal(restored.status, 200);
  const back = await staff().findOne({ _id: targetId });
  assert.equal(back?.status, "Inactive", "a restored account must be activated again before it can sign in");
  assert.equal((await staff().findOne({ _id: targetId }))?.deletedAt, null);
});
