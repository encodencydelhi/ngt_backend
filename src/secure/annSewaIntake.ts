import { z } from "zod";
import { HttpError } from "./http.ts";
// Shared with ngt_frontend/components/missions/ann-sewa/annSewaForms.json (byte-identical)
import definitions from "./annSewaForms.json" with { type: "json" };
import { email, mobile, name, normalize, text } from "./validation.ts";

export const annSewaTopic = "Ann Sewa";
export const annSewaInbox = "/ann-sewa-submissions";
export const annSewaConsent = definitions.consent;

export const annSewaForms = ["help", "donate", "goods", "volunteer", "csr", "bag", "pickup"] as const;
export type AnnSewaForm = (typeof annSewaForms)[number];
type Field = { key: string; label: string; control: string; required: boolean; options?: string[] };
type Definition = { prefix: string; submitLabel: string; fields: Field[] };
const forms = definitions.forms as Record<AnnSewaForm, Definition>;

/** Staff-facing name of each request type (the dialog titles on the page) */
export const annSewaRequestTypes: Record<AnnSewaForm, string> = {
  help: "Request / Refer Ration Support",
  donate: "Donate Money (cash enquiry)",
  goods: "Donate Dry Ration / Material",
  volunteer: "Become an Ann Sewa Volunteer",
  csr: "CSR & Community Partnership",
  bag: "Request an Empty Ann Sewa Bag",
  pickup: "Request Filled Bag Collection",
};

/** Online donations are paid through the site's donation checkout; this form only records cash enquiries */
const CASH = "Cash - coordinate with Trust";

const details = z.string().max(800)
  .transform((value) => value.replace(/\r\n?/g, "\n").split("\n").map(normalize).join("\n").trim())
  .refine((value) => normalize(value).length >= 3);

function fieldSchema(field: Field): z.ZodType {
  switch (field.control) {
    case "select": return z.enum(field.options as [string, ...string[]]);
    case "email": return email;
    case "tel": return mobile;
    case "textarea": return details;
    case "number": return z.string().regex(/^\d+$/).max(9).transform(Number).pipe(z.int().min(1));
    default: return field.key === "name" ? name : text(1, 120);
  }
}

const schemas = Object.fromEntries(annSewaForms.map((form) => [
  form,
  z.strictObject({
    ...Object.fromEntries(forms[form].fields.map((field) => {
      const schema = fieldSchema(field);
      return [field.key, field.required ? schema : z.preprocess((value) =>
        typeof value === "string" && !value.trim() ? undefined : value, schema.optional())];
    })),
    consent: z.literal(true),
  }),
]));

export type AnnSewaData = { name: string; mobile: string; email?: string; city: string; consent: true; [key: string]: unknown };

export function parseAnnSewaSubmission(payload: unknown) {
  const packet = z.strictObject({
    form: z.enum(annSewaForms),
    idempotencyKey: z.uuid(),
    fields: z.record(z.string(), z.unknown()),
  }).safeParse(payload);
  if (!packet.success) throw new HttpError(422, "Invalid submission");

  const { form, idempotencyKey, fields } = packet.data;
  const result = schemas[form].safeParse(fields);
  if (!result.success) {
    const keys = result.error.issues.flatMap((issue) =>
      issue.code === "unrecognized_keys" ? issue.keys : issue.path.map(String));
    throw new HttpError(422, "Invalid fields: " + [...new Set(keys)].join(", "));
  }
  const data = result.data as AnnSewaData;
  if (form === "donate" && data.mode !== CASH) {
    throw new HttpError(422, "Online donations are made through the secure payment checkout.");
  }
  return { form, idempotencyKey, prefix: forms[form].prefix, requestType: annSewaRequestTypes[form], data };
}
