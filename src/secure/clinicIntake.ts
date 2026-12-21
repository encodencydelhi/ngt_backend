import { z } from "zod";
import copy from "./clinicForms.json" with { type: "json" };
import { email, mobile, text } from "./validation.ts";
import { istDate } from "./ngtFarmsIntake.ts";
import { parse } from "./http.ts";

export const clinicTopic = "Vaidhyashala Clinic";
export const clinicPath = "/activities/missions/vaidhyashala-clinic";
export const clinicInbox = "/vaidhyashala-clinic-submissions";
export const clinicDonationSlug = "vaidhyashala-clinic";
export const clinicConsent = copy.consent;

const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess(value => typeof value === "string" && !value.trim() ? undefined : value, schema.optional());

const contact = {
  fullName: text(1, 100).refine(value => /^\p{L}[\p{L}\p{M} .’'-]*$/u.test(value)),
  mobile: z.string().trim().regex(/^(?:\+91\s?)?[6-9]\d{9}$/).transform(value => value.replace(/^\+91\s?/, "")).pipe(mobile),
  email: optional(email),
  city: text(1, 100),
  consent: z.literal(true),
};

const idempotencyKey = z.uuid();
const schema = z.discriminatedUnion("form", [
  z.strictObject({ form: z.literal("appointment"), idempotencyKey, fields: z.strictObject({
    ...contact, service: z.enum(copy.services),
    preferred: optional(z.iso.date().refine(value => value >= istDate())),
  }) }),
  z.strictObject({ form: z.literal("free"), idempotencyKey, fields: z.strictObject({
    ...contact, relation: z.enum(copy.relations), service: z.enum(copy.freeServices),
  }) }),
  z.strictObject({ form: z.literal("enquiry"), idempotencyKey, fields: z.strictObject({
    ...contact, topic: z.enum(copy.topics), message: text(1, 500),
  }) }),
]);

export function parseClinicSubmission(input: unknown) {
  const { form, idempotencyKey: key, fields: { fullName: name, mobile: phone, email: address, ...data } } = parse(schema, input);
  const details = copy.requests[form];
  return { form, key, name, mobile: phone, email: address ?? "", data, code: details.code, type: details.type };
}


const followUpBase = { version: z.number().int().min(0), notify: z.boolean(), clinic_contact: text(3, 140) };
export const clinicFollowUpSchema = z.discriminatedUnion("form", [
  z.strictObject({ ...followUpBase, form: z.literal("appointment"),
    visit_date: z.iso.date().refine(value => value >= istDate()), visit_time: z.iso.time({ precision: -1 }), clinic_address: text(5, 240),
  }),
  z.strictObject({ ...followUpBase, form: z.literal("free") }),
  z.strictObject({ ...followUpBase, form: z.literal("enquiry"), approved_response: text(1, 500) }),
]);
