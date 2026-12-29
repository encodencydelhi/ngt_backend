import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import jwt from "jsonwebtoken";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { istDate, ngtFarmsConsent, ngtFarmsDefinitions, ngtFarmsForms, ngtFarmsTopic, type NgtFarmsForm } from "../src/secure/ngtFarmsIntake.ts";
import { buildNgtFarmsMessage, initialNgtFarmsDelivery } from "../src/secure/ngtFarmsNotifications.ts";
import copy from "../src/secure/ngtFarmsMessageCopy.json" with { type: "json" };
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
  NODE_ENV: "test",
  HOST: "127.0.0.1",
  PORT: "8000",
  MONGO_URL: "mongodb://localhost/unused",
  ADMIN_ORIGIN: adminOrigin,
  CORS_ORIGINS: publicOrigin + "," + adminOrigin,
  TRUST_PROXY: "127.0.0.1",
  COOKIE_NAME: "ngt-ngtf-test",
  COOKIE_SECURE: "false",
  COOKIE_SAME_SITE: "strict",
  ACCESS_TOKEN_KEY: randomBytes(32).toString("hex"),
  DATA_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
});
let memory: MongoMemoryServer;
let server: { close(): void; address(): { port: number } };
let api: string;
let token: string;
let limitedToken: string;

