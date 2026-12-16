import { z } from "zod";
import { ObjectId } from "mongodb";
import defaults from "../models/site_pages/arogyaFilmFestivalContent.json" with { type: "json" };
import { HttpError, parse } from "./http.ts";
import { database } from "./store.ts";
import { email, name, normalize, text, worldPhone } from "./validation.ts";

export const festivalTopic = "Arogya Film Festival";
export const festivalRegistrationSchema = z.strictObject({ email, reference: text(3, 120) });
// One record per filmmaker email. Active once the fee is paid online (paidReceipt) or staff record a confirmed registration.
type Registration = { _id: string; reference: string; active: boolean; verifiedAt: Date; verifiedBy?: ObjectId | null; paidReceipt?: string };
/** Handoff: ₹2,500 per filmmaker, collected online; registration and film submission are separate steps */
export const FILM_REGISTRATION_FEE_RUPEES = 2500;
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
    duration: z.number().min(3).max(5),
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

type Availability = { isActive?: boolean; opensAt?: string; closesAt?: string };
type Upcoming = { registrationOpensAt?: string; registrationClosesAt?: string };
type ChoiceSection = Availability & { items: { title: string; sessionId?: string }[] };
type FestivalPage = {
  key: string;
  publish?: { status?: string; visibility?: string };
  sections?: {
    categories?: ChoiceSection;
    filmSubmission?: Availability;
    attendeeRegistration?: ChoiceSection;
    upcoming?: Upcoming;
  };
};

const festivalPage = () => database().collection<FestivalPage>("ngt_site_pages").findOne(
  { key: "arogyaFilmFestival" },
  { projection: { publish: 1, "sections.categories": 1, "sections.filmSubmission": 1, "sections.attendeeRegistration": 1,
    "sections.upcoming.registrationOpensAt": 1, "sections.upcoming.registrationClosesAt": 1 } },
);
const outside = (opensAt: string | undefined, closesAt: string | undefined, now = Date.now()) =>
  Boolean((opensAt && now < Date.parse(opensAt)) || (closesAt && now >= Date.parse(closesAt)));
const unpublished = (page: FestivalPage | null) => page?.publish?.status === "Draft" || page?.publish?.visibility === "Private";

/** Filmmaker registration window (CMS: Upcoming Festival → registrationOpensAt / registrationClosesAt, India time) */
export async function filmRegistrationState() {
  const page = await festivalPage();
  const window = { ...defaults.upcoming, ...page?.sections?.upcoming } as Upcoming;
  const now = Date.now();
  const state = unpublished(page) ? "closed" as const
    : window.registrationOpensAt && now < Date.parse(window.registrationOpensAt) ? "pre" as const
    : window.registrationClosesAt && now >= Date.parse(window.registrationClosesAt) ? "closed" as const : "open" as const;
  return { state, opensAt: window.registrationOpensAt ?? "", closesAt: window.registrationClosesAt ?? "", feeRupees: FILM_REGISTRATION_FEE_RUPEES };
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

  const page = await festivalPage();
  const section = data.submissionType === "film" ? page?.sections?.filmSubmission : page?.sections?.attendeeRegistration;
  if (unpublished(page) || section?.isActive === false || outside(section?.opensAt, section?.closesAt)) {
    throw new HttpError(403, "This festival form is currently closed.");
  }

  if (data.submissionType === "film") {
    const registration = await festivalRegistrations().findOne({
      _id: data.email, reference: data.registrationReference, active: true,
    });
    if (!registration) throw new HttpError(400, "Use the email and reference from your confirmed filmmaker registration, or contact the Trust.");
    const categories = page?.sections?.categories?.items ?? defaults.categories.items;
    if (!categories.some(({ title }) => normalize(title) === data.category)) {
      throw new HttpError(400, "The festival categories have changed. Refresh the page and select a category.");
    }
    return {
      ...common, rightsDeclarationVersion: "2027-01",
      message: ["Film submission", location, "Film: " + data.title, "Category: " + data.category].join(" · "),
    };
  }

  const sessions = page?.sections?.attendeeRegistration?.items ?? defaults.attendeeRegistration.items;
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
