import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { ObjectId } from "mongodb";
import { loadConfig } from "../src/secure/env.ts";
import definitions from "../src/secure/icaForms.json" with { type: "json" };
import { buildIcaMessage, initialIcaDelivery } from "../src/secure/icaNotifications.ts";
import copy from "../src/secure/icaMessageCopy.json" with { type: "json" };

const config = loadConfig({
  WEBSITE_URL: "https://site.example.test",
  NODE_ENV: "test",
  HOST: "127.0.0.1",
  PORT: "8000",
  MONGO_URL: "mongodb://localhost/unused",
  ADMIN_ORIGIN: "http://localhost:3003",
  CORS_ORIGINS: "http://localhost:3002,http://localhost:3003",
  TRUST_PROXY: "127.0.0.1",
  COOKIE_NAME: "ngt-ica-mail-test",
  COOKIE_SECURE: "false",
  COOKIE_SAME_SITE: "strict",
  ACCESS_TOKEN_KEY: randomBytes(32).toString("hex"),
  DATA_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
});

// Required answers only (what every saved request is guaranteed to carry), as the route stores them
const required: Record<string, Record<string, unknown>> = {
  artist: { state: "Test State", district: "Test District", art: "Folk painting", experience: "1–5 years", support: "Market access / livelihood" },
  group: { state: "Test State", district: "Test District", group: "Test Collective", art: "Puppetry", members: 12 },
  opportunity: { state: "Test State", district: "Test District", org: "Test Event", kind: "Workshop / training" },
  partner: { state: "Test State", district: "Test District", org: "Test Organisation", kind: "Corporate / CSR" },
  volunteer: { state: "Test State", district: "Test District", interest: "Cultural events", availability: "Weekends" },
  support: { state: "Test State", district: "Test District", kind: "Art materials / equipment" },
};
const row = (form: string, extra: Record<string, unknown> = {}) => ({
  _id: new ObjectId(),
  name: "Test Artist",
  reference: "NGT-ICA-ART-2026-ABCDEFGH",
  data: { form, consent: true, ...required[form], ...extra },
});

test("every ICA form has both email templates, and each uses only answers the form requires", () => {
  assert.deepEqual(Object.keys(copy).sort(), Object.keys(definitions).sort());
  const ids = new Set<string>();
  for (const [form, template] of Object.entries(copy)) {
    const fields = (definitions as Record<string, { fields: { key: string; required: boolean }[] }>)[form].fields;
    const allowed = new Set(["name", "reference_no", "record_url", ...fields.filter(field => field.required).map(field => field.key)]);
    for (const text of Object.values(template)) {
      for (const [, key] of text.matchAll(/\{\{([a-z_]+)\}\}/g)) assert.ok(allowed.has(key), form + " uses " + key);
    }
    ids.add(template.visitorEmailId).add(template.staffEmailId);
  }
  assert.equal(ids.size, 12);
});

