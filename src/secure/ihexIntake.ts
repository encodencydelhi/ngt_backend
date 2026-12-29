import { z } from "zod";
import definitions from "./ihexForms.json" with { type: "json" };
import { HttpError } from "./http.ts";
import { ihexOriginalVisitDays } from "./ihexEvent.ts";
import { email, personName, text, worldPhone } from "./validation.ts";

export const ihexTopic = "Indo Himalayan Expo 2027";
export const ihexInbox = "/indo-himalayan-expo-submissions";
export const ihexConsentVersion = "ihex-2027-v1";
export const ihexConsent = "I agree to be contacted about this submission.";
export const ihexPath = "/event/indo-himalayan-expo";

const screens = ["20", "21", "22", "23", "24", "25", "26", "27", "28"] as const;
type Field = { key: string; kind: string; required: boolean; options?: string[] };

const decimal = z.string().trim().regex(/^(?:\d{1,9}(?:\.\d{1,2})?|\.\d{1,2})$/).transform(Number).pipe(z.number().positive());
const integer = z.string().trim().regex(/^\d{1,15}$/).transform(Number).pipe(z.number().int().positive());
const httpUrl = z.string().trim().max(2048).refine(value => {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
});

function schemaFor(field: Field, visitDays: string[]): z.ZodType<string | number> {
  if (field.key === "preferred_day") return z.enum(visitDays);
  switch (field.kind) {
    case "select": return z.enum(field.options!);
    case "email": return email;
    case "tel": return worldPhone;
    case "integer": return integer;
    case "decimal": return decimal;
    case "url": return httpUrl;
    default: return field.key === "full_name" ? personName(160) : text(1, 160);
  }
}

const schemasFor = (visitDays: string[]) => new Map<string, z.ZodType<Record<string, unknown>>>(
  Object.entries(definitions).map(([screen, definition]) => [
    screen,
    z.strictObject({
      ...Object.fromEntries((definition.fields as Field[]).map(field => {
        const schema = schemaFor(field, visitDays);
        return [field.key, field.required ? schema : schema.optional()];
      })),
      message: definition.noteRequired ? text(1, 3000) : text(1, 3000).optional(),
      consent: z.literal(true),
      whatsappOptIn: z.boolean().default(false),
    }).superRefine((values, ctx) => {
      const fields: Record<string, unknown> = values;
      if (fields.preferred_contact === "WhatsApp" && !fields.whatsappOptIn) {
        ctx.addIssue({ code: "custom", path: ["whatsappOptIn"], message: "Allow WhatsApp replies to use this contact preference" });
      }
    }),
  ]),
);

export function parseIhexSubmission(input: unknown, visitDays = ihexOriginalVisitDays) {
  const packet = z.strictObject({
    screen: z.enum(screens),
    idempotencyKey: z.uuid(),
    sourceCta: text(1, 160).optional(),
    fields: z.record(z.string(), z.unknown()),
  }).safeParse(input);
  if (!packet.success) throw new HttpError(422, "Invalid submission");
  const { screen, idempotencyKey, sourceCta, fields } = packet.data;
  const cleaned = Object.fromEntries(
    Object.entries(fields).filter(([, value]) => typeof value !== "string" || value.trim()),
  );
  const result = schemasFor(visitDays).get(screen)!.safeParse(cleaned);
  if (!result.success) {
    const keys = result.error.issues.flatMap(issue =>
      issue.code === "unrecognized_keys" ? issue.keys : issue.path.map(String),
    );
    throw new HttpError(422, "Invalid fields: " + [...new Set(keys)].join(", "));
  }
  const data = result.data;
  const def = definitions[screen];
  return {
    screen,
    idempotencyKey,
    sourceCta: sourceCta ?? "",
    data,
    messageId: def.id,
    name: String(data.full_name),
    email: String(data.email_address),
    mobile: String(data.mobile_number),
    requestType: def.title,
  };
}
