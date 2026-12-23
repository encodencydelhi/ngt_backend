// The Yogshala Jobs (/activities/missions/yogshala-jobs): the wellness career initiative of Namo Gange Trust.
// Eight forms from the approved developer handoff ("Forms" and "Field Rules"; yjForms.json is shared byte for byte with
// the website). One endpoint, POST /yogshala-jobs/submissions (route in forms.ts), takes multipart form data: `fields`
// (JSON: form, idempotencyKey, values, consent, whatsappOptIn) and, on the job seeker and international forms only,
// one optional CV (PDF or DOCX, 5 MB). Records are contact records with enquiryType "The Yogshala Jobs" (own admin
// inbox) and the server reference YJ-{FLOW}-YYYY-NNNNNN, given only after the record is validated and saved.
// A concern report's description and the employer it names are stored encrypted and read on an audited reveal.
import type { RequestHandler } from "express";
import multer from "multer";
import { ObjectId } from "mongodb";
import { z } from "zod";
import definitions from "./yjForms.json" with { type: "json" };
import { HttpError } from "./http.ts";
import { database } from "./store.ts";
import { email, normalize } from "./validation.ts";

export const yjPath = "/activities/missions/yogshala-jobs";
export const yjInbox = "/yogshala-jobs-submissions";
export const yjTopic = "The Yogshala Jobs";
export const yjConsentVersion = "yj-v1";
/** Exact approved consent copy (Field Rules, row "consent"), stored with its version and timestamp on every request */
export const yjConsent = "I agree to the Privacy Policy and consent to the use of my details to process this request and contact me.";
/** WhatsApp goes only to people who tick this separate box (Messages pack: "WhatsApp only where opt-in") */
export const yjWhatsAppConsent = "I would also like to receive WhatsApp updates about this request on the mobile number above (optional).";
export const yjSupportEmail = "info@namogange.org";
/** The job portal is the trust's own careers page on the website (owner's decision, 2026-12-23) */
export const yjCareerPath = "/career";

export const yjForms = ["candidate", "employer", "job", "internship", "global", "partner", "concern", "enquiry"] as const;
export type YjForm = (typeof yjForms)[number];
type Field = { key: string; label: string; type: string; required: boolean; options?: string[] };
export type YjDefinition = {
  key: YjForm; code: string; title: string; description: string; submit: string; received: string;
  next: string; nextTarget: string; queue: string; action: string; fields: Field[];
};
export const yjDefinitions = definitions as Record<YjForm, YjDefinition>;
export const yjReferencePattern = /^YJ-(CAN|EMP|JOB|INT|INTL|PAR|RPT|ENQ)-\d{4}-\d{6}$/;

/** Optional CV on the job seeker and international forms (Field Rules rows candidate·09 and global·10) */
export const yjFileField = "cv_resume_pdf_or_docx";
export const yjFileForms = new Set<YjForm>(["candidate", "global"]);
export const YJ_MAX_FILE = 5 * 1024 * 1024;
export const yjFileAllowed = (name: string) => /\.(pdf|docx)$/i.test(name);

/** A concern report's free text and the employer it names: encrypted on the record, never in lists, search or messages */
export const yjProtectedFields = ["job_id_employer_name", "describe_your_concern"] as const;

/** Who the record belongs to, whatever the form calls the fields. Post a Job has no person or mobile field. */
const identity: Record<YjForm, { name: string; email: string; mobile?: string }> = {
  candidate: { name: "full_name", email: "email_address", mobile: "mobile_number" },
  employer: { name: "contact_person", email: "work_email", mobile: "mobile_number" },
  job: { name: "organisation_employer_id", email: "contact_email" },
  internship: { name: "full_name", email: "email_address", mobile: "mobile_number" },
  global: { name: "full_name", email: "email_address", mobile: "mobile_number" },
  partner: { name: "contact_person", email: "work_email", mobile: "mobile_number" },
  concern: { name: "full_name", email: "email_address", mobile: "mobile_number_optional" },
  enquiry: { name: "full_name", email: "email_address", mobile: "mobile_number" },
};
/** The person's own name must contain a letter; the organisation field of Post a Job may be an employer ID */
const personFields = new Set(["full_name", "contact_person"]);