test("the 12 ICA emails fill completely in the shared layout; team alerts carry no applicant details", () => {
  for (const form of Object.keys(copy)) {
    const visitor = buildIcaMessage(row(form), "visitorEmail", config);
    assert.ok(visitor?.html, form + " visitor email");
    assert.doesNotMatch(visitor.subject + visitor.text + visitor.html, /\{\{[a-z_]*\}\}/, form);
    assert.match(visitor.subject, /NGT-ICA-ART-2026-ABCDEFGH/);
    assert.match(visitor.text, /^Dear Test Artist,/);
    assert.match(visitor.html, /Indian Folk &amp; Tribal Art/);

    const staff = buildIcaMessage(row(form, { phone: "+919000000000" }), "staffEmail", config);
    assert.ok(staff?.html, form + " staff email");
    assert.doesNotMatch(staff.text + staff.html, /Test Artist|9000000000/, form);
    assert.match(staff.html, /\/indian-folk-tribal-art-submissions\?open=[a-f\d]{24}/);

    assert.match(buildIcaMessage(row(form), "visitorWhatsApp", config)!.text, /^Dear Test Artist,[^{]*Reference No\.: NGT-ICA-ART-2026-ABCDEFGH/, form);
    const alert = buildIcaMessage(row(form, { phone: "+919000000000" }), "staffWhatsApp", config)!.text;
    assert.match(alert, /NGT-ICA-ART-2026-ABCDEFGH[^{]*Location: Test District, Test State[^{]*\/indian-folk-tribal-art-submissions\?open=[a-f\d]{24}$/, form);
    assert.doesNotMatch(alert, /Test Artist|9000000000/, form);
  }
  // A missing required answer never produces a half-filled email
  assert.equal(buildIcaMessage(row("artist", { art: "" }), "visitorEmail", config), null);
  assert.equal(buildIcaMessage({ ...row("artist"), data: { form: "unknown" } }, "visitorEmail", config), null);
  // Visitor text is escaped in the HTML version
  const html = buildIcaMessage({ ...row("volunteer"), name: "<b>Ravi</b>" }, "visitorEmail", config)!.html ?? "";
  assert.doesNotMatch(html, /<b>Ravi<\/b>/);
  assert.match(html, /&lt;b&gt;Ravi&lt;\/b&gt;/);
});

test("ICA emails are queued only when enabled, with a visitor address and consent, and with a staff recipient", () => {
  const now = new Date();
  const settings = { visitorEmail: true, visitorWhatsApp: true, teamEmail: true, teamWhatsApp: true };
  const live = { ...config, NODE_ENV: "development" as const, ICA_NOTIFICATIONS_ENABLED: true, SMTP_HOST: "smtp.example.test", SMTP_FROM: "web@example.test", ICA_STAFF_EMAIL: "ica@example.test" };
  const job = { state: "pending", attempts: 0, nextAt: now };
  assert.deepEqual(initialIcaDelivery(live, settings, { email: "artist@gmail.com", mobile: "", data: { consent: true } }, now), { visitorEmail: job, staffEmail: job });
  assert.deepEqual(initialIcaDelivery(live, settings, { email: "", mobile: "", data: { consent: true } }, now), { staffEmail: job });
  assert.deepEqual(initialIcaDelivery({ ...live, ICA_STAFF_EMAIL: undefined, FORM_NOTIFY_EMAIL: undefined }, settings, { email: "artist@gmail.com", mobile: "", data: { consent: true } }, now), {
    visitorEmail: job,
  });
  assert.deepEqual(initialIcaDelivery(live, { ...settings, visitorEmail: false }, { email: "artist@gmail.com", mobile: "", data: { consent: true } }, now), { staffEmail: job });
  assert.deepEqual(initialIcaDelivery({ ...live, SMTP_HOST: undefined }, settings, { email: "artist@gmail.com", mobile: "", data: { consent: true } }, now), {});
  assert.deepEqual(initialIcaDelivery({ ...live, ICA_NOTIFICATIONS_ENABLED: false }, settings, { email: "artist@gmail.com", mobile: "", data: { consent: true } }, now), {});
  assert.deepEqual(initialIcaDelivery(config, settings, { email: "artist@gmail.com", mobile: "", data: { consent: true } }, now), {});

  const whatsapp = { ...live, SMTP_HOST: undefined, OPUS_API_KEY: "test-fixture", ICA_STAFF_WHATSAPP: undefined, ADMIN_WHATSAPP_NUMBERS: ["9876543210"] };
  const request = { email: "", mobile: "+919123456780", data: { consent: true } };
  assert.deepEqual(initialIcaDelivery(whatsapp, settings, request, now), { visitorWhatsApp: job, staffWhatsApp: job });
  assert.deepEqual(initialIcaDelivery(whatsapp, settings, { ...request, mobile: "" }, now), { staffWhatsApp: job });
  assert.deepEqual(initialIcaDelivery(whatsapp, settings, { ...request, data: {} }, now), { staffWhatsApp: job });
  assert.deepEqual(initialIcaDelivery({ ...whatsapp, ADMIN_WHATSAPP_NUMBERS: [] }, settings, request, now), { visitorWhatsApp: job });
  assert.deepEqual(initialIcaDelivery({ ...whatsapp, ADMIN_WHATSAPP_NUMBERS: [], ICA_STAFF_WHATSAPP: "+919000000001" }, settings, request, now), { visitorWhatsApp: job, staffWhatsApp: job });
  assert.deepEqual(initialIcaDelivery(whatsapp, { ...settings, visitorWhatsApp: false, teamWhatsApp: false }, request, now), {});
});
