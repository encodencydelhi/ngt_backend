import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import jwt from "jsonwebtoken";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { istDate, mbmaConsent, mbmaDefinitions, mbmaForms, mbmaTopic, type MbmaForm } from "../src/secure/mbmaIntake.ts";
import { buildMbmaMessage, initialMbmaDelivery } from "../src/secure/mbmaNotifications.ts";
import copy from "../src/secure/mbmaMessageCopy.json" with { type: "json" };
import { loadConfig } from "../src/secure/env.ts";
import { formIndexes } from "../src/secure/forms.ts";
import { hmac } from "../src/secure/donations.ts";
import { newTotp, packSecret, randomToken } from "../src/secure/crypto.ts";
import { secureIndexes, sessions, staff } from "../src/secure/store.ts";
// @ts-expect-error The Express entry point is JavaScript.
import { createApp } from "../server.js";

const publicOrigin = "http://localhost:3002";
const adminOrigin = "http://localhost:3003";
const config = loadConfig({
  WEBSITE_URL: "https://site.example.test",
  NODE_ENV: "test", HOST: "127.0.0.1", PORT: "8000", MONGO_URL: "mongodb://localhost/unused",
  ADMIN_ORIGIN: adminOrigin, CORS_ORIGINS: publicOrigin + "," + adminOrigin, COOKIE_NAME: "ngt-mbma-test",
  COOKIE_SECURE: "false", COOKIE_SAME_SITE: "strict", ACCESS_TOKEN_KEY: randomBytes(32).toString("hex"),
  DATA_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
});
let memory: MongoMemoryServer;
let server: { close(): void; address(): { port: number } };
let api: string;
let token: string;

