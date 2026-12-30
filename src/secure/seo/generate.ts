// Writes a page's SEO from its own CMS content. Used by "Auto Generate" in the page editor (one page, nothing saved)
// and by the "SEO for all pages" job (every page in turn, saved, and logged so each page can be undone).
// OpenAI writes the wording. The addresses, share tags and schema are built here from the website address in use, so
// they never depend on what a model answers. A page keeps what staff chose on purpose: its H1 (a visible heading),
// index and follow, share image, icon, a canonical that names another page, and any schema this module did not write.
import { load } from "cheerio";
import { z } from "zod";
import { fillFestivalSections, type FestivalSchedules } from "../festivalDetails.ts";
import { festivalSchedules } from "../formSettings.ts";
import { log } from "../log.ts";
import { mainPage, type PageContent, pageShareImages } from "../sharedPages.ts";
import { database } from "../store.ts";
import { asData, generateAiJson } from "./ai.ts";
import { getSiteOrigin } from "./audit/seoSite.ts";
import { type Actor, FixError, newLog, pick, settleLog, toAbsoluteUrl } from "./fixes.ts";
import { publishedLocationPages } from "./locations.ts";
import { fromSitePage, type PageSeo, type PageSeoField, readPageSeo, SEO_DESCRIPTION_LIMIT, SEO_TITLE_LIMIT, seoPathOf, StalePageSeoError, writePageSeo } from "./pageSeo.ts";
import { publicPages } from "./publicPages.ts";
import { currentSearchText } from "./searchText.ts";

const BRAND = "Namo Gange Trust";
const TITLE_MIN = 30;
const DESCRIPTION_MIN = 110;
const FESTIVAL_KEY = "arogyaFilmFestival";
/** The page editor's own names for pages whose CMS key differs */
const ALIASES: Record<string, string> = { home2: "home" };

type Values = Record<string, unknown>;
export type CmsPage = PageContent & { key?: string; title?: string; path?: string };
/** What the CMS's JavaScript models provide: the built-in pages, and those of objectives, initiatives and albums */
export interface CmsSource {
  defaults: Record<string, CmsPage>;
  detailPages(): Promise<CmsPage[]>;
}
export interface SeoPage {
  key: string;
  title: string;
  path: string;
  text: string;
  picture?: string;
  /** A photo of the page besides its hero picture */
  photo?: string;
  seo: Values;
  /** A draft or private page: visitors cannot open it */
  hidden: boolean;
}
export interface SeoText {
  metaTitle: string;
  metaDescription: string;
  metaKeywords: string;
  breadcrumbName: string;
  h1Tag: string;
  ogTitle: string;
  ogDescription: string;
}

const str = (value: unknown) => (typeof value === "string" ? value : "");
const isValues = (value: unknown): value is Values => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const oneLine = (value: unknown) => str(value).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
export const escapeAttr = (value: string) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const filled = (seo: Values = {}) => Object.fromEntries(Object.entries(seo).filter(([, value]) => value != null && value !== ""));

// ---------- the text of a page ----------

const NOT_TEXT = /(^_id$|^id$|image|icon|href|url|link|target|video|src$|alt$|color|isActive|order|key$|slug|^type$|^publish$|status|visibility|created|updated)/i;
const TEXT_LIMIT = 7000;

