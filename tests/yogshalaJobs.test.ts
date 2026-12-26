import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import jwt from "jsonwebtoken";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
// @ts-expect-error The Express entry point is JavaScript.
import { createApp } from "../server.js";
import { newTotp, packSecret, randomToken } from "../src/secure/crypto.ts";
import { hmac } from "../src/secure/donations.ts";
import { loadConfig } from "../src/secure/env.ts";
import { formIndexes } from "../src/secure/forms.ts";
import { fill } from "../src/secure/messageTemplates/render.ts";
import { audits, counters, database, roles, secureIndexes, sessions, staff } from "../src/secure/store.ts";
import copy from "../src/secure/yogshalaJobsMessageCopy.json" with { type: "json" };
import {
  yjConsent, yjConsentVersion, yjDefinitions, yjFileField, yjFileForms, yjForms, yjReferencePattern, yjTopic, type YjForm,
} from "../src/secure/yogshalaJobsIntake.ts";
import { yjVariables, type YjStage } from "../src/secure/yogshalaJobsNotifications.ts";

const publicOrigin = "http://localhost:3002";
const adminOrigin = "http://localhost:3003";
const config = loadConfig({
  WEBSITE_URL: "https://site.example.test",
  NODE_ENV: "test", HOST: "127.0.0.1", PORT: "8000", MONGO_URL: "mongodb://localhost/unused",
  ADMIN_ORIGIN: adminOrigin, CORS_ORIGINS: publicOrigin + "," + adminOrigin, COOKIE_NAME: "ngt-yj-test",
  COOKIE_SECURE: "false", COOKIE_SAME_SITE: "strict", ACCESS_TOKEN_KEY: randomBytes(32).toString("hex"),
  DATA_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
});
let memory: MongoMemoryServer;
let server: { close(): void; address(): { port: number } };
let api: string;
let deskToken = "", readerToken = "", noAccessToken = "";

async function signIn(username: string, permissionIds: string[]) {
  const staffId = new ObjectId(), roleId = new ObjectId(), sid = new ObjectId(), now = new Date(), expiresAt = new Date(now.getTime() + 600_000);
  await roles().insertOne({ _id: roleId, name: "Role " + username, slug: "ROLE_" + roleId.toHexString(), status: "ACTIVE", createdAt: now, version: 0, permissionIds } as never);
  await staff().insertOne({
    roleId, _id: staffId, first_name: "Jobs", last_name: "Desk", username, email: username + "@example.test",
    mobile: "+919123456703", password: "unused", status: "Active", superAdmin: false,
    encryptedTotp: packSecret(newTotp(), config.DATA_ENCRYPTION_KEY, staffId.toHexString()), createdAt: now,
  } as never);
  await sessions().insertOne({ _id: sid, staffId, credentialVersion: 0, createdAt: now, digest: randomToken(), expiresAt, idleUntil: expiresAt, freshUntil: expiresAt } as never);
  return jwt.sign({ sid: sid.toHexString() }, Buffer.from(config.ACCESS_TOKEN_KEY, "hex"), {
    subject: staffId.toHexString(), algorithm: "HS256", issuer: "ngt-staff", audience: "ngt-admin", expiresIn: 600,
  });
}

before(async () => {
  memory = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  await mongoose.connect(memory.getUri("ngt_yj_test"));
  await Promise.all([secureIndexes(), formIndexes()]);
  deskToken = await signIn("yj-desk", ["contact.read", "contact.update"]);
  readerToken = await signIn("yj-reader", ["contact.read"]);
  noAccessToken = await signIn("yj-none", []);
  server = await new Promise(resolve => {
    const running = createApp(config).listen(0, "127.0.0.1", () => resolve(running));
  });
  api = "http://127.0.0.1:" + server.address().port + "/api/v1";
});

after(async () => {
  server?.close();
  await mongoose.disconnect();
  await memory?.stop();
});