before(async () => {
  memory = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  await mongoose.connect(memory.getUri("ngt_mbma_test"));
  await Promise.all([secureIndexes(), formIndexes()]);
  const staffId = new ObjectId(), sid = new ObjectId(), now = new Date(), expiresAt = new Date(now.getTime() + 120_000);
  await staff().insertOne({ _id: staffId, first_name: "Mission", last_name: "Desk", username: "mbma-staff",
    email: "staff@example.test", mobile: "+919123456701", password: "unused", status: "Active", superAdmin: true,
    encryptedTotp: packSecret(newTotp(), config.DATA_ENCRYPTION_KEY, staffId.toHexString()), createdAt: now });
  await sessions().insertOne({ _id: sid, staffId, credentialVersion: 0, createdAt: now,
    digest: randomToken(), expiresAt, idleUntil: expiresAt, freshUntil: expiresAt });
  token = jwt.sign({ sid: sid.toHexString() }, Buffer.from(config.ACCESS_TOKEN_KEY, "hex"), {
    subject: staffId.toHexString(), algorithm: "HS256", issuer: "ngt-staff", audience: "ngt-admin", expiresIn: 120,
  });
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

function admin(path: string, method = "GET", body?: unknown) {
  return fetch(api + path, { method, headers: { Authorization: "Bearer " + token, Origin: adminOrigin, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body) });
}

const common = { name: "Asha Verma", mobile: "9876543210", email: "asha@example.test", city: "Delhi", consent: true };
const valid: Record<MbmaForm, Record<string, unknown>> = {
  join: { ...common, interest: "Volunteer work", message: "I can help with outreach." },
  institution: { ...common, organisation: "Delhi Public School", type: "School", designation: "Principal", interest: "Awareness session" },
  programme: { ...common, organisation: "Community Centre", activity: "Nukkad Natak", date: istDate(), audience: "120", message: "Community hall, Saturday morning." },
  volunteer: { ...common, role: "School and community outreach", availability: "Weekends" },
  csr: { ...common, organisation: "Example Ltd", type: "Company / CSR", designation: "CSR Head", focus: "Learning materials" },
  donation: { ...common, focus: "In-kind resources", amount: "5000" },
  enquiry: { ...common, topic: "Campaign information", message: "When is the next programme?" },
};

function submit(form: string, fields: Record<string, unknown>, idempotencyKey = randomUUID()) {
  const timestamp = Date.now(), nonce = randomToken();
  const signature = hmac(config.ACCESS_TOKEN_KEY, "form:contact:" + publicOrigin + ":" + timestamp + ":" + nonce);
  const guard = { formTicket: timestamp + "." + nonce + "." + signature, website: "" };
  return fetch(api + "/meri-beti-mera-abhiman/submissions", {
    method: "POST", headers: { Origin: publicOrigin, "Content-Type": "application/json" },
    body: JSON.stringify({ guard, fields: { form, idempotencyKey, fields } }),
  });
}

test("all seven forms save a request and return a server reference MBMA-PREFIX-YYYYMMDD-NNNNNN", async () => {
  const today = istDate().replaceAll("-", "");
  for (const form of mbmaForms) {
    const res = await submit(form, valid[form]);
    assert.equal(res.status, 201, form);
    const { data } = await res.json();
    assert.match(data.reference, new RegExp("^MBMA-" + mbmaDefinitions[form].prefix + "-" + today + "-\\d{6}$"), form);
    assert.equal(data.form, form);
  }
});

test("a retry with the same idempotency key returns the same record; a changed payload is refused", async () => {
  const key = randomUUID();
  const first = await (await submit("enquiry", valid.enquiry, key)).json();
  const again = await submit("enquiry", valid.enquiry, key);
  assert.equal(again.status, 200);
  assert.equal((await again.json()).data.reference, first.data.reference);
  const changed = await submit("enquiry", { ...valid.enquiry, message: "Something else" }, key);
  assert.equal(changed.status, 409);
});

test("required, format and optional-field rules are enforced on the server (Launch QA Q06, Q07)", async () => {
  const yesterday = istDate(new Date(Date.now() - 86_400_000));
  const rejected: Array<[MbmaForm, Record<string, unknown>]> = [
    ["join", { ...valid.join, name: "   " }],
    ["join", { ...valid.join, name: "Rahul123" }],
    ["join", { ...valid.join, name: "123456" }],
    ["join", { ...valid.join, name: "<script>alert(1)</script>" }],
    ["join", { ...valid.join, mobile: "987654321" }],
    ["join", { ...valid.join, mobile: "98765432101" }],
    ["join", { ...valid.join, mobile: "98765abcde" }],
    ["join", { ...valid.join, mobile: "98765 43210" }],
    ["join", { ...valid.join, email: "not-an-email" }],
    ["join", { ...valid.join, interest: "" }],
    ["join", { ...valid.join, interest: "Something unlisted" }],
    ["join", { ...valid.join, consent: false }],
    ["join", { ...valid.join, message: "x".repeat(1501) }],
    ["programme", { ...valid.programme, date: yesterday }],
    ["programme", { ...valid.programme, audience: "0" }],
    ["programme", { ...valid.programme, audience: "2.5" }],
    ["programme", { ...valid.programme, message: "   " }],
    ["donation", { ...valid.donation, amount: "0" }],
    ["enquiry", { ...valid.enquiry, message: "" }],
    ["csr", { ...valid.csr, designation: "" }],
    ["volunteer", { ...valid.volunteer, childName: "not allowed" }],
  ];
  for (const [form, fields] of rejected) {
    const res = await submit(form, fields);
    assert.equal(res.status, 422, form + " " + JSON.stringify(fields).slice(0, 80));
  }
  // Optional date, number and text may be left blank
  const blank = await submit("programme", { ...valid.programme, date: "", audience: "" });
  assert.equal(blank.status, 201);
  const noAmount = await submit("donation", { ...valid.donation, amount: "", message: "" });
  assert.equal(noAmount.status, 201);
});

test("staff review the requests on their own admin page: list, open, update, archive and restore", async () => {
  const created = await (await submit("csr", valid.csr)).json();
  const topic = "?topic=" + encodeURIComponent(mbmaTopic);
  const list = await (await admin("/forms/admin/contact" + topic + "&limit=100")).json();
  const item = list.items.find((entry: { reference: string }) => entry.reference === created.data.reference);
  assert.ok(item, "listed on the mission page");
  // Contact Us messages do not include mission requests
  const contact = await (await admin("/forms/admin/contact?limit=100")).json();
  assert.ok(!contact.items.some((entry: { reference: string }) => entry.reference.startsWith("MBMA-")));

  const detail = await (await admin("/forms/admin/contact/" + item.id)).json();
  assert.equal(detail.data.form, "csr");
  assert.equal(detail.data.organisation, "Example Ltd");
  assert.equal(detail.data.queue, "CSR and partnerships");
  assert.equal(detail.data.consentWording, mbmaConsent);
  assert.ok(detail.data.consentAt);

  const updated = await (await admin("/forms/admin/contact/" + item.id, "PATCH", { version: detail.version, status: "IN_PROGRESS", notes: "Assigned to CSR lead" })).json();
  assert.equal(updated.status, "IN_PROGRESS");
  assert.equal(updated.notes, "Assigned to CSR lead");
  const archived = await admin("/forms/admin/contact/" + item.id, "DELETE", { version: updated.version });
  assert.equal(archived.status, 200);
  const archivedList = await (await admin("/forms/admin/contact" + topic + "&archived=true")).json();
  assert.ok(archivedList.items.some((entry: { id: string }) => entry.id === item.id));
});

test("Pages & CMS: every section of the mission page is served, saves unchanged and rejects unsafe values", async () => {
  const path = "/site-pages/meriBetiMeraAbhiman";
  // New mission defaults are served without a write on GET.
  assert.equal((await fetch(api + path)).status, 200);
  const list = await (await admin("/site-pages")).json();
  assert.ok(list.data.some((item: { key: string; path: string }) => item.key === "meriBetiMeraAbhiman" && item.path === "/activities/missions/meri-beti-mera-abhiman"));
  const { data: page } = await (await fetch(api + path)).json();
  assert.equal(page.defaults, undefined);
  assert.deepEqual(Object.keys(page.sections).sort(), ["about", "closing", "csr", "donate", "faqs", "focus", "forms", "gallery", "hero",
    "impact", "involved", "journey", "media", "participation", "programmes", "quickNav", "safety", "schools", "vision", "volunteer"]);
  assert.equal(page.definition.sections.length, 20);
  assert.equal(page.sections.faqs.items.length, 10);
  assert.deepEqual(page.sections.forms.items.map((item: { form: string }) => item.form), [...mbmaForms]);
  // no "Illustrative image" labels in the content
  assert.ok(!/illustrative image/i.test(JSON.stringify(page.sections)));
  for (const [key, section] of Object.entries(page.sections as Record<string, unknown>)) {
    const response = await admin(path + "/section/" + key, "PUT", section);
    assert.equal(response.status, 200, key + " " + await response.text());
  }
  const save = (section: string, value: unknown) => admin(path + "/section/" + section, "PUT", value);
  const hero = page.sections.hero;
  assert.equal((await save("hero", { ...hero, donateHref: "javascript:alert(1)" })).status, 400);
  assert.equal((await save("hero", { ...hero, image: "https://example.com/photo.webp" })).status, 400);
  const card = page.sections.programmes.items[0];
  assert.equal((await save("programmes", { ...page.sections.programmes, items: [{ ...card, form: "payment" }] })).status, 400);
  const dialog = page.sections.forms;
  assert.equal((await save("forms", { ...dialog, items: dialog.items.map((item: object) => ({ ...item, form: "" })) })).status, 400);
  assert.equal((await save("hero", { ...hero, title: "Meri Beti Mera Abhiman" })).status, 200);
  assert.equal((await (await fetch(api + path)).json()).data.sections.hero.title, "Meri Beti Mera Abhiman");
});

test("the 28 templates fill completely; staff alerts carry no personal details", () => {
  const row = { _id: new ObjectId(), name: "Asha Verma", reference: "MBMA-JOIN-20261217-123456", data: {} as Record<string, unknown> };
  let count = 0;
  for (const form of mbmaForms) {
    row.data = { form };
    for (const channel of ["visitorEmail", "visitorWhatsApp", "staffEmail", "staffWhatsApp"] as const) {
      const message = buildMbmaMessage(row, channel, config);
      assert.ok(message, form + " " + channel);
      assert.ok(!/\{\{|\}\}/.test(message.subject + message.text));
      assert.ok(message.text.includes(row.reference));
      if (channel.startsWith("staff")) {
        assert.ok(!message.text.includes("Asha"));
        assert.ok(message.text.includes("/meri-beti-mera-abhiman-submissions?open=" + row._id.toHexString()));
      } else {
        assert.ok(message.text.includes("Asha Verma"));
      }
      assert.equal(message.id, copy[form][(channel + "Id") as "visitorEmailId"]);
      count++;
    }
  }
  assert.equal(count, 28);
});

test("visitor WhatsApp is queued only with a separate opt-in", () => {
  const live = { ...config, NODE_ENV: "production" as const, MBMA_NOTIFICATIONS_ENABLED: true, SMTP_HOST: "smtp.example.test", SMTP_FROM: "web@example.test",
    OPUS_API_KEY: "key", MBMA_STAFF_EMAIL: "mission@example.test", MBMA_STAFF_WHATSAPP: "+919000000000" };
  const settings = { visitorEmail: true, visitorWhatsApp: true, teamEmail: true, teamWhatsApp: true };
  const now = new Date();
  const without = initialMbmaDelivery(live, settings, { email: "a@example.test", data: { consent: true, whatsappOptIn: false } }, now);
  assert.deepEqual(Object.keys(without).sort(), ["staffEmail", "staffWhatsApp", "visitorEmail"]);
  const withOptIn = initialMbmaDelivery(live, settings, { email: "a@example.test", data: { consent: true, whatsappOptIn: true } }, now);
  assert.ok(withOptIn.visitorWhatsApp);
});
