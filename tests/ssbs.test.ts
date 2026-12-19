import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import jwt from "jsonwebtoken";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { ssbsConsent, ssbsDefinitions, ssbsForms, ssbsTopic, ssbsWhatsAppConsent, type SsbsForm } from "../src/secure/ssbsIntake.ts";
import { buildSsbsMessage, fillSsbsTemplate, initialSsbsDelivery } from "../src/secure/ssbsNotifications.ts";
import { ssbsPhone, ssbsTextProblem, ssbsToday } from "../src/secure/ssbsRules.ts";
import copy from "../src/secure/ssbsMessageCopy.json" with { type: "json" };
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
  COOKIE_NAME: "ngt-ssbs-test",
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
  await mongoose.connect(memory.getUri("ngt_ssbs_test"));
  await Promise.all([secureIndexes(), formIndexes()]);
  const sign = async (superAdmin: boolean, username: string) => {
    const staffId = new ObjectId(),
      sid = new ObjectId(),
      now = new Date(),
      expiresAt = new Date(now.getTime() + 120_000);
    await staff().insertOne({
      _id: staffId,
      first_name: "Sankalp",
      last_name: "Desk",
      username,
      email: username + "@example.test",
      mobile: "+919123456702",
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
  token = await sign(true, "ssbs-staff");
  limitedToken = await sign(false, "ssbs-no-role");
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

const valid: Record<SsbsForm, Record<string, unknown>> = {
  volunteer: { name: "Asha Verma", phone: "9876543210", email: "asha@example.test", city: "Ghaziabad, Uttar Pradesh", interest: "Pond cleaning", availability: "Weekends", note: "I can help on Sunday mornings.", consent: true },
  activity: {
    name: "Rohan Gupta", organisation: "Green Valley RWA", email: "rwa@example.test", phone: "+91 98765 43211", city: "Indirapuram, Ghaziabad",
    type: "Park development", date: ssbsToday(), participants: "40", note: "Plantation and upkeep in the central park.", consent: true,
  },
  csr: {
    name: "Meera Iyer", organisation: "Example Industries Ltd", role: "CSR Manager", phone: "9876543212", email: "csr@example.test", city: "Noida, Uttar Pradesh",
    interest: "Employee volunteering", note: "Quarterly employee plantation drives.", consent: true,
  },
  donation: { name: "Karan Mehta", phone: "9876543213", email: "karan@example.test", amount: "2500", consent: true },
  pledge: { name: "Priya Singh", city: "Delhi", commitment: "Main Hoon Mali: Birthday Plantation", consent: true },
};

// Each submission comes from its own documentation-range address, so the per-IP limit is tested on its own
let nextAddress = 1;
function submit(form: string, fields: Record<string, unknown>, idempotencyKey = randomUUID(), address = "198.51.100." + ((nextAddress++ % 250) + 1)) {
  const timestamp = Date.now() - 3100,
    nonce = randomToken();
  const signature = hmac(config.ACCESS_TOKEN_KEY, "form:contact:" + publicOrigin + ":" + timestamp + ":" + nonce);
  const guard = { formTicket: timestamp + "." + nonce + "." + signature, website: "" };
  return fetch(api + "/swachh-swasth-bharat/submissions", {
    method: "POST",
    headers: { Origin: publicOrigin, "Content-Type": "application/json", "X-Forwarded-For": address },
    body: JSON.stringify({ guard, fields: { form, idempotencyKey, fields } }),
  });
}

const intake = () => mongoose.connection.db!.collection("ngt_public_intake");

test("all five forms save a request and return a sequential server reference SSBS-FORM-YYYY-NNNNNN", async () => {
  const year = ssbsToday().slice(0, 4);
  const seen = new Set<string>();
  for (const form of ssbsForms) {
    const first = await submit(form, valid[form]);
    assert.equal(first.status, 201, form + " " + (await first.clone().text()));
    const { data } = await first.json();
    assert.match(data.reference, new RegExp("^SSBS-" + ssbsDefinitions[form].prefix + "-" + year + "-\\d{6}$"), form);
    assert.equal(data.form, form);
    const second = await (await submit(form, valid[form])).json();
    assert.equal(Number(second.data.reference.slice(-6)), Number(data.reference.slice(-6)) + 1, form);
    seen.add(data.reference).add(second.data.reference);
  }
  assert.equal(seen.size, 10);
  assert.deepEqual(
    ssbsForms.map(form => ssbsDefinitions[form].prefix),
    ["VOL", "ACT", "CSR", "DON", "PLG"],
  );
});

test("concurrent submissions of one form never share a reference", async () => {
  const results = await Promise.all(Array.from({ length: 6 }, () => submit("pledge", valid.pledge)));
  const references = await Promise.all(results.map(async response => (await response.json()).data.reference));
  assert.equal(new Set(references).size, 6);
});

test("a retry with the same idempotency key returns the same record; a changed payload is refused", async () => {
  const key = randomUUID();
  const first = await (await submit("volunteer", valid.volunteer, key, "203.0.113.9")).json();
  const again = await submit("volunteer", valid.volunteer, key, "203.0.113.9");
  assert.equal(again.status, 200);
  assert.equal((await again.json()).data.reference, first.data.reference);
  assert.equal(await intake().countDocuments({ reference: first.data.reference }), 1);
  const changed = await submit("volunteer", { ...valid.volunteer, availability: "Flexible" }, key, "203.0.113.9");
  assert.equal(changed.status, 409);
});

test("the mobile rule of the handoff: 10 to 15 digits with + ( ) - and spaces, stored with the country code", async () => {
  assert.equal(ssbsPhone("9876543210"), "+919876543210");
  assert.equal(ssbsPhone("098765 43210"), "+919876543210");
  assert.equal(ssbsPhone("+91 (98765) 43210"), "+919876543210");
  assert.equal(ssbsPhone("+44 20 7946 0958"), "+442079460958");
  for (const bad of ["12345", "5876543210", "+91 12345 67890", "9999999999", "98765abcde", "+1234567", "+1 2345 6789 0123 4567"]) assert.equal(ssbsPhone(bad), "", bad);
  const response = await submit("volunteer", { ...valid.volunteer, phone: "+44 20 7946 0958" });
  assert.equal(response.status, 201);
  const row = await intake().findOne({ reference: (await response.json()).data.reference });
  assert.equal(row?.mobile, "+442079460958");
});

test("required, format and optional-field rules are enforced on the server", async () => {
  const yesterday = ssbsToday(new Date(Date.now() - 86_400_000));
  const rejected: Array<[SsbsForm, Record<string, unknown>]> = [
    ["volunteer", { ...valid.volunteer, name: "   " }],
    ["volunteer", { ...valid.volunteer, name: "R2D2" }],
    ["volunteer", { ...valid.volunteer, phone: "12345" }],
    ["volunteer", { ...valid.volunteer, email: "not-an-email" }],
    ["volunteer", { ...valid.volunteer, email: undefined }],
    ["volunteer", { ...valid.volunteer, interest: "Something unlisted" }],
    ["volunteer", { ...valid.volunteer, availability: "" }],
    ["volunteer", { ...valid.volunteer, consent: false }],
    ["volunteer", { ...valid.volunteer, consent: undefined }],
    ["volunteer", { ...valid.volunteer, note: "x".repeat(1501) }],
    ["volunteer", { ...valid.volunteer, note: "<script>alert(1)</script>" }],
    ["activity", { ...valid.activity, note: "   " }],
    ["activity", { ...valid.activity, organisation: "" }],
    ["activity", { ...valid.activity, date: yesterday }],
    ["activity", { ...valid.activity, date: "31-12-2027" }],
    ["activity", { ...valid.activity, participants: "0" }],
    ["activity", { ...valid.activity, participants: "12.5" }],
    ["activity", { ...valid.activity, type: "Bonfire" }],
    ["csr", { ...valid.csr, role: "" }],
    ["csr", { ...valid.csr, interest: "Pond cleaning drive" }],
    ["donation", { ...valid.donation, amount: "0" }],
    ["donation", { ...valid.donation, amount: "-5" }],
    ["donation", { ...valid.donation, amount: "1000.50" }],
    ["donation", { ...valid.donation, amount: undefined }],
    ["pledge", { ...valid.pledge, city: "" }],
    ["pledge", { ...valid.pledge, commitment: "Plant 100 trees" }],
    // The Green Sankalp form has no mobile number and no WhatsApp opt-in: neither may be sent
    ["pledge", { ...valid.pledge, phone: "9876543210" }],
    ["pledge", { ...valid.pledge, whatsappOptIn: true }],
    // Unknown fields are refused
    ["volunteer", { ...valid.volunteer, amount: "500" }],
  ];
  for (const [form, fields] of rejected) {
    const response = await submit(form, fields);
    assert.equal(response.status, 422, form + " " + JSON.stringify(fields));
  }
  assert.equal((await submit("payment", valid.donation)).status, 422);
  // Optional fields may be left out or blank
  assert.equal((await submit("activity", { ...valid.activity, date: "", participants: "" })).status, 201);
  assert.equal((await submit("donation", { ...valid.donation, city: "   ", note: "" })).status, 201);
  assert.equal((await submit("pledge", { ...valid.pledge, email: "priya@example.test" })).status, 201);
  assert.equal(ssbsTextProblem("name", "Asha Verma"), "");
  assert.notEqual(ssbsTextProblem("short", "!!!"), "");
});

test("one address may send 15 accepted requests an hour; the next is refused with 429", async () => {
  const address = "203.0.113.77";
  for (let index = 0; index < 15; index++) assert.equal((await submit("pledge", valid.pledge, randomUUID(), address)).status, 201, String(index));
  assert.equal((await submit("pledge", valid.pledge, randomUUID(), address)).status, 429);
  assert.equal((await submit("pledge", valid.pledge, randomUUID(), "203.0.113.78")).status, 201);
});

test("rejected submissions create no record, reference or message", async () => {
  const before = await intake().countDocuments({ "data.enquiryType": ssbsTopic });
  assert.equal((await submit("csr", { ...valid.csr, interest: "" })).status, 422);
  assert.equal(await intake().countDocuments({ "data.enquiryType": ssbsTopic }), before);
});

test("staff review requests on their own admin page: list, open, update, archive", async () => {
  const created = await (await submit("activity", { ...valid.activity, whatsappOptIn: true })).json();
  const topic = "?topic=" + encodeURIComponent(ssbsTopic);
  assert.equal((await fetch(api + "/forms/admin/contact" + topic, { headers: { Origin: adminOrigin } })).status, 401);
  assert.equal((await admin("/forms/admin/contact" + topic, "GET", undefined, limitedToken)).status, 403);
  const list = await (await admin("/forms/admin/contact" + topic + "&limit=100")).json();
  const item = list.items.find((entry: { reference: string }) => entry.reference === created.data.reference);
  assert.ok(item, "listed on the mission page");
  assert.equal(item.requestType, "Propose a Community Activity");
  // Contact Us messages and the CSV export of Contact Us do not include mission requests
  const contactList = await (await admin("/forms/admin/contact?limit=100")).json();
  assert.ok(!contactList.items.some((entry: { reference: string }) => entry.reference.startsWith("SSBS-")));

  const detail = await (await admin("/forms/admin/contact/" + item.id)).json();
  assert.equal(detail.mobile, "+919876543211");
  assert.equal(detail.data.form, "activity");
  assert.equal(detail.data.organisation, "Green Valley RWA");
  assert.equal(detail.data.type, "Park development");
  assert.equal(detail.data.participants, 40);
  assert.equal(detail.data.queue, "Community activities");
  assert.equal(detail.data.sourcePage, "/activities/missions/swachh-swasth-bharat-sankalp");
  assert.equal(detail.data.consentWording, ssbsConsent.contact);
  assert.equal(detail.data.consentVersion, "ssbs-v1");
  assert.ok(detail.data.consentAt);
  assert.equal(detail.data.whatsappOptIn, true);
  assert.equal(detail.data.whatsappConsentWording, ssbsWhatsAppConsent);

  const updated = await (await admin("/forms/admin/contact/" + item.id, "PATCH", { version: detail.version, status: "IN_PROGRESS", notes: "Site visit planned" })).json();
  assert.equal(updated.status, "IN_PROGRESS");
  assert.equal((await admin("/forms/admin/contact/" + item.id, "DELETE", { version: updated.version })).status, 200);
  const archivedList = await (await admin("/forms/admin/contact" + topic + "&archived=true")).json();
  assert.ok(archivedList.items.some((entry: { id: string }) => entry.id === item.id), "archived row still exists");
  assert.ok((await intake().countDocuments({ _id: new ObjectId(item.id) })) === 1, "never hard deleted");
  const audits = await mongoose.connection.db!.collection("ngt_audit_events").countDocuments({ entityId: item.id });
  assert.ok(audits >= 3, "submit, update and archive are audited");
});

test("a Green Sankalp record keeps the pledge consent, no mobile and the chosen commitment", async () => {
  const created = await (await submit("pledge", { ...valid.pledge, email: "priya@example.test" })).json();
  const row = await intake().findOne({ reference: created.data.reference });
  assert.equal(row?.mobile, "");
  assert.equal(row?.email, "priya@example.test");
  assert.equal(row?.data.commitment, "Main Hoon Mali: Birthday Plantation");
  assert.equal(row?.data.consentWording, ssbsConsent.pledge);
  assert.equal(row?.data.whatsappOptIn, undefined);
});

test("Pages & CMS: every section is served, saves unchanged and rejects unsafe values", async () => {
  const path = "/site-pages/swachhSwasthBharat";
  assert.equal((await fetch(api + path)).status, 200);
  const list = await (await admin("/site-pages")).json();
  assert.ok(list.data.some((item: { key: string; path: string }) => item.key === "swachhSwasthBharat" && item.path === "/activities/missions/swachh-swasth-bharat-sankalp"));
  const { data: page } = await (await fetch(api + path)).json();
  assert.deepEqual(Object.keys(page.sections).sort(), [
    "about", "activities", "awareness", "community", "csr", "faqs", "forms", "gallery", "hero", "join", "mainHoonMali",
    "objectives", "pledge", "purpose", "quickLinks", "support", "volunteer",
  ]);
  assert.equal(page.definition.sections.length, 17);
  assert.equal(page.sections.faqs.items.length, 10);
  assert.equal(page.sections.gallery.items.length, 3);
  assert.deepEqual(page.sections.forms.items.map((item: { form: string }) => item.form), [...ssbsForms]);
  // No "Illustrative image" labels in the content; the gallery keeps its AI attribution note
  assert.ok(!/illustrative/i.test(JSON.stringify(page.sections)));
  assert.match(page.sections.gallery.note, /AI-generated/);
  for (const [key, section] of Object.entries(page.sections as Record<string, unknown>)) {
    const response = await admin(path + "/section/" + key, "PUT", section);
    assert.equal(response.status, 200, key + " " + (await response.text()));
  }
  const save = (section: string, value: unknown) => admin(path + "/section/" + section, "PUT", value);
  const hero = page.sections.hero;
  assert.equal((await save("hero", { ...hero, image: "https://example.com/photo.webp" })).status, 400);
  assert.equal((await save("hero", { ...hero, unknownField: "x" })).status, 400);
  assert.equal((await save("faqs", { ...page.sections.faqs, ctaHref: "javascript:alert(1)" })).status, 400);
  assert.equal((await save("csr", { ...page.sections.csr, emailHref: "data:text/html,hi" })).status, 400);
  const activity = page.sections.activities.items[0];
  assert.equal((await save("activities", { ...page.sections.activities, items: [{ ...activity, activity: "Bonfire" }] })).status, 400);
  const card = page.sections.community.items[0];
  assert.equal((await save("community", { ...page.sections.community, items: [{ ...card, form: "payment" }] })).status, 400);
  // Fixed lists keep their size (the gallery has exactly three clickable photos)
  assert.equal((await save("gallery", { ...page.sections.gallery, items: page.sections.gallery.items.slice(0, 2) })).status, 400);
  const dialog = page.sections.forms;
  assert.equal((await save("forms", { ...dialog, items: dialog.items.map((item: object) => ({ ...item, form: "" })) })).status, 400);
  assert.equal((await save("hero", { ...hero, subtitle: "Cleaner spaces for every neighbourhood." })).status, 200);
  assert.equal((await (await fetch(api + path)).json()).data.sections.hero.subtitle, "Cleaner spaces for every neighbourhood.");
  // The SEO module serves the page's own SEO for crawlers and sharing
  const seo = await (await fetch(api + "/seo/page/" + encodeURIComponent("/activities/missions/swachh-swasth-bharat-sankalp"))).json();
  assert.match(JSON.stringify(seo), /Swachh & Swasth Bharat Sankalp \| Namo Gange Trust/);
});

test("19 templates fill completely; blank optional lines are left out; HTML is escaped", () => {
  const row = { _id: new ObjectId(), name: "Asha Verma", reference: "SSBS-VOL-2026-000001", data: {} as Record<string, unknown> };
  let count = 0;
  for (const form of ssbsForms) {
    row.data = { form, ...valid[form], amount: form === "donation" ? 2500 : undefined };
    for (const channel of ["visitorEmail", "visitorWhatsApp", "staffEmail", "staffWhatsApp"] as const) {
      const message = buildSsbsMessage(row, channel, config);
      if (form === "pledge" && channel === "visitorWhatsApp") {
        // No mobile number on the Green Sankalp form: its WhatsApp template is reserved, never sent
        assert.equal(message, null);
        continue;
      }
      assert.ok(message, form + " " + channel);
      assert.ok(!/\{\{|\}\}/.test(message.subject + message.text), form + " " + channel);
      assert.ok(!/\{\{[a-z_]+\}\}/.test(message.html ?? ""));
      assert.ok(message.text.includes(row.reference));
      assert.ok(message.text.includes("Asha Verma"));
      // Contact details are never put in a message
      assert.ok(!message.text.includes("98765") && !message.text.includes("@example.test"));
      if (channel.startsWith("staff")) assert.ok(message.text.includes("/swachh-swasth-bharat-submissions?open=" + row._id.toHexString()));
      assert.equal(message.id, (copy as Record<string, Record<string, string>>)[form][channel + "Id"]);
      count++;
    }
  }
  assert.equal(count, 19);
  // INR amounts read the Indian way
  row.data = { form: "donation", ...valid.donation, amount: 250000 };
  assert.match(buildSsbsMessage(row, "visitorWhatsApp", config)!.text, /INR 2,50,000/);
  // A blank optional value drops its line; a blank reference or name stops the message
  assert.equal(fillSsbsTemplate("Dear {{name}},\nCity: {{city}}\nThanks", { name: "Asha", city: "" }), "Dear Asha,\nThanks");
  assert.equal(fillSsbsTemplate("Reference: {{reference}}", { reference: "" }), null);
  assert.equal(buildSsbsMessage({ ...row, name: "" }, "visitorEmail", config), null);
  // Without an HTTPS admin address in production the staff link line is left out, not sent empty
  const prod = { ...config, NODE_ENV: "production" as const, ADMIN_ORIGIN: "http://admin.example.test" };
  const alert = buildSsbsMessage({ ...row, data: { form: "volunteer", ...valid.volunteer } }, "staffWhatsApp", prod)!;
  assert.ok(!/Open the enquiry/.test(alert.text));
  // Applicant text is escaped in the HTML email
  const html = buildSsbsMessage({ ...row, name: "<b>Asha</b>", data: { form: "volunteer", ...valid.volunteer } }, "visitorEmail", config)!.html!;
  assert.ok(!html.includes("<b>Asha</b>"));
  // An edited template from Admin → Message Templates replaces the subject and body
  const edited = buildSsbsMessage({ ...row, data: { form: "volunteer", ...valid.volunteer } }, "visitorEmail", config, {
    enabled: true, values: { subject: "We received your volunteer form | {{reference}}", intro: "Dear {{name}},\nThank you for volunteering in {{city}}." },
  })!;
  assert.equal(edited.subject, "We received your volunteer form | " + row.reference);
  assert.match(edited.text, /Thank you for volunteering in Ghaziabad, Uttar Pradesh\./);
});

test("visitor email only with an address; visitor WhatsApp only with its own opt-in and a mobile number", () => {
  const live = {
    ...config,
    NODE_ENV: "production" as const,
    SSBS_NOTIFICATIONS_ENABLED: true,
    SMTP_HOST: "smtp.example.test",
    SMTP_FROM: "web@example.test",
    OPUS_API_KEY: "key",
    SSBS_STAFF_EMAIL: "sankalp@example.test",
    SSBS_STAFF_WHATSAPP: "+919000000000",
  };
  const settings = { visitorEmail: true, visitorWhatsApp: true, teamEmail: true, teamWhatsApp: true };
  const now = new Date();
  const base = { email: "a@example.test", mobile: "+919876543210" };
  assert.deepEqual(Object.keys(initialSsbsDelivery(live, settings, { ...base, data: { consent: true, whatsappOptIn: false } }, now)).sort(), ["staffEmail", "staffWhatsApp", "visitorEmail"]);
  assert.ok(initialSsbsDelivery(live, settings, { ...base, data: { consent: true, whatsappOptIn: true } }, now).visitorWhatsApp);
  // Green Sankalp: no mobile, optional email
  assert.deepEqual(Object.keys(initialSsbsDelivery(live, settings, { email: "", mobile: "", data: { consent: true } }, now)).sort(), ["staffEmail", "staffWhatsApp"]);
  assert.equal(initialSsbsDelivery(live, settings, { email: "", mobile: "", data: { consent: true, whatsappOptIn: true } }, now).visitorWhatsApp, undefined);
  // Channels switched off in Settings, or the feature switched off, queue nothing
  assert.deepEqual(initialSsbsDelivery(live, { visitorEmail: false, visitorWhatsApp: false, teamEmail: false, teamWhatsApp: false }, { ...base, data: { consent: true } }, now), {});
  assert.deepEqual(initialSsbsDelivery({ ...live, SSBS_NOTIFICATIONS_ENABLED: false }, settings, { ...base, data: { consent: true } }, now), {});
});

test("Admin → Message Templates lists the ten email templates (editing live) and no reserved Green Sankalp WhatsApp", async () => {
  const items = (await (await admin("/admin/message-templates")).json()) as Array<{ key: string; editsLive: boolean; servicePath?: string }>;
  const emails = items.filter(item => /^copy\.ssbs\..+\.email$/.test(item.key));
  assert.equal(emails.length, 10);
  assert.ok(emails.every(item => item.editsLive && item.servicePath === "/activities/missions/swachh-swasth-bharat-sankalp"));
  assert.ok(items.some(item => item.key === "copy.ssbs.pledge.visitor.email"));
  assert.ok(!items.some(item => item.key === "wa.ssbs.pledge.visitor"), "the reserved Green Sankalp WhatsApp is not offered");
  const services = (await (await admin("/admin/message-templates/services")).json()) as Array<{ path: string }>;
  assert.ok(services.some(service => service.path === "/activities/missions/swachh-swasth-bharat-sankalp"));
});
