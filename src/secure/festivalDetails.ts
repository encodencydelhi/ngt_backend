import defaults from "../models/site_pages/arogyaFilmFestivalContent.json" with { type: "json" };
export const FILM_REGISTRATION_FEE_RUPEES = 2500;

type Section = Record<string, unknown>;
type Sections = Record<string, Section | undefined>;
type Values = Record<string, string>;
type Schedule = { mode: "auto" | "pre" | "open" | "closed"; opensAt: string; closesAt: string; feeRupees?: number };
/** Dates and fee saved in Admin → Film Festival Form Settings (src/secure/formSettings.ts); they are used instead of the page's stored ones */
export type FestivalSchedules = Partial<Record<"upcoming" | "filmSubmission" | "attendeeRegistration", Schedule>>;

const unknownDate = "To be announced";
const sourceFields = ["finaleDates", "venue", "screeningDates", "screeningVenue", "topFilmsDate"];
const windows: Record<keyof FestivalSchedules, [opens: string, closes: string]> = {
  upcoming: ["registrationOpensAt", "registrationClosesAt"],
  filmSubmission: ["opensAt", "closesAt"],
  attendeeRegistration: ["opensAt", "closesAt"],
};
const isScheduled = (key: string): key is keyof FestivalSchedules => Object.hasOwn(windows, key);
/** The dates of a section's form under the names the page uses, or none when they are only on the page */
function scheduledDates(key: string, schedules: FestivalSchedules): Section {
  const schedule = isScheduled(key) && schedules[key];
  return schedule ? { [windows[key][0]]: schedule.opensAt, [windows[key][1]]: schedule.closesAt } : {};
}
/** The dates in a section of the page, or null for a section without a form */
export const sectionDates = (key: string, section: Section) => isScheduled(key)
  ? { section: key, opensAt: text(section[windows[key][0]]), closesAt: text(section[windows[key][1]]) } : null;
/** What the page editor shows: the stored sections with the form dates in force */
export const editorFestivalSections = (saved: Sections, schedules: FestivalSchedules) =>
  Object.fromEntries(Object.entries(saved).map(([key, section]) => [key, { ...section, ...scheduledDates(key, schedules) }]));
const placeholder = /\{([a-zA-Z]+)\}/g;

const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
const datePart = (time: number, options: Intl.DateTimeFormatOptions) =>
  new Date(time).toLocaleDateString("en-GB", { ...options, timeZone: "Asia/Kolkata" });
const longDate = (time: number) => datePart(time, { day: "numeric", month: "long", year: "numeric" });
const opening = (value: unknown) => Date.parse(text(value));
/** A window that closes at midnight has the day before as its last day */
const lastMoment = (value: unknown) => Date.parse(text(value)) - 1;
const dateOrUnknown = (time: number) => Number.isNaN(time) ? unknownDate : longDate(time);

/** 1 January – 1 June 2027, 1–15 June 2027, From 1 January 2027 … */
function windowText(opens: unknown, closes: unknown) {
  const from = opening(opens), to = lastMoment(closes);
  if (Number.isNaN(from)) return Number.isNaN(to) ? unknownDate : "Until " + longDate(to);
  if (Number.isNaN(to)) return "From " + longDate(from);
  const end = longDate(to);
  if (longDate(from) === end) return end;
  const same = (options: Intl.DateTimeFormatOptions) => datePart(from, options) === datePart(to, options);
  if (same({ month: "long", year: "numeric" })) return datePart(from, { day: "numeric" }) + "–" + end;
  return (same({ year: "numeric" }) ? datePart(from, { day: "numeric", month: "long" }) : longDate(from)) + " – " + end;
}

/** Shortest and longest film, in minutes, that the submission form accepts */
export function festivalFilmLength(section: Section | undefined) {
  const minutes = (value: unknown, original: string) => Number(/^[1-9]\d{0,2}$/.test(text(value)) ? text(value) : original);
  return {
    min: minutes(section?.minMinutes, defaults.filmSubmission.minMinutes),
    max: minutes(section?.maxMinutes, defaults.filmSubmission.maxMinutes),
  };
}

function festivalValues(sections: Sections, feeRupees = FILM_REGISTRATION_FEE_RUPEES): Values {
  const upcoming = sections.upcoming ?? {};
  const { min, max } = festivalFilmLength(sections.filmSubmission);
  return {
    ...Object.fromEntries(sourceFields.map((field) => [field, text(upcoming[field])])),
    year: text(upcoming.finaleDates).match(/\b20\d{2}\b/g)?.at(-1) ?? "",
    registrationWindow: windowText(upcoming.registrationOpensAt, upcoming.registrationClosesAt),
    filmDeadline: dateOrUnknown(lastMoment(sections.filmSubmission?.closesAt)),
    fee: "₹" + feeRupees.toLocaleString("en-IN"),
    duration: min === max ? String(min) : min + "–" + max,
    maxDuration: String(max),
  };
}

