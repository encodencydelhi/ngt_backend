import { z } from "zod";
import { type Config, websiteOrigin } from "./env.ts";
import definitions from "./icoaForms.json" with { type: "json" };
import { hmac } from "./razorpay.ts";
import { email, normalize, personName, worldPhone } from "./validation.ts";

export const icoaPath = "/activities/missions/icoa";
export const icoaInbox = "/icoa-submissions";
export const icoaTopic = "International Council of AYUSH (ICOA)";
/** The usual fee, charged until staff change it (Admin → ICOA Form Settings) */
export const icoaFeePaise = 200_000;
export const icoaConsent = "I agree to be contacted by ICOA regarding this application or request. Submission alone does not confirm membership, payment, employment or certification.";
export const icoaWhatsAppConsent = "I agree to receive updates on WhatsApp for this application or request (optional).";
const form = z.enum(["membership", "partnership", "learning", "trade", "general"]);
export type IcoaForm = z.infer<typeof form>;
type Field = { key: string; type: string; required: boolean; options: string[] };
const hasLetter = /\p{L}/u;

function fieldSchema(field: Field) {
  switch (field.type) {
    case "email": return z.string().trim().max(160).pipe(email);
    case "tel": return z.string().trim().max(24).pipe(worldPhone);
    case "select": return z.enum(field.options);
    case "textarea": return z.string().trim().max(1500)
      .transform(value => value.replace(/\r\n?/g, "\n").split("\n").map(normalize).join("\n").trim())
      .pipe(z.string().min(1).max(1500));
    default: {
      if (field.key === "name") return personName(160);
      const text = z.string().trim().max(160).transform(normalize).pipe(z.string().min(1).max(160));
      if (field.key === "country" || field.key === "city") return text.refine(value => hasLetter.test(value));
      return text;
    }
  }
}

const schemas: Record<string, z.ZodType<Record<string, string | undefined>>> = Object.fromEntries(Object.entries(definitions).map(([key, definition]) => [key, z.strictObject(
  Object.fromEntries(definition.fields.map(field => {
    const schema = key === "learning" && field.type === "tel"
      ? z.string().regex(/^[6-9]\d{9}$/).pipe(worldPhone)
      : fieldSchema(field);
    return [field.key, field.required ? schema : z.preprocess(value => typeof value === "string" && !value.trim() ? undefined : value, schema.optional())];
  })),
)]));

export const icoaSubmission = z.strictObject({
  form, idempotencyKey: z.uuid(), values: z.unknown(),
  consent: z.literal(true), whatsappOptIn: z.boolean().default(false),
}).transform((input, ctx) => {
  const fields = schemas[input.form].safeParse(input.values);
  if (!fields.success) {
    for (const issue of fields.error.issues) ctx.addIssue({ ...issue, path: ["values", ...issue.path] });
    return z.NEVER;
  }
  const { name = "", email = "", phone = "", ...data } = fields.data;
  return { ...input, name, email, mobile: phone, data, definition: definitions[input.form] };
});

export function icoaPaymentToken(config: Pick<Config, "DATA_ENCRYPTION_KEY">, reference: string) {
  return hmac(config.DATA_ENCRYPTION_KEY, "icoa:membership:" + reference);
}

export function icoaResumeLink(config: Config, reference: string) {
  return websiteOrigin(config) + icoaPath + "#membership-status=" + reference + "." + icoaPaymentToken(config, reference);
}
