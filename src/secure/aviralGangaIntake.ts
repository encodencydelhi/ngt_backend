import { z } from "zod";
import definitions from "./aviralGangaForms.json" with { type: "json" };
import { HttpError } from "./http.ts";
import { email, text, worldPhone } from "./validation.ts";

export const aviralGangaTopic = "Aviral Ganga";
export const aviralGangaInbox = "/aviral-ganga-submissions";
export const aviralGangaConsentVersion = "aviral-ganga-v1";
export const aviralGangaConsent = "I agree to be contacted regarding this Aviral Ganga request and acknowledge the Privacy Policy.";
export const aviralGangaPath = "/activities/missions/aviral-ganga";

const formKeys = ["volunteer", "drive", "csr", "donation", "pledge"] as const;
export type AviralGangaFormKey = (typeof formKeys)[number];
type Field = { key: string; kind: string; required: boolean; options?: string[] };

const requiredName = text(2, 200).refine(value => /\p{L}/u.test(value));
const positiveInt = z.union([z.number(), z.string()]).transform((val, ctx) => {
  const n = typeof val === "number" ? val : Number(String(val).trim());
  if (!Number.isInteger(n) || n < 1 || n > 10000000) {
    ctx.addIssue({ code: "custom", message: "Must be a positive whole number" });
    return z.NEVER;
  }
  return n;
});
const optionalDate = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Invalid date");

function schemaFor(field: Field): z.ZodTypeAny {
  switch (field.kind) {
    case "select": return z.enum(field.options!);
    case "email": return email;
    case "tel": return worldPhone;
    case "int": return positiveInt;
    case "date": return optionalDate;
    default: return field.key === "full_name" ? requiredName : text(1, 200);
  }
}

const schemas = new Map<string, z.ZodType<Record<string, unknown>>>(
  Object.entries(definitions).map(([formKey, definition]) => [
    formKey,
    z.strictObject({
      ...Object.fromEntries((definition.fields as Field[]).map(field => {
        const schema = schemaFor(field);
        return [field.key, field.required ? schema : schema.optional()];
      })),
      message: definition.noteRequired ? text(1, 1500) : text(1, 1500).optional(),
      consent: z.literal(true),
      whatsappOptIn: z.boolean().default(false),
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
