// Bharat Development & Govt. Welfare Schemes Expo (/event/bharat-development-welfare-schemes-expo): the nine enquiry
// forms of the approved Developer Handoff ("Forms", "Form Fields", "Submission Flow"). One endpoint,
// POST /bdwe/submissions, takes multipart form data: `fields` (JSON: form, idempotencyKey, fields) and, for the speaker
// and social-innovation forms only, one optional file. Records are contact records with enquiryType
// "Bharat Development & Govt. Welfare Schemes Expo" (own admin inbox) and reference BDWE-ENQ-NNNNN from an atomic
// sequence. The route itself lives in forms.ts beside the other secure intakes.
import type { RequestHandler } from "express";
import multer from "multer";
import { z } from "zod";
import definitions from "./bdweForms.json" with { type: "json" };
import { HttpError } from "./http.ts";
import { database } from "./store.ts";
import { email, text } from "./validation.ts";

export const bdweTopic = "Bharat Development & Govt. Welfare Schemes Expo";
export const bdweInbox = "/bharat-development-welfare-expo-submissions";
export const bdwePath = "/event/bharat-development-welfare-schemes-expo";
export const bdweConsentVersion = "bdwe-v1";
/** Exact approved consent copy (Form Fields sheet), stored with its version and timestamp on every enquiry */
export const bdweConsent = "I agree to be contacted about this enquiry.";
export const bdweWhatsAppConsent = "I agree to receive WhatsApp updates about this enquiry (optional).";

export const bdweForms = ["exhibitor", "visitor", "partnership", "institutional", "group", "general", "knowledge", "speaker", "startup"] as const;
export type BdweForm = typeof bdweForms[number];
type Field = { key: string; label: string; type: string; required: boolean; options?: string[] };
type Definition = { key: BdweForm; name: string; title: string; team: string; template: string; fields: Field[] };
export const bdweDefinitions = Object.fromEntries((definitions as Definition[]).map(form => [form.key, form])) as Record<BdweForm, Definition>;

/** Optional supporting file: speaker profile or startup presentation (handoff rows 27·9 and 28·9) */
export const bdweFileFields: Partial<Record<BdweForm, string>> = { speaker: "profile_supporting_file", startup: "presentation_brochure" };
export const BDWE_MAX_FILE = 5 * 1024 * 1024;

/* ================= Field rules (handoff "Form Fields", column "Validation") ================= */

/** 7–15 digits, optional leading +, spaces/hyphens/brackets accepted; stored as written digits with the + kept */
const phone = z.string().max(32).transform(value => value.trim())
  .refine(value => /^\+?[\d\s()-]+$/.test(value) && /^\d{7,15}$/.test(value.replace(/\D/g, "")), "Enter a phone number with 7–15 digits.")
  .transform(value => (value.startsWith("+") ? "+" : "") + value.replace(/\D/g, ""));
/** Optional http(s) URL; "www." accepted and stored as https:// */
const webAddress = z.string().max(500).transform(value => value.trim()).transform(value => /^www\./i.test(value) ? "https://" + value : value)
  .refine(value => {
    const url = URL.parse(value);
    return Boolean(url && ["http:", "https:"].includes(url.protocol) && url.hostname.includes(".") && !url.username && !url.password);
  }, "Enter a valid website address.");
const groupSize = z.union([z.number(), z.string().trim().regex(/^\d+$/).transform(Number)]).pipe(z.number().int().min(1).max(10_000));

function schemaFor(field: Field): z.ZodType<unknown> {
  switch (field.type) {
    case "select": return z.enum(field.options as [string, ...string[]]);
    case "email": return email;
    case "tel": return phone;
    case "url": return webAddress;
    case "number": return groupSize;
    case "textarea": return text(1, 1500);
    default: return text(1, 150);
  }
}

