import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { ajoDefinitions, ajoForms, parseAjoSubmission } from "../src/secure/ajoIntake.ts";
import { parseAviralGangaSubmission } from "../src/secure/aviralGangaIntake.ts";
import aviralGangaDefinitions from "../src/secure/aviralGangaForms.json" with { type: "json" };
import { bdweDefinitions, bdweForms, parseBdweSubmission } from "../src/secure/bdweIntake.ts";
import { parseBoeSubmission } from "../src/secure/boeIntake.ts";
import boeDefinitions from "../src/secure/boeForms.json" with { type: "json" };
import { parseClinicSubmission } from "../src/secure/clinicIntake.ts";
import clinic from "../src/secure/clinicForms.json" with { type: "json" };
import { icoaSubmission } from "../src/secure/icoaIntake.ts";
import icoaDefinitions from "../src/secure/icoaForms.json" with { type: "json" };
import { parseIhexSubmission } from "../src/secure/ihexIntake.ts";
import ihexDefinitions from "../src/secure/ihexForms.json" with { type: "json" };
import { ihweChoices, parseIhweFields } from "../src/secure/ihweIntake.ts";
import { buildIhweNotifications } from "../src/secure/ihweMessages.ts";
import { mbmaForms, parseMbmaSubmission } from "../src/secure/mbmaIntake.ts";
import mbmaDefinitions from "../src/secure/mbmaForms.json" with { type: "json" };
import { sendConfigured } from "../src/secure/messageTemplates/delivery.ts";
import { safeVisitorMessage, visitorText } from "../src/secure/messageTemplates/visitorText.ts";
import { parsePhweSubmission } from "../src/secure/phweIntake.ts";
import phweDefinitions from "../src/secure/phweForms.json" with { type: "json" };
import { formVisitorWhatsApp } from "../src/secure/whatsappMessages.ts";
import { yogshalaClinicSubmission } from "../src/secure/yogshalaClinicIntake.ts";
import yogshalaClinicDefinitions from "../src/secure/yogshalaClinicForms.json" with { type: "json" };
import { parseYjSubmission, yjDefinitions, yjForms } from "../src/secure/yogshalaJobsIntake.ts";
import type { Config } from "../src/secure/env.ts";

type Field = { key: string; type?: string; kind?: string; control?: string; options?: string[] };
const tomorrow = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
const yesterday = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
const nameKeys = new Set(["name", "full_name", "coordinator_name", "founder_contact_name", "contact_person"]);
const typeOf = (field: Field) => field.type ?? field.kind ?? field.control ?? "text";

function sample(fields: readonly Field[], flags: Record<string, unknown> = { consent: true }) {
  const values: Record<string, unknown> = { ...flags };
  for (const field of fields) {
    const type = typeOf(field);
    if (type === "file" || type === "checkbox") continue;
    values[field.key] = field.options?.length ? field.options[0]
      : type === "email" ? "visitor@example.test"
      : type === "tel" ? "9876543210"
      : type === "date" ? (field.key.includes("incident") ? yesterday : tomorrow)
      : type === "url" || field.key === "website" ? "https://example.org"
      : ["number", "integer", "int", "decimal"].includes(type) ? "5"
      : field.key === "city_state" ? "New Delhi, Delhi"
      : field.key === "indicative_budget" ? "50,000"
      : field.key === "vendor_ref" ? "AJO-VND-2026-000001"
      : field.key === "reference" ? "AJO-BKG-2026-000001"
      : "Asha Verma";
  }
  return values;
}

type Case = { form: string; fields: Record<string, unknown>; submit: (fields: Record<string, unknown>) => unknown };
const id = randomUUID();
/** Some intakes throw on bad input and others return { ok: false } or { success: false } */
function accepted(submit: Case["submit"], fields: Record<string, unknown>) {
  try {
    const result = submit(fields) as { ok?: boolean; success?: boolean };
    return result.ok !== false && result.success !== false;
  } catch { return false; }
}

