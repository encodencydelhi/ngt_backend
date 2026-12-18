import { z } from "zod";
import { intakeGmail } from "./formRules.ts";
import { HttpError } from "./http.ts";
import definitions from "./icaForms.json" with { type: "json" };
import { email, mobile, name, normalize, text } from "./validation.ts";

export const icaTopic = "Indian Folk & Tribal Art (ICA)";
export const icaInbox = "/indian-folk-tribal-art-submissions";
export const icaConsent = "I agree that Namo Gange Trust may contact me about this enquiry using the details I have shared.";

const formKeys = ["artist", "group", "opportunity", "partner", "volunteer", "support"] as const;
type Field = { key: string; control: string; required: boolean; options?: string[] };

const portfolio = z.string().trim().max(500).refine((value) => {
  const url = URL.parse(value);
  return Boolean(url && ["http:", "https:"].includes(url.protocol) && !url.username && !url.password);
});

const details = z.string().max(800)
  .transform((value) => value.replace(/\r\n?/g, "\n").split("\n").map(normalize).join("\n").trim())
  .refine((value) => normalize(value).length >= 3);

function fieldSchema(field: Field): z.ZodType {
  switch (field.control) {
    case "select": return z.enum(field.options!);
    case "email": return email.refine(intakeGmail);
    case "tel": return mobile;
    case "url": return portfolio;
    case "date": return z.iso.date();
    case "textarea": return details;
    case "number": return z.string().regex(/^\d+$/).max(16).transform(Number).pipe(z.int().min(field.key === "members" ? 1 : 0));
    default: return field.key === "name" ? name : text(1, 120);
  }
}

const schemas = Object.fromEntries(formKeys.map((form) => [
  form,
  z.strictObject({
    ...Object.fromEntries((definitions[form].fields as Field[]).map((field) => {
      const schema = fieldSchema(field);
      return [field.key, field.required ? schema : z.preprocess((value) =>
        typeof value === "string" && !value.trim() ? undefined : value, schema.optional())];
    })),
    consent: z.literal(true),
  }),
]));

export function parseIcaSubmission(payload: unknown) {
  const packet = z.strictObject({
    form: z.enum(formKeys),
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
  return { form, idempotencyKey, definition: definitions[form], data: result.data as {
    name: string; phone: string; email?: string; consent: true; [key: string]: unknown;
  } };
}