/** Every readable sentence of a page's visible sections, in order, without addresses, ids or image fields */
export function pageText(value: unknown): string {
  const out: string[] = [];
  let length = 0;
  const visit = (item: unknown, key: string) => {
    if (length > TEXT_LIMIT || item == null) return;
    if (typeof item === "string") {
      const text = oneLine(item);
      if (text.length > 2 && !/^(https?:|\/|#|mailto:|tel:)/i.test(text)) {
        out.push(text);
        length += text.length;
      }
    } else if (Array.isArray(item)) item.forEach((child) => visit(child, key));
    else if (isValues(item) && item.isActive !== false) {
      for (const [childKey, child] of Object.entries(item)) if (!NOT_TEXT.test(childKey)) visit(child, childKey);
    }
  };
  visit(value, "");
  return out.join(". ").replace(/([.!?।])\s*\./g, "$1");
}

/** The photo beside a page's text about itself, or else the first photo below its hero */
function pagePhoto(sections: Values = {}, hero = ""): string | undefined {
  const find = (item: unknown, key: string): string | undefined => {
    if (typeof item === "string") {
      const file = item.slice(item.lastIndexOf("/") + 1);
      return item !== hero && /(?:image|photo)s?$/i.test(key) && !/logo|icon|mobile|hero|banner|empty/i.test(key) && /\.(?:webp|jpe?g|png|avif)$/i.test(file) && !/logo|icon/i.test(file) ? item : undefined;
    }
    if (Array.isArray(item)) return firstOf(item.map((child) => [key, child]));
    return isValues(item) && item.isActive !== false ? firstOf(Object.entries(item)) : undefined;
  };
  const firstOf = (entries: [string, unknown][]) => {
    for (const [key, child] of entries) {
      const photo = find(child, key);
      if (photo) return photo;
    }
  };
  return find(sections.about, "about") ?? firstOf(Object.entries(sections).filter(([key]) => key !== "hero"));
}

// ---------- which pages there are ----------

const sitePages = () => database().collection<CmsPage & { key: string }>("ngt_site_pages");
const aboutPages = () => database().collection<Values>("aboutpages");
const PAGE_FIELDS = { projection: { _id: 0, key: 1, title: 1, path: 1, sections: 1, seo: 1, publish: 1 } } as const;
const isHidden = (publish?: Values | null) => publish?.status === "Draft" || publish?.visibility === "Private";

function fromCms(key: string, defaults: CmsPage, saved?: CmsPage | null, schedules: FestivalSchedules = {}): SeoPage {
  const sections = saved?.sections ?? defaults.sections ?? {};
  const picture = pageShareImages(saved ?? undefined, defaults).page_image;
  return {
    key,
    title: defaults.title || key,
    path: seoPathOf(defaults.path ?? "/"),
    // The festival page keeps its dates in one place and names them in its texts as {finaleDates}
    text: pageText(key === FESTIVAL_KEY ? fillFestivalSections(sections as Parameters<typeof fillFestivalSections>[0], schedules) : sections),
    picture, photo: pagePhoto(sections, picture),
    seo: { ...filled(defaults.seo ?? {}), ...filled(currentSearchText(defaults.path, saved?.seo ?? {})) },
    hidden: isHidden(saved?.publish),
  };
}

async function aboutPage(): Promise<SeoPage> {
  const doc = await aboutPages().findOne({});
  const hero = isValues(doc?.hero) ? doc.hero : {};
  const publish = isValues(doc?.publish) ? doc.publish : {};
  return {
    key: "aboutUs", title: "About Us", path: "/about", text: pageText(doc ?? {}), seo: {},
    picture: str(hero.backgroundImage) || undefined, hidden: isHidden(publish) || doc?.status === "Inactive",
  };
}

/** Pages that are not a CMS page of their own: objectives, initiatives, albums, other events and city pages */
async function otherPages(source: CmsSource, withLocations = true): Promise<SeoPage[]> {
  const [details, locations, eventPage] = await Promise.all([
    source.detailPages(), withLocations ? publishedLocationPages() : [], sitePages().findOne({ key: "eventLanding" }, PAGE_FIELDS),
  ]);
  const saved = new Map(details.length ? (await sitePages().find({ key: { $in: details.map((page) => str(page.key)) } }, PAGE_FIELDS).toArray()).map((page) => [page.key, page]) : []);
  const pages = details.map((page) => fromCms(str(page.key), page, saved.get(str(page.key))));
  for (const { slug, path, title, description, content } of locations) {
    pages.push({ key: "location:" + slug, title, path, text: pageText({ title, description, content }), seo: { metaTitle: title, metaDescription: description }, hidden: false });
  }
  const directory = (eventPage?.sections ?? source.defaults.eventLanding?.sections)?.directory;
  const events: unknown[] = isValues(directory) && Array.isArray(directory.items) ? directory.items : [];
  for (const event of events) {
    // The same addresses the website's sitemap leaves out
    if (!isValues(event) || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(str(event.slug)) || ["aviral-ganga", "upcoming", "past"].includes(str(event.slug))) continue;
    pages.push({ key: "event:" + event.slug, title: str(event.title) || str(event.slug), path: "/event/" + event.slug, text: pageText(event), picture: str(event.image) || undefined, seo: {}, hidden: isHidden(event) || event.isActive === false });
  }
  return pages;
}

/**
 * Every public page of the website with its content, the home page first. Blog posts are not here: each has its own
 * SEO fields in the blog editor, and an SEO record would silently win over what is written there.
 * Location pages can be hundreds, so a caller that does not need them leaves them out.
 */
export async function listSeoPages(source: CmsSource, { withLocations = true } = {}): Promise<SeoPage[]> {
  const byPath = new Map<string, (CmsPage & { key: string })[]>();
  for (const [key, page] of Object.entries(source.defaults)) {
    const path = page.path ?? "";
    if (!publicPages.has(path) && !path.startsWith("/donate/")) continue;
    byPath.set(path, [...(byPath.get(path) ?? []), { ...page, key }]);
  }
  const main = [...byPath.values()].map((pages) => mainPage(pages)).filter((page) => page !== undefined);
  const [found, schedules, about, others] = await Promise.all([
    sitePages().find({ key: { $in: main.map(({ key }) => key) } }, PAGE_FIELDS).toArray(), festivalSchedules(), aboutPage(), otherPages(source, withLocations),
  ]);
  const saved = new Map(found.map((page) => [page.key, page]));
  const pages = [...main.map((page) => fromCms(page.key, page, saved.get(page.key), schedules)), about];
  const seen = new Set(pages.map(({ path }) => path));
  pages.push(...others.filter(({ path }) => !seen.has(path) && seen.add(path)));
  return pages.sort((a, b) => Number(b.path === "/") - Number(a.path === "/") || a.path.localeCompare(b.path));
}

/** One page by its CMS key ("contactUs"), an editor name ("home2") or its address, with or without the first slash */
export async function findSeoPage(source: CmsSource, raw: unknown): Promise<SeoPage | null> {
  const name = str(raw).trim();
  if (!name) return null;
  const path = seoPathOf(name);
  if (name === "aboutUs" || path === "/about") return aboutPage();
  const key = ALIASES[name] ?? (Object.hasOwn(source.defaults, name) ? name
    : mainPage(Object.entries(source.defaults).filter(([, page]) => page.path === path).map(([key, page]) => ({ ...page, key })))?.key);
  if (key) return fromCms(key, source.defaults[key], await sitePages().findOne({ key }, PAGE_FIELDS), await festivalSchedules());
  return (await otherPages(source)).find((page) => page.key === name || page.path === path) ?? null;
}

// ---------- the wording ----------

const cut = (value: string, max: number) => {
  if (value.length <= max) return value;
  const part = value.slice(0, max);
  return part.slice(0, Math.max(part.lastIndexOf(" "), max - 20)).replace(/[\s,;:|–—-]+$/, "");
};
/** A title over the limit loses the brand name before it loses its own words */
const fitTitle = (title: string) => cut(title.length > SEO_TITLE_LIMIT ? title.replace(/\s*[|–—-]\s*Namo Gange Trust$/i, "") : title, SEO_TITLE_LIMIT);

const aiAnswer = z.object({
  metaTitle: z.string(),
  metaDescription: z.string(),
  metaKeywords: z.union([z.string(), z.array(z.string()).transform((words) => words.join(", "))]),
  breadcrumbName: z.string(),
  h1Tag: z.string().optional(),
  shareTitle: z.string().optional(),
  shareDescription: z.string().optional(),
});

const numbersIn = (value: string) => value.match(/\d+/g) ?? [];

/** What is wrong with an answer, in words the model can act on; "" when it can be used */
function problemWith(text: SeoText, page: SeoPage, used: ReadonlySet<string>): string {
  const { metaTitle, metaDescription } = text;
  const known = new Set(numbersIn(page.title + " " + page.text));
  const invented = numbersIn([metaTitle, metaDescription, text.ogTitle, text.ogDescription, text.metaKeywords].join(" ")).filter((number) => !known.has(number));
  if (invented.length) return `It has numbers that are not in the page content: ${invented.slice(0, 5).join(", ")}. Leave them out.`;
  if (used.has(metaTitle.toLowerCase())) return "Another page already has this metaTitle. Write one that names this page.";
  if (metaTitle.length < TITLE_MIN || metaTitle.length > SEO_TITLE_LIMIT) return `metaTitle had ${metaTitle.length} characters. It must have ${TITLE_MIN} to ${SEO_TITLE_LIMIT - 3}.`;
  if (metaDescription.length < DESCRIPTION_MIN || metaDescription.length > SEO_DESCRIPTION_LIMIT) return `metaDescription had ${metaDescription.length} characters. It must have ${DESCRIPTION_MIN + 15} to ${SEO_DESCRIPTION_LIMIT - 5}.`;
  return "";
}

/** The page's SEO wording from OpenAI: null when no answer can be used, undefined when OpenAI did not answer at all. */
export async function writeSeoText(page: SeoPage, used: ReadonlySet<string> = new Set()): Promise<SeoText | null | undefined> {
  if (page.text.length < 20) return null;
  const prompt = [
    `Write the search-engine metadata of one page of the ${BRAND} website.`,
    "Use only facts found in the page content. Plain, specific wording in the language of the page: no hype, no emojis, no ALL CAPS.",
    "Leave out dates, fees, phone numbers and other details that change: this text stays when they do.",
    `metaTitle: 50-60 characters, never more than ${SEO_TITLE_LIMIT}, names this page and ends with " | ${BRAND}".`,
    `metaDescription: 130-150 characters, never more than ${SEO_DESCRIPTION_LIMIT}, one or two full sentences that say what a visitor finds or can do here.`,
    "metaKeywords: 5-8 comma-separated phrases people would type to find this page. breadcrumbName: 1-3 words. h1Tag: the page's main heading.",
    "shareTitle: at most 60 characters, for WhatsApp and Facebook, without the trust's name. shareDescription: at most 150 characters, one inviting sentence.",
    'Return JSON only: {"metaTitle":"","metaDescription":"","metaKeywords":"","breadcrumbName":"","h1Tag":"","shareTitle":"","shareDescription":""}',
    asData("page", `Name: ${page.title}\nAddress: ${page.path}`),
    asData("page_content", page.text.slice(0, 6000)),
  ].join("\n");
  let note = "";
  let usable: SeoText | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const answer = await generateAiJson(prompt + note, aiAnswer, 45_000, ["openai"]);
    if (!answer) return usable ?? (attempt ? null : undefined);
    const text: SeoText = {
      metaTitle: oneLine(answer.metaTitle),
      metaDescription: oneLine(answer.metaDescription),
      metaKeywords: cut(oneLine(answer.metaKeywords), 250),
      breadcrumbName: cut(oneLine(answer.breadcrumbName), 40) || page.title,
      h1Tag: cut(oneLine(answer.h1Tag), 120),
      ogTitle: "",
      ogDescription: "",
    };
    text.ogTitle = cut(oneLine(answer.shareTitle), SEO_TITLE_LIMIT) || fitTitle(text.metaTitle);
    text.ogDescription = cut(oneLine(answer.shareDescription), SEO_DESCRIPTION_LIMIT) || cut(text.metaDescription, SEO_DESCRIPTION_LIMIT);
    const problem = problemWith(text, page, used);
    if (!problem) return text;
    // A length that is only slightly off is trimmed after the last try. An invented fact or a repeated title is not used.
    const trimmed = { ...text, metaTitle: fitTitle(text.metaTitle), metaDescription: cut(text.metaDescription, SEO_DESCRIPTION_LIMIT) };
    if (trimmed.metaTitle && trimmed.metaDescription && /^meta(?:Title|Description) had/.test(problem) && !used.has(trimmed.metaTitle.toLowerCase())) usable = trimmed;
    note = `\n\nYour previous answer cannot be used. ${problem} Answer again with the full JSON.`;
  }
  return usable;
}

