import { z } from "zod";
import definitions from "./phweForms.json" with { type: "json" };
import { HttpError } from "./http.ts";
import { email, text, worldPhone } from "./validation.ts";

export const phweTopic = "Punjab Health & Wellness Expo 2018";
export const phweInbox = "/punjab-health-wellness-expo-submissions";
export const phweConsentVersion = "phwe-2018-v1";
export const phweConsent = "I agree to be contacted regarding this request and acknowledge the Privacy Policy.";
export const phwePath = "/event/punjab-health-wellness-expo";

const screens = ["20", "21", "22", "23", "24", "25", "26", "27", "28"] as const;
type Field = { key: string; kind: string; required: boolean; options?: string[] };

const requiredName = text(2, 200).refine(value => /\p{L}/u.test(value));
const websiteOrUrl = z.string().trim().max(200).refine(value => {
  const candidate = /^https?:\/\//i.test(value) ? value : `https://${value}`;
  try {
    const parsed = new URL(candidate);
    return (parsed.protocol === "http:" || parsed.protocol === "https:") && parsed.hostname.includes(".");
  } catch {
    return false;
  }
});

function schemaFor(field: Field): z.ZodType<string> {
  switch (field.kind) {
    case "select": return z.enum(field.options!);
    case "email": return email;
    case "tel": return worldPhone;
    case "url": return websiteOrUrl;
    default:
      if (field.key === "full_name") return requiredName;
      if (field.key === "website") return websiteOrUrl;
      return text(1, 200);
  }
}

const schemas = new Map<string, z.ZodType<Record<string, unknown>>>(
  Object.entries(definitions).map(([screen, definition]) => [
    screen,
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

export function parsePhweSubmission(input: unknown) {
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
  const result = schemas.get(screen)!.safeParse(cleaned);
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
