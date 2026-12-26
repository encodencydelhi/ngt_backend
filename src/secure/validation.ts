import { intakeName, intakeEmail, intakeMobile, isPersonName, normalizeFormText } from "./formRules.ts";
import { z } from "zod";
export const normalize = normalizeFormText;
export const text = (minimum: number, maximum: number) => z.string().max(maximum * 2).transform(normalize).pipe(z.string().min(minimum).max(maximum));
export const name = text(2, 80).refine(intakeName);
/** The same rule as `name` for forms whose approved handoff allows a longer name */
export const personName = (maximum: number) => text(2, maximum).refine(isPersonName, "Use letters only");
export const email = z.string().max(254).refine(intakeEmail).transform(value => normalize(value).toLowerCase());
export const mobile = z.string().max(32).refine(intakeMobile).transform(value => "+91" + normalize(value));
export const objectId = z.string().regex(/^[a-f\d]{24}$/i);
export const opaqueToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const totp = z.string().regex(/^\d{6}$/);
export const pincode = z.string().regex(/^\d{6}$/);
export const pan = z.string().trim().toUpperCase().regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/);
export const pagination = {
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
};

// Phone numbers written by visitors anywhere in the world (Bhagwat Katha, Arogya Film Festival): 8–15 digits once
// spaces, dots, dashes and brackets are removed, with an optional leading +. Without + the number is an Indian mobile
// (10 digits from 6–9, optionally written with a leading 0 or 91); with + it carries a country code: +91 needs the same
// 10 digits, any other code 8–15 digits. Stored as +<country code><number>. Same rule as the public site.
export const isWorldPhone = (value: string) => {
  if (!/^\+?[\d\s().-]+$/.test(value)) return false;
  const digits = value.replace(/\D/g, "");
  if (/^(\d)\1+$/.test(digits)) return false;
  if (!value.startsWith("+")) return /^(?:0|91)?[6-9]\d{9}$/.test(digits);
  if (digits.startsWith("91")) return /^91[6-9]\d{9}$/.test(digits);
  return /^[1-9]\d{7,14}$/.test(digits);
};
export const worldPhone = z.string().max(32).transform(normalize).refine(isWorldPhone,
  "Enter a valid 10-digit mobile number, or add + and the country code.").transform(value => {
  let digits = value.replace(/\D/g, "");
  if (!value.startsWith("+") && digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return "+" + (!value.startsWith("+") && digits.length === 10 ? "91" + digits : digits);
});
