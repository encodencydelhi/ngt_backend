import content from "../models/site_pages/indoHimalayanExpoContent.json" with { type: "json" };
import { boeVisitDates } from "./boeEvent.ts";
import { database } from "./store.ts";

/** The days a visitor can choose until staff save other dates. */
export const ihexOriginalVisitDays = boeVisitDates(content.hero.dates);

/** The days offered by the website's forms: they follow the date staff save in the page's first section (Pages & CMS). */
export async function loadIhexVisitDays(): Promise<string[]> {
  const page = await database().collection("ngt_site_pages").findOne({ key: "indoHimalayanExpo" }, { projection: { "sections.hero.dates": 1 } });
  const days = boeVisitDates(page?.sections?.hero?.dates);
  return days.length ? days : ihexOriginalVisitDays;
}
