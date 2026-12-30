// The Grand Master of Yoga 2027 (TGMY): event rules the server enforces. The page text lives in the CMS
// (site page "grandMasterOfYoga"); these values decide what is accepted and charged, so they are kept apart and
// changed only from Admin → TGMY 2027 → Event Settings (tgmy.manage, with an authenticator code).
// Defaults are the approved handoff values (TGMY-2027-Developer-Handoff.xlsx, "Start Here").
import { z } from "zod";
import { HttpError } from "../http.ts";
import { database } from "../store.ts";
import { email, mobile, name, text } from "../validation.ts";

/** Date and time in India, as typed in the admin: "2027-01-01T00:00" */
export const istDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Use date and time");
const link = z.literal("").or(z.url({ protocol: /^https$/ }).max(500)).or(z.string().regex(/^mailto:[^\s]+$/).max(300));

export const tgmySettingsSchema = z.strictObject({
  /** "auto" follows the dates below; the others force a state (testing on staging, or closing early) */
  mode: z.enum(["auto", "pre", "open", "closed"]),
  registrationOpensAt: istDateTime,
  registrationClosesAt: istDateTime,
  /** Completed years are counted on this day: Adult 18+, Junior 8–17 */
  ageCutoff: z.iso.date(),
  feeRupees: z.number().int().min(1).max(100_000),
  /** Shown in messages only once approved (handoff "QA and Launch": video intake, certificates, refunds are pending) */
  videoDeadline: z.literal("").or(istDateTime),
  videoSubmissionLink: link,
  supportLink: link,
  certificatePolicy: text(0, 1000),
  paymentTerms: text(0, 1000),
  version: z.number().int().min(0),
}).superRefine((value, ctx) => {
  if (value.registrationClosesAt <= value.registrationOpensAt) ctx.addIssue({ code: "custom", path: ["registrationClosesAt"], message: "Closing must be after opening" });
});
export type TgmySettings = z.infer<typeof tgmySettingsSchema>;
export type RegistrationState = "pre" | "open" | "closed";

export const TGMY_DEFAULTS: TgmySettings = {
  mode: "auto",
  registrationOpensAt: "2027-01-01T00:00",
  registrationClosesAt: "2027-06-01T23:59",
  ageCutoff: "2027-06-01",
  feeRupees: 2500,
  videoDeadline: "",
  videoSubmissionLink: "",
  supportLink: "mailto:info@namogange.org",
  certificatePolicy: "",
  paymentTerms: "",
  version: 0,
};

type Stored = Omit<TgmySettings, "version"> & { _id: string; version: number; updatedAt: Date; updatedBy: unknown };
export const tgmySettingsCollection = () => database().collection<Stored>("ngt_tgmy_settings");
export const SETTINGS_ID = "tgmy2027";
let cached: { value: TgmySettings; until: number } | undefined;

export async function tgmySettings(): Promise<TgmySettings> {
  if (cached && cached.until > Date.now()) return cached.value;
  const saved = await tgmySettingsCollection().findOne({ _id: SETTINGS_ID });
  const value: TgmySettings = { ...TGMY_DEFAULTS };
  if (saved) for (const key of Object.keys(TGMY_DEFAULTS) as Array<keyof TgmySettings>) if (saved[key] !== undefined) (value as Record<string, unknown>)[key] = saved[key];
  cached = { value, until: Date.now() + 15_000 };
  return value;
}
export function clearTgmySettingsCache() { cached = undefined; }

/** "2027-01-01T00:00" in India → the instant */
export const istInstant = (value: string) => new Date(value + ":00+05:30");

export function registrationState(settings: TgmySettings, now = new Date()): RegistrationState {
  if (settings.mode !== "auto") return settings.mode;
  if (now < istInstant(settings.registrationOpensAt)) return "pre";
  return now <= istInstant(settings.registrationClosesAt) ? "open" : "closed";
}

/** Completed years on the cut-off day; null for a date after it */
export function ageOn(dob: string, cutoff: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || dob > cutoff) return null;
  const [y, m, d] = dob.split("-").map(Number), [cy, cm, cd] = cutoff.split("-").map(Number);
  return cy - y - Number(m > cm || (m === cm && d > cd));
}

export const tgmyEntrySchema = z.strictObject({
  track: z.enum(["adult", "junior"]), dob: z.iso.date(), certificate: z.boolean().optional(), guardianConsent: z.boolean().optional(),
  guardianName: name.optional(), participantName: name, email, mobile, cityState: text(2, 120), reviewed: z.literal(true)
}).superRefine((data, ctx) => {
  if (data.track === "adult" && data.certificate !== true) ctx.addIssue({ code: "custom", path: ["certificate"], message: "Required for the Adult track" });
  if (data.track === "junior" && data.guardianConsent !== true) ctx.addIssue({ code: "custom", path: ["guardianConsent"], message: "Required for the Junior track" });
  if (data.track === "junior" && !data.guardianName) ctx.addIssue({ code: "custom", path: ["guardianName"], message: "Required for the Junior track" });
  if (data.track === "adult" && (data.guardianConsent || data.guardianName)) ctx.addIssue({ code: "custom", path: ["guardianName"], message: "Not used for the Adult track" });
});

export const TRACKS = { adult: "Adult · The Grand Master of Yoga", junior: "Junior · The Little Master of Yoga" } as const;
export type Track = keyof typeof TRACKS;

/** The registration rules, checked when the entry is saved and again before payment (handoff "Registration" 1). */
export function checkEntry(settings: TgmySettings, track: Track, dob: string) {
  const age = ageOn(dob, settings.ageCutoff);
  if (age === null) throw new HttpError(400, "Enter a date of birth no later than the age cut-off date");
  if (track === "adult" && age < 18) throw new HttpError(400, "The Adult track requires age 18 or older on the age cut-off date");
  if (track === "junior" && (age < 8 || age > 17)) throw new HttpError(400, "The Junior track requires age 8 to 17 on the age cut-off date");
  return age;
}

export function ensureOpen(settings: TgmySettings) {
  const state = registrationState(settings);
  if (state === "pre") throw new HttpError(403, "Registration has not opened yet");
  if (state === "closed") throw new HttpError(403, "Registration has closed");
}