function windowValues(key: string, section: Section): Values {
  const fields = isScheduled(key) && windows[key];
  return fields ? { opensOn: dateOrUnknown(opening(section[fields[0]])), closesOn: dateOrUnknown(lastMoment(section[fields[1]])) } : {};
}

function fill(value: unknown, values: Values, key = ""): unknown {
  if (typeof value === "string") {
    return value.replace(placeholder, (found, name: string) =>
      !Object.hasOwn(values, name) ? found : /href$/i.test(key) ? encodeURIComponent(values[name] ?? "") : values[name] ?? "");
  }
  if (Array.isArray(value)) return value.map((entry) => fill(entry, values, key));
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([name, entry]) => [name, fill(entry, values, name)]));
}

/** The page's sections with every placeholder replaced; a section or field saved before a new one existed uses the original. */
export function fillFestivalSections(saved: Sections = {}, schedules: FestivalSchedules = {}): Record<string, Section> {
  const sections: Record<string, Section> = {};
  for (const [key, original] of Object.entries(defaults)) {
    const formMode = isScheduled(key) && schedules[key]?.mode;
    sections[key] = { ...original, ...saved[key], ...scheduledDates(key, schedules), ...(formMode && { formMode }) };
  }
  const values = festivalValues(sections, schedules.upcoming?.feeRupees);
  for (const [key, section] of Object.entries(sections)) {
    sections[key] = fill(section, { ...values, ...windowValues(key, section) }) as Section;
  }
  return sections;
}

/** What the public website reads: the filled sections, and the fee as the number the payment uses. */
export function publicFestivalSections(saved: Sections, schedules: FestivalSchedules = {}) {
  const sections = fillFestivalSections(saved, schedules);
  sections.upcoming = { ...sections.upcoming, feeRupees: schedules.upcoming?.feeRupees ?? FILM_REGISTRATION_FEE_RUPEES };
  return sections;
}

const youTubeLink = /^https:\/\/(?:(?:www\.|m\.)?youtube\.com\/(?:watch\?(?:[^#\s]*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)[\w-]{11}(?:[?&#/]\S*)?$/;
const uploadedVideo = /^https:\/\/res\.cloudinary\.com\/[a-z0-9_-]+\/video\/upload\/[^\s?#]+\.(?:mp4|m4v|mov|webm)$/i;
export const isFestivalVideo = (value: string) => youTubeLink.test(value) || uploadedVideo.test(value);

const strings = (value: unknown): string[] => typeof value === "string" ? [value]
  : value && typeof value === "object" ? Object.values(value).flatMap(strings) : [];

/** Why this section cannot be saved, or "" when it can. */
export function festivalSectionProblem(key: string, section: Section): string {
  const allowed = [...Object.keys(festivalValues({})), ...(isScheduled(key) ? ["opensOn", "closesOn"] : [])];
  for (const [, name = ""] of strings(section).flatMap((value) => [...value.matchAll(placeholder)])) {
    if (!allowed.includes(name)) return `{${name}} is not a known placeholder. Use one of: ${allowed.map((value) => `{${value}}`).join(", ")}.`;
  }
  if (key === "upcoming") {
    if (sourceFields.some((field) => text(section[field]).includes("{"))) return "Write the festival dates and venues themselves here, without a {placeholder}.";
    if (!/\b20\d{2}\b/.test(text(section.finaleDates))) return "Include the year in the Grand Finale dates, e.g. 19–21 August 2027.";
  }
  if (key === "filmSubmission") {
    const limits = [text(section.minMinutes), text(section.maxMinutes)];
    if (limits.some((value) => !/^[1-9]\d{0,2}$/.test(value))) return "Use whole minutes from 1 to 999 for the shortest and longest film.";
    if (Number(limits[0]) > Number(limits[1])) return "The longest film must not be shorter than the shortest film.";
  }
  if ((key === "winningFilms" || key === "recap") && Array.isArray(section.items)) {
    for (const film of section.items as Section[]) {
      const video = text(film.videoHref);
      if (video && !isFestivalVideo(video)) return `${text(film.title) || "A film"}: use a YouTube video link or upload a video.`;
    }
  }
  return "";
}
