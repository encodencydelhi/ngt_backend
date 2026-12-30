import { z } from "zod";
import definitions from "./ajoForms.json" with { type: "json" };
import { type Config, websiteOrigin } from "./env.ts";
import { hmac } from "./razorpay.ts";
import { database } from "./store.ts";
import { email, normalize, personName, worldPhone } from "./validation.ts";

// AcharyaJiOnline.com (/activities/missions/acharyaji-online): Hindu religious services marketplace of Namo Gange Trust.
// Eight forms from the approved handoff (ajoForms.json, shared byte for byte with the website). Customers request a
// service; the provider quotes directly and nothing is confirmed until both agree. Providers apply, then pay the
// registration fee online (ajoPayments.ts). Donations go through the site's own donation checkout.
export const ajoPath = "/activities/missions/acharyaji-online";
export const ajoInbox = "/acharyaji-online-submissions";
export const ajoTopic = "AcharyaJiOnline.com";
/** The usual fee, charged until staff change it (Admin → AcharyaJiOnline.com Form Settings) */
export const ajoFeePaise = 250_000;
export const ajoConsentVersion = "ajo-v1";
export const ajoConsent = "I agree to be contacted by Namo Gange Trust regarding this enquiry.";
export const ajoWhatsAppConsent = "I would also like to receive WhatsApp updates about this enquiry (optional).";
export const ajoFeeConsent = (amount: string) => "I understand the service-provider registration fee is " + amount + ", separate from service charges.";

export const ajoForms = ["booking", "puja", "ritual", "katha", "jyotish", "vendor", "fee", "help"] as const;
export type AjoForm = (typeof ajoForms)[number];
export type AjoDefinition = (typeof definitions)[AjoForm];
export const ajoDefinitions = definitions as Record<AjoForm, AjoDefinition>;
/** Customer requests: matched with a provider, confirmed only after mutual agreement (handoff Booking & Fee) */
export const ajoBookingForms = new Set<AjoForm>(["booking", "puja", "ritual", "katha", "jyotish"]);

type Field = { key: string; type: string; required: boolean; options: string[] };
const hasLetter = /\p{L}/u;
const istDay = (at = new Date()) => at.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
export const ajoReferencePattern = /^AJO-(BKG|PUJ|RIT|KAT|JYO|VND|FEE|SUP)-\d{4}-\d{6}$/;

function latestDate(today: string) {
  const [year, month, day] = today.split("-").map(Number);
  return new Date(Date.UTC(year + 2, month - 1, day)).toISOString().slice(0, 10);
}

function fieldSchema(field: Field): z.ZodType<string | number> {
  switch (field.type) {
    case "email": return z.string().trim().max(160).pipe(email);
    case "tel": return worldPhone;
    case "select": return z.enum(field.options as [string, ...string[]]);
    case "date": return z.iso.date().refine(value => value >= istDay() && value <= latestDate(istDay()), "Choose a date from today to two years ahead");
    case "number": return z.union([z.number(), z.string().trim().regex(/^\d{1,3}$/).transform(Number)]).pipe(z.number().int().min(0).max(100));
    case "textarea": return z.string().max(1600)
      .transform(value => value.replace(/\r\n?/g, "\n").split("\n").map(normalize).join("\n").replace(/\n{3,}/g, "\n\n").trim())
      .pipe(z.string().min(1).max(800)).refine(value => hasLetter.test(value), "Enter words, not only numbers or symbols");
    default: {
      if (field.key === "name") return personName(120);
      const text = z.string().max(240).transform(normalize).pipe(z.string().min(1).max(120));
      if (field.key === "vendor_ref") return text.transform(value => value.toUpperCase()).refine(value => /^AJO-VND-\d{4}-\d{6}$/.test(value), "Enter the AJO-VND reference from your application");
      if (field.key === "reference") return text.transform(value => value.toUpperCase()).refine(value => ajoReferencePattern.test(value), "Enter an AJO reference such as AJO-BKG-2026-000001");
      return text.refine(value => hasLetter.test(value), "Enter words, not only numbers or symbols");
    }
  }
}

const emptyToUndefined = (value: unknown) => typeof value === "string" && !value.trim() ? undefined : value;
function formSchema(form: AjoForm): z.ZodType<Record<string, string | number | undefined>> {
  const shape: Record<string, z.ZodType<string | number | undefined>> = {};
  for (const field of ajoDefinitions[form].fields as Field[]) {
    shape[field.key] = field.required ? fieldSchema(field) : z.preprocess(emptyToUndefined, fieldSchema(field).optional());
  }
  return z.strictObject(shape);
}
const schemas = new Map(ajoForms.map(form => [form, formSchema(form)]));

const submission = z.strictObject({
  form: z.enum(ajoForms), idempotencyKey: z.uuid(), values: z.unknown(),
  consent: z.literal(true), whatsappOptIn: z.boolean().default(false), feeAcknowledged: z.boolean().default(false),
});

/** Every field checked on the server. Field errors name the form's own keys (or consent / fee_ack) for the website. */
export function parseAjoSubmission(input: unknown) {
  const base = submission.safeParse(input);
  if (!base.success) {
    const keys = base.error.issues.map(issue => issue.path[0] === "consent" ? "consent" : "").filter(Boolean);
    return { ok: false as const, fieldErrors: keys.length ? keys : ["form"] };
  }
  const { form, idempotencyKey, values, whatsappOptIn, feeAcknowledged } = base.data;
  const fields = schemas.get(form)!.safeParse(values);
  const fieldErrors = fields.success ? [] : [...new Set(fields.error.issues.map(issue => String(issue.path[0] ?? "form")))];
  if ((form === "vendor" || form === "fee") && !feeAcknowledged) fieldErrors.push("fee_ack");
  if (!fields.success || fieldErrors.length) return { ok: false as const, fieldErrors };
  const { name = "", email: mail = "", phone = "", ...rest } = fields.data;
  const data = Object.fromEntries(Object.entries(rest).filter(([, value]) => value !== undefined)) as Record<string, string | number>;
  const definition = ajoDefinitions[form];
  return {
    ok: true as const,
    value: { form, idempotencyKey, whatsappOptIn, feeAcknowledged, definition, name: String(name), email: String(mail), mobile: String(phone), data },
  };
}

/** Server reference AJO-{FLOW}-YYYY-NNNNNN, given only after the record is validated (handoff "Reference IDs") */
export async function ajoReference(form: AjoForm, at = new Date()) {
  const year = istDay(at).slice(0, 4);
  const counter = await database()
    .collection<{ _id: string; seq: number }>("ngt_counters")
    .findOneAndUpdate({ _id: "ajo-" + form + "-" + year }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: "after" });
  return "AJO-" + ajoDefinitions[form].code + "-" + year + "-" + String(counter!.seq).padStart(6, "0");
}

/** Last ten digits of a stored or typed mobile number: the fee form matches the application's registered number */
export const ajoPhoneKey = (value: string) => value.replace(/\D/g, "").slice(-10);

/** Proves the browser holds a provider's fee record: given with the fee reference, never stored */
export function ajoFeeToken(config: Config, reference: string) {
  return hmac(config.DATA_ENCRYPTION_KEY, "ajo:fee:" + reference);
}

/** Lets the provider go straight from the application to the fee review without retyping the reference */
export function ajoVendorToken(config: Config, reference: string) {
  return hmac(config.DATA_ENCRYPTION_KEY, "ajo:vendor:" + reference);
}

export function ajoFeeLink(config: Config, reference: string) {
  return websiteOrigin(config) + ajoPath + "#fee-status=" + reference + "." + ajoFeeToken(config, reference);
}
