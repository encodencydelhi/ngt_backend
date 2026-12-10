import { intakeName, intakeEmail, intakeMobile, normalizeFormText } from "./formRules.ts";
import { z } from "zod";
export const normalize = normalizeFormText;
export const text = (minimum: number, maximum: number) => z.string().max(maximum * 2).transform(normalize).pipe(z.string().min(minimum).max(maximum));
export const name = text(2, 80).refine(intakeName);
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
