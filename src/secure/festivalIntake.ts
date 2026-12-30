import { z } from "zod";
import { ObjectId } from "mongodb";
import { FILM_REGISTRATION_FEE_RUPEES, festivalFilmLength, fillFestivalSections, type FestivalSchedules } from "./festivalDetails.ts";
import { festivalSchedules, windowState, type FormMode } from "./formSettings.ts";
import { HttpError, parse } from "./http.ts";
import { database } from "./store.ts";
import { email, name, normalize, text, worldPhone } from "./validation.ts";

export const festivalTopic = "Arogya Film Festival";
export const festivalRegistrationSchema = z.strictObject({ email, reference: text(3, 120) });
// One record per filmmaker email. Active once the fee is paid online (paidReceipt) or staff record a confirmed registration.
type Registration = { _id: string; reference: string; active: boolean; verifiedAt: Date; verifiedBy?: ObjectId | null; paidReceipt?: string };
export const festivalRegistrations = () => database().collection<Registration>("ngt_film_festival_registrations");
const placeOrLanguage = (max: number) => text(1, max).refine((value) => /\p{L}/u.test(value));
// Handoff "Field Specs": filmmakers and visitors may write from outside India, so the mobile takes a country code.
const contact = { name, email, phone: worldPhone, city: placeOrLanguage(100), whatsappOptIn: z.boolean().optional() };
// Handoff "Field Specs": screeners are YouTube, Vimeo or Google Drive links with a path (never fetched by the server).
export const screenerHosts = ["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be", "vimeo.com", "www.vimeo.com", "player.vimeo.com", "drive.google.com"];
export function isScreenerLink(value: string) {
  if (!/^https:\/\//i.test(value) || /[\\\s\u0000-\u001f\u007f]/u.test(value)) return false;
  const url = URL.parse(value);
  return Boolean(url && !url.username && !url.password && !url.port && url.pathname !== "/" && screenerHosts.includes(url.hostname.toLowerCase()));
}
const fields = z.discriminatedUnion("submissionType", [
  z.strictObject({
    ...contact,
    submissionType: z.literal("film"),
    registrationReference: festivalRegistrationSchema.shape.reference,
    title: text(1, 180),
    category: text(1, 160),
    // The accepted length is set in the CMS (parseFestivalSubmission)
    duration: z.number().min(1).max(999),
    language: placeOrLanguage(80),
    synopsis: text(1, 1500),
    screener: z.string().max(400).refine(isScreenerLink, "Enter a YouTube, Vimeo or Google Drive link to your film"),
    screenerPassword: z.string().max(100).optional(),
    permission: z.literal(true),
  }),
  // Filmmaker registration: saved unpaid, then the fee is paid online; the paid record is the registration reference
  z.strictObject({
    ...contact,
    submissionType: z.literal("registration"),
    feeTerms: z.literal(true),
  }),
  z.strictObject({
    ...contact,
    submissionType: z.literal("attendee"),
    session: text(1, 160).optional(),
    sessionId: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(80).optional(),
  }),
]);

type Availability = { isActive?: boolean; opensAt?: string; closesAt?: string; formMode?: FormMode };
type ChoiceSection = Availability & { items: { title: string; sessionId?: string }[] };
type FestivalPage = {
  key: string;
  publish?: { status?: string; visibility?: string };
  sections?: Record<string, Record<string, unknown>>;
};
type FestivalSections = {
  upcoming: { registrationOpensAt?: string; registrationClosesAt?: string; formMode?: FormMode };
  categories: ChoiceSection;
  filmSubmission: Availability & Record<string, unknown>;
  attendeeRegistration: ChoiceSection;
};

/** The page as the website shows it. Until staff save a section, its original dates and choices apply here too. */
async function festivalPage() {
  const [page, schedules] = await Promise.all([database().collection<FestivalPage>("ngt_site_pages").findOne(
    { key: "arogyaFilmFestival" },
    { projection: { publish: 1, "sections.upcoming": 1, "sections.categories": 1, "sections.filmSubmission": 1, "sections.attendeeRegistration": 1 } },
  ), festivalSchedules()]);
  return { hidden: unpublished(page), sections: fillFestivalSections(page?.sections, schedules) as FestivalSections, feeRupees: schedules.upcoming?.feeRupees ?? FILM_REGISTRATION_FEE_RUPEES };
}
const unpublished = (page: FestivalPage | null) => page?.publish?.status === "Draft" || page?.publish?.visibility === "Private";

/** Filmmaker registration window and fee (Admin → Film Festival Form Settings; until saved there, the page's own dates) */
export async function filmRegistrationState() {
  const { hidden, sections: { upcoming: window }, feeRupees } = await festivalPage();
  const state = hidden ? "closed" as const : windowState(window.formMode ?? "auto", window.registrationOpensAt, window.registrationClosesAt);
  return { state, opensAt: window.registrationOpensAt ?? "", closesAt: window.registrationClosesAt ?? "", feeRupees };
}

/** The dates in force for one of the festival's forms, and whether the page itself keeps it closed */
export async function festivalWindow(section: keyof FestivalSchedules) {
  const { hidden, sections } = await festivalPage();
  if (section === "upcoming") return { opensAt: sections.upcoming.registrationOpensAt ?? "", closesAt: sections.upcoming.registrationClosesAt ?? "", off: hidden };
  const { opensAt = "", closesAt = "", isActive } = sections[section];
  return { opensAt, closesAt, off: hidden || isActive === false };
}

export async function parseFestivalSubmission(input: unknown) {
  const data = parse(fields, input);
  const common = { ...data, enquiryType: festivalTopic };
  const location = "City / State: " + data.city;
  if (data.submissionType === "registration") {
    if ((await filmRegistrationState()).state !== "open") throw new HttpError(403, "Filmmaker registration is not open right now.");
    // One paid registration per email: a second one would charge the fee twice
    if (await festivalRegistrations().findOne({ _id: data.email, active: true })) {
      throw new HttpError(409, "This email already has a confirmed filmmaker registration. Use its reference to submit your film.");
    }
    return { ...common, paymentStatus: "PENDING", message: ["Filmmaker registration", location].join(" · ") };
  }

  const { hidden, sections } = await festivalPage();
  const section = data.submissionType === "film" ? sections.filmSubmission : sections.attendeeRegistration;
  if (hidden || section.isActive === false || windowState(section.formMode ?? "auto", section.opensAt, section.closesAt) !== "open") {
    throw new HttpError(403, "This festival form is currently closed.");
  }

  if (data.submissionType === "film") {
    const registration = await festivalRegistrations().findOne({
      _id: data.email, reference: data.registrationReference, active: true,
    });
    if (!registration) throw new HttpError(400, "Use the email and reference from your confirmed filmmaker registration, or contact the Trust.");
    if (!sections.categories.items.some(({ title }) => normalize(title) === data.category)) {
      throw new HttpError(400, "The festival categories have changed. Refresh the page and select a category.");
    }
    const { min, max } = festivalFilmLength(sections.filmSubmission);
    if (data.duration < min || data.duration > max) {
      throw new HttpError(400, min === max ? `The film must be ${min} minutes long.` : `The film must be ${min} to ${max} minutes long.`);
    }
    return {
      ...common, rightsDeclarationVersion: "2027-01",
      message: ["Film submission", location, "Film: " + data.title, "Category: " + data.category].join(" · "),
    };
  }

  const sessions = sections.attendeeRegistration.items;
  const session = data.sessionId
    ? sessions.find(({ sessionId }) => sessionId === data.sessionId)
    : sessions.find(({ title, sessionId }) => !sessionId && normalize(title) === data.session);
  if ((data.sessionId || data.session) && !session) {
    throw new HttpError(400, "The preferred sessions have changed. Refresh the page and select a session.");
  }
  return {
    ...common, sessionId: session?.sessionId, session: session?.title,
    message: ["Attendee registration", location, ...(session ? ["Preferred session: " + session.title] : [])].join(" · "),
  };
}