function admin(path: string, method = "GET", body?: unknown, token: string | undefined = deskToken) {
  return fetch(api + path, {
    method, headers: { ...(token && { Authorization: "Bearer " + token }), Origin: adminOrigin, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

type Upload = { field: string; name: string; content: Buffer };
type Options = { key?: string; file?: Upload; origin?: string; consent?: boolean; whatsappOptIn?: boolean; keepLimits?: boolean };
async function submit(form: YjForm, values: Record<string, unknown>, options: Options = {}) {
  if (!options.keepLimits) await counters().deleteMany({});
  const timestamp = Date.now() - 3100, nonce = randomToken();
  const ticket = timestamp + "." + nonce + "." + hmac(config.ACCESS_TOKEN_KEY, "form:contact:" + publicOrigin + ":" + timestamp + ":" + nonce);
  const body = new FormData();
  body.set("fields", JSON.stringify({
    form, idempotencyKey: options.key ?? randomUUID(), values, consent: options.consent ?? true, whatsappOptIn: options.whatsappOptIn ?? false,
  }));
  if (options.file) body.set(options.file.field, new Blob([new Uint8Array(options.file.content)]), options.file.name);
  return fetch(api + "/yogshala-jobs/submissions", {
    method: "POST", headers: { Origin: options.origin ?? publicOrigin, "X-Form-Ticket": ticket, "X-Form-Honeypot": "" }, body,
  });
}

const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const shift = (days: number) => new Date(Date.parse(today + "T00:00:00Z") + days * 86_400_000).toISOString().slice(0, 10);
const people = new Set(["full_name", "contact_person"]);
/** One synthetic value for every field of a form (optional ones too), so each rule is exercised */
function sample(form: YjForm): Record<string, string> {
  return Object.fromEntries(yjDefinitions[form].fields.filter(field => field.type !== "file").map(field => {
    switch (field.type) {
      case "select": return [field.key, field.options![0]];
      case "email": return [field.key, "visitor@example.test"];
      case "tel": return [field.key, "+91 98765-43210"];
      case "url": return [field.key, "https://example.org"];
      case "number": return [field.key, "3"];
      case "date": return [field.key, today];
      case "textarea": return [field.key, "A synthetic note for testing.\n\nSecond paragraph."];
      default: return [field.key, people.has(field.key) ? "Asha Verma" : field.key === "organisation_employer_id" ? "Example Wellness Centre" : "Example value"];
    }
  }));
}
const pdf = Buffer.from("%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n");
const references: Partial<Record<YjForm, string>> = {};
const intake = () => database().collection("ngt_public_intake");

test("the eight schemas follow the handoff: 73 fields, the CV only on two forms, consent outside the fields", () => {
  assert.deepEqual(yjForms.map(form => yjDefinitions[form].code), ["CAN", "EMP", "JOB", "INT", "INTL", "PAR", "RPT", "ENQ"]);
  assert.equal(yjForms.reduce((sum, form) => sum + yjDefinitions[form].fields.length, 0), 73);
  for (const form of yjForms) {
    const files = yjDefinitions[form].fields.filter(field => field.type === "file").map(field => field.key);
    assert.deepEqual(files, yjFileForms.has(form) ? [yjFileField] : [], form);
    assert.ok(!yjDefinitions[form].fields.some(field => field.key === "consent"), form);
  }
});

test("server rules name the invalid fields; origin, consent and the CV are enforced", async () => {
  const cases: Array<[YjForm, Record<string, unknown>, string]> = [
    ["candidate", { ...sample("candidate"), mobile_number: "98765432101" }, "mobile_number"],
    ["candidate", { ...sample("candidate"), mobile_number: "98765abcde" }, "mobile_number"],
    ["candidate", { ...sample("candidate"), full_name: "Rahul123" }, "full_name"],
    ["candidate", { ...sample("candidate"), email_address: "bad@" }, "email_address"],
    ["candidate", { ...sample("candidate"), professional_category: "Astronaut" }, "professional_category"],
    ["candidate", { ...sample("candidate"), full_name: "12345" }, "full_name"],
    ["employer", { ...sample("employer"), website: "ftp://example.org" }, "website"],
    ["job", { ...sample("job"), vacancies: "0" }, "vacancies"],
    ["job", { ...sample("job"), vacancies: "10000" }, "vacancies"],
    ["job", { ...sample("job"), application_deadline: shift(-1) }, "application_deadline"],
    ["concern", { ...sample("concern"), date_of_incident: shift(1) }, "date_of_incident"],
    ["enquiry", { ...sample("enquiry"), your_message: "   " }, "your_message"],
    ["partner", { ...sample("partner"), proposed_collaboration: "x".repeat(2001) }, "proposed_collaboration"],
    ["internship", { ...sample("internship"), unexpected: "x" }, "unexpected"],
  ];
  for (const [form, values, key] of cases) {
    const response = await submit(form, values);
    assert.equal(response.status, 400, form + " " + key);
    assert.deepEqual((await response.json()).fieldErrors, [key], form + " " + key);
  }
  const noConsent = await submit("enquiry", sample("enquiry"), { consent: false });
  assert.equal(noConsent.status, 400);
  assert.deepEqual((await noConsent.json()).fieldErrors, ["consent"]);
  assert.equal((await submit("enquiry", sample("enquiry"), { origin: "http://localhost:9999" })).status, 403);
  // optional fields may be left empty, and the boundary values pass
  assert.equal((await submit("job", { ...sample("job"), vacancies: "9999", application_deadline: "", salary_range_terms: " " })).status, 201);

  const cv = (name: string, content = pdf) => ({ file: { field: yjFileField, name, content } });
  const onEmployer = await submit("employer", sample("employer"), cv("cv.pdf"));
  assert.equal(onEmployer.status, 400);
  assert.deepEqual((await onEmployer.json()).fieldErrors, [yjFileField]);
  const exe = await submit("candidate", sample("candidate"), cv("cv.exe"));
  assert.equal(exe.status, 400);
  assert.deepEqual((await exe.json()).fieldErrors, [yjFileField]);
  assert.equal((await submit("candidate", sample("candidate"), { file: { field: "other", name: "cv.pdf", content: pdf } })).status, 400);
  assert.equal((await submit("candidate", sample("candidate"), cv("cv.pdf", Buffer.from("not a document")))).status, 400);
  assert.equal((await submit("candidate", sample("candidate"), cv("cv.pdf", Buffer.alloc(5 * 1024 * 1024 + 1)))).status, 413);
  assert.equal(await intake().countDocuments({ "data.form": "candidate" }), 0, "nothing saved for a rejected request");
});

test("each form saves with its own YJ reference; a retried request returns the original", async () => {
  for (const form of yjForms) {
    const response = await submit(form, sample(form), { whatsappOptIn: true });
    const body = await response.json();
    assert.equal(response.status, 201, form + " " + JSON.stringify(body));
    assert.match(body.data.reference, yjReferencePattern);
    assert.ok(body.data.reference.startsWith("YJ-" + yjDefinitions[form].code + "-" + today.slice(0, 4) + "-"), form);
    assert.equal(body.data.form, form);
    references[form] = body.data.reference;
  }
  // the sequence runs per flow: the second Post a Job (the boundary case above was the first) is number 2
  assert.ok(references.job!.endsWith("-000002"));
  assert.ok(references.candidate!.endsWith("-000001"));

  const key = randomUUID();
  const responses = await Promise.all([submit("enquiry", sample("enquiry"), { key }), submit("enquiry", sample("enquiry"), { key })]);
  assert.deepEqual(responses.map(response => response.status).sort(), [200, 201]);
  const [first, second] = await Promise.all(responses.map(response => response.json()));
  assert.equal(first.data.reference, second.data.reference);
  assert.equal(await intake().countDocuments({ reference: first.data.reference }), 1);
  assert.equal((await submit("enquiry", { ...sample("enquiry"), subject: "Changed" }, { key })).status, 409);
  assert.equal(await audits().countDocuments({ action: "YJ_SUBMISSION_CREATED" }), 10);
});

test("the CV is stored privately; own inbox, consent record and opt-in, kept out of the general inbox", async () => {
  const response = await submit("global", sample("global"), { whatsappOptIn: true, file: { field: yjFileField, name: "my-cv.pdf", content: pdf } });
  assert.equal(response.status, 201);
  const { data } = await response.json();
  const list = await (await admin("/forms/admin/contact?topic=" + encodeURIComponent(yjTopic) + "&limit=50")).json();
  assert.equal(list.total, 11, "1 boundary job + 8 forms + 1 retried enquiry + this one");
  const item = list.items.find((entry: { reference: string }) => entry.reference === data.reference);
  assert.equal(item.requestType, "International Job Interest");
  const detail = await (await admin("/forms/admin/contact/" + item.id)).json();
  assert.equal(detail.mobile, "+919876543210");
  assert.equal(detail.email, "visitor@example.test");
  assert.equal(detail.name, "Asha Verma");
  assert.equal(detail.data.cv_resume_pdf_or_docx_name, "my-cv.pdf");
  assert.equal(detail.data.queue, yjDefinitions.global.queue);
  assert.equal(detail.data.consentVersion, yjConsentVersion);
  assert.equal(detail.data.consentWording, yjConsent);
  assert.equal(detail.data.whatsappOptIn, true);
  assert.equal(detail.data.caseStatus, "Received");
  assert.equal(detail.files.length, 1);
  assert.equal(detail.yjPayload, undefined);
  // identity lives on the record, not twice in the data
  assert.equal(detail.data.full_name, undefined);
  assert.equal(detail.data.mobile_number, undefined);
  // Post a Job has no mobile: no WhatsApp even when the box was ticked
  const job = await intake().findOne({ reference: references.job });
  assert.equal(job?.data.whatsappOptIn, false);
  assert.equal(job?.name, "Example Wellness Centre");
  const general = await (await admin("/forms/admin/contact?limit=50")).json();
  assert.ok(!general.items.some((entry: { reference: string }) => entry.reference.startsWith("YJ-")));
  // the acknowledgement outcome is written back (no mail server in tests: skipped, never failed)
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.equal((await intake().findOne({ reference: data.reference }))?.data.visitorEmailDelivery, "skipped");
});

test("a recruitment concern keeps its text encrypted; one audited reveal for staff who may update", async () => {
  const row = (await intake().findOne({ reference: references.concern }))!;
  assert.equal(row.data.describe_your_concern, undefined);
  assert.equal(row.data.job_id_employer_name, undefined);
  assert.equal(row.data.concernDetails, "Restricted · reveal in the record");
  assert.ok(row.protectedConcern && !String(row.protectedConcern).includes("synthetic"));
  const detail = await (await admin("/forms/admin/contact/" + row._id.toHexString())).json();
  assert.equal(detail.hasProtectedConcern, true);
  assert.equal(detail.protectedConcern, undefined);

  const reveal = (id: unknown, token?: string) => admin("/admin/yogshala-jobs/submissions/" + String(id) + "/concern", "POST", {}, token);
  assert.equal((await reveal(row._id, "")).status, 401);
  assert.equal((await reveal(row._id, readerToken)).status, 403);
  assert.equal((await reveal("not-an-id")).status, 400);
  const shown = await reveal(row._id);
  assert.equal(shown.status, 200);
  assert.equal(shown.headers.get("cache-control"), "no-store");
  assert.deepEqual(await shown.json(), { job_id_employer_name: "Example value", describe_your_concern: "A synthetic note for testing.\n\nSecond paragraph." });
  assert.equal(await audits().countDocuments({ action: "YJ_CONCERN_VIEWED", entityId: row._id.toHexString() }), 1);
  const enquiry = (await intake().findOne({ reference: references.enquiry }))!;
  assert.equal((await reveal(enquiry._id)).status, 404);
});

test("follow-ups: approved wording only, version checked, audited, closed requests stay closed", async () => {
  const row = (await intake().findOne({ reference: references.employer }))!;
  const id = row._id.toHexString();
  const send = (body: unknown, token?: string) => admin("/admin/yogshala-jobs/submissions/" + id + "/follow-up", "POST", body, token);
  const status = { version: 0, type: "status", status: "UNDER_REVIEW", caseUpdate: "Your requirement is with the employer desk.", nextStep: "We will write within five working days." };
  assert.equal((await send(status, "")).status, 401);
  assert.equal((await send(status, readerToken)).status, 403);
  assert.equal((await send({ ...status, caseUpdate: "short" })).status, 400);
  assert.equal((await send({ ...status, caseUpdate: "See https://example.org for the update." })).status, 400);
  assert.equal((await send({ ...status, status: "PLACED" })).status, 400);
  const sent = await send(status);
  assert.equal(sent.status, 200);
  const body = await sent.json();
  assert.equal(body.status, "IN_PROGRESS");
  assert.equal(body.version, 1);
  assert.equal(body.data.caseStatus, "Under review");
  assert.equal(body.history.length, 1);
  assert.equal(await audits().countDocuments({ action: "YJ_FOLLOW_UP_STATUS", entityId: id }), 1);
  assert.equal((await send(status)).status, 409, "stale version");
  assert.equal((await send({ ...status, version: 1 })).status, 409, "same wording twice");
  assert.equal((await send({ version: 1, type: "info", missingItems: "Your organisation registration document." })).status, 200);
  const closed = await send({ version: 2, type: "close", status: "NOT_PROCEEDED", caseUpdate: "The requirement could not be taken forward this time." });
  assert.equal(closed.status, 200);
  assert.equal((await closed.json()).status, "CLOSED");
  assert.equal((await send({ version: 3, type: "info", missingItems: "Anything further." })).status, 409);
  const saved = (await intake().findOne({ _id: row._id }))!;
  assert.equal(saved.data.caseStatus, "Not taken forward");
  assert.equal(saved.yjHistory.length, 3);
  assert.equal(await audits().countDocuments({ action: { $in: ["YJ_FOLLOW_UP_INFO", "YJ_FOLLOW_UP_CLOSE"] }, entityId: id }), 2);
});

test("retry resends only failed channels, once per version", async () => {
  const row = (await intake().findOne({ reference: references.partner }))!;
  const id = row._id.toHexString();
  const retry = (body: unknown, token?: string) => admin("/admin/yogshala-jobs/submissions/" + id + "/retry", "POST", body, token);
  assert.equal((await retry({ version: 0 }, "")).status, 401);
  assert.equal((await retry({ version: 0 }, readerToken)).status, 403);
  assert.equal((await retry({ version: -1 })).status, 400);
  assert.equal((await retry({ version: 0 })).status, 409, "nothing failed");
  await intake().updateOne({ _id: row._id }, { $set: { "data.visitorEmailDelivery": "failed", "data.staffEmailDelivery": "sent" } });
  assert.equal((await retry({ version: 5 })).status, 409, "stale version");
  const retried = await retry({ version: 0 });
  assert.equal(retried.status, 200);
  const body = await retried.json();
  assert.deepEqual(Object.keys(body.delivery), ["visitorEmail"]);
  assert.equal(body.version, 1);
  assert.equal(await audits().countDocuments({ action: "YJ_DELIVERY_RETRIED", entityId: id }), 1);
  const saved = (await intake().findOne({ _id: row._id }))!;
  assert.equal(saved.data.staffEmailDelivery, "sent");
  assert.notEqual(saved.data.visitorEmailDelivery, "retrying");
});

test("the 39 templates fill completely; staff messages carry no personal details", () => {
  const row = { _id: new ObjectId(), reference: "YJ-CAN-2026-000042", name: "Asha Verma", email: "visitor@example.test", createdAt: new Date(), data: { form: "candidate" } as Record<string, unknown> };
  const stages: Record<string, YjStage> = {
    "YJ-STATUS": { stage: "status", status: "under review", caseUpdate: "Your profile is with the team.", nextStep: "We will write soon." },
    "YJ-INFO": { stage: "info", missingItems: "A recent CV." },
    "YJ-CLOSE": { stage: "close", status: "closed", caseUpdate: "Thank you for your time." },
  };
  let count = 0;
  for (const [id, entry] of Object.entries(copy) as Array<[string, Record<string, string>]>) {
    const form = yjForms.find(item => "YJ-" + yjDefinitions[item].code === id) ?? "candidate";
    row.data = { form };
    const vars = yjVariables(config, row, stages[id] ?? { stage: "received" });
    // The job portal link in messages is the trust's careers page on the configured website
    assert.equal(vars.portal_url, "https://site.example.test/career");
    for (const channel of ["visitorEmail", "visitorWhatsApp", "staffEmail", "staffWhatsApp"]) {
      if (!entry[channel]) continue;
      const text = fill(entry[channel], vars) + fill(entry[channel + "Subject"] ?? "", vars);
      assert.ok(!/\{\{|\}\}/.test(text), id + " " + channel);
      assert.ok(text.includes(row.reference), id + " " + channel);
      assert.ok(!/[\u{1F300}-\u{1FAFF}]/u.test(text), "no emoji: " + id + " " + channel);
      if (channel.startsWith("staff")) {
        assert.ok(!text.includes("Asha") && !text.includes("visitor@example.test"), id + " " + channel);
        assert.ok(text.includes("/yogshala-jobs-submissions?open=" + row._id.toHexString()), id + " " + channel);
      }
      count++;
    }
  }
  assert.equal(count, 39);
  assert.equal(yjVariables(config, { ...row, data: { form: "job" } }, { stage: "received" }).recipient_name, "there");
});

test("staff find a request in the header search by its reference; a role without access cannot", async () => {
  const row = (await intake().findOne({ reference: references.internship }))!;
  const search = (token: string) => admin("/admin/search", "POST", { query: references.internship }, token);
  const found = await search(deskToken);
  assert.equal(found.status, 200);
  const rows = (await found.json()).results as Array<{ href: string }>;
  assert.ok(rows.some(result => result.href === "/yogshala-jobs-submissions?open=" + row._id.toHexString()));
  assert.equal((await search(noAccessToken)).status, 403);
});

test("the public route is rate limited per IP", async () => {
  await counters().deleteMany({});
  const statuses: number[] = [];
  for (let attempt = 0; attempt < 16; attempt++) statuses.push((await submit("enquiry", sample("enquiry"), { keepLimits: true })).status);
  assert.deepEqual(statuses.slice(0, 15), Array(15).fill(201));
  assert.equal(statuses[15], 429);
});
