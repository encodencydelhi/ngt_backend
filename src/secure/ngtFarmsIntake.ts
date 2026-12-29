import { z } from "zod";
import definitions from "./ngtFarmsForms.json" with { type: "json" };
import { HttpError } from "./http.ts";
import { database } from "./store.ts";
import { NGTF_LIMITS, NGTF_MAX_AMOUNT, ngtfLatestDate, ngtfMobile, ngtfTextProblem, type NgtfTextKind } from "./ngtFarmsRules.ts";
import { capitalizeIntakeName, intakeGmail } from "./formRules.ts";
import { email, normalize, text } from "./validation.ts";

/**
 * NGT Farms – Fresh & Natural (Nature & Environment mission page): the five enquiry forms of the approved
 * Developer Handoff ("Form Fields" and "Form Workflow" sheets). Every form shares one dialog on the page; each keeps
 * its own reference prefix, queue and message templates (ngtFarmsMessageCopy.json).
 */
export const ngtFarmsTopic = "NGT Farms";
export const ngtFarmsInbox = "/ngt-farms-submissions";
export const ngtFarmsPath = "/activities/missions/ngt-farms";
export const ngtFarmsConsentVersion = "ngtf-v1";
/** Exact approved consent copy (Form Fields sheet). Recorded with its version and timestamp on every request. */
export const ngtFarmsConsent = "I consent to Namo Gange Trust contacting me about this request.";

export const ngtFarmsForms = ["farmer", "activity", "csr", "market", "donation"] as const;
export type NgtFarmsForm = (typeof ngtFarmsForms)[number];
type Field = { key: string; label: string; control: string; required: boolean; options?: string[] };
type Definition = { title: string; intro: string; prefix: string; queue: string; submitLabel: string; formScreen: string; confirmScreen: string; fields: Field[] };
export const ngtFarmsDefinitions = definitions as Record<NgtFarmsForm, Definition>;

/** India date as YYYY-MM-DD (Asia/Kolkata) */
export function istDate(at = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(at);
  const part = (type: string) => parts.find(item => item.type === type)!.value;
  return part("year") + "-" + part("month") + "-" + part("day");
}

/**
 * NGTF-{FORM PREFIX}-NNNNNN (Form Workflow sheet): a per-form sequence from an atomic counter, so two requests never
 * share a number. The unique reference index on the intake collection is the final guard.
 */
export async function ngtFarmsReference(form: NgtFarmsForm) {
  const counter = await database()
    .collection<{ _id: string; seq: number }>("ngt_counters")
    .findOneAndUpdate({ _id: "ngtf-" + form }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: "after" });
  return "NGTF-" + ngtFarmsDefinitions[form].prefix + "-" + String(counter!.seq).padStart(6, "0");
}

// Form Fields sheet, column K: text is trimmed and validated on the server. The rules live in ngtFarmsRules.ts, which the
// website shares byte for byte, so the page and the API accept exactly the same answers.
const positiveInteger = z.union([z.number(), z.string().trim().regex(/^\d{1,9}$/).transform(Number)]).pipe(z.number().int().min(1).max(NGTF_MAX_AMOUNT));
const proposedDate = z.iso.date().refine(value => value >= istDate() && value <= ngtfLatestDate(istDate()), "Choose a date from today to two years ahead");
// Exactly 10 digits (an Indian mobile), stored as +91XXXXXXXXXX
const tenDigitMobile = z.string().max(10).refine(ngtfMobile).transform(value => "+91" + value);
// Names: letters only; short answers and messages: words with everyday punctuation, no symbols-only or repeated junk
const plain = (kind: NgtfTextKind) =>
  z.string().max(NGTF_LIMITS[kind].max * 2).transform(normalize).refine(value => !ngtfTextProblem(kind, value));

function schemaFor(field: Field): z.ZodType<unknown> {
  switch (field.control) {
    case "select":
      return z.enum(field.options as [string, ...string[]]);
    case "email":
      return email.refine(intakeGmail, "Enter a valid @gmail.com address");
    // Handoff: "normalize to valid phone format and verify server-side"
    case "tel":
      return tenDigitMobile;
    case "date":
      return proposedDate;
    case "number":
      return positiveInteger;
    case "textarea":
      return plain("long");
    default:
      return plain(field.key === "name" ? "name" : "short");
  }
}

const schemas = new Map(
  ngtFarmsForms.map(form => [
    form,
    z.strictObject({
      ...Object.fromEntries(ngtFarmsDefinitions[form].fields.map(field => [field.key, field.required ? schemaFor(field) : schemaFor(field).optional()])),
      consent: z.literal(true),
      // Production Spec "Consent status": WhatsApp to the visitor needs a separate, explicit opt-in. The approved forms do
      // not ask for one, so the flag defaults to false and no visitor WhatsApp is queued until NGT adds that permission.
      whatsappOptIn: z.boolean().default(false),
    }),
  ]),
);

export function parseNgtFarmsSubmission(input: unknown) {
  const packet = z
    .strictObject({
      form: z.enum(ngtFarmsForms),
      idempotencyKey: z.uuid(),
      sourceCta: text(1, 160).optional(),
      fields: z.record(z.string(), z.unknown()),
    })
    .safeParse(input);
  if (!packet.success) throw new HttpError(422, "Invalid submission");
  const { form, idempotencyKey, sourceCta, fields } = packet.data;
  // Optional fields left blank are dropped; required ones then fail as missing rather than as whitespace
  const cleaned = Object.fromEntries(Object.entries(fields).filter(([, value]) => typeof value !== "string" || value.trim()));
  const result = schemas.get(form)!.safeParse(cleaned);
  if (!result.success) {
    const keys = result.error.issues.flatMap(issue => (issue.code === "unrecognized_keys" ? issue.keys : issue.path.map(String)));
    throw new HttpError(422, "Invalid fields: " + [...new Set(keys)].join(", "));
  }
  const data = result.data as Record<string, unknown>;
  data.name = capitalizeIntakeName(String(data.name));
  const definition = ngtFarmsDefinitions[form];
  return {
    form,
    idempotencyKey,
    sourceCta: sourceCta ?? "",
    data,
    name: String(data.name),
    email: String(data.email),
    mobile: String(data.mobile),
    requestType: definition.title,
    queue: definition.queue,
  };
}
