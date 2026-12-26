import { mantraLetter } from "../src/secure/arogyaMantraNotifications.ts";
import { renderEmail } from "../src/secure/emailLayout.ts";
import { deliveryOverride, messageTemplatesCollection } from "../src/secure/messageTemplates/store.ts";
import { buildIcaMessage } from "../src/secure/icaNotifications.ts";
import { copyDelivery, sendConfigured } from "../src/secure/messageTemplates/delivery.ts";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import jwt from "jsonwebtoken";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { loadConfig } from "../src/secure/env.ts";
import { visitorLetter } from "../src/secure/emailTemplates.ts";
import { sendLetter } from "../src/secure/mail.ts";
import { findTemplate, previewTemplate, resolveMessageTemplateOverride } from "../src/secure/messageTemplates.ts";
import { newTotp, packSecret, randomToken } from "../src/secure/crypto.ts";
import { secureIndexes, sessions, staff } from "../src/secure/store.ts";
import { sendWhatsApp, whatsappProviderHealth } from "../src/secure/whatsapp.ts";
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
  CORS_ORIGINS: `${publicOrigin},${adminOrigin}`,
  TRUST_PROXY: "127.0.0.1",
  COOKIE_NAME: "ngt-mt-test",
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
  await mongoose.connect(memory.getUri("ngt_mt_test"));
  await secureIndexes();
  const sign = async (superAdmin: boolean, username: string) => {
    const staffId = new ObjectId();
    const sid = new ObjectId();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 120_000);
    await staff().insertOne({
      _id: staffId,
      first_name: "Template",
      last_name: "Admin",
      username,
      email: `${username}@example.test`,
      mobile: "+919123456702",
      password: "unused",
      status: "Active",
      superAdmin,
      encryptedTotp: packSecret(newTotp(), config.DATA_ENCRYPTION_KEY, staffId.toHexString()),
      createdAt: now,
    });
    await sessions().insertOne({
      _id: sid,
      staffId,
      credentialVersion: 0,
      createdAt: now,
      digest: randomToken(),
      expiresAt,
      idleUntil: expiresAt,
      freshUntil: expiresAt,
    });
    return jwt.sign({ sid: sid.toHexString() }, Buffer.from(config.ACCESS_TOKEN_KEY, "hex"), {
      subject: staffId.toHexString(),
      algorithm: "HS256",
      issuer: "ngt-staff",
      audience: "ngt-admin",
      expiresIn: 120,
    });
  };
  token = await sign(true, "mt-super");
  limitedToken = await sign(false, "mt-limited");
  server = await new Promise((resolve) => {
    const running = createApp(config).listen(0, "127.0.0.1", () => resolve(running));
  });
  api = `http://127.0.0.1:${server.address().port}/api/v1`;
});

after(async () => {
  server?.close();
  await mongoose.disconnect();
  await memory?.stop();
});