const COMMON_WORDS = new Set("with that this from your have will they their about into more what when where which while there these those been were also each other them then than only over such some very just like make made help helps through across every after before being does done".split(" "));

/** The same fields built from the page alone, for the page editor when OpenAI is not available. Never saved unseen. */
export function seoTextFromContent({ title, text, seo }: SeoPage): SeoText {
  const sentences = (text.match(/[^.!?]+[.!?]+/g) ?? [text]).map((sentence) => sentence.trim()).filter((sentence) => sentence.length > 30);
  const counts = new Map<string, number>();
  for (const word of text.toLowerCase().match(/[a-z][a-z-]{3,}/g) ?? []) if (!COMMON_WORDS.has(word)) counts.set(word, (counts.get(word) ?? 0) + 1);
  const top = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([word]) => word);
  const metaTitle = fitTitle(str(seo.metaTitle) || `${title} | ${BRAND}`);
  const metaDescription = cut(str(seo.metaDescription) || sentences.slice(0, 2).join(" ") || text, SEO_DESCRIPTION_LIMIT);
  return {
    metaTitle, metaDescription, ogTitle: metaTitle, ogDescription: metaDescription,
    metaKeywords: str(seo.metaKeywords) || [BRAND, title, ...top].join(", "),
    h1Tag: str(seo.h1Tag) || title,
    breadcrumbName: str(seo.breadcrumbName) || title,
  };
}

