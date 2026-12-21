import { z } from "zod";
import definitions from "./yogshalaClinicForms.json" with { type: "json" };
import { email, normalize, worldPhone } from "./validation.ts";

export const yogshalaClinicPath = "/activities/missions/the-yogshala-clinic";
export const yogshalaClinicInbox = "/the-yogshala-clinic-submissions";
export const yogshalaClinicTopic = "The Yogshala Clinic";
export const yogshalaClinicConsent =
  "I agree to be contacted about this request and have permission to share these details.";
export const yogshalaClinicWhatsAppConsent =
  "I agree to receive WhatsApp updates for this request (optional).";

const form = z.enum(["ayurveda", "yoga", "therapy", "panch", "enquiry"]);
export type YogshalaClinicForm = z.infer<typeof form>;
type Field = { key: string; type: string; required: boolean; options: string[] };

const hasLetter = /\p{L}/u;
const kolkataDateFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function todayInKolkata() {
  return kolkataDateFormatter.format(new Date());
}

function normalizeIndianMobile(value: string) {
  const digits = value.replace(/\D/g, "");
  if (digits.length === 10 && /^[6-9]/.test(digits)) return "+91" + digits;
  if (digits.length === 11 && digits.startsWith("0") && /^[6-9]/.test(digits.slice(1))) return "+91" + digits.slice(1);
  if (digits.length === 12 && digits.startsWith("91") && /^[6-9]/.test(digits.slice(2))) return "+" + digits;
  return value;
}

function fieldSchema(field: Field): z.ZodType<string> {
  switch (field.type) {
    case "email":
      return z.string().trim().max(160).pipe(email);
    case "tel":
      return z
        .string()
        .trim()
        .max(24)
        .transform(normalizeIndianMobile)
        .pipe(worldPhone);
    case "date":
      return z
        .string()
        .trim()
        .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid date (YYYY-MM-DD).")
        .refine((value) => {
          const parsed = new Date(value + "T00:00:00Z");
          return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
        }, "Enter a valid calendar date.")
        .refine((value) => value >= todayInKolkata(), "Choose today or a future date.");
    case "select":
      return z.enum(field.options as [string, ...string[]]);
    case "textarea":
      return z
        .string()
        .trim()
        .max(600)
        .transform((value) =>
          value
            .replace(/\r\n?/g, "\n")
            .split("\n")
            .map(normalize)
            .join("\n")
            .trim(),
        )
        .pipe(z.string().min(1).max(600));
    default: {
      const text = z
        .string()
        .trim()
        .max(100)
        .transform(normalize)
        .pipe(z.string().min(1).max(100));
      if (field.key === "name") {
        return text.refine(
          (value) => hasLetter.test(value) && /^[\p{L}\p{M} .’'-]+$/u.test(value),
          "Enter a valid full name.",
        );
      }
      return text;
    }
  }
}

const schemas: Record<string, z.ZodType<Record<string, string | undefined>>> = Object.fromEntries(
  Object.entries(definitions).map(([key, definition]) => [
    key,
    z.strictObject(
      Object.fromEntries(
        definition.fields.map((field) => {
          const schema = fieldSchema(field);
          return [
            field.key,
            field.required
              ? schema
              : z.preprocess(
                  (value) => (typeof value === "string" && !value.trim() ? undefined : value),
                  schema.optional(),
                ),
          ];
        }),
      ),
    ),
  ]),
);

export const yogshalaClinicSubmission = z
  .strictObject({
    form,
    idempotencyKey: z.uuid(),
    values: z.unknown(),
    consent: z.literal(true),
    whatsappOptIn: z.boolean().default(false),
  })
  .transform((input, ctx) => {
    const fields = schemas[input.form].safeParse(input.values);
    if (!fields.success) {
      for (const issue of fields.error.issues) {
        ctx.addIssue({ ...issue, path: ["values", ...issue.path] });
      }
      return z.NEVER;
    }
    const { name = "", email = "", mobile = "", ...data } = fields.data;
    return {
      ...input,
      name,
      email,
      mobile,
      data,
      definition: definitions[input.form],
    };
  });
