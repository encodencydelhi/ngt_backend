import { z } from "zod";
import definitions from "./boeForms.json" with { type: "json" };
import { HttpError } from "./http.ts";
import { email, personName, text, worldPhone } from "./validation.ts";

export const boeTopic = "Bharat Organic Expo 2027";
export const boeInbox = "/bharat-organic-expo-submissions";
export const boeConsentVersion = "boe-2027-v1";
export const boeConsent = "I agree that the Expo team may use my details to process this submission and contact me about it.";
export const boeMap = "https://www.google.com/maps/search/?api=1&query=Hall+12A+Pragati+Maidan+New+Delhi";
export const boePath = "/event/bharat-organic-expo-2027";

const enquiries = ["21", "22", "23", "24", "25", "26"] as const;
type Field = { key: string; kind: string; required: boolean; options?: string[] };

const decimal = z.string().trim().regex(/^(?:\d{1,9}(?:\.\d{1,2})?|\.\d{1,2})$/).transform(Number).pipe(z.number().positive());
// The only whole number asked for is the size of a visiting group
const integer = z.string().trim().regex(/^\d{1,5}$/).transform(Number).pipe(z.number().int().min(1).max(10_000));
const originalVisitDates = definitions["28"].fields.find(field => field.key === "visit_date")?.options ?? [];

function schemaFor(field: Field, visitDates: string[]): z.ZodType<string | number> {
  if (field.key === "visit_date" || field.key === "preferred_visit_date") return z.enum(visitDates);
  switch (field.kind) {
    case "select": return z.enum(field.options!);
    case "email": return email;
    case "tel": return worldPhone;
    case "integer": return integer;
    case "decimal": return decimal;
    default: return field.key === "full_name" ? personName(120) : text(1, field.kind === "textarea" ? 1500 : 120);
  }
}

function screenSchema(screen: keyof typeof definitions, visitDates: string[]): z.ZodType<Record<string, unknown>> {
  return z.strictObject({
    ...Object.fromEntries((definitions[screen].fields as Field[]).map(field => {
      const schema = schemaFor(field, visitDates);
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
  });
}

export function parseBoeSubmission(input: unknown, registration: boolean, visitDates = originalVisitDates) {
  const packet = z.strictObject({
    screen: registration ? z.literal("28") : z.enum(enquiries),
    idempotencyKey: z.uuid(),
    fields: z.record(z.string(), z.unknown()),
  }).safeParse(input);
  if (!packet.success) throw new HttpError(422, "Invalid submission");
  const { screen, idempotencyKey, fields } = packet.data;
  const cleaned = Object.fromEntries(Object.entries(fields).filter(([, value]) => typeof value !== "string" || value.trim()));
  const result = screenSchema(screen, visitDates).safeParse(cleaned);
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
