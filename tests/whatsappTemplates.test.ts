import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { ObjectId } from "mongodb";
import { randomBytes } from "node:crypto";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { loadConfig } from "../src/secure/env.ts";
import { hashPassword, totpAt } from "../src/secure/crypto.ts";
import { database, secureIndexes, staff } from "../src/secure/store.ts";
// @ts-expect-error The legacy Express entry point is JavaScript.
import { createApp } from "../server.js";
import { whatsAppTemplatesIndexes } from "../src/secure/whatsappTemplates.ts";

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
  await mongoose.connect(memory.getUri("ngt_whatsapp_template_test"));
  await Promise.all([secureIndexes(), whatsAppTemplatesIndexes()]);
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

let adminToken: string;
function authFetch(path: string, method = "GET", body?: unknown) {
  return fetch(base + path, { method, headers: { Authorization: "Bearer " + adminToken, Origin: admin,
    ...(body !== undefined && { "Content-Type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) });
}

async function resJson(res: Response) {
  const text = await res.text();
  return { status: res.status, text, data: JSON.parse(text) };
}

async function loginAsSuperAdmin() {
  const loginRes = await post("/auth/login", { identifier: "test", password });
  const login = await resJson(loginRes);
  assert.equal(login.status, 200, login.text);
  const challenge = login.data.challenge;

  const setupRes = await post("/auth/setup-2fa", { challenge });
  const setup = await resJson(setupRes);
  assert.equal(setup.status, 200, setup.text);
  assert.ok(setup.data.secret);

  const code = totpAt(setup.data.secret, Math.floor(Date.now() / 30_000) + 1);
  const verifiedRes = await post("/auth/verify-2fa", { challenge, code });
  const verified = await resJson(verifiedRes);
  assert.equal(verified.status, 200, verified.text);
  adminToken = verified.data.accessToken;
  assert.ok(adminToken);
}

const templatePayload = {
  name: "Registration Confirmation",
  internalDescription: "Sent to visitors after event registration",
  service: "/event/indo-himalayan-expo",
  language: "en",
  category: "UTILITY",
  version: 1,
  isActive: true,
  tags: ["registration", "event"],
  components: {
    header: { type: "TEXT", content: "Namo Gange Trust" },
    body: { text: "Namaste {{1}},\n\nYour registration for {{2}} is confirmed.\n\nRegistration ID: {{3}}", variables: ["{{1}}", "{{2}}", "{{3}}"] },
    footer: { text: "Namo Gange Trust" },
    buttons: [
      { type: "QUICK_REPLY", label: "View Registration" },
      { type: "WEBSITE_URL", label: "Contact Us", url: "https://namogange.org/contact" },
    ],
  },
  exampleValues: { "{{1}}": "Sompal", "{{2}}": "Indo Himalayan Expo", "{{3}}": "NGT2026001" },
  variableMapping: [
    { variable: "{{1}}", dynamicSource: "Visitor Name" },
    { variable: "{{2}}", dynamicSource: "Event Name" },
    { variable: "{{3}}", dynamicSource: "Registration ID" },
  ],
};

async function createTemplate(payload = templatePayload) {
  const res = await authFetch("/admin/whatsapp/templates", "POST", payload);
  const result = await resJson(res);
  assert.equal(result.status, 201, result.text);
  return result.data.data;
}

test("whatsapp templates require authentication", async () => {
  assert.equal((await fetch(base + "/admin/whatsapp/templates")).status, 401);
  assert.equal((await post("/admin/whatsapp/templates", templatePayload)).status, 401);
  assert.equal((await fetch(base + "/admin/whatsapp/templates/" + new ObjectId())).status, 401);
  assert.equal((await fetch(base + "/admin/whatsapp/notification-rules")).status, 401);
  assert.equal((await post("/admin/whatsapp/notification-rules", {})).status, 401);
  assert.equal((await fetch(base + "/admin/whatsapp/message-logs")).status, 401);
  assert.equal((await post("/admin/whatsapp/consents", {})).status, 401);
});

test("login as superadmin", async () => {
  await loginAsSuperAdmin();
  assert.ok(adminToken);
});

test("create whatsapp template success", async () => {
  const data = await createTemplate();
  assert.equal(data.name, "Registration Confirmation");
  assert.equal(data.metaApprovalStatus, "DRAFT");
  assert.equal(data.metaTemplateId, null);
  assert.ok(data._id);
});

test("create whatsapp template 400 on missing example value", async () => {
  const bad = { ...templatePayload, exampleValues: { "{{1}}": "Sompal" } };
  const res = await authFetch("/admin/whatsapp/templates", "POST", bad);
  assert.equal(res.status, 400, await res.text());
});

test("create whatsapp template 400 on bad button config", async () => {
  const bad = { ...templatePayload, components: { ...templatePayload.components, buttons: [{ type: "WEBSITE_URL", label: "No URL" }] } };
  const res = await authFetch("/admin/whatsapp/templates", "POST", bad);
  assert.equal(res.status, 400, await res.text());
});

test("list whatsapp templates", async () => {
  await createTemplate();
  const res = await authFetch("/admin/whatsapp/templates");
  const result = await resJson(res);
  assert.equal(result.status, 200, result.text);
  assert.equal(result.data.success, true);
  assert.ok(Array.isArray(result.data.data));
  assert.ok(result.data.data.length >= 1);
});

test("get whatsapp template by id", async () => {
  const created = await createTemplate();
  const id = created._id;
  const res = await authFetch("/admin/whatsapp/templates/" + id);
  const result = await resJson(res);
  assert.equal(result.status, 200, result.text);
  assert.equal(result.data.data.name, "Registration Confirmation");
});

test("update whatsapp template", async () => {
  const created = await createTemplate();
  const id = created._id;
  const res = await authFetch("/admin/whatsapp/templates/" + id, "PUT", { name: "Updated Template", isActive: false });
  const result = await resJson(res);
  assert.equal(result.status, 200, result.text);
  assert.equal(result.data.data.name, "Updated Template");
  assert.equal(result.data.data.isActive, false);
});

test("archive and restore whatsapp template", async () => {
  const created = await createTemplate();
  const id = created._id;

  const archived = await authFetch("/admin/whatsapp/templates/" + id + "/archive", "POST");
  assert.equal(archived.status, 200, await archived.text());

  const listRes = await authFetch("/admin/whatsapp/templates");
  const list = await resJson(listRes);
  assert.equal(list.data.data.find((t: { _id: string }) => t._id === id), undefined);

  const restored = await authFetch("/admin/whatsapp/templates/" + id + "/restore", "POST");
  assert.equal(restored.status, 200, await restored.text());

  const list2Res = await authFetch("/admin/whatsapp/templates");
  const list2 = await resJson(list2Res);
  assert.ok(list2.data.data.find((t: { _id: string }) => t._id === id));
});

test("submit template for meta approval", async () => {
  const created = await createTemplate();
  const id = created._id;
  const res = await authFetch("/admin/whatsapp/templates/" + id + "/submit", "POST", { language: "en", category: "UTILITY" });
  const result = await resJson(res);
  assert.equal(result.status, 200, result.text);
  assert.equal(result.data.data.metaApprovalStatus, "SUBMITTED");
  assert.ok(result.data.data.lastSubmittedAt);
});

test("update template with approved status resets to draft", async () => {
  const created = await createTemplate();
  const id = created._id;

  await authFetch("/admin/whatsapp/templates/" + id + "/submit", "POST", {});

  const res = await authFetch("/admin/whatsapp/templates/" + id, "PUT", { components: { ...templatePayload.components, body: { ...templatePayload.components.body, text: "Updated body {{1}}" } } });
  const result = await resJson(res);
  assert.equal(result.status, 200, result.text);
  assert.equal(result.data.data.metaApprovalStatus, "DRAFT");
});

test("preview whatsapp template", async () => {
  const created = await createTemplate();
  const id = created._id;
  const res = await authFetch("/admin/whatsapp/templates/" + id + "/preview", "POST", { exampleValues: { "{{1}}": "Test User", "{{2}}": "Test Event", "{{3}}": "TEST-001" } });
  const result = await resJson(res);
  assert.equal(result.status, 200, result.text);
  assert.equal(result.data.data.preview.body.includes("Test User"), true);
  assert.equal(result.data.data.preview.body.includes("Test Event"), true);
  assert.equal(result.data.data.preview.body.includes("TEST-001"), true);
});

test("create notification rule", async () => {
  const created = await createTemplate();
  const templateId = created._id;
  const res = await authFetch("/admin/whatsapp/notification-rules", "POST", {
    trigger: "New Registration",
    recipient: "Visitor",
    service: "/event/indo-himalayan-expo",
    templateId,
    isActive: true,
  });
  const result = await resJson(res);
  assert.equal(result.status, 201, result.text);
  assert.equal(result.data.success, true);
  assert.equal(result.data.data.trigger, "New Registration");
  assert.equal(result.data.data.recipient, "Visitor");
});

test("create notification rule with invalid template", async () => {
  const res = await authFetch("/admin/whatsapp/notification-rules", "POST", {
    trigger: "New Registration",
    recipient: "Visitor",
    service: "/event/indo-himalayan-expo",
    templateId: new ObjectId().toHexString(),
    isActive: true,
  });
  assert.equal(res.status, 400, await res.text());
});

test("list notification rules", async () => {
  await createTemplate();
  const res = await authFetch("/admin/whatsapp/notification-rules");
  const result = await resJson(res);
  assert.equal(result.status, 200, result.text);
  assert.equal(result.data.success, true);
  assert.ok(Array.isArray(result.data.data));
});

test("create message log", async () => {
  const created = await createTemplate();
  const res = await authFetch("/admin/whatsapp/message-logs", "POST", {
    recipient: "+919123456789",
    templateId: created._id,
    status: "SENT",
    messageId: "msg_12345",
  });
  const result = await resJson(res);
  assert.equal(result.status, 201, result.text);
  assert.equal(result.data.success, true);
  assert.equal(result.data.data.recipient, "+919123456789");
  assert.equal(result.data.data.status, "SENT");
});

test("list message logs", async () => {
  const res = await authFetch("/admin/whatsapp/message-logs");
  const result = await resJson(res);
  assert.equal(result.status, 200, result.text);
  assert.equal(result.data.success, true);
  assert.ok(Array.isArray(result.data.data));
});

test("create whatsapp consent", async () => {
  const res = await authFetch("/admin/whatsapp/consents", "POST", {
    contact: "+919123456789",
    consentSource: "WEBSITE_FORM",
    optOut: false,
    unsubscribeKeyword: "STOP",
  });
  const result = await resJson(res);
  assert.equal(result.status, 201, result.text);
  assert.equal(result.data.success, true);
  assert.equal(result.data.data.contact, "+919123456789");
  assert.equal(result.data.data.optOut, false);
});

test("create duplicate consent updates existing", async () => {
  await authFetch("/admin/whatsapp/consents", "POST", {
    contact: "+919123456789",
    consentSource: "EVENT_REGISTRATION",
    optOut: true,
    unsubscribeKeyword: "UNSUBSCRIBE",
  });
  const res = await authFetch("/admin/whatsapp/consents", "POST", {
    contact: "+919123456789",
    consentSource: "WEBSITE_FORM",
    optOut: false,
    unsubscribeKeyword: "STOP",
  });
  const result = await resJson(res);
  assert.equal(result.status, 200, result.text);
  assert.equal(result.data.data.optOut, false);
  assert.equal(result.data.data.consentSource, "WEBSITE_FORM");
});

test("audit entries are recorded for template operations", async () => {
  const audits = database().collection("ngt_audit_events");
  const created = await createTemplate();
  const id = created._id;

  const countBefore = await audits.countDocuments({ entityType: "whatsapp_template", entityId: id });
  assert.ok(countBefore >= 1);

  await authFetch("/admin/whatsapp/templates/" + id, "PUT", { name: "Audited Template" });
  const countAfter = await audits.countDocuments({ entityType: "whatsapp_template", entityId: id });
  assert.ok(countAfter > countBefore);
});

const emailTemplatePayload = {
  name: "Pind Daan — Registration",
  internalDescription: "Email confirmation sent to visitor after Pind Daan registration",
  service: "/activities/missions/pind-daan",
  sentTo: "visitor" as const,
  language: "en",
  subject: "Pind Daan Registration Confirmed",
  body: "Namaste {{1}},\n\nYour Pind Daan registration is confirmed.\n\nReference ID: {{2}}",
  variables: ["{{1}}", "{{2}}"],
  exampleValues: { "{{1}}": "Sompal", "{{2}}": "PD-2026-001" },
  isActive: true,
  tags: ["registration", "mission"],
};

async function createEmailTemplate(payload = emailTemplatePayload) {
  const res = await authFetch("/admin/whatsapp/email-templates", "POST", payload);
  const result = await resJson(res);
  assert.equal(result.status, 201, result.text);
  return result.data.data;
}

test("email templates require authentication", async () => {
  assert.equal((await fetch(base + "/admin/whatsapp/email-templates")).status, 401);
  assert.equal((await post("/admin/whatsapp/email-templates", emailTemplatePayload)).status, 401);
  assert.equal((await fetch(base + "/admin/whatsapp/email-templates/" + new ObjectId())).status, 401);
});

test("create email template success", async () => {
  const data = await createEmailTemplate();
  assert.equal(data.name, "Pind Daan — Registration");
  assert.equal(data.service, "/activities/missions/pind-daan");
  assert.equal(data.sentTo, "visitor");
  assert.equal(data.subject, "Pind Daan Registration Confirmed");
  assert.equal(data.isActive, true);
  assert.ok(data._id);
});

test("create email template 400 on missing example value", async () => {
  const bad = { ...emailTemplatePayload, exampleValues: { "{{1}}": "Sompal" } };
  const res = await authFetch("/admin/whatsapp/email-templates", "POST", bad);
  assert.equal(res.status, 400, await res.text());
});

test("list email templates", async () => {
  await createEmailTemplate();
  const res = await authFetch("/admin/whatsapp/email-templates");
  const result = await resJson(res);
  assert.equal(result.status, 200, result.text);
  assert.equal(result.data.success, true);
  assert.ok(Array.isArray(result.data.data));
  assert.ok(result.data.data.length >= 1);
});

test("get email template by id", async () => {
  const created = await createEmailTemplate();
  const id = created._id;
  const res = await authFetch("/admin/whatsapp/email-templates/" + id);
  const result = await resJson(res);
  assert.equal(result.status, 200, result.text);
  assert.equal(result.data.data.name, "Pind Daan — Registration");
});

test("update email template", async () => {
  const created = await createEmailTemplate();
  const id = created._id;
  const res = await authFetch("/admin/whatsapp/email-templates/" + id, "PUT", { name: "Updated Email Template", isActive: false });
  const result = await resJson(res);
  assert.equal(result.status, 200, result.text);
  assert.equal(result.data.data.name, "Updated Email Template");
  assert.equal(result.data.data.isActive, false);
});

test("archive and restore email template", async () => {
  const created = await createEmailTemplate();
  const id = created._id;

  const archived = await authFetch("/admin/whatsapp/email-templates/" + id + "/archive", "POST");
  assert.equal(archived.status, 200, await archived.text());

  const listRes = await authFetch("/admin/whatsapp/email-templates");
  const list = await resJson(listRes);
  assert.equal(list.data.data.find((t: { _id: string }) => t._id === id), undefined);

  const restored = await authFetch("/admin/whatsapp/email-templates/" + id + "/restore", "POST");
  assert.equal(restored.status, 200, await restored.text());

  const list2Res = await authFetch("/admin/whatsapp/email-templates");
  const list2 = await resJson(list2Res);
  assert.ok(list2.data.data.find((t: { _id: string }) => t._id === id));
});

test("preview email template", async () => {
  const created = await createEmailTemplate();
  const id = created._id;
  const res = await authFetch("/admin/whatsapp/email-templates/" + id + "/preview", "POST", { exampleValues: { "{{1}}": "Test User", "{{2}}": "TEST-001" } });
  const result = await resJson(res);
  assert.equal(result.status, 200, result.text);
  assert.equal(result.data.data.subject.includes("Test User"), false); // subject has no variables
  assert.equal(result.data.data.body.includes("Test User"), true);
  assert.equal(result.data.data.body.includes("TEST-001"), true);
});

test("audit entries are recorded for email template operations", async () => {
  const audits = database().collection("ngt_audit_events");
  const created = await createEmailTemplate();
  const id = created._id;

  const countBefore = await audits.countDocuments({ entityType: "email_template", entityId: id });
  assert.ok(countBefore >= 1);

  await authFetch("/admin/whatsapp/email-templates/" + id, "PUT", { name: "Audited Email Template" });
  const countAfter = await audits.countDocuments({ entityType: "email_template", entityId: id });
  assert.ok(countAfter > countBefore);
});

test("list whatsapp templates with search filter", async () => {
  await createTemplate({ ...templatePayload, name: "Unique Search Template" });
  const res = await authFetch("/admin/whatsapp/templates?search=Unique%20Search");
  const result = await resJson(res);
  assert.equal(result.status, 200, result.text);
  assert.ok(result.data.data.find((t: { name: string }) => t.name === "Unique Search Template"));
});

test("list whatsapp templates with service filter", async () => {
  await createTemplate({ ...templatePayload, service: "/event/indo-himalayan-expo" });
  const res = await authFetch("/admin/whatsapp/templates?service=%2Fevent%2Findo-himalayan-expo");
  const result = await resJson(res);
  assert.equal(result.status, 200, result.text);
  assert.ok(result.data.data.length >= 1);
  assert.ok(result.data.data.every((t: { service: string }) => t.service === "/event/indo-himalayan-expo"));
});

test("duplicate whatsapp template", async () => {
  const created = await createTemplate();
  const id = created._id;
  const res = await authFetch(`/admin/whatsapp/templates/${id}/duplicate`, "POST", { name: "Duplicated Template" });
  const result = await resJson(res);
  assert.equal(result.status, 201, result.text);
  assert.equal(result.data.data.name, "Duplicated Template");
  assert.equal(result.data.data.metaApprovalStatus, "DRAFT");
  assert.equal(result.data.data.isActive, false);
  assert.ok(result.data.data.versionHistory);
  assert.equal(result.data.data.versionHistory.length, 1);

  // Original should remain unchanged
  const originalRes = await authFetch("/admin/whatsapp/templates/" + id);
  const original = await resJson(originalRes);
  assert.equal(original.data.data.name, "Registration Confirmation");
});

test("duplicate email template", async () => {
  const created = await createEmailTemplate();
  const id = created._id;
  const res = await authFetch(`/admin/whatsapp/email-templates/${id}/duplicate`, "POST", { name: "Duplicated Email" });
  const result = await resJson(res);
  assert.equal(result.status, 201, result.text);
  assert.equal(result.data.data.name, "Duplicated Email");
  assert.equal(result.data.data.isActive, false);
  assert.ok(result.data.data.versionHistory);
});

test("list email templates with search filter", async () => {
  await createEmailTemplate({ ...emailTemplatePayload, name: "Unique Email Search" });
  const res = await authFetch("/admin/whatsapp/email-templates?search=Unique%20Email");
  const result = await resJson(res);
  assert.equal(result.status, 200, result.text);
  assert.ok(result.data.data.find((t: { name: string }) => t.name === "Unique Email Search"));
});

test("list email templates with sentTo filter", async () => {
  await createEmailTemplate({
    ...emailTemplatePayload,
    name: "Team Email Template",
    sentTo: "team" as const,
  } as unknown as Parameters<typeof createEmailTemplate>[0]);
  const res = await authFetch("/admin/whatsapp/email-templates?sentTo=team");
  const result = await resJson(res);
  assert.equal(result.status, 200, result.text);
  assert.ok(result.data.data.length >= 1);
  assert.ok(result.data.data.every((t: { sentTo: string }) => t.sentTo === "team"));
});

test("version history tracked on whatsapp template update", async () => {
  const created = await createTemplate();
  const id = created._id;
  assert.ok(created.versionHistory);
  assert.equal(created.versionHistory.length, 1);
  assert.equal(created.versionHistory[0].version, 1);

  await authFetch("/admin/whatsapp/templates/" + id, "PUT", { name: "Versioned Template" });
  const updatedRes = await authFetch("/admin/whatsapp/templates/" + id);
  const updated = await resJson(updatedRes);
  assert.equal(updated.data.data.version, 2);
  assert.equal(updated.data.data.versionHistory.length, 2);
  assert.equal(updated.data.data.versionHistory[1].version, 2);
  assert.equal(updated.data.data.versionHistory[1].snapshot.name, "Versioned Template");
});

test("version history tracked on email template update", async () => {
  const created = await createEmailTemplate();
  const id = created._id;
  assert.ok(created.versionHistory);
  assert.equal(created.versionHistory.length, 1);

  await authFetch("/admin/whatsapp/email-templates/" + id, "PUT", { subject: "Updated Subject" });
  const updatedRes = await authFetch("/admin/whatsapp/email-templates/" + id);
  const updated = await resJson(updatedRes);
  assert.equal(updated.data.data.version, 2);
  assert.equal(updated.data.data.versionHistory.length, 2);
  assert.equal(updated.data.data.versionHistory[1].snapshot.subject, "Updated Subject");
});

test("consistency check for whatsapp template", async () => {
  const created = await createTemplate();
  const id = created._id;
  const res = await authFetch(`/admin/whatsapp/templates/${id}/consistency-check`, "POST", {});
  const result = await resJson(res);
  assert.equal(result.status, 200, result.text);
  assert.equal(result.data.data.templateId, id);
  assert.equal(result.data.data.isValid, true);
  assert.equal(result.data.data.issues.length, 0);
  assert.ok(result.data.data.media360Consistency === null || result.data.data.media360Consistency.configured === false);
});

test("consistency check finds missing example values", async () => {
  const created = await createTemplate();
  const id = created._id;

  // Update to remove an example value
  await authFetch("/admin/whatsapp/templates/" + id, "PUT", {
    exampleValues: { "{{1}}": "Sompal" },
  });
  const res = await authFetch(`/admin/whatsapp/templates/${id}/consistency-check`, "POST", {});
  const result = await resJson(res);
  assert.equal(result.status, 200, result.text);
  assert.equal(result.data.data.isValid, false);
  assert.ok(result.data.data.issues.length > 0);
});

test("list email templates with pagination", async () => {
  await createEmailTemplate();
  await createEmailTemplate({ ...emailTemplatePayload, name: "Second Email Template" });
  const res = await authFetch("/admin/whatsapp/email-templates?limit=1");
  const result = await resJson(res);
  assert.equal(result.status, 200, result.text);
  assert.equal(result.data.data.length, 1);
  assert.ok(result.data.total >= 2);
});
