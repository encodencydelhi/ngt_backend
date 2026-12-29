import content from "../models/site_pages/bharatOrganicExpoContent.json" with { type: "json" };
import { boeConsent } from "./boeIntake.ts";
import { HttpError } from "./http.ts";
import { ihweDates } from "./ihweSchedule.ts";
import { database } from "./store.ts";
import { email } from "./validation.ts";

/*
 * Bharat Organic Expo: the date, venue and helpdesk contacts staff edit in Pages & CMS (the page's first section).
 * The website, the forms' visit dates and the visitor messages all use them.
 */
export type BoeEvent = { dates: string; venue: string; phone: string; email: string };
const { dates, venue, phone, email: address } = content.hero;
export const boeOriginalEvent: BoeEvent = { dates, venue, phone, email: address };

const phoneDigits = (value: string) => value.replace(/\D/g, "").length;
const saved = (value: unknown) => typeof value === "string" ? value.trim() : "";

/** Why these details cannot be saved, or "" when they can. */
export function boeEventProblem(section: Record<string, unknown>): string {
  if (!ihweDates(section.dates).length) return "Use a valid expo date or a range of up to 31 days, e.g. 19–21 August 2027.";
  if (!/^\+?[\d\s()-]+$/.test(saved(section.phone)) || phoneDigits(saved(section.phone)) < 10 || phoneDigits(saved(section.phone)) > 15) return "Use a valid helpdesk phone number, e.g. +91 96549 00525.";
  if (!email.safeParse(saved(section.email)).success) return "Use a valid helpdesk email address.";
  return "";
}

/** Why the date or contacts of another expo page's first section cannot be saved. An empty contact keeps the original one. */
export function expoHeroProblem(page: string, section: Record<string, unknown>): string {
  if (["agritechInnovateIndia", "indoHimalayanExpo"].includes(page) && saved(section.dates) && !ihweDates(section.dates).length) {
    return "Use a valid expo date or a range of up to 31 days, e.g. 19–21 October 2027.";
  }
  if (!["agritechInnovateIndia", "indoHimalayanExpo", "punjabHealthWellnessExpo", "bharatDevelopmentWelfareExpo"].includes(page)) return "";
  const phone = saved(section.phone);
  if (phone && (!/^\+?[\d\s()-]+$/.test(phone) || phoneDigits(phone) < 10 || phoneDigits(phone) > 15)) return "Use a valid phone number, e.g. +91 96549 00525.";
  if (saved(section.email) && !email.safeParse(saved(section.email)).success) return "Use a valid email address.";
  return "";
}

/** The days a visitor can choose, written as the forms send them: 19 August 2027. */
export const boeVisitDates = (range: string) => ihweDates(range).map(day =>
  new Date(day).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }));

/** What the website shows now. Only values staff have saved are in the database; the others are the original ones. */
export async function loadBoeEvent() {
  const pages = await database().collection("ngt_site_pages").find({ key: { $in: ["bharatOrganicExpo", "uibharatOrganicExpo"] } }, {
    projection: { key: 1, "sections.hero": 1, "sections.BharatOrganicExpoDialogs": 1 },
  }).limit(2).toArray();
  const hero = pages.find(page => page.key === "bharatOrganicExpo")?.sections?.hero;
  const wording = pages.find(page => page.key === "uibharatOrganicExpo")?.sections?.BharatOrganicExpoDialogs;
  const event: BoeEvent = {
    dates: saved(hero?.dates) || dates, venue: saved(hero?.venue) || venue,
    phone: saved(hero?.phone) || phone, email: saved(hero?.email) || address,
  };
  const visitDates = boeVisitDates(event.dates);
  if (!visitDates.length) throw new HttpError(503, "The expo schedule needs updating. Please contact the event team.");
  return { event, visitDates, consent: (wording?.isActive !== false && saved(wording?.labelConsentText)) || boeConsent };
}
