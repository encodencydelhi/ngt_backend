import { z } from "zod";
import definitions from "./aviralGangaForms.json" with { type: "json" };
import { HttpError } from "./http.ts";
import { activityDateRange, formatContactName, intakeBudget, intakeCityState, intakeMobile } from "./formRules.ts";
import { email, name, text, worldPhone } from "./validation.ts";

export const aviralGangaTopic = "Aviral Ganga";
export const aviralGangaInbox = "/aviral-ganga-submissions";
export const aviralGangaConsentVersion = "aviral-ganga-v1";
export const aviralGangaConsent = "I agree to be contacted regarding this Aviral Ganga request and acknowledge the Privacy Policy.";
export const aviralGangaPath = "/activities/missions/aviral-ganga";

const formKeys = ["volunteer", "drive", "csr", "donation", "pledge"] as const;
export type AviralGangaFormKey = (typeof formKeys)[number];
type Field = { key: string; kind: string; required: boolean; options?: string[] };

const positiveInt = z.union([z.number(), z.string().trim().regex(/^\d{1,8}$/).transform(Number)])
  .pipe(z.int().min(1).max(10_000_000));
const preferredDate = z.iso.date().refine(value => {
  const { min, max } = activityDateRange();
  return value >= min && value <= max;
});
// Older forms may prefix the ten national digits with +91.
const indianMobile = z.string().max(32).trim().transform(value => value.replace(/^\+91 ?/, "")).refine(intakeMobile).pipe(worldPhone);
const message = text(1, 1500).refine(value => /[\p{L}\p{N}]/u.test(value));

function schemaFor(formKey: string, field: Field): z.ZodTypeAny {
  switch (field.key) {
    case "full_name": return z.string().max(160).transform(formatContactName).pipe(name);
    case "city_state": return text(2, 200).refine(value => intakeCityState(value, formKey === "drive"));
    case "organisation":
    case "designation": return text(2, 200).refine(value => /\p{L}/u.test(value));
    case "indicative_budget": return text(1, 200).refine(intakeBudget);
  }
  switch (field.kind) {
    case "select": return z.enum(field.options!);
    case "email": return email;
    case "tel": return indianMobile;
    case "int": return positiveInt;
    case "date": return preferredDate;
    default: return text(1, 200);
  }
}

const schemas = new Map<string, z.ZodType<Record<string, unknown>>>(
  Object.entries(definitions).map(([formKey, definition]) => [
    formKey,
    z.strictObject({
      ...Object.fromEntries((definition.fields as Field[]).map(field => {
        const schema = schemaFor(formKey, field);
        return [field.key, field.required ? schema : schema.optional()];
      })),
      message: definition.noteRequired ? message : message.optional(),
      consent: z.literal(true),
      whatsappOptIn: formKey === "pledge" ? z.literal(false).default(false) : z.boolean().default(false),
    }),
  ]),
);

export function parseAviralGangaSubmission(input: unknown) {
  const packet = z.strictObject({
    formKey: z.enum(formKeys),
    idempotencyKey: z.uuid(),
    sourceCta: text(1, 160).optional(),
    fields: z.record(z.string(), z.unknown()),
  }).safeParse(input);
  if (!packet.success) throw new HttpError(422, "Invalid submission");

  const { formKey, idempotencyKey, sourceCta, fields } = packet.data;
  const cleaned = Object.fromEntries(
    Object.entries(fields).filter(([, value]) => typeof value !== "string" || value.trim()),
  );
  const result = schemas.get(formKey)!.safeParse(cleaned);
  if (!result.success) {
    const keys = result.error.issues.flatMap(issue =>
      issue.code === "unrecognized_keys" ? issue.keys : issue.path.map(String),
    );
    throw new HttpError(422, "Invalid fields: " + [...new Set(keys)].join(", "));
  }
  const data = result.data;
  const def = definitions[formKey];
  return {
    formKey,
    idempotencyKey,
    sourceCta: sourceCta ?? "",
    data,
    messageId: def.id,
    officialPath: def.officialPath,
    name: String(data.full_name),
    email: typeof data.email_address === "string" ? data.email_address : "",
    mobile: typeof data.mobile_number === "string" ? data.mobile_number : "",
    requestType: def.title,
  };
}