// ---------- addresses, share tags and schema ----------

const PAGE_TYPES: Record<string, string> = {
  "/about": "AboutPage", "/contact": "ContactPage", "/blog": "CollectionPage", "/event": "CollectionPage", "/media-press": "CollectionPage",
  "/activities/events": "CollectionPage", "/activities/missions": "CollectionPage",
};

const metaTag = (property: string, content: string) => `<meta property="${property}" content="${escapeAttr(content)}" />`;
const canonicalTagOf = (url: string) => `<link rel="canonical" href="${escapeAttr(url)}" />`;

/**
 * The fields that follow from the wording and the website address. There is no og:image, because the website shares the
 * page's hero, and no breadcrumb in the schema, because the website adds one from the page's breadcrumb name.
 * `trustUrl` is the trust's own address: the live website, also when `origin` is a local copy.
 */
export function seoFieldsFor(page: SeoPage, text: SeoText, origin: string, trustUrl = origin) {
  const canonicalUrl = page.path === "/" ? origin : origin + page.path;
  return {
    canonicalUrl,
    canonicalTag: canonicalTagOf(canonicalUrl),
    openGraphTags: metaTag("og:title", text.ogTitle) + metaTag("og:description", text.ogDescription) + metaTag("og:type", "website")
      + metaTag("og:url", canonicalUrl) + metaTag("og:site_name", BRAND),
    schemaMarkup: JSON.stringify({
      "@context": "https://schema.org",
      "@type": PAGE_TYPES[page.path] ?? "WebPage",
      name: text.metaTitle,
      description: text.metaDescription,
      url: canonicalUrl,
      ...(page.picture ? { primaryImageOfPage: new URL(page.picture, origin).href } : {}),
      isPartOf: { "@type": "WebSite", name: BRAND, url: origin },
      publisher: { "@type": "NGO", name: BRAND, url: trustUrl, foundingDate: "2015" },
    }, null, 2),
  };
}

