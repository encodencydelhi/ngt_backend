import { z } from "zod";
import { ObjectId } from "mongodb";
import defaults from "../models/site_pages/arogyaFilmFestivalContent.json" with { type: "json" };
import { HttpError, parse } from "./http.ts";
import { database } from "./store.ts";
import { email, name, normalize, text, worldPhone } from "./validation.ts";

export const festivalTopic = "Arogya Film Festival";
export const festivalRegistrationSchema = z.strictObject({ email, reference: text(3, 120) });
type Registration = { _id: string; reference: string; active: boolean; verifiedAt: Date; verifiedBy: ObjectId };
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
  z.strictObject({
    ...contact,
    submissionType: z.literal("attendee"),
    session: text(1, 160).optional(),
    sessionId: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(80).optional(),
  }),
]);

type Availability = { isActive?: boolean; opensAt?: string; closesAt?: string };
type ChoiceSection = Availability & { items: { title: string; sessionId?: string }[] };
type FestivalPage = {
  key: string;
  publish?: { status?: string; visibility?: string };
  sections?: {
    categories?: ChoiceSection;
    filmSubmission?: Availability;
    attendeeRegistration?: ChoiceSection;
  };
};

export async function parseFestivalSubmission(input: unknown) {
  const data = parse(fields, input);
  const page = await database().collection<FestivalPage>("ngt_site_pages").findOne(
    { key: "arogyaFilmFestival" },
    { projection: { publish: 1, "sections.categories": 1, "sections.filmSubmission": 1, "sections.attendeeRegistration": 1 } },
  );
  const section = data.submissionType === "film" ? page?.sections?.filmSubmission : page?.sections?.attendeeRegistration;
  const now = Date.now();
  if (page?.publish?.status === "Draft" || page?.publish?.visibility === "Private" || section?.isActive === false ||
    (section?.opensAt && now < Date.parse(section.opensAt)) || (section?.closesAt && now >= Date.parse(section.closesAt))) {
    throw new HttpError(403, "This festival form is currently closed.");
  }

  const common = { ...data, enquiryType: festivalTopic };
  const location = "City / State: " + data.city;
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