before(async () => {
  memory = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  await mongoose.connect(memory.getUri("ngt_ngtf_test"));
  await Promise.all([secureIndexes(), formIndexes()]);
  const sign = async (superAdmin: boolean, username: string) => {
    const staffId = new ObjectId(),
      sid = new ObjectId(),
      now = new Date(),
      expiresAt = new Date(now.getTime() + 120_000);
    await staff().insertOne({
      _id: staffId,
      first_name: "Farms",
      last_name: "Desk",
      username,
      email: username + "@example.test",
      mobile: "+919123456701",
      password: "unused",
      status: "Active",
      superAdmin,
      encryptedTotp: packSecret(newTotp(), config.DATA_ENCRYPTION_KEY, staffId.toHexString()),
      createdAt: now,
    });
    await sessions().insertOne({ _id: sid, staffId, credentialVersion: 0, createdAt: now, digest: randomToken(), expiresAt, idleUntil: expiresAt, freshUntil: expiresAt });
    return jwt.sign({ sid: sid.toHexString() }, Buffer.from(config.ACCESS_TOKEN_KEY, "hex"), {
      subject: staffId.toHexString(),
      algorithm: "HS256",
      issuer: "ngt-staff",
      audience: "ngt-admin",
      expiresIn: 120,
    });
  };
  token = await sign(true, "ngtf-staff");
  limitedToken = await sign(false, "ngtf-no-role");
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

function admin(path: string, method = "GET", body?: unknown, bearer = token) {
  return fetch(api + path, {
    method,
    headers: { Authorization: "Bearer " + bearer, Origin: adminOrigin, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const contact = { email: "ravi.kumar@gmail.com", name: "Ravi Kumar", mobile: "9876543210", consent: true };
const valid: Record<NgtFarmsForm, Record<string, unknown>> = {
  farmer: { ...contact, location: "Rampur, Bareilly, Uttar Pradesh", current_crops: "Wheat, mustard", primary_interest: "Organic farming", farming_needs: "Guidance on composting." },
  activity: { ...contact, organisation: "Rampur FPO", location: "Rampur, Uttar Pradesh", programme_interest: "Soil health", proposed_date: istDate(), participant_requirements: "About 40 farmers." },
  csr: {
    ...contact,
    organisation: "Example Agro Ltd",
    designation: "CSR Head",
    email: "csr@gmail.com",
    location: "Noida, Uttar Pradesh",
    partnership_interest: "Crop procurement",
    proposal: "Procure organic wheat.",
  },
  market: { ...contact, location: "Rampur, Uttar Pradesh", product_category: "Organic turmeric", market_interest: "Bharat Organic Expo promotion", quantity_season_details: "2 tonnes, March" },
  donation: { ...contact, email: "donor@gmail.com", location: "Delhi", support_interest: "Farmer training", indicative_amount_inr: "5000", message: "Happy to help." },
};

// Each submission comes from its own documentation-range address, so the per-IP limit is tested on its own
let nextAddress = 1;
function submit(form: string, fields: Record<string, unknown>, idempotencyKey = randomUUID(), address = "198.51.100." + ((nextAddress++ % 250) + 1)) {
  const timestamp = Date.now() - 3100,
    nonce = randomToken();
  const signature = hmac(config.ACCESS_TOKEN_KEY, "form:contact:" + publicOrigin + ":" + timestamp + ":" + nonce);
  const guard = { formTicket: timestamp + "." + nonce + "." + signature, website: "" };
  return fetch(api + "/ngt-farms/submissions", {
    method: "POST",
    headers: { Origin: publicOrigin, "Content-Type": "application/json", "X-Forwarded-For": address },
    body: JSON.stringify({ guard, fields: { form, idempotencyKey, fields } }),
  });
}

test("all five forms save a request and return a sequential server reference NGTF-PREFIX-NNNNNN (QA Q13, Q14)", async () => {
  const seen = new Set<string>();
  for (const form of ngtFarmsForms) {
    const first = await submit(form, valid[form]);
    assert.equal(first.status, 201, form + " " + (await first.clone().text()));
    const { data } = await first.json();
    assert.match(data.reference, new RegExp("^NGTF-" + ngtFarmsDefinitions[form].prefix + "-\\d{6}$"), form);
    assert.equal(data.form, form);
    const second = await (await submit(form, valid[form])).json();
    assert.notEqual(second.data.reference, data.reference);
    assert.equal(Number(second.data.reference.slice(-6)), Number(data.reference.slice(-6)) + 1, form);
    seen.add(data.reference).add(second.data.reference);
  }
  assert.equal(seen.size, 10);
  assert.deepEqual(
    ngtFarmsForms.map(form => ngtFarmsDefinitions[form].prefix),
    ["FRM", "TRN", "CSR", "MKT", "DON"],
  );
});

test("concurrent submissions of one form never share a reference", async () => {
  const responses = await Promise.all(Array.from({ length: 6 }, () => submit("market", valid.market)));
  const references = await Promise.all(responses.map(async res => (await res.json()).data.reference));
  assert.equal(new Set(references).size, 6);
});

test("a retry with the same idempotency key returns the same record; a changed payload is refused (QA Q15)", async () => {
  const key = randomUUID();
  const first = await (await submit("farmer", valid.farmer, key, "203.0.113.9")).json();
  const again = await submit("farmer", valid.farmer, key, "203.0.113.9");
  assert.equal(again.status, 200);
  assert.equal((await again.json()).data.reference, first.data.reference);
  const changed = await submit("farmer", { ...valid.farmer, current_crops: "Rice" }, key, "203.0.113.9");
  assert.equal(changed.status, 409);
});

test("required, format and optional-field rules are enforced on the server (QA Q07–Q12)", async () => {
  const yesterday = istDate(new Date(Date.now() - 86_400_000));
  const rejected: Array<[NgtFarmsForm, Record<string, unknown>]> = [
    ["farmer", { ...valid.farmer, name: "   " }],
    ["farmer", { ...valid.farmer, mobile: "12345" }],
    ["farmer", { ...valid.farmer, mobile: "98765abcde" }],
    ["farmer", { ...valid.farmer, email: "not-an-email" }],
    ["farmer", { ...valid.farmer, primary_interest: "" }],
    ["farmer", { ...valid.farmer, primary_interest: "Something unlisted" }],
    ["farmer", { ...valid.farmer, current_crops: "" }],
    ["farmer", { ...valid.farmer, consent: false }],
    ["farmer", { ...valid.farmer, consent: undefined }],
    ["farmer", { ...valid.farmer, farming_needs: "x".repeat(1501) }],
    ["activity", { ...valid.activity, participant_requirements: "   " }],
    ["activity", { ...valid.activity, proposed_date: yesterday }],
    ["activity", { ...valid.activity, proposed_date: "next month" }],
    ["activity", { ...valid.activity, proposed_date: String(Number(istDate().slice(0, 4)) + 3) + istDate().slice(4) }],
    ["csr", { ...valid.csr, email: "" }],
    ["csr", { ...valid.csr, organisation: "" }],
    ["csr", { ...valid.csr, proposal: "" }],
    ["market", { ...valid.market, product_category: "" }],
    ["donation", { ...valid.donation, email: "" }],
    ["donation", { ...valid.donation, indicative_amount_inr: "0" }],
    ["donation", { ...valid.donation, indicative_amount_inr: "-5" }],
    ["donation", { ...valid.donation, indicative_amount_inr: "2.5" }],
    ["donation", { ...valid.donation, indicative_amount_inr: "1e5" }],
    ["donation", { ...valid.donation, indicative_amount_inr: "100000001" }],
    ["donation", { ...valid.donation, paymentStatus: "paid" }],
    // Mobile: exactly ten digits of an Indian mobile, nothing else
    ["farmer", { ...valid.farmer, mobile: "+91 98765 43210" }],
    ["farmer", { ...valid.farmer, mobile: "09876543210" }],
    ["farmer", { ...valid.farmer, mobile: "98765432101" }],
    ["farmer", { ...valid.farmer, mobile: "5876543210" }],
    ["farmer", { ...valid.farmer, mobile: "9999999999" }],
    ["farmer", { ...valid.farmer, mobile: "98765 43210" }],
    // Names are letters only; other answers need real words, not numbers, symbols or repeated letters
    ["farmer", { ...valid.farmer, name: "Ravi123" }],
    ["farmer", { ...valid.farmer, name: "R" }],
    ["farmer", { ...valid.farmer, name: "@@##" }],
    ["farmer", { ...valid.farmer, name: "Raaaaavi" }],
    ["farmer", { ...valid.farmer, location: "12345" }],
    ["farmer", { ...valid.farmer, location: "<script>" }],
    ["farmer", { ...valid.farmer, current_crops: "!!!!" }],
    ["farmer", { ...valid.farmer, current_crops: "aaaa" }],
    ["farmer", { ...valid.farmer, farming_needs: "short" }],
    ["csr", { ...valid.csr, designation: "$$$" }],
    ["csr", { ...valid.csr, organisation: "x" }],
    ["csr", { ...valid.csr, proposal: "1234567890" }],
    ["csr", { ...valid.csr, proposal: "Hello {{name}} there" }],
    ["market", { ...valid.market, product_category: "-- --" }],
    ["donation", { ...valid.donation, email: "donor @example.test" }],
  ];
  for (const [form, fields] of rejected) {
    const res = await submit(form, fields);
    assert.equal(res.status, 422, form + " " + JSON.stringify(fields).slice(0, 90));
  }
  for (const form of ngtFarmsForms) {
    for (const email of ["", "test@example", "a..b@gmail.com"]) {
      assert.equal((await submit(form, { ...valid[form], email })).status, 422, form + " invalid email");
    }
    // Any valid address will do, not only Gmail
    for (const email of ["ravi@yahoo.com", "office@company.co.in"]) assert.equal((await submit(form, { ...valid[form], email }, randomUUID(), "203.0.113.91")).status, 201, form + " " + email);
  }
  assert.equal((await submit("activity", { ...valid.activity, organisation: "", proposed_date: "" })).status, 201);
  assert.equal((await submit("donation", { ...valid.donation, indicative_amount_inr: "", message: "" })).status, 201);
  assert.equal((await submit("csr", { ...valid.csr, designation: "" })).status, 201);
  // Real answers in Hindi, with digits and everyday punctuation, are accepted
  assert.equal((await submit("farmer", { ...valid.farmer, name: "रवि कुमार", location: "Plot 12, Rampur (Bareilly) - UP", current_crops: "गेहूं, सरसों & dhan" })).status, 201);
  assert.equal((await submit("csr", { ...valid.csr, name: "Anne-Marie D'Souza", proposal: "Procure 2 tonnes of organic wheat @ ₹40/kg, 50% upfront?" })).status, 201);
});

test("one address may send 15 accepted requests an hour; the next is refused with 429", async () => {
  const address = "203.0.113.77";
  for (let index = 0; index < 15; index++) assert.equal((await submit("farmer", valid.farmer, randomUUID(), address)).status, 201, String(index));
  assert.equal((await submit("farmer", valid.farmer, randomUUID(), address)).status, 429);
  // Another address is unaffected
  assert.equal((await submit("farmer", valid.farmer, randomUUID(), "203.0.113.78")).status, 201);
});

test("rejected submissions create no record, reference or message", async () => {
  const before = await mongoose.connection.db!.collection("ngt_public_intake").countDocuments({ "data.enquiryType": ngtFarmsTopic });
  assert.equal((await submit("farmer", { ...valid.farmer, primary_interest: "" })).status, 422);
  const after = await mongoose.connection.db!.collection("ngt_public_intake").countDocuments({ "data.enquiryType": ngtFarmsTopic });
  assert.equal(after, before);
});

test("staff review requests on their own admin page: list, open, update, archive and restore (QA Q21)", async () => {
  const created = await (await submit("csr", valid.csr)).json();
  const topic = "?topic=" + encodeURIComponent(ngtFarmsTopic);
  assert.equal((await fetch(api + "/forms/admin/contact" + topic, { headers: { Origin: adminOrigin } })).status, 401);
  assert.equal((await admin("/forms/admin/contact" + topic, "GET", undefined, limitedToken)).status, 403);
  const list = await (await admin("/forms/admin/contact" + topic + "&limit=100")).json();
  const item = list.items.find((entry: { reference: string }) => entry.reference === created.data.reference);
  assert.ok(item, "listed on the mission page");
  // Contact Us messages do not include mission requests
  const contactList = await (await admin("/forms/admin/contact?limit=100")).json();
  assert.ok(!contactList.items.some((entry: { reference: string }) => entry.reference.startsWith("NGTF-")));

  const detail = await (await admin("/forms/admin/contact/" + item.id)).json();
  assert.equal(detail.mobile, "+919876543210");
  assert.equal(detail.data.form, "csr");
  assert.equal(detail.data.organisation, "Example Agro Ltd");
  assert.equal(detail.data.partnership_interest, "Crop procurement");
  assert.equal(detail.data.queue, "Corporate partnerships");
  assert.equal(detail.data.sourcePage, "/activities/missions/ngt-farms");
  assert.equal(detail.data.consentWording, ngtFarmsConsent);
  assert.equal(detail.data.consentVersion, "ngtf-v1");
  assert.ok(detail.data.consentAt);
  assert.equal(detail.data.whatsappOptIn, false);

  const updated = await (await admin("/forms/admin/contact/" + item.id, "PATCH", { version: detail.version, status: "IN_PROGRESS", notes: "Assigned to partnerships lead" })).json();
  assert.equal(updated.status, "IN_PROGRESS");
  const archived = await admin("/forms/admin/contact/" + item.id, "DELETE", { version: updated.version });
  assert.equal(archived.status, 200);
  const archivedList = await (await admin("/forms/admin/contact" + topic + "&archived=true")).json();
  assert.ok(
    archivedList.items.some((entry: { id: string }) => entry.id === item.id),
    "archived row still exists",
  );
  const audits = await mongoose.connection.db!.collection("ngt_audit_events").countDocuments({ entityId: item.id });
  assert.ok(audits >= 3, "submit, update and archive are audited");
});

test("Pages & CMS: every section of the mission page is served, saves unchanged and rejects unsafe values", async () => {
  const path = "/site-pages/ngtFarms";
  assert.equal((await fetch(api + path)).status, 200);
  const list = await (await admin("/site-pages")).json();
  assert.ok(list.data.some((item: { key: string; path: string }) => item.key === "ngtFarms" && item.path === "/activities/missions/ngt-farms"));
  const { data: page } = await (await fetch(api + path)).json();
  assert.deepEqual(Object.keys(page.sections).sort(), [
    "about",
    "approach",
    "community",
    "expo",
    "faqs",
    "firstStep",
    "forms",
    "gallery",
    "growers",
    "hero",
    "join",
    "partners",
    "training",
    "vision",
    "why",
    "work",
  ]);
  assert.equal(page.definition.sections.length, 16);
  assert.equal(page.sections.faqs.items.length, 10);
  assert.deepEqual(
    page.sections.forms.items.map((item: { form: string }) => item.form),
    [...ngtFarmsForms],
  );
  // no "Illustrative image" labels in the content
  assert.ok(!/illustrative/i.test(JSON.stringify(page.sections)));
  for (const [key, section] of Object.entries(page.sections as Record<string, unknown>)) {
    const response = await admin(path + "/section/" + key, "PUT", section);
    assert.equal(response.status, 200, key + " " + (await response.text()));
  }
  const save = (section: string, value: unknown) => admin(path + "/section/" + section, "PUT", value);
  const hero = page.sections.hero;
  assert.equal((await save("hero", { ...hero, image: "https://example.com/photo.webp" })).status, 400);
  assert.equal((await save("hero", { ...hero, logoImage: "javascript:alert(1)" })).status, 400);
  assert.equal((await save("faqs", { ...page.sections.faqs, ctaHref: "javascript:alert(1)" })).status, 400);
  const card = page.sections.work.items[0];
  assert.equal((await save("work", { ...page.sections.work, items: [{ ...card, form: "payment" }] })).status, 400);
  const dialog = page.sections.forms;
  assert.equal((await save("forms", { ...dialog, items: dialog.items.map((item: object) => ({ ...item, form: "" })) })).status, 400);
  assert.equal((await save("hero", { ...hero, subtitle: "Fresh & Natural Produce" })).status, 200);
  assert.equal((await (await fetch(api + path)).json()).data.sections.hero.subtitle, "Fresh & Natural Produce");
});

test("the 20 templates fill completely; staff alerts carry no personal details (QA Q17)", () => {
  const row = { _id: new ObjectId(), name: "Ravi Kumar", reference: "NGTF-FRM-000001", data: {} as Record<string, unknown> };
  let count = 0;
  for (const form of ngtFarmsForms) {
    row.data = { form, ...valid[form], mobile: "+919876543210", email: "ravi@example.test" };
    for (const channel of ["visitorEmail", "visitorWhatsApp", "staffEmail", "staffWhatsApp"] as const) {
      const message = buildNgtFarmsMessage(row, channel, config);
      assert.ok(message, form + " " + channel);
      assert.ok(!/\{\{|\}\}/.test(message.subject + message.text));
      assert.ok(!/\{\{[a-z_]+\}\}/.test(message.html ?? ""));
      assert.ok(message.text.includes(row.reference));
      if (channel.startsWith("staff")) {
        assert.ok(!message.text.includes("Ravi"));
        assert.ok(!message.text.includes("98765") && !message.text.includes("@example.test"));
        assert.ok(message.text.includes("/ngt-farms-submissions?open=" + row._id.toHexString()));
      } else {
        assert.ok(message.text.includes("Ravi Kumar"));
      }
      assert.equal(message.id, copy[form][(channel + "Id") as "visitorEmailId"]);
      count++;
    }
  }
  assert.equal(count, 20);
  // A missing template variable never produces a message
  assert.equal(buildNgtFarmsMessage({ ...row, data: { form: "farmer" } }, "visitorWhatsApp", config), null);
  // Applicant text is escaped in the HTML email
  const html = buildNgtFarmsMessage({ ...row, name: "<b>Ravi</b>", data: { form: "farmer", ...valid.farmer } }, "visitorEmail", config)!.html!;
  assert.ok(!html.includes("<b>Ravi</b>"));
});

test("visitor email only with an address; visitor WhatsApp only with a separate opt-in (QA Q18)", () => {
  const live = {
    ...config,
    NODE_ENV: "production" as const,
    NGTF_NOTIFICATIONS_ENABLED: true,
    SMTP_HOST: "smtp.example.test",
    SMTP_FROM: "web@example.test",
    OPUS_API_KEY: "key",
    NGTF_STAFF_EMAIL: "farms@example.test",
    NGTF_STAFF_WHATSAPP: "+919000000000",
  };
  const settings = { visitorEmail: true, visitorWhatsApp: true, teamEmail: true, teamWhatsApp: true };
  const now = new Date();
  for (const form of ngtFarmsForms) {
    const jobs = initialNgtFarmsDelivery({ ...live, NGTF_STAFF_EMAIL: undefined, FORM_NOTIFY_EMAIL: "team@example.test" },
      settings, { email: String(valid[form].email), data: { ...valid[form], form } }, now);
    assert.equal(jobs.visitorEmail?.state, "pending", form);
    assert.equal(jobs.staffEmail?.state, "pending", form);
  }
  const without = initialNgtFarmsDelivery(live, settings, { email: "a@example.test", data: { consent: true, whatsappOptIn: false } }, now);
  assert.deepEqual(Object.keys(without).sort(), ["staffEmail", "staffWhatsApp", "visitorEmail"]);
  const noEmail = initialNgtFarmsDelivery(live, settings, { email: "", data: { consent: true, whatsappOptIn: false } }, now);
  assert.deepEqual(Object.keys(noEmail).sort(), ["staffEmail", "staffWhatsApp"]);
  const withOptIn = initialNgtFarmsDelivery(live, settings, { email: "a@example.test", data: { consent: true, whatsappOptIn: true } }, now);
  assert.ok(withOptIn.visitorWhatsApp);
  assert.deepEqual(initialNgtFarmsDelivery({ ...live, NGTF_NOTIFICATIONS_ENABLED: false }, settings, { email: "a@example.test", data: { consent: true } }, now), {});
});