const OWN_SCHEMA = new Set(["WebPage", "WebSite", "NGO", "Organization", "BreadcrumbList", "ListItem", "ImageObject", ...Object.values(PAGE_TYPES)]);

/** True for empty markup and for the page description this module writes, false for an Event, a FAQ or invalid JSON. */
function isPlainPageSchema(markup: string): boolean {
  const json = markup.replace(/<\/?script\b[^>]*>/gi, "").trim();
  if (!json) return true;
  const types: string[] = [];
  try {
    JSON.parse(json, (key, value: unknown) => {
      if (key === "@type") types.push(...[value].flat().map(String));
      return value;
    });
  } catch {
    return false;
  }
  return types.length > 0 && types.every((type) => OWN_SCHEMA.has(type));
}

const REWRITTEN_TAGS = /^(?:og:(?:title|description|type|url|site_name)|twitter:(?:title|description))$/i;

/** The new share tags, with everything else that staff put there (a share image, a card type) kept after them. */
function withShareTags(current: string, generated: string): string {
  // Staff may also paste a JSON object there. It is left alone: the share title and description are saved beside it.
  if (current.trim().startsWith("{")) return current;
  const $ = load(current, {}, false);
  const kept = $("meta").toArray().filter((tag) => !REWRITTEN_TAGS.test($(tag).attr("property") ?? $(tag).attr("name") ?? "")).map((tag) => $.html(tag));
  return generated + kept.join("");
}

