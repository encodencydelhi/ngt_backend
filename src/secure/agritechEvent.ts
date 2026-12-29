import content from "../models/site_pages/agritechInnovateIndiaContent.json" with { type: "json" };
import { ihweDates } from "./ihweSchedule.ts";
import { database } from "./store.ts";

/** Event name, date, venue and contacts for the enquiry emails. Staff edit them in the page's first section (Pages & CMS). */
export type AgritechEvent = { title: string; year: string; dates: string; venue: string; phone: string; email: string };

// One line of text: these values also go into email subjects
const saved = (value: unknown) => typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";

/** What the website shows for these saved values; an empty one keeps the original. */
export function agritechEvent(hero: Record<string, unknown> = {}): AgritechEvent {
  const pick = (key: "title" | "accent" | "dates" | "venue" | "phone" | "email") => saved(hero[key]) || content.hero[key];
  const dates = pick("dates"), name = pick("title") + " " + pick("accent");
  const named = /\b20\d{2}\b/.exec(name)?.[0];
  const year = named ?? ihweDates(dates)[0]?.slice(0, 4) ?? "";
  return { title: named || !year ? name : name + " " + year, year, dates, venue: pick("venue"), phone: pick("phone"), email: pick("email") };
}

export const agritechOriginalEvent = agritechEvent();

export async function loadAgritechEvent(): Promise<AgritechEvent> {
  const page = await database().collection("ngt_site_pages").findOne({ key: "agritechInnovateIndia" }, { projection: { "sections.hero": 1 } });
  return agritechEvent(page?.sections?.hero);
}