/* ================= Field rules (handoff "Field Rules", column "Preview rule / production validation") ================= */

const hasLetter = /\p{L}/u;
const istDay = (at = new Date()) => at.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
function yearsFrom(day: string, years: number) {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year + years, month - 1, date)).toISOString().slice(0, 10);
}

/** Country code required: starts with +, 7–15 digits; spaces, hyphens and brackets allowed. Stored as +digits. */
const phone = z.string().max(40).transform(normalize)
  .refine(value => /^\+[\d\s()-]+$/.test(value) && /^\d{7,15}$/.test(value.replace(/\D/g, "")), "Enter a mobile number with country code")
  .transform(value => "+" + value.replace(/\D/g, ""));
/** Optional website: a full http:// or https:// address without credentials */
const website = z.string().max(500).transform(value => value.trim())
  .refine(value => {
    const url = URL.parse(value);
    return Boolean(/^https?:\/\//i.test(value) && url && ["http:", "https:"].includes(url.protocol) && url.hostname.includes(".") && !url.username && !url.password);
  }, "Enter a valid http:// or https:// website");
const vacancies = z.union([z.number(), z.string().trim().regex(/^\d{1,4}$/).transform(Number)]).pipe(z.number().int().min(1).max(9999));
/** Line breaks are kept; each line is normalised and runs of blank lines collapse */
const longText = z.string().max(4000)
  .transform(value => value.replace(/\r\n?/g, "\n").split("\n").map(normalize).join("\n").replace(/\n{3,}/g, "\n\n").trim())
  .pipe(z.string().min(1).max(2000));

function fieldSchema(field: Field): z.ZodType<string | number> {
  switch (field.type) {
    case "select": return z.enum(field.options as [string, ...string[]]);
    case "email": return email;
    case "tel": return phone;
    case "url": return website;
    case "number": return vacancies;
    case "textarea": return longText;
    case "date": return field.key === "application_deadline"
      // Application deadline: today or later (and within two years); date of incident: today or earlier (from 2000)
      ? z.iso.date().refine(value => value >= istDay() && value <= yearsFrom(istDay(), 2), "Choose today or a later date")
      : z.iso.date().refine(value => value <= istDay() && value >= "2000-01-01", "Choose today or an earlier date");
    default: {
      const text = z.string().max(320).transform(normalize).pipe(z.string().min(1).max(160));
      return personFields.has(field.key) ? text.refine(value => hasLetter.test(value), "Enter a name") : text;
    }
  }
}

const emptyToUndefined = (value: unknown) => typeof value === "string" && !value.trim() ? undefined : value;
const schemas = new Map(yjForms.map(form => [form, z.strictObject(Object.fromEntries(yjDefinitions[form].fields
  .filter(field => field.type !== "file")
  .map(field => [field.key, field.required ? fieldSchema(field) : z.preprocess(emptyToUndefined, fieldSchema(field).optional())])))]));

const packet = z.strictObject({
  form: z.enum(yjForms),
  idempotencyKey: z.uuid(),
  values: z.record(z.string(), z.unknown()),
  consent: z.literal(true),
  whatsappOptIn: z.boolean().default(false),
});

/**
 * Validates one request. Field errors name the form's own keys (or "consent", or the CV field) so the page can mark
 * them. A file is accepted only on a form that has the CV field, and only in that field.
 */
export function parseYjSubmission(input: unknown, file?: { field: string; name: string }) {
  const base = packet.safeParse(input);
  if (!base.success) {
    const keys = base.error.issues.map(issue => issue.path[0] === "consent" ? "consent" : "").filter(Boolean);
    return { ok: false as const, fieldErrors: keys.length ? keys : ["form"] };
  }
  const { form, idempotencyKey, values, whatsappOptIn } = base.data;
  const result = schemas.get(form)!.safeParse(values);
  const fieldErrors = result.success ? [] : [...new Set(result.error.issues.flatMap(issue =>
    issue.code === "unrecognized_keys" ? issue.keys : [String(issue.path[0] ?? "form")]))];
  if (file && (!yjFileForms.has(form) || file.field !== yjFileField)) fieldErrors.push(file.field);
  if (!result.success || fieldErrors.length) return { ok: false as const, fieldErrors };

  const fields = Object.fromEntries(Object.entries(result.data).filter(([, value]) => value !== undefined)) as Record<string, string | number>;
  const who = identity[form];
  const mobile = who.mobile ? String(fields[who.mobile] ?? "") : "";
  const protectedValues = form === "concern"
    ? Object.fromEntries(yjProtectedFields.filter(key => fields[key] !== undefined).map(key => [key, String(fields[key])]))
    : {};
  // Name, email and mobile live on the record itself; the concern's free text only encrypted
  const data = Object.fromEntries(Object.entries(fields).filter(([key]) =>
    key !== who.email && key !== who.mobile && (key !== who.name || form === "job") && !(key in protectedValues)));
  return {
    ok: true as const,
    value: {
      form, idempotencyKey, definition: yjDefinitions[form],
      name: String(fields[who.name]), email: String(fields[who.email]), mobile,
      // WhatsApp needs both the separate opt-in and a number to send to (the concern form's mobile is optional)
      whatsappOptIn: whatsappOptIn && Boolean(mobile),
      data: { ...data, ...(file && { [file.field + "_name"]: file.name }) },
      protectedValues,
    },
  };
}

/* ================= Reference and retries ================= */

/** Server reference YJ-{FLOW}-YYYY-NNNNNN from an atomic yearly sequence per flow (handoff QA15) */
export async function yjReference(form: YjForm, at = new Date()) {
  const year = istDay(at).slice(0, 4);
  const counter = await database().collection<{ _id: string; seq: number }>("ngt_counters")
    .findOneAndUpdate({ _id: "yj-" + form + "-" + year }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: "after" });
  return "YJ-" + yjDefinitions[form].code + "-" + year + "-" + String(counter!.seq).padStart(6, "0");
}