/** Staff can name another page as the canonical. That is a decision about this page, not text to rewrite. */
function namesAnotherPage(seo: PageSeo, path: string): boolean {
  const tagged = /\bhref\s*=\s*["']([^"']+)["']/i.exec(seo.canonicalTag)?.[1] ?? "";
  return [tagged, seo.canonicalUrl].some((url) => url.trim() && URL.canParse(url, getSiteOrigin()) && seoPathOf(new URL(url, getSiteOrigin()).pathname) !== path);
}

// ---------- every page in turn ----------

/** "all": new wording for every page. "empty": only the fields that are still empty. */
export const GENERATE_MODES = ["all", "empty"] as const;
export type GenerateMode = (typeof GENERATE_MODES)[number];
export interface PageOutcome {
  path: string;
  title: string;
  status: "written" | "unchanged" | "skipped" | "failed";
  note?: string;
  metaTitle?: string;
  fixLogId?: string;
}
export interface GenerateResult {
  totalPages: number;
  pages: PageOutcome[];
}
type Progress = (percent: number, step: string, result: GenerateResult) => Promise<void>;

const TEXT_FIELDS = ["metaTitle", "metaDescription", "metaKeywords", "breadcrumbName", "ogTitle", "ogDescription"] as const;
const BUILT_FIELDS = ["canonicalUrl", "canonicalTag", "openGraphTags", "schemaMarkup"] as const;
const ROBOTS_FIELDS = ["robotsIndex", "robotsFollow"] as const;
const MAX_MISSES = 3;

