import type { IMediaFeedSettings, IMediaPost, MediaSection } from "./model.ts";

/**
 * Media Feed (Namo Gange Trust): pure text helpers and the built-in starting settings (Admin → Media Feed → Settings changes them).
 */

// The Namo Gange Trust website shows coverage of the trust and its programmes (Moksha Sewa, Moksha Voyage)
export const DEFAULT_BRAND_TERMS = [
  "Namo Gange Trust",
  "Namo Gange",
  "NamoGange",
  "Namo Ganga Trust",
  "नमो गंगे",
  "namogange.org",
  "Moksha Sewa",
  "Moksha Seva",
  "MokshaSewa",
  "mokshasewa.org",
  "Moksha Voyage",
  "MokshaVoyage",
  "mokshavoyage.in",
];

/**
 * Another brand's names: an item that names only them is not taken; one that names us too is a collab (marked for the
 * admin). Every programme of the trust is ours here, so the list starts empty (Settings can add names).
 */
export const DEFAULT_OTHER_BRAND_TERMS: string[] = [];

export const DEFAULT_SEARCH_QUERIES = ['"Namo Gange Trust"', '"Moksha Sewa"', '"Moksha Voyage"'];

/** Our own X accounts (lower case, no @): an X post added by link from one of them shows as Official */
export const OWN_X_HANDLES: string[] = [];

/*
 * Which Media page section an item goes to, by its outlet's name (Admin → Media Feed → Settings changes the lists).
 * A word matches anywhere in the outlet's name, any case ("Times Now" matches "Times Now Navbharat").
 */

/** A YouTube video by a channel whose name has one of these is a TV & Video report (our own channels never are) */
export const DEFAULT_TV_OUTLETS = [
  "News", "Samachar", "समाचार", "न्यूज़", "न्यूज", "Aaj Tak", "आज तक", "ABP", "NDTV", "India TV", "Times Now", "TV9",
  "Republic", "Zee", "IBC24", "Sahara Samay", "OTV", "Doordarshan", "DD News", "Bharat 24", "Good News Today",
];

/** A news report by one of these is Business Media (checked before newspapers: The Economic Times is both) */
export const DEFAULT_BUSINESS_OUTLETS = [
  "Economic Times", "ET Now", "Mint", "Business Standard", "Business Today", "Financial Express", "Moneycontrol", "CNBC",
  "NDTV Profit", "BQ Prime", "Inc42", "YourStory", "Entrackr", "Forbes", "Fortune India", "Business Insider", "BT Bazaar",
  "Startup", "CSR Journal", "VCCircle", "Zee Business", "Outlook Business", "BW Businessworld", "Businessworld",
];

/** A news report by one of these (their print or online edition) is a Newspaper report; any other is Digital News */
export const DEFAULT_NEWSPAPER_OUTLETS = [
  "Dainik", "Jagran", "Bhaskar", "Amar Ujala", "Hindustan", "Times of India", "The Hindu", "Indian Express", "Navbharat",
  "Prabhat Khabar", "Patrika", "Free Press Journal", "Deccan Herald", "Deccan Chronicle", "Tribune", "The Statesman",
  "Punjab Kesari", "Jansatta", "Lokmat", "Sandesh", "The Telegraph", "Mid-day", "Mid Day", "The Pioneer", "Asian Age",
  "Amrit Vichar", "Naidunia", "Nai Dunia", "Haribhoomi", "Deshbandhu", "Sanmarg", "Millennium Post", "Mathrubhumi",
  "Manorama", "Eenadu", "Sakshi", "Anandabazar", "Sambad", "Dharitri", "Prajavani", "Dinamalar", "Daily Thanthi",
  "Gujarat Samachar", "The Hans India", "दैनिक", "अमर उजाला", "हिन्दुस्तान", "हिंदुस्तान", "जागरण", "भास्कर",
  "नवभारत", "पत्रिका", "प्रभात खबर", "पंजाब केसरी", "जनसत्ता", "अमृत विचार",
];

export type OutletLists = Pick<IMediaFeedSettings, "tvOutlets" | "businessOutlets" | "newspaperOutlets">;

/**
 * The Media page section an item shows in (an admin's choice wins): a podcast → Podcasts; a news channel's YouTube
 * video → TV & Video; other social posts and videos → Social Media & Reels; a report by a business outlet → Business
 * Media, by a newspaper → Newspapers, any other report → Digital News. Radio is only ever an admin's choice.
 */