/**
 * One claim per idempotency key (_id = HMAC of the key), so a double click or a lost response returns the first
 * request's record instead of creating a second case. The claim names the record id up front: two copies of the same
 * request racing each other insert the same _id, and the second fails on the primary key. These live in their own
 * collection because ngt_public_intake is at MongoDB's limit of 64 indexes per collection.
 */
type YjClaim = { _id: string; formId: ObjectId; payload: string; createdAt: Date };
const claims = () => database().collection<YjClaim>("ngt_yj_requests");

/** An earlier request with the same idempotency key, if any (read only: nothing is claimed before the rate limits) */
export const yjFindClaim = (request: string) => claims().findOne({ _id: request });

export async function yjClaim(request: string, payload: string) {
  const claim = await claims().findOneAndUpdate({ _id: request },
    { $setOnInsert: { formId: new ObjectId(), payload, createdAt: new Date() } }, { upsert: true, returnDocument: "after" });
  if (!claim) throw new HttpError(503, "Please try again.");
  if (claim.payload !== payload) throw new HttpError(409, "This submission has already been used. Start a new form.");
  return claim.formId;
}

/* ================= Upload ================= */

const buffer = multer({
  storage: multer.memoryStorage(),
  limits: { files: 1, fileSize: YJ_MAX_FILE, fields: 1, fieldSize: 64 * 1024, parts: 2, headerPairs: 20 },
}).fields([{ name: yjFileField, maxCount: 1 }]);

export const yjMultipart: RequestHandler = (req, res, next) => buffer(req, res, error => {
  if (!error) return next();
  const tooLarge = error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE";
  next(new HttpError(tooLarge ? 413 : 400, tooLarge ? "The CV must be 5 MB or smaller" : "Invalid upload"));
});