/** Undefined when OpenAI did not answer */
async function generatePage(page: SeoPage, mode: GenerateMode, actor: Actor, used: Set<string>): Promise<PageOutcome | undefined> {
  const outcome = { path: page.path, title: page.title };
  if (page.hidden) return { ...outcome, status: "skipped", note: "This page is a draft or private." };
  const stored = await readPageSeo(page.path);
  // Without a record the website shows the page's built-in SEO. The new record takes over from it, so it starts with
  // the same index and follow, and an undo brings back the same texts.
  const current: PageSeo = stored.source === "record" ? stored.seo : { ...stored.seo, ...pick(fromSitePage(page.seo), [...TEXT_FIELDS, ...BUILT_FIELDS, ...ROBOTS_FIELDS]) };
  const wanted = (field: (typeof TEXT_FIELDS)[number]) => mode === "all" || !current[field].trim();
  let text: Pick<PageSeo, (typeof TEXT_FIELDS)[number]> = current;
  if (TEXT_FIELDS.some(wanted)) {
    if (page.text.length < 20) return { ...outcome, status: "failed", note: "This page has no text in the CMS to write from." };
    const written = await writeSeoText(page, used);
    if (written === undefined) return undefined;
    if (!written) return { ...outcome, status: "failed", note: "OpenAI's answer broke the rules (length, repeated title or a number that is not on the page), so it was not saved." };
    text = Object.fromEntries(TEXT_FIELDS.map((field) => [field, wanted(field) ? written[field] : current[field]])) as typeof text;
  }
  used.add(text.metaTitle.trim().toLowerCase());

  const next: PageSeo = { ...current, ...text };
  const built = seoFieldsFor(page, { ...text, h1Tag: current.h1Heading }, getSiteOrigin());
  if (!namesAnotherPage(current, page.path)) Object.assign(next, { canonicalUrl: built.canonicalUrl, canonicalTag: built.canonicalTag });
  if (mode === "all" || !current.openGraphTags.trim()) next.openGraphTags = withShareTags(current.openGraphTags, built.openGraphTags);
  if (mode === "all" ? isPlainPageSchema(current.schemaMarkup) : !current.schemaMarkup.trim()) next.schemaMarkup = built.schemaMarkup;

  const fields = [...TEXT_FIELDS, ...BUILT_FIELDS, ...ROBOTS_FIELDS].filter((field: PageSeoField) => stored.source !== "record" || next[field] !== current[field]);
  if (!fields.length) return { ...outcome, status: "unchanged", metaTitle: next.metaTitle, note: "Every field was already filled." };
  const after = pick(next, fields);
  const entry = await newLog({
    pageUrl: toAbsoluteUrl(page.path), route: page.path, issueType: "generated",
    previousValue: { metaTitle: current.metaTitle, metaDescription: current.metaDescription },
    newValue: { metaTitle: next.metaTitle, metaDescription: next.metaDescription },
    status: "failed", errorReason: "not completed", snapshot: { before: pick(current, fields), after },
  }, actor);
  try {
    // Writing takes seconds: an edit saved in the meantime by someone else is not overwritten
    await writePageSeo(page.path, after, actor.name, pick(stored.seo, fields), page.title);
    await settleLog(entry._id);
  } catch (error) {
    await settleLog(entry._id, error);
    if (error instanceof StalePageSeoError) return { ...outcome, status: "failed", note: "Someone changed this page's SEO at the same moment. Their change was kept." };
    throw error;
  }
  return { ...outcome, status: "written", metaTitle: next.metaTitle, fixLogId: entry._id.toHexString() };
}

/** Writes and saves the SEO of every page, one after the other. A page that fails is reported and the rest go on. */
export async function generateAllPages(source: CmsSource, mode: GenerateMode, actor: Actor, progress: Progress): Promise<GenerateResult> {
  const pages = await listSeoPages(source);
  const result: GenerateResult = { totalPages: pages.length, pages: [] };
  const used = new Set<string>();
  let misses = 0;
  for (const [index, page] of pages.entries()) {
    await progress((index / pages.length) * 100, `Page ${index + 1} of ${pages.length}: ${page.path}`, result);
    let outcome: PageOutcome | undefined;
    try {
      outcome = await generatePage(page, mode, actor, used);
      // A page that OpenAI was not asked about says nothing about whether OpenAI works
      if (!outcome) misses++;
      else if (outcome.status === "written") misses = 0;
    } catch (error) {
      log.warn({ event: "seo_generate_page_failed", route: page.path, reason: error instanceof Error ? error.name : "error" });
      outcome = { path: page.path, title: page.title, status: "failed", note: "The SEO of this page could not be saved." };
    }
    result.pages.push(outcome ?? { path: page.path, title: page.title, status: "failed", note: "OpenAI did not answer. Nothing was changed." });
    if (misses === MAX_MISSES) {
      await progress((index / pages.length) * 100, "Stopped", result);
      throw new FixError(502, `OpenAI did not answer for ${MAX_MISSES} pages in a row, so the run stopped. Check the OpenAI key in Settings → Keys & integrations and its credit, then run it again. The pages done so far are saved.`);
    }
  }
  return result;
}
