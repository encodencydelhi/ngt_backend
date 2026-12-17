import { randomInt } from "node:crypto";
import { z } from "zod";
import definitions from "./mbmaForms.json" with { type: "json" };
import { HttpError } from "./http.ts";
import { email, text } from "./validation.ts";

/**
 * Meri Beti Mera Abhiman (women's empowerment mission page): the seven enquiry forms of the approved
 * Developer Handoff ("Forms" and "Fields" sheets). Every form shares one dialog on the page; each keeps
 * its own reference prefix, queue and message templates (mbmaMessageCopy.json).
 */
export const mbmaTopic = "Meri Beti Mera Abhiman";
export const mbmaInbox = "/meri-beti-mera-abhiman-submissions";
export const mbmaPath = "/activities/missions/meri-beti-mera-abhiman";
export const mbmaConsentVersion = "mbma-v1";
/** Exact approved consent copy (Fields sheet). Recorded with its version and timestamp on every request. */
export const mbmaConsent = "I am 18 or older or an authorised adult representative. I agree to be contacted about this request. I will not provide children’s personal details.";

export const mbmaForms = ["join", "institution", "programme", "volunteer", "csr", "donation", "enquiry"] as const;
export type MbmaForm = typeof mbmaForms[number];
type Field = { key: string; label: string; control: string; required: boolean; options?: string[] };
type Definition = { title: string; prefix: string; queue: string; fields: Field[] };
export const mbmaDefinitions = definitions as Record<MbmaForm, Definition & { intro: string; thanks: string; formScreen: string; confirmScreen: string }>;

/** India date as YYYY-MM-DD (Asia/Kolkata) */
export function istDate(at = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(at);
  const part = (type: string) => parts.find(item => item.type === type)!.value;
  return part("year") + "-" + part("month") + "-" + part("day");
}

/** MBMA-{FORM PREFIX}-YYYYMMDD-NNNNNN: India date and a six-digit numeric suffix. Uniqueness is enforced by the reference index. */
export function mbmaReference(form: MbmaForm, at = new Date()) {
  return "MBMA-" + mbmaDefinitions[form].prefix + "-" + istDate(at).replaceAll("-", "") + "-" + randomInt(100000, 1000000);
}

// Fields sheet, column J: required text must not be blank or whitespace (trimmed server-side); textareas allow 1,500 characters.
const requiredText = text(1, 200);
const mobile = z.string().trim().regex(/^\d{10,15}$/, "Use 10 to 15 digits without spaces or punctuation");
const positiveInteger = z.union([z.number(), z.string().trim().regex(/^\d+$/).transform(Number)])
  .pipe(z.number().int().min(1).max(Number.MAX_SAFE_INTEGER));
const preferredDate = z.iso.date().refine(value => value >= istDate(), "Choose today or a later date");

function schemaFor(field: Field): z.ZodType<unknown> {
  switch (field.control) {
    case "select": return z.enum(field.options as [string, ...string[]]);
    case "email": return email;
    case "tel": return mobile;
    case "date": return preferredDate;
    case "number": return positiveInteger;
    case "textarea": return text(1, 1500);
    default: return field.key === "name" ? text(1, 120) : requiredText;
  }
}

const schemas = new Map(mbmaForms.map(form => [form, z.strictObject({
  ...Object.fromEntries(mbmaDefinitions[form].fields.map(field => [field.key, field.required ? schemaFor(field) : schemaFor(field).optional()])),
  consent: z.literal(true),
  // Handoff Q14: visitor WhatsApp only with a separate, documented opt-in. The approved forms do not ask for one,
  // so the flag defaults to false and no visitor WhatsApp is queued until NGT adds that permission.
  whatsappOptIn: z.boolean().default(false),
})]));

export function parseMbmaSubmission(input: unknown) {
  const packet = z.strictObject({
    form: z.enum(mbmaForms),
    idempotencyKey: z.uuid(),
    sourceCta: text(1, 160).optional(),
    fields: z.record(z.string(), z.unknown()),
  }).safeParse(input);
  if (!packet.success) throw new HttpError(422, "Invalid submission");
  const { form, idempotencyKey, sourceCta, fields } = packet.data;
  // Optional fields left blank are dropped; required ones then fail as missing rather than as whitespace
  const cleaned = Object.fromEntries(Object.entries(fields).filter(([, value]) => typeof value !== "string" || value.trim()));
  const result = schemas.get(form)!.safeParse(cleaned);
  if (!result.success) {
    const keys = result.error.issues.flatMap(issue => issue.code === "unrecognized_keys" ? issue.keys : issue.path.map(String));
    throw new HttpError(422, "Invalid fields: " + [...new Set(keys)].join(", "));
  }
  const data = result.data as Record<string, unknown>;
  const definition = mbmaDefinitions[form];
  return {
    form, idempotencyKey, sourceCta: sourceCta ?? "", data,
    name: String(data.name), email: String(data.email), mobile: String(data.mobile),
    requestType: definition.title, queue: definition.queue,
  };
}
