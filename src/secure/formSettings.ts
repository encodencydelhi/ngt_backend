// When the website's registration forms open and close, and their fee where staff may change it. Changed only from
// Admin → Film Festival / Ayush Mitra / ICOA / AcharyaJiOnline Form Settings (src/secure/formSettingsAdmin.ts); TGMY has
// its own (src/secure/tgmy/settings.ts). Until staff save a form here nothing changes for it: the festival forms follow
// the dates on their page and every other form is open. After that the festival's dates are kept here, and its page editor
// shows and changes these same ones.
import type { ObjectId } from "mongodb";
import { ajoFeePaise } from "./ajoIntake.ts";
import { FILM_REGISTRATION_FEE_RUPEES, sectionDates, type FestivalSchedules } from "./festivalDetails.ts";
import { HttpError } from "./http.ts";
import { icoaFeePaise } from "./icoaIntake.ts";
import { database } from "./store.ts";
import type { RegistrationState } from "./tgmy/settings.ts";

type Rule = {
  group: string; label: string;
  /** Rupees until staff change it. `feeFixed`: the amount is written in approved messages, so it is changed only there and in code. */
  feeRupees?: number; feeFixed?: true;
  /** The section of the festival page that holds the dates until they are saved here */
  section?: keyof FestivalSchedules;
  /** What closing the form does beyond "no new entries" */
  note: string;
};
const noNewFee = "While it is not open, nobody can send the form or pay the fee. A payment already made is still confirmed.";
export const FORMS = {
  filmRegistration: { group: "film-festival", label: "Filmmaker registration", feeRupees: FILM_REGISTRATION_FEE_RUPEES, section: "upcoming", note: noNewFee },
  filmSubmission: { group: "film-festival", label: "Film submission", section: "filmSubmission", note: "Only filmmakers with a paid registration can send a film." },
  filmAttendee: { group: "film-festival", label: "Visitor registration", section: "attendeeRegistration", note: "Free registration for people who want to attend." },
  ayushProvider: { group: "ayush-mitra", label: "Provider registration", feeRupees: 2100, note: noNewFee },
  icoaMembership: { group: "icoa", label: "Lifetime membership application", feeRupees: icoaFeePaise / 100, feeFixed: true, note: noNewFee },
  ajoProvider: { group: "acharyaji-online", label: "Service provider application", feeRupees: ajoFeePaise / 100, feeFixed: true,
    note: "While it is not open, nobody can apply as a provider. Providers who have already applied can still pay their fee." },
} as const satisfies Record<string, Rule>;
export type FormKey = keyof typeof FORMS;
export const formRule = (key: FormKey): Rule => FORMS[key];

/** "auto" follows the dates; the others force a state (closing early, or opening for a test) */
export const formModes = ["auto", "pre", "open", "closed"] as const;
export type FormMode = typeof formModes[number];
/** Dates are India time as typed in the admin, "2027-01-01T00:00"; an empty one is no limit on that side */
export type FormSchedule = { mode: FormMode; opensAt: string; closesAt: string; feeRupees?: number };
export type StoredSchedule = FormSchedule & { _id: FormKey; version: number; updatedAt: Date; updatedBy: ObjectId };

export const formSettingsCollection = () => database().collection<StoredSchedule>("ngt_form_settings");
let cached: { value: Map<FormKey, StoredSchedule>; until: number } | undefined;
export function clearFormSettingsCache() { cached = undefined; }

/** The forms staff have saved */
export async function savedSchedules() {
  if (!cached || cached.until <= Date.now()) {
    const rows = await formSettingsCollection().find({ _id: { $in: Object.keys(FORMS) as FormKey[] } }).limit(50).toArray();
    cached = { value: new Map(rows.map(row => [row._id, row])), until: Date.now() + 15_000 };
  }
  return cached.value;
}

const withOffset = (value: string) => value && value + ":00+05:30";
/** Whether a form takes entries now. Times carry their offset; the form is closed from the closing moment on. */
export function windowState(mode: FormMode, opensAt: string | undefined, closesAt: string | undefined, now = Date.now()): RegistrationState {
  if (mode !== "auto") return mode;
  if (opensAt && now < Date.parse(opensAt)) return "pre";
  return closesAt && now >= Date.parse(closesAt) ? "closed" : "open";
}

/** The festival forms saved here, by the section of the page they belong to. They replace the dates and the fee there. */
export async function festivalSchedules(): Promise<FestivalSchedules> {
  const saved = await savedSchedules(), schedules: FestivalSchedules = {};
  for (const [key, row] of saved) {
    const { section } = formRule(key);
    if (section) schedules[section] = { mode: row.mode, opensAt: withOffset(row.opensAt), closesAt: withOffset(row.closesAt), feeRupees: row.feeRupees };
  }
  return schedules;
}

/** The page editor holds the same dates: one changed there (Website Pages → Arogya Film Festival) changes here as well */
export async function followPageDates(sectionKey: string, values: Record<string, unknown>, actor: ObjectId) {
  const dates = sectionDates(sectionKey, values);
  const key = dates && (Object.keys(FORMS) as FormKey[]).find(form => formRule(form).section === dates.section);
  if (!key) return;
  const opensAt = dates.opensAt.slice(0, 16), closesAt = dates.closesAt.slice(0, 16);
  await formSettingsCollection().updateOne({ _id: key, $or: [{ opensAt: { $ne: opensAt } }, { closesAt: { $ne: closesAt } }] },
    { $set: { opensAt, closesAt, updatedAt: new Date(), updatedBy: actor }, $inc: { version: 1 } });
  clearFormSettingsCache();
}

type PlainForm = Exclude<FormKey, `film${string}`>;
/** A form's state, dates and fee as the website shows them (the festival's come from festivalIntake.ts) */
export async function formStatus(key: PlainForm) {
  const saved = (await savedSchedules()).get(key);
  const opensAt = withOffset(saved?.opensAt ?? ""), closesAt = withOffset(saved?.closesAt ?? "");
  return { state: windowState(saved?.mode ?? "auto", opensAt, closesAt), opensAt, closesAt, feeRupees: saved?.feeRupees ?? FORMS[key].feeRupees };
}

export async function ensureFormOpen(key: PlainForm) {
  const { state } = await formStatus(key);
  if (state === "pre") throw new HttpError(403, "Registration has not opened yet");
  if (state === "closed") throw new HttpError(403, "Registration has closed");
}