const schemas = new Map(bdweForms.map(form => [form, z.strictObject({
  ...Object.fromEntries(bdweDefinitions[form].fields
    .filter(field => field.type !== "checkbox" && field.type !== "file")
    .map(field => [field.key, field.required ? schemaFor(field) : schemaFor(field).optional()])),
  consent: z.literal(true),
  // Visitor WhatsApp only with this separate opt-in (unchecked by default)
  whatsappOptIn: z.boolean().default(false),
})]));

const packetSchema = z.strictObject({
  form: z.enum(bdweForms),
  idempotencyKey: z.uuid(),
  sourceCta: text(1, 160).optional(),
  fields: z.record(z.string(), z.unknown()),
});

/** The person's name, email and mobile, whatever the form calls them */
const nameKey = (form: BdweForm) => form === "group" ? "coordinator_name" : form === "startup" ? "founder_contact_name" : "full_name";

/**
 * Validates one enquiry. Errors name the fields at fault ("Invalid fields: mobile_number, country"), so the page can
 * mark them. A file is accepted only on a form that has a file field, and only in that field.
 */
export function parseBdweSubmission(input: unknown, file?: { field: string; name: string }) {
  const packet = packetSchema.safeParse(input);
  if (!packet.success) throw new HttpError(422, "Invalid submission");
  const { form, idempotencyKey, sourceCta, fields } = packet.data;
  // Optional fields left blank are dropped; required ones then fail as missing rather than as whitespace
  const cleaned = Object.fromEntries(Object.entries(fields).filter(([, value]) => typeof value !== "string" || value.trim()));
  const result = schemas.get(form)!.safeParse(cleaned);
  if (!result.success) {
    const keys = result.error.issues.flatMap(issue => issue.code === "unrecognized_keys" ? issue.keys : issue.path.map(String));
    throw new HttpError(422, "Invalid fields: " + [...new Set(keys)].join(", "));
  }
  if (file && bdweFileFields[form] !== file.field) throw new HttpError(422, "Invalid fields: " + file.field);
  const data = result.data as Record<string, unknown>;
  const definition = bdweDefinitions[form];
  return {
    form, idempotencyKey, sourceCta: sourceCta ?? "",
    data: { ...data, ...(file && { [file.field + "_name"]: file.name }) },
    name: String(data[nameKey(form)]), email: String(data.email_address), mobile: String(data.mobile_number),
    requestType: definition.name, queue: definition.team, template: definition.template,
  };
}

/* ================= Reference ================= */

/** BDWE-ENQ-NNNNN (at least five digits) from an atomic sequence, so two enquiries never share a number */
export async function bdweReference() {
  const counter = await database().collection<{ _id: string; seq: number }>("ngt_counters")
    .findOneAndUpdate({ _id: "bdwe-enquiry" }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: "after" });
  return "BDWE-ENQ-" + String(counter!.seq).padStart(5, "0");
}

/* ================= Upload ================= */

/** Only the handoff's types: PDF, JPG, PNG or DOCX (no legacy .doc) */
export const bdweFileAllowed = (name: string) => /\.(pdf|jpe?g|png|docx)$/i.test(name);

/** A file name safe to show staff: no folders, no control characters, at most 120 characters */
export const bdweDisplayName = (name: string) => name.replace(/^.*[\\/]/, "").replace(/[\u0000-\u001f\u007f<>"]/g, "").slice(-120) || "file";

const buffer = multer({
  storage: multer.memoryStorage(),
  limits: { files: 1, fileSize: BDWE_MAX_FILE, fields: 1, fieldSize: 64 * 1024, parts: 2, headerPairs: 20 },
}).fields(Object.values(bdweFileFields).map(name => ({ name: name!, maxCount: 1 })));

export const bdweMultipart: RequestHandler = (req, res, next) => buffer(req, res, error => {
  if (!error) return next();
  const tooLarge = error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE";
  next(new HttpError(tooLarge ? 413 : 400, tooLarge ? "The file must be 5 MB or smaller" : "Invalid upload"));
});