function admin(path: string, method = "GET", body?: unknown, bearer = token) {
  return fetch(api + path, {
    method,
    headers: { Authorization: `Bearer ${bearer}`, Origin: adminOrigin, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

test("unauthenticated and unprivileged requests are rejected", async () => {
  const unauth = await fetch(`${api}/admin/message-templates`);
  assert.equal(unauth.status, 401);

  const forbidden = await admin("/admin/message-templates", "GET", undefined, limitedToken);
  assert.equal(forbidden.status, 403);
});

test("lists built-in email and whatsapp templates plus services", async () => {
  const listRes = await admin("/admin/message-templates");
  assert.equal(listRes.status, 200);
  const items = (await listRes.json()) as Array<{ key: string; channel: string; editsLive: boolean }>;
  const keys = items.map((t) => t.key);
  assert.equal(new Set(keys).size, keys.length, "All message template keys must be unique");
  assert.ok(items.some((t) => t.channel === "email" && t.key === "website.contact.visitor"));
  assert.ok(items.some((t) => t.channel === "whatsapp" && t.key === "wa.donation.receipt"));

  const servicesRes = await admin("/admin/message-templates/services");
  assert.equal(servicesRes.status, 200);
  const services = (await servicesRes.json()) as Array<{ path: string; label: string }>;
  assert.ok(services.some((s) => s.path === "/contact"));
});

test("creates, updates, previews, and deletes a custom template", async () => {
  const createRes = await admin("/admin/message-templates", "POST", {
    name: "Ganga Aarti Follow-up",
    audience: "visitor",
    servicePath: "/contact",
  });
  assert.equal(createRes.status, 201);
  const created = (await createRes.json()) as { key: string; custom: boolean; name: string };
  assert.equal(created.custom, true);
  assert.equal(created.name, "Ganga Aarti Follow-up");

  const updateRes = await admin(`/admin/message-templates/${encodeURIComponent(created.key)}`, "PUT", {
    name: "Ganga Aarti Updated",
    values: { subject: "Updated Subject {{reference}}", heading: "Aarti", intro: "Hello {{name}}" },
  });
  assert.equal(updateRes.status, 200);
  const updated = (await updateRes.json()) as { name: string; edited: boolean; values: Record<string, string> };
  assert.equal(updated.name, "Ganga Aarti Updated");
  assert.equal(updated.edited, true);
  assert.equal(updated.values.subject, "Updated Subject {{reference}}");

  const previewRes = await admin(`/admin/message-templates/${encodeURIComponent(created.key)}/preview`, "POST", {
    values: {
      subject: "Draft {{name}}",
      heading: "Draft Head",
      intro: "Hi {{name}}",
      heroImage: "https://res.cloudinary.com/demo/image/upload/sample.jpg",
    },
  });
  assert.equal(previewRes.status, 200);
  const preview = (await previewRes.json()) as { subject: string; html: string; text: string };
  assert.equal(preview.subject, "Draft Aarav Sharma");
  assert.ok(preview.html.includes("Draft Head"));
  assert.ok(preview.html.includes("https://res.cloudinary.com/demo/image/upload/sample.jpg"));

  const waCreateRes = await admin("/admin/message-templates", "POST", {
    name: "Custom WA Alert",
    audience: "visitor",
    servicePath: "/contact",
    channel: "whatsapp",
    campaignName: "ngt_custom_wa",
    body: "Namaste {{name}}, ref {{reference}}",
  });
  assert.equal(waCreateRes.status, 201);
  const waCreated = (await waCreateRes.json()) as {
    key: string;
    channel: string;
    custom: boolean;
    campaignName: string;
  };
  assert.equal(waCreated.channel, "whatsapp");
  assert.equal(waCreated.custom, true);
  assert.equal(waCreated.campaignName, "ngt_custom_wa");
  const waDelRes = await admin(`/admin/message-templates/${encodeURIComponent(waCreated.key)}`, "DELETE");
  assert.equal(waDelRes.status, 200);

  const resetCustomRes = await admin(`/admin/message-templates/${encodeURIComponent(created.key)}/reset`, "POST");
  assert.equal(resetCustomRes.status, 400);

  const deleteRes = await admin(`/admin/message-templates/${encodeURIComponent(created.key)}`, "DELETE");
  assert.equal(deleteRes.status, 200);
});

test("updates and resets built-in template, blocks deleting built-in, and handles whatsapp preview/test", async () => {
  const key = "website.contact.visitor";
  const updateRes = await admin(`/admin/message-templates/${key}`, "PUT", {
    values: { subject: "Custom Contact {{reference}}" },
  });
  assert.equal(updateRes.status, 200);
  const updated = (await updateRes.json()) as { edited: boolean; values: Record<string, string> };
  assert.equal(updated.edited, true);
  assert.equal(updated.values.subject, "Custom Contact {{reference}}");

  const deleteRes = await admin(`/admin/message-templates/${key}`, "DELETE");
  assert.equal(deleteRes.status, 400);

  const resetRes = await admin(`/admin/message-templates/${key}/reset`, "POST");
  assert.equal(resetRes.status, 200);
  const reset = (await resetRes.json()) as { edited: boolean };
  assert.equal(reset.edited, false);

  const waPreviewRes = await admin("/admin/message-templates/wa.contact.visitor/preview", "POST", {
    body: "Hi {{name}} ref {{reference}}",
  });
  assert.equal(waPreviewRes.status, 200);
  const waPreview = (await waPreviewRes.json()) as { text: string; sendsVia: string };
  assert.equal(waPreview.text, "Hi Aarav Sharma ref NGT-CNT-2026-1042");
  assert.equal(waPreview.sendsVia, "none");

  const waTestRes = await admin("/admin/message-templates/wa.contact.visitor/test", "POST", {
    to: "9876543210",
  });
  assert.equal(waTestRes.status, 503);
});

test("validates variables, heroImage host, unsafe script text, whatsapp params, and safe override fallback", async () => {
  const badVar = await admin("/admin/message-templates/website.contact.visitor", "PUT", {
    values: { subject: "Hello {{nmae}}" },
  });
  assert.equal(badVar.status, 400);

  const badScript = await admin("/admin/message-templates/website.contact.visitor", "PUT", {
    values: { intro: "<script>alert(1)</script>" },
  });
  assert.equal(badScript.status, 400);

  const badHost = await admin("/admin/message-templates/website.contact.visitor", "PUT", {
    values: { heroImage: "https://untrusted.example.com/pic.png" },
  });
  assert.equal(badHost.status, 400);

  const badProto = await admin("/admin/message-templates/website.contact.visitor", "PUT", {
    values: { heroImage: "http://res.cloudinary.com/demo/image/upload/sample.jpg" },
  });
  assert.equal(badProto.status, 400);

  const goodImg = await admin("/admin/message-templates/website.contact.visitor", "PUT", {
    values: { heroImage: "https://res.cloudinary.com/demo/image/upload/sample.jpg" },
  });
  assert.equal(goodImg.status, 200);

  const badWaParams = await admin("/admin/message-templates/wa.contact.visitor", "PUT", {
    params: ["{{name}}"],
  });
  assert.equal(badWaParams.status, 400);

  const badCampaign = await admin("/admin/message-templates/wa.contact.visitor", "PUT", {
    campaignName: "Invalid Campaign!",
  });
  assert.equal(badCampaign.status, 400);

  const override = await resolveMessageTemplateOverride("website.contact.visitor");
  assert.equal(override?.values?.heroImage, "https://res.cloudinary.com/demo/image/upload/sample.jpg");

  const missingOverride = await resolveMessageTemplateOverride("non.existent.key");
  assert.equal(missingOverride, null);

  await admin("/admin/message-templates/website.contact.visitor/reset", "POST");

  const letter = visitorLetter({
    kind: "contact",
    reference: "NGT-CNT-TEST-1",
    name: "Aarav",
    email: "aarav@example.test",
    data: { enquiryType: "General" },
    createdAt: new Date(),
  });
  assert.equal(letter.templateKey, "website.contact.visitor");

  // Disable a non-required live template (website.contact.team) and verify sendLetter skips cleanly
  const disableTeam = await admin("/admin/message-templates/website.contact.team", "PUT", { enabled: false });
  assert.equal(disableTeam.status, 200);
  await sendLetter(config, "team@example.test", { ...letter, templateKey: "website.contact.team" });
  await admin("/admin/message-templates/website.contact.team/reset", "POST");
});

test("required delivery, styling, partial edits and reset survive a fresh lookup", async () => {
  const key = "website.contact.visitor";
  const path = "/admin/message-templates/" + key;
  assert.equal((await admin(path, "PUT", { enabled: false })).status, 400);
  assert.equal((await admin(path, "PUT", { values: { heroBg: "red" } })).status, 400);
  assert.equal(
    (await admin(path, "PUT", { values: { heroBg: "#234567", intro: "<strong>Dear {{name}}</strong>" } })).status,
    200,
  );
  assert.equal((await admin(path, "PUT", { values: { subject: "Reference {{reference}}" } })).status, 200);
  assert.equal((await deliveryOverride(key))?.values?.heroBg, "#234567");
  const preview = await (await admin(path + "/preview", "POST", {})).json();
  assert.match(preview.html, /#234567/);
  assert.match(preview.html, /<strong>Dear Aarav Sharma<\/strong>/);
  assert.equal((await admin(path + "/reset", "POST")).status, 200);
  assert.equal(await deliveryOverride(key), null);
  assert.ok((await messageTemplatesCollection().findOne({ _id: key }))?.deletedAt);
});

test("custom wording only applies after activation to its own channel and audience", async () => {
  const path = "/admin/message-templates";
  const draft = await (
    await admin(path, "POST", { name: "Special receipt", audience: "visitor", servicePath: "/contact" })
  ).json();
  assert.equal(draft.enabled, false);
  assert.equal(await deliveryOverride("website.contact.visitor"), null);
  assert.equal((await admin(path + "/" + draft.key, "PUT", { enabled: true })).status, 200);
  assert.match((await deliveryOverride("website.contact.visitor"))?.values?.subject ?? "", /Special receipt/);
  assert.equal(await deliveryOverride("website.contact.team"), null);
  assert.equal(await deliveryOverride("wa.contact.visitor"), null);
  assert.equal((await admin(path + "/" + draft.key, "DELETE")).status, 200);
  assert.equal(await deliveryOverride("website.contact.visitor"), null);
});

test("festival previews keep pending WhatsApp edits out of the approved preview", async () => {
  const path = "/admin/message-templates/";
  assert.equal((await admin(path + "wa.aff-05.visitor", "PUT", { enabled: true })).status, 400);
  assert.equal((await admin(path + "event.aff-01.email", "PUT", { values: { heading: "Film received" } })).status, 200);
  assert.equal(
    (await admin(path + "wa.aff-01.visitor", "PUT", { opusBody: "Film received {{enquiry_id}}" })).status,
    200,
  );
  const preview = await (await admin("/admin/event-templates/AFF-01/preview")).json();
  assert.ok(preview.html.includes("Film received"));
  assert.equal(preview.whatsappApprovalStatus, "pending");
  assert.doesNotMatch(preview.whatsapp, /^Film received QA-ENQ-2027/);
  assert.match(preview.whatsapp, /Arogya Film Festival entry/);
});

test("approved campaign respects saved parameter order and disabled templates skip delivery", async () => {
  const original = globalThis.fetch;
  const sent: unknown[] = [];
  globalThis.fetch = async (_url, init) => {
    if (init?.method === "POST") {
      sent.push(JSON.parse(String(init.body)).parameters);
      return Response.json({ id: "mock" });
    }
    return Response.json({ items: [{ id: "approved", name: "ack", status: "APPROVED" }] });
  };
  try {
    const provider = { ...config, MEDIA360_API_KEY: "test", MEDIA360_API_BASE_URL: "https://example.test" };
    const delivery = {
      key: "wa.contact.visitor",
      vars: { name: "Sample", reference: "CNT-1" },
      override: { enabled: true, campaignName: "ack", params: ["{{reference}}", "{{name}}"] },
    };
    assert.equal(await sendConfigured(provider, "9876543210", "", delivery, "test", "id"), true);
    // a web address typed as a name is not a link in the message the provider receives
    assert.equal(await sendConfigured(provider, "9876543210", "", { ...delivery, vars: { name: "bad.example", reference: "CNT-2" } }, "test", "id"), true);
    delivery.override.enabled = false;
    assert.equal(await sendConfigured(provider, "9876543210", "", delivery, "test", "id"), false);
    assert.deepEqual(sent, [{ "1": "CNT-1", "2": "Sample" }, { "1": "CNT-2", "2": "bad. example" }]);
  } finally {
    globalThis.fetch = original;
  }
});

test("all catalog entries accept editor previews without unresolved variables", async () => {
  const path = "/admin/message-templates";
  const entries = await (await admin(path)).json();
  const errors: string[] = [];
  for (const item of entries) {
    const draft =
      item.channel === "email"
        ? { values: item.values }
        : {
            campaignName: item.campaignName,
            params: item.params,
            body: item.body ?? undefined,
            opusBody: item.opusBody ?? undefined,
          };
    try {
      const data = previewTemplate(config, await findTemplate(config, item.key), draft);
      if (/\{\{\w+\}\}/.test(JSON.stringify(data))) errors.push(item.key + " unfilled");
    } catch (err) {
      errors.push(item.key + " " + String(err));
    }
  }
  assert.deepEqual(errors, []);
});

test("a worker combines the service theme with the form subject and safe visitor variables", async () => {
  const path = "/admin/message-templates/";
  const subject = "Received {{reference_no}}";
  assert.equal((await admin(path + "website.ica.visitor", "PUT", { values: { heroBg: "#325678" } })).status, 200);
  assert.equal(
    (
      await admin(path + "copy.ica.artist.visitor.email", "PUT", {
        values: { subject, intro: "<b>Thanks {{name}}</b>" },
      })
    ).status,
    200,
  );
  const row = {
    _id: new ObjectId(),
    name: "<i>Asha</i>",
    reference: "NGT-ICA-ART-2026-ABCDEFGH",
    data: {
      form: "artist",
      consent: true,
      state: "Test State",
      district: "Test District",
      art: "Folk painting",
      experience: "1–5 years",
      support: "Market access / livelihood",
    },
  };
  const delivery = await copyDelivery("ica", "artist", "visitorEmail", row.name, row.reference);
  assert.ok(buildIcaMessage(row, "visitorEmail", config, delivery));
  assert.equal(delivery.email?.subject, "Received " + row.reference);
  assert.ok(delivery.email?.html.includes("#325678"));
  assert.ok(delivery.email?.html.includes("Thanks &lt;i&gt;Asha&lt;/i&gt;"));
  assert.equal((await copyDelivery("ica", "artist", "staffEmail", row.name, row.reference)).override, null);
});

test("deleting a custom template archives it: the record stays, readers skip it, and a second delete is refused", async () => {
  const templates = mongoose.connection.db!.collection("ngt_message_templates");
  const auditEvents = mongoose.connection.db!.collection("ngt_audit_events");
  const created = (await (await admin("/admin/message-templates", "POST", { name: "Archive Check", audience: "visitor", servicePath: "/contact" })).json()) as { key: string };
  const path = `/admin/message-templates/${encodeURIComponent(created.key)}`;
  assert.equal((await fetch(api + path, { method: "DELETE", headers: { Origin: adminOrigin } })).status, 401);
  assert.equal((await admin(path, "DELETE", undefined, limitedToken)).status, 403);

  assert.equal((await admin(path, "DELETE")).status, 200);
  const row = await templates.findOne({ _id: created.key as never });
  assert.ok(row, "never hard-deleted");
  assert.ok(row.deletedAt instanceof Date && row.deletedBy, "archived with deletedAt and deletedBy");
  const list = (await (await admin("/admin/message-templates")).json()) as Array<{ key: string }>;
  assert.ok(!list.some((item) => item.key === created.key), "an archived template is not listed");
  assert.equal(await resolveMessageTemplateOverride(created.key), null);
  assert.equal((await admin(path, "PUT", { name: "Back again" })).status, 404);
  assert.equal((await admin(path, "DELETE")).status, 404);
  const entry = await auditEvents.findOne({ action: "MESSAGE_TEMPLATE_DELETED", entityId: created.key });
  assert.ok(entry?.userId, "the delete is audited with the staff member");
});

test("resetting a built-in template archives its override; a later edit starts again from the built-in copy", async () => {
  const templates = mongoose.connection.db!.collection("ngt_message_templates");
  const auditEvents = mongoose.connection.db!.collection("ngt_audit_events");
  // Use an optional template so the test can disable delivery before reset.
  const key = "website.contact.team";
  const defaults = (await (await admin(`/admin/message-templates/${key}/reset`, "POST")).json()) as { values: Record<string, string> };
  await admin(`/admin/message-templates/${key}`, "PUT", { values: { subject: "Before Reset {{reference}}" }, enabled: false });
  assert.equal((await resolveMessageTemplateOverride(key))?.values?.subject, "Before Reset {{reference}}");

  const reset = (await (await admin(`/admin/message-templates/${key}/reset`, "POST")).json()) as { edited: boolean; enabled: boolean; values: Record<string, string> };
  assert.equal(reset.edited, false);
  assert.equal(reset.enabled, true);
  assert.equal(reset.values.subject, defaults.values.subject);
  const archived = await templates.findOne({ _id: key as never });
  assert.ok(archived?.deletedAt instanceof Date && archived.deletedBy, "the override is archived, not hard-deleted");
  assert.equal(await resolveMessageTemplateOverride(key), null, "the built-in copy applies again");
  const entry = await auditEvents.find({ action: "MESSAGE_TEMPLATE_RESET", entityId: key }).sort({ at: -1 }).limit(1).next();
  assert.equal((entry?.before as { values?: Record<string, string> } | undefined)?.values?.subject, "Before Reset {{reference}}", "the audit keeps what was reset");

  // An edit after the reset revives the record from the defaults: the old subject and the old "disabled" do not come back
  const edited = (await (await admin(`/admin/message-templates/${key}`, "PUT", { values: { heading: "Fresh Heading" } })).json()) as { enabled: boolean; values: Record<string, string> };
  assert.equal(edited.enabled, true);
  assert.equal(edited.values.subject, defaults.values.subject);
  assert.equal(edited.values.heading, "Fresh Heading");
  const live = await templates.findOne({ _id: key as never });
  assert.equal(live?.deletedAt, null);
  assert.equal(await templates.countDocuments({ _id: key as never }), 1);
  await admin(`/admin/message-templates/${key}/reset`, "POST");
});

const checklist = { previewReviewed: true, variablesValidated: true, triggerConfirmed: true, providerStatusChecked: true };
type WaItem = { enabled: boolean; appApprovalStatus: string; opusBody?: string | null };
const waPath = (key: string) => `/admin/message-templates/${encodeURIComponent(key)}`;
const waEdit = async (key: string, opusBody: string) => (await (await admin(waPath(key), "PUT", { opusBody })).json()) as WaItem;
const waApprove = async (key: string) => (await (await admin(waPath(key) + "/approve", "POST", checklist)).json()) as WaItem;

test("an approved WhatsApp edit goes back to the on/off state it had before the review", async () => {
  const key = "wa.contact.visitor";
  const auditEvents = mongoose.connection.db!.collection("ngt_audit_events");
  await admin(waPath(key) + "/reset", "POST");

  // a live template: off while pending (never sent), back on with the new wording once approved
  const pending = await waEdit(key, "Namaste {{name}}, first draft. Ref: {{reference}}.");
  assert.equal(pending.appApprovalStatus, "pending");
  assert.equal(pending.enabled, false);
  assert.equal((await deliveryOverride(key))?.enabled, false);
  await waEdit(key, "Namaste {{name}}, approved wording. Ref: {{reference}}.");
  assert.equal((await admin(waPath(key) + "/approve", "POST", checklist, limitedToken)).status, 403);
  const approved = await waApprove(key);
  assert.equal(approved.appApprovalStatus, "approved");
  assert.equal(approved.enabled, true, "an approved edit of a live template keeps sending");
  const delivery = await deliveryOverride(key);
  assert.notEqual(delivery?.enabled, false);
  assert.equal(delivery?.opusBody, "Namaste {{name}}, approved wording. Ref: {{reference}}.");
  const entry = await auditEvents.find({ action: "WHATSAPP_TEMPLATE_APPROVED", entityId: key }).sort({ at: -1 }).limit(1).next();
  assert.equal((entry?.after as { enabled?: boolean } | undefined)?.enabled, true);

  // a template switched off stays off after its edit is approved
  assert.equal(((await (await admin(waPath(key), "PUT", { enabled: false })).json()) as WaItem).enabled, false);
  await waEdit(key, "Namaste {{name}}, while off. Ref: {{reference}}.");
  assert.equal((await waApprove(key)).enabled, false);

  // a rejection in between keeps the state from before the review
  await admin(waPath(key) + "/reset", "POST");
  await waEdit(key, "Namaste {{name}}, to be rejected. Ref: {{reference}}.");
  assert.equal((await admin(waPath(key) + "/reject", "POST", { reason: "Wording needs work" })).status, 200);
  await waEdit(key, "Namaste {{name}}, second try. Ref: {{reference}}.");
  assert.equal((await waApprove(key)).enabled, true);
  await admin(waPath(key) + "/reset", "POST");
});

test("a reset never brings back an old review when the record is reused", async () => {
  const key = "wa.contact.visitor";
  await admin(waPath(key) + "/reset", "POST");
  assert.equal((await waEdit(key, "Namaste {{name}}, pending then reset. Ref: {{reference}}.")).appApprovalStatus, "pending");
  assert.equal(((await (await admin(waPath(key) + "/reset", "POST")).json()) as WaItem).appApprovalStatus, "approved");
  const toggled = (await (await admin(waPath(key), "PUT", { enabled: false })).json()) as WaItem;
  assert.equal(toggled.appApprovalStatus, "approved", "the archived 'pending' does not come back");
  assert.equal(toggled.enabled, false);
  const row = await messageTemplatesCollection().findOne({ _id: key });
  assert.equal(row?.approvalStatus, undefined);
  assert.equal(row?.enabledBeforeReview, undefined);
  await admin(waPath(key) + "/reset", "POST");
});

test("with Media360 configured, wording saves without re-checking an unchanged campaign", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith("https://media360.example.test")) return Response.json({ items: [{ id: "t1", name: "ngt_other_approved", status: "APPROVED" }] });
    return original(input, init);
  };
  const providerServer: { close(): void; address(): { port: number } } = await new Promise((resolve) => {
    const running = createApp({ ...config, MEDIA360_API_KEY: "test", MEDIA360_API_BASE_URL: "https://media360.example.test" }).listen(0, "127.0.0.1", () => resolve(running));
  });
  const providerApi = `http://127.0.0.1:${providerServer.address().port}/api/v1`;
  const put = (key: string, body: unknown) =>
    fetch(providerApi + waPath(key), { method: "PUT", headers: { Authorization: `Bearer ${token}`, Origin: adminOrigin, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  try {
    const key = "wa.contact.visitor";
    await admin(waPath(key) + "/reset", "POST");
    const current = ((await (await admin("/admin/message-templates")).json()) as Array<{ key: string; campaignName: string }>).find((t) => t.key === key)!;
    // the editor sends the campaign with every save; it is not in Media360, yet unchanged it does not block the wording
    const saved = await put(key, { campaignName: current.campaignName, opusBody: "Namaste {{name}}, Media360 save. Ref: {{reference}}." });
    assert.equal(saved.status, 200);
    assert.equal((await messageTemplatesCollection().findOne({ _id: key }))?.campaignName, undefined, "an unchanged campaign is not stored");
    assert.equal((await put(key, { campaignName: "ngt_not_in_media360" })).status, 400);
    assert.equal((await put(key, { campaignName: "ngt_other_approved" })).status, 200);
    await admin(waPath(key) + "/reset", "POST");
  } finally {
    providerServer.close();
    globalThis.fetch = original;
  }
});

test("provider health: staff with settings.read see whether a WhatsApp key was refused", async () => {
  assert.equal((await fetch(`${api}/admin/message-templates/health`)).status, 401);
  assert.equal((await admin("/admin/message-templates/health", "GET", undefined, limitedToken)).status, 403);
  const health = (await (await admin("/admin/message-templates/health")).json()) as { opus: { configured: boolean; last: unknown }; media360: { configured: boolean } };
  assert.deepEqual(health.opus, { configured: false, last: null });
  assert.equal(health.media360.configured, false);

  const original = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ msg: "Invalid API Key", status: "error", statuscode: 501 });
  try {
    assert.equal(await sendWhatsApp({ ...config, OPUS_API_KEY: "refused" }, "9876543210", "Namaste", "test"), false);
    assert.equal(whatsappProviderHealth().opus?.reason, "invalid_key");
    globalThis.fetch = async () => Response.json({ status: "success" });
    assert.equal(await sendWhatsApp({ ...config, OPUS_API_KEY: "good" }, "9876543210", "Namaste", "test"), true);
    assert.deepEqual({ ok: whatsappProviderHealth().opus?.ok, reason: whatsappProviderHealth().opus?.reason }, { ok: true, reason: null });
  } finally {
    globalThis.fetch = original;
  }
});

test("Arogya Mantra has eight editable templates and WhatsApp starts pending", async () => {
  for (const code of ["REG", "ENQ"] as const) {
    for (const audience of ["visitor", "staff"]) {
      const part = "am." + code.toLowerCase() + "." + audience;
      const email = await findTemplate(config, "copy." + part + ".email");
      assert.equal(email.kind, "email");
      assert.equal(email.item.editsLive, true);
      const preview = previewTemplate(config, email, {});
      const vars = Object.fromEntries(email.item.variables.map(v => [v.name, v.sample]));
      const letter = mantraLetter(code, audience === "staff", vars);
      const rendered = renderEmail(letter.spec);
      assert.ok("html" in preview && preview.html.includes("Arogya Mantra"));
      assert.equal(preview.subject, letter.subject);
      assert.equal(preview.text.trim(), rendered.text.trim());
      assert.ok(preview.text.includes(vars.reference) && !preview.text.includes("{{"));
      const wa = await findTemplate(config, "wa." + part);
      assert.equal(wa.kind, "whatsapp");
      assert.equal(wa.item.appApprovalStatus, "pending");
      assert.equal(await sendConfigured(config, "+919123456789", "blocked", {
        key: wa.item.key, override: null, vars: {},
      }, "test", "test"), false);
    }
  }
});

test("Arogya Mantra built-in WhatsApp requires Superadmin review before Opus delivery", async () => {
  const key = "wa.am.reg.visitor";
  const path = "/admin/message-templates/" + key;
  const checks = { previewReviewed: true, variablesValidated: true, triggerConfirmed: true, providerStatusChecked: true };
  assert.equal((await admin(path + "/approve", "POST", checks, "")).status, 401);
  assert.equal((await admin(path + "/approve", "POST", checks, limitedToken)).status, 403);
  assert.equal((await admin(path + "/approve", "POST", checks)).status, 200);
  const approved = await findTemplate({ ...config, OPUS_API_KEY: "test" }, key);
  assert.equal(approved.kind, "whatsapp");
  assert.equal(approved.item.sendsVia, "opus");
  assert.equal(approved.item.appApprovalStatus, "approved");
  assert.ok(approved.doc?.reviewedAt && approved.doc.reviewedBy);
  assert.equal((await admin(path, "PUT", { opusBody: "Updated reference {{reference}}" })).status, 200);
  const pending = await deliveryOverride(key);
  assert.equal(pending?.approvalStatus, "pending");
  assert.equal(await sendConfigured({ ...config, OPUS_API_KEY: "test" }, "9123456789", "blocked",
    { key, override: pending, vars: {} }, "test", "test"), false);
});

test("every email preview shows sample details, never a variable's own name or a gap in a sentence", async () => {
  const response = await admin("/admin/message-templates");
  assert.equal(response.status, 200);
  const list = (await response.json()) as { key: string; channel: string; custom?: boolean; variables: { name: string; sample: string }[] }[] | { items: never[] };
  const templates = (Array.isArray(list) ? list : list.items).filter(item => !item.custom);
  assert.ok(templates.length > 600);
  for (const { key, variables } of templates) for (const { name, sample } of variables) assert.notEqual(sample, name, key + " has no sample for " + name);
  const read = async (key: string) => previewTemplate(config, await findTemplate(config, key), {}) as { subject: string; text: string };
  for (const { key } of templates.filter(item => item.channel === "email")) {
    const { subject, text } = await read(key);
    assert.doesNotMatch(subject + "\n" + text, /undefined|\{\{/, key);
    if (/^website\.(?:contact|csr|support|volunteer|member)\./.test(key)) assert.doesNotMatch(subject + "\n" + text, /: +\||(?:from|of|offered|for) (?:\.| membership)/, key);
  }
  const csr = await read("website.csr.team");
  assert.match(csr.subject, /Sample Foundation/);
  assert.match(csr.text, /on behalf of Sample Foundation\./);
  assert.match((await read("copy.blog.comment.staff.email")).text, /Reference: NGT-2026-000124/);
});