export function sectionOf(p: Pick<IMediaPost, "section" | "kind" | "platform" | "sourceName" | "official">, s: OutletLists): MediaSection {
  if (p.section) return p.section;
  if (p.platform === "podcast") return "podcast";
  const outlet = p.sourceName ?? "";
  if (p.kind === "social") {
    return p.platform === "youtube" && !p.official && outlet && hasAny(outlet, s.tvOutlets ?? DEFAULT_TV_OUTLETS) ? "tv" : "social";
  }
  if (outlet && hasAny(outlet, s.businessOutlets ?? DEFAULT_BUSINESS_OUTLETS)) return "business";
  if (outlet && hasAny(outlet, s.newspaperOutlets ?? DEFAULT_NEWSPAPER_OUTLETS)) return "newspaper";
  return "digital";
}

/** Outlets / channels that matched the words but are about something else */
export const DEFAULT_BLOCKED_SOURCES = ["Voyage Dallas"];

export const DEFAULT_CHANNELS = [
  { name: "Namo Gange Trust", channelId: "UCkAQ_M8x5l3DvrH_VtuoiSA", official: true, onlyBrandMentions: false, enabled: true },
  { name: "Moksha Sewa", channelId: "UChZdlAUPU4ihgvx_bOqx1GA", official: true, onlyBrandMentions: false, enabled: true },
];

export const DEFAULT_AI_INSTRUCTIONS = [
  "Namo Gange Trust (namogange.org) is an Indian charitable trust working for the Ganga and its people: river and ghat",
  "cleanliness, environment, women empowerment, health and wellness, art and culture, and Moksha Sewa (free dignified last",
  "rites for families who cannot afford them) and Moksha Voyage, both run with the trust.",
  "Keep an item only when it is really about Namo Gange Trust or one of its programmes (news coverage, interviews, videos,",
  "posts, discussions). Not about us: the government's Namami Gange mission on its own, other trusts or people with",
  "similar names, spiritual talks about moksha (liberation) in general, and anything that only mentions the words by chance.",
  "Tone: \"negative\" for complaints, criticism, controversy or mockery about us; \"positive\" for praise; else \"neutral\".",
].join("\n");

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };

export function decodeEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&([a-z0-9#]+);/gi, (m, name) => ENTITIES[name.toLowerCase()] ?? m);
}

export const stripTags = (html: string) => decodeEntities(html.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();

const fold = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[\s​-‍]+/g, " ");

/** The brand terms found in the text ("Moksha  Voyage", "MOKSHA VOYAGE" and "moksha-voyage" all count) */
export function brandMatches(text: string, terms: string[]): string[] {
  const hay = fold(text).replace(/[-_]+/g, " ");
  return terms.filter((term) => term.trim() && hay.includes(fold(term).replace(/[-_]+/g, " ")));
}

/** Our partner trust: "मोक्ष सेवा" next to it is us */
export const PARTNER_TERMS = ["Namo Gange", "Namo Ganga", "NamoGange", "नमो गंगे", "नमो गंगा"];
const HINDI_NAME = ["मोक्ष सेवा", "मोक्ष-सेवा"];

/**
 * Our names in the text. "मोक्ष सेवा" alone is not counted (other trusts in Jabalpur, Udaipur, Bahadurgarh… use the
 * same words), but with Namo Gange in the same text it is us.
 */
export function ourMatches(text: string, terms: string[]): string[] {
  const found = brandMatches(text, terms);
  if (!found.length && brandMatches(text, HINDI_NAME).length && brandMatches(text, PARTNER_TERMS).length) found.push("मोक्ष सेवा + Namo Gange");
  return found;
}

export function hasAny(text: string, words: string[]): string | undefined {
  const hay = fold(text);
  return words.find((w) => w.trim() && hay.includes(fold(w)));
}

/** Which of our names the item is about, for the card's small line ("Moksha Sewa") */
export function brandLabel(matches: string[]): string | undefined {
  const m = matches.map((x) => x.toLowerCase());
  const sewa = m.some((x) => x.includes("sewa") || x.includes("seva") || x.includes("सेवा"));
  const voyage = m.some((x) => x.includes("voyage") || x.includes("वॉयेज") || x.includes("वोयाज"));
  if (sewa && !voyage) return "Moksha Sewa";
  if (voyage && !sewa) return "Moksha Voyage";
  return undefined;
}

/**
 * A card-sized title. YouTube titles are often "Topic | Person | Moksha Voyage | Channel": the first part is the
 * topic. News titles from Google News end in " - Outlet". Hashtags and trailing "#Shorts" go.
 */
export function cleanTitle(raw: string, sourceName?: string): string {
  let title = decodeEntities(raw).replace(/\s+/g, " ").trim();
  if (sourceName) {
    const suffix = ` - ${sourceName}`;
    if (title.toLowerCase().endsWith(suffix.toLowerCase())) title = title.slice(0, -suffix.length).trim();
  }
  title = title.replace(/(?:\s*#[\p{L}\p{N}_]+)+\s*$/u, "").trim();
  const parts = title.split(/\s+[|｜]\s+/).map((p) => p.trim()).filter(Boolean);
  if (parts.length > 1 && parts[0].length >= 12) title = parts[0];
  title = title.replace(/[\s|:,-]+$/, "").trim();
  return title.length > 160 ? `${title.slice(0, 157).trimEnd()}…` : title;
}

/** One key per story: the same link found by two sources is one item */
export function urlKey(raw: string): string {
  try {
    const url = new URL(raw);
    url.hash = "";
    for (const p of [...url.searchParams.keys()]) if (/^(utm_|fbclid|gclid|ref|ocid|cvid|ei|si)/i.test(p)) url.searchParams.delete(p);
    const host = url.hostname.replace(/^(www\.|m\.|amp\.)/, "");
    const path = url.pathname.replace(/\/amp\/?$/, "").replace(/\/+$/, "");
    return `url:${host}${path}${url.search}`.toLowerCase().slice(0, 400);
  } catch {
    return `url:${raw.toLowerCase().slice(0, 400)}`;
  }
}

/** A title reduced to its words, to see that two outlets' links are the same story */
export const titleFingerprint = (title: string) =>
  fold(title).replace(/[^\p{L}\p{N} ]+/gu, " ").split(" ").filter((w) => w.length > 2).slice(0, 12).join(" ");

export function youTubeId(raw: string): string | undefined {
  try {
    const url = new URL(raw);
    const host = url.hostname.replace(/^www\.|^m\./, "");
    if (host === "youtu.be") return url.pathname.slice(1, 12) || undefined;
    if (host !== "youtube.com" && host !== "youtube-nocookie.com") return undefined;
    if (url.searchParams.get("v")) return url.searchParams.get("v")!.slice(0, 11);
    const m = url.pathname.match(/^\/(?:shorts|embed|live|v)\/([\w-]{11})/);
    return m?.[1];
  } catch {
    return undefined;
  }
}

/** "PT4M40S" / "4:40" / seconds → seconds */
export function parseDuration(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return Math.round(value);
  if (typeof value !== "string" || !value.trim()) return undefined;
  const iso = value.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  if (iso) return Number(iso[1] || 0) * 3600 + Number(iso[2] || 0) * 60 + Number(iso[3] || 0);
  const parts = value.trim().split(":").map(Number);
  if (parts.some((n) => Number.isNaN(n))) return undefined;
  return parts.reduce((total, n) => total * 60 + n, 0);
}

/** "2 days ago" / "3 weeks ago" (YouTube search) → a date */
export function relativeDate(text: string | undefined, now = Date.now()): Date | undefined {
  if (!text) return undefined;
  const m = text.match(/(\d+)\s*(second|sec|minute|min|hour|hr|day|week|wk|month|mo|year|yr)/i);
  if (!m) return undefined;
  const n = Number(m[1]);
  const unit = m[2].toLowerCase();
  const ms =
    unit.startsWith("s") ? 1e3 : unit.startsWith("mi") ? 6e4 : unit.startsWith("h") ? 36e5 : unit.startsWith("d") ? 864e5 :
    unit.startsWith("w") ? 6048e5 : unit === "mo" || unit.startsWith("month") ? 2592e6 : 31536e6;
  return new Date(now - n * ms);
}

/** The language of a title, from its script (a guess the admin can change) */
export function guessLanguage(text: string): string | undefined {
  if (/[଀-୿]/.test(text)) return "Odia";
  if (/[઀-૿]/.test(text)) return "Gujarati";
  if (/[ఀ-౿]/.test(text)) return "Telugu";
  if (/[஀-௿]/.test(text)) return "Tamil";
  if (/[ঀ-৿]/.test(text)) return "Bengali";
  if (/[਀-੿]/.test(text)) return "Punjabi";
  if (/[ಀ-೿]/.test(text)) return "Kannada";
  if (/[ഀ-ൿ]/.test(text)) return "Malayalam";
  if (/[ऀ-ॿ]/.test(text)) return "Hindi";
  return undefined;
}

export const clip = (text: string | undefined, max: number) => {
  const t = (text || "").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};
