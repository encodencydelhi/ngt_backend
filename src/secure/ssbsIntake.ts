import { z } from "zod";
import definitions from "./ssbsForms.json" with { type: "json" };
import { HttpError } from "./http.ts";
import { database } from "./store.ts";
import { SSBS_LIMITS, SSBS_MAX, SSBS_PAN_LIMIT, ssbsLatestDate, ssbsNeedsPan, ssbsPan, ssbsPhone, ssbsTextProblem, ssbsToday, type SsbsTextKind } from "./ssbsRules.ts";
import { capitalizeIntakeName, intakeGmail } from "./formRules.ts";
import { email, normalize, text } from "./validation.ts";

/**
 * Swachh & Swasth Bharat Sankalp (Nature & Environment mission page): the five forms of the approved Developer Handoff
 * ("Forms & Validation" and "Confirmation & Messages" sheets). Main Hoon Mali is the birthday-plantation choice inside the
 * Green Sankalp form, not a sixth form. Every form shares one dialog on the page; each keeps its own reference prefix,
 * queue and message templates (ssbsMessageCopy.json).
 */
export const ssbsTopic = "Swachh & Swasth Bharat Sankalp";
export const ssbsInbox = "/swachh-swasth-bharat-submissions";
export const ssbsPath = "/activities/missions/swachh-swasth-bharat-sankalp";
export const ssbsConsentVersion = "ssbs-v1";

/** Exact consent copy of the approved forms, recorded with its version and timestamp on every request. */
export const ssbsConsent = {
  contact: "I agree to be contacted by Namo Gange Trust regarding this enquiry.",
  pledge: "I affirm my selected Sankalp, including one year of plant care if I choose Main Hoon Mali, and agree to be contacted regarding my participation, if needed.",
} as const;
/**
 * WhatsApp to the visitor needs its own opt-in ("Approved provider + consent"). Offered only on forms that ask for a
 * mobile number; the Green Sankalp form has none, so no visitor WhatsApp is ever sent for it.
 */
export const ssbsWhatsAppConsent = "Send me updates about this enquiry on WhatsApp at the mobile number above.";

export const ssbsForms = ["volunteer", "activity", "csr", "donation", "pledge"] as const;
export type SsbsForm = (typeof ssbsForms)[number];
type Field = { key: string; label: string; control: string; required: boolean; options?: string[] };
type Definition = {
  title: string; intro: string; prefix: string; queue: string; submitLabel: string; consent: keyof typeof ssbsConsent;
  formScreen: string; confirmScreen: string; fields: Field[];
};
export const ssbsDefinitions = definitions as Record<SsbsForm, Definition>;
/** Forms with a mobile number field: only these may opt in to visitor WhatsApp */
export const ssbsHasPhone = (form: SsbsForm) => ssbsDefinitions[form].fields.some(field => field.control === "tel");
/** Forms with a PAN field (Donation Interest): the PAN is required above SSBS_PAN_LIMIT and refused at or below it */
const ssbsHasPan = (form: SsbsForm) => ssbsDefinitions[form].fields.some(field => field.control === "pan");
const panLimitText = "\u20B9" + SSBS_PAN_LIMIT.toLocaleString("en-IN");

/**
 * SSBS-{FORM}-{YYYY}-NNNNNN: the server-issued reference the handoff asks for in production. A per-form, per-year sequence
 * from an atomic counter, so two requests never share a number; the year is India time. The unique reference index on
 * the intake collection is the final guard.
 */
export async function ssbsReference(form: SsbsForm, at = new Date()) {
  const year = ssbsToday(at).slice(0, 4);
  const counter = await database()
    .collection<{ _id: string; seq: number }>("ngt_counters")
    .findOneAndUpdate({ _id: "ssbs-" + form + "-" + year }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: "after" });
  return "SSBS-" + ssbsDefinitions[form].prefix + "-" + year + "-" + String(counter!.seq).padStart(6, "0");
}

// Server-side validation of every field. The text rules live in ssbsRules.ts, which the website shares byte for byte,
// so the page and the API accept exactly the same answers.
const wholeNumber = (max: number) =>
  z.union([z.number(), z.string().trim().regex(/^\d{1,9}$/).transform(Number)]).pipe(z.number().int().min(1).max(max));
const preferredDate = z.iso.date().refine(value => value >= ssbsToday() && value <= ssbsLatestDate(ssbsToday()), "Choose a date from today to two years ahead");
const phone = z.string().max(32).transform(value => ssbsPhone(normalize(value))).refine(Boolean);
const panNumber = z.string().max(20).transform(value => ssbsPan(normalize(value))).refine(Boolean);
const plain = (kind: SsbsTextKind) =>
  z.string().max(SSBS_LIMITS[kind].max * 2).transform(normalize).refine(value => !ssbsTextProblem(kind, value));

function schemaFor(field: Field): z.ZodType<unknown> {
  switch (field.control) {
    case "select":
      return z.enum(field.options as [string, ...string[]]);
    case "email":
      return email.refine(intakeGmail, "Enter a valid @gmail.com address");
    case "tel":
      return phone;
    case "pan":
      return panNumber;
    case "date":
      return preferredDate;
    case "number":
      return wholeNumber(field.key === "participants" ? SSBS_MAX.participants : SSBS_MAX.amount);
    case "textarea":
      return plain("long");
    default:
      return plain(field.key === "name" ? "name" : "short");
  }
}

const schemas = new Map(
  ssbsForms.map(form => [
    form,
    z.strictObject({
      ...Object.fromEntries(ssbsDefinitions[form].fields.map(field => [field.key, field.required ? schemaFor(field) : schemaFor(field).optional()])),
      consent: z.literal(true),
      ...(ssbsHasPhone(form) && { whatsappOptIn: z.boolean().default(false) }),
    }),
  ]),
);

export function parseSsbsSubmission(input: unknown) {
  const packet = z
    .strictObject({
      form: z.enum(ssbsForms),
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
    const keys = [...new Set(result.error.issues.flatMap(issue => (issue.code === "unrecognized_keys" ? issue.keys : issue.path.map(String))))];
    if (keys.length === 1 && keys[0] === "pan") throw new HttpError(422, "Enter a valid PAN, for example ABCDE1234F.");
    throw new HttpError(422, "Invalid fields: " + keys.join(", "));
  }
  const { pan, ...data } = result.data as Record<string, unknown>;
  // Donation Interest: PAN above the limit, and only then (the page shows the field only above it, too)
  if (ssbsHasPan(form)) {
    const needed = ssbsNeedsPan(data.amount);
    if (needed && typeof pan !== "string") throw new HttpError(422, "PAN is required for contributions above " + panLimitText + ".");
    if (!needed && pan !== undefined) throw new HttpError(422, "PAN is asked only for contributions above " + panLimitText + ".");
  }
  data.name = capitalizeIntakeName(String(data.name));
  const definition = ssbsDefinitions[form];
  return {
    form,
    idempotencyKey,
    sourceCta: sourceCta ?? "",
    // The PAN is never part of the stored answers: the route encrypts it and keeps only a masked copy in the record
    data,
    pan: typeof pan === "string" ? pan : "",
    name: String(data.name),
    email: String(data.email),
    mobile: typeof data.phone === "string" ? data.phone : "",
    requestType: definition.title,
    queue: definition.queue,
    consentWording: ssbsConsent[definition.consent],
  };
}