const cases: Case[] = [
  ...mbmaForms.map(form => ({ form: "MBMA " + form, fields: sample((mbmaDefinitions as unknown as Record<string, { fields: Field[] }>)[form].fields),
    submit: (fields: Record<string, unknown>) => parseMbmaSubmission({ form, idempotencyKey: id, fields }) })),
  ...bdweForms.map(form => ({ form: "BDWE " + form, fields: sample(bdweDefinitions[form].fields),
    submit: (fields: Record<string, unknown>) => parseBdweSubmission({ form, idempotencyKey: id, fields }) })),
  ...Object.entries(boeDefinitions).map(([screen, definition]) => ({ form: "BOE " + screen, fields: sample(definition.fields as Field[], { consent: true, whatsappOptIn: true }),
    submit: (fields: Record<string, unknown>) => parseBoeSubmission({ screen, idempotencyKey: id, fields }, screen === "28") })),
  ...Object.entries(ihexDefinitions).map(([screen, definition]) => ({ form: "IHEX " + screen, fields: { ...sample(definition.fields as Field[], { consent: true, whatsappOptIn: true }), message: "Hello" },
    submit: (fields: Record<string, unknown>) => parseIhexSubmission({ screen, idempotencyKey: id, fields }) })),
  ...Object.entries(phweDefinitions).map(([screen, definition]) => ({ form: "PHWE " + screen, fields: { ...sample(definition.fields as Field[]), message: "Hello" },
    submit: (fields: Record<string, unknown>) => parsePhweSubmission({ screen, idempotencyKey: id, fields }) })),
  ...Object.entries(aviralGangaDefinitions).map(([form, definition]) => ({ form: "Aviral Ganga " + form, fields: { ...sample(definition.fields as Field[]), message: "Hello" },
    submit: (fields: Record<string, unknown>) => parseAviralGangaSubmission({ formKey: form, idempotencyKey: id, fields }) })),
  { form: "IHWE visitor", fields: { formId: "visitor", name: "Asha Verma", email: "visitor@example.test", mobile: "9876543210", visitDate: ihweChoices.expoDates[0], contactConsent: true }, submit: fields => parseIhweFields(fields) },
  { form: "Clinic free", fields: { fullName: "Asha Verma", mobile: "9876543210", city: "Delhi", consent: true, relation: clinic.relations[0], service: clinic.freeServices[0] },
    submit: fields => parseClinicSubmission({ form: "free", idempotencyKey: id, fields }) },
  ...ajoForms.map(form => ({ form: "AJO " + form, fields: sample(ajoDefinitions[form].fields as Field[], {}),
    submit: (values: Record<string, unknown>) => parseAjoSubmission({ form, idempotencyKey: id, values, consent: true, feeAcknowledged: true }) })),
  ...Object.entries(icoaDefinitions).map(([form, definition]) => ({ form: "ICOA " + form, fields: sample(definition.fields as Field[], {}),
    submit: (values: Record<string, unknown>) => icoaSubmission.safeParse({ form, idempotencyKey: id, values, consent: true }) })),
  ...Object.entries(yogshalaClinicDefinitions).map(([form, definition]) => ({ form: "Yogshala Clinic " + form, fields: sample(definition.fields as Field[], {}),
    submit: (values: Record<string, unknown>) => yogshalaClinicSubmission.safeParse({ form, idempotencyKey: id, values, consent: true }) })),
  ...yjForms.map(form => ({ form: "Yogshala Jobs " + form, fields: sample(yjDefinitions[form].fields as Field[], {}),
    submit: (values: Record<string, unknown>) => parseYjSubmission({ form, idempotencyKey: id, values, consent: true }) })),
];

test("every mission and event form accepts real names and rejects digits, symbols, markup and single letters", () => {
  for (const { form, fields, submit } of cases) {
    assert.ok(accepted(submit, fields), form + ": the sample itself must be valid");
    const key = Object.keys(fields).find(field => nameKeys.has(field) || field === "fullName");
    if (!key) { assert.match(form, /Yogshala Jobs job/, form + " has no name field"); continue; }
    for (const name of ["Rahul Sharma", "राहुल शर्मा", "Dr. Mary-Jane O'Neil", "Ana D’Souza"]) assert.ok(accepted(submit, { ...fields, [key]: name }), form + " must accept " + name);
    for (const name of ["Rahul123", "123456", "Rahul@#$", "R", "<script>alert(1)</script>", "https://bad.example/x", ""]) assert.ok(!accepted(submit, { ...fields, [key]: name }), form + " must reject " + name);
  }
});

