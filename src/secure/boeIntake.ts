import { z } from "zod";
import definitions from "./boeForms.json" with { type: "json" };
import { HttpError } from "./http.ts";
import { email, text, worldPhone } from "./validation.ts";

export const boeTopic = "Bharat Organic Expo 2027";
export const boeInbox = "/bharat-organic-expo-submissions";
export const boeConsentVersion = "boe-2027-v1";
export const boeConsent = "I agree that the Expo team may use my details to process this submission and contact me about it.";
export const boeMap = "https://www.google.com/maps/search/?api=1&query=Hall+12A+Pragati+Maidan+New+Delhi";
export const boePath = "/event/bharat-organic-expo-2027";

const enquiries = ["21", "22", "23", "24", "25", "26"] as const;
type Field = { key: string; kind: string; required: boolean; options?: string[] };

const requiredName = text(2, 120).refine(value => /\p{L}/u.test(value));
const decimal = z.string().trim().regex(/^(?:\d{1,9}(?:\.\d{1,2})?|\.\d{1,2})$/).transform(Number).pipe(z.number().positive());
const integer = z.string().trim().regex(/^\d{1,15}$/).transform(Number).pipe(z.number().int().positive());

function schemaFor(field: Field): z.ZodType<string | number> {
  switch (field.kind) {
    case "select": return z.enum(field.options!);
    case "email": return email;
    case "tel": return worldPhone;
    case "integer": return integer;
    case "decimal": return decimal;
    default: return field.key === "full_name" ? requiredName : text(1, field.kind === "textarea" ? 1500 : 120);
  }
}

const schemas = new Map<string, z.ZodType<Record<string, unknown>>>(Object.entries(definitions).map(([screen, definition]) => [screen,
  z.strictObject({
    ...Object.fromEntries((definition.fields as Field[]).map(field => {
      const schema = schemaFor(field);
      return [field.key, field.required ? schema : schema.optional()];
    })),
    consent: z.literal(true),
    whatsappOptIn: z.boolean().default(false),
  }).superRefine((values, ctx) => {
    const fields: Record<string, unknown> = values;
    if (fields.preferred_contact === "Email" && !fields.email_address) {
      ctx.addIssue({ code: "custom", path: ["email_address"], message: "Required when Email is selected" });
    }
    if (fields.preferred_contact === "WhatsApp" && !fields.whatsappOptIn) {
      ctx.addIssue({ code: "custom", path: ["whatsappOptIn"], message: "Allow WhatsApp replies to use this contact preference" });
    }
  }),
]));

export function parseBoeSubmission(input: unknown, registration: boolean) {
  const packet = z.strictObject({
    screen: registration ? z.literal("28") : z.enum(enquiries),
    idempotencyKey: z.uuid(),
    fields: z.record(z.string(), z.unknown()),
  }).safeParse(input);
  if (!packet.success) throw new HttpError(422, "Invalid submission");
  const { screen, idempotencyKey, fields } = packet.data;
  const cleaned = Object.fromEntries(Object.entries(fields).filter(([, value]) => typeof value !== "string" || value.trim()));
  const result = schemas.get(screen)!.safeParse(cleaned);
  if (!result.success) {
    const keys = result.error.issues.flatMap(issue => issue.code === "unrecognized_keys" ? issue.keys : issue.path.map(String));
    throw new HttpError(422, "Invalid fields: " + [...new Set(keys)].join(", "));
  }
  const data = result.data;
  const interest = data.interest;
  const messageId = {
    "21": "BOE-01", "22": "BOE-02", "23": interest === "Partnership" ? "BOE-03"
      : interest === "International Participation" ? "BOE-04" : "BOE-05",
    "24": "BOE-06", "25": "BOE-07", "26": "BOE-08", "28": "BOE-09",
  }[screen];
  return {
    screen, idempotencyKey, data, messageId,
    name: String(data.full_name), email: typeof data.email_address === "string" ? data.email_address : "",
    mobile: String(data.mobile_number),
    visitDate: typeof data.visit_date === "string" ? data.visit_date : undefined,
    requestType: typeof interest === "string" ? interest : definitions[screen].title,
  };
}