test("every mission and event form accepts a ten-digit mobile and rejects letters and wrong lengths", () => {
  for (const { form, fields, submit } of cases) {
    const key = ["mobile", "mobile_number", "mobile_number_optional", "phone"].find(field => field in fields);
    if (!key) { assert.match(form, /Aviral Ganga pledge|Yogshala Jobs job/, form + " has no mobile field"); continue; }
    assert.ok(accepted(submit, { ...fields, [key]: "9876543210" }), form);
    for (const mobile of ["98765abcde", "98765432101", "987654321", "1234567890", "+919876"]) assert.ok(!accepted(submit, { ...fields, [key]: mobile }), form + " must reject " + mobile);
  }
});

test("visitor text cannot carry a link, markup or WhatsApp formatting", () => {
  for (const name of ["Rahul Sharma", "राहुल शर्मा", "Dr. O'Neil", "St. Mary's School, Unit 2.5", "CNT-2026-00012", "₹1,500.00"]) assert.equal(visitorText(name), name);
  assert.equal(visitorText("Claim at bad.example"), "Claim at bad. example");
  assert.equal(visitorText("https://bad.example/x"), "bad. example/x");
  assert.equal(visitorText("<script>alert(1)</script>"), "script alert(1) /script");
  assert.equal(visitorText("*Free*\nprize"), "Free prize");
});

test("the message guard cleans visitor words, keeps server links and leaves team alerts alone", () => {
  const vars = { name: "bad.example Sharma", reference: "BDWE-ENQ-00042", status_link: "https://namogange.org/s/1", approved_response: "See https://meet.example.org/a" };
  const text = "Hello bad.example, status: https://namogange.org/s/1";
  assert.deepEqual(safeVisitorMessage("wa.bdwe.visitor.visitor", vars, text), {
    vars: { ...vars, name: "bad. example Sharma" }, text: "Hello bad. example, status: https://namogange.org/s/1",
  });
  assert.deepEqual(safeVisitorMessage("wa.admin.alert", vars, text), { vars, text });
  assert.deepEqual(safeVisitorMessage("wa.bdwe.visitor.staff", vars, text), { vars, text });
});

test("the plain-text WhatsApp provider receives the cleaned name", async () => {
  const original = globalThis.fetch;
  const sent: Array<string | null> = [];
  globalThis.fetch = async url => { sent.push(new URL(String(url)).searchParams.get("msg")); return Response.json({ status: true }); };
  try {
    const opus = { NODE_ENV: "test", OPUS_API_KEY: "test" } as unknown as Config;
    assert.equal(await sendConfigured(opus, "9876543210", "Hello bad.example", { key: "wa.contact.visitor", vars: { name: "bad.example" }, override: null }, "test", "id"), true);
    assert.deepEqual(sent, ["Hello bad. example"]);
  } finally { globalThis.fetch = original; }
});

test("ready-made confirmations repeat a visitor's words without links", () => {
  const text = formVisitorWhatsApp({ kind: "support", reference: "SUP-1", name: "Asha Rao", email: "a@example.test", mobile: "+919876543210",
    data: { city: "www.bad.example" }, createdAt: new Date() } as Parameters<typeof formVisitorWhatsApp>[0])!;
  assert.match(text, /• City: www\. bad\. example/);
  assert.match(text, /www\.namogange\.org/);
  const row = { _id: { toHexString: () => "a".repeat(24) }, kind: "contact", reference: "NGT-IHW-1", name: "Asha Rao",
    data: { enquiryType: "IHWE 2027", formId: "general", subject: "Prize at bad.example/win" } };
  const ihwe = buildIhweNotifications(row, "https://admin.example.org");
  assert.match(ihwe.applicantWhatsapp, /“Prize at bad\. example\/win”/);
  assert.match(ihwe.staffWhatsapp, /https:\/\/admin\.example\.org/);
});
