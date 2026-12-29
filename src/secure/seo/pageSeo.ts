// Reads and writes a page's SEO where the NGT website reads it: the `seos` record served by GET /seo/page/{path}.
// Fields the record has no column for (canonical, share title/description, robots, breadcrumb) live in the
// `<!--ngt-editor:{json}-->` marker inside `openGraphTags`, the same format the admin page editor writes and
// the website's lib/seoMetadata.ts reads. When a page has no record yet, the first fix creates one, seeded from
// the page's Pages & CMS SEO so nothing the page showed before is lost.
import { ObjectId } from "mongodb";
import { mainPage } from "../sharedPages.ts";
import { database } from "../store.ts";
import { currentSearchText } from "./searchText.ts";

export const SEO_TITLE_LIMIT = 65;
export const SEO_DESCRIPTION_LIMIT = 155;

export interface PageSeo {
  metaTitle: string;
  metaDescription: string;
  metaKeywords: string;
  h1Heading: string;
  ogTitle: string;
  ogDescription: string;
  ogImage: string;
  canonicalUrl: string;
  canonicalTag: string;
  breadcrumbName: string;
  schemaMarkup: string;
  robotsIndex: boolean;
  robotsFollow: boolean;
  /** The share tags HTML without the editor marker */
  openGraphTags: string;
  /** This page's own browser tab icon; "" shows the site's */
  favicon: string;
}
export type PageSeoField = keyof PageSeo;
export const PAGE_SEO_FIELDS: readonly PageSeoField[] = ["metaTitle", "metaDescription", "metaKeywords", "h1Heading", "ogTitle", "ogDescription", "ogImage", "canonicalUrl", "canonicalTag", "breadcrumbName", "schemaMarkup", "robotsIndex", "robotsFollow", "openGraphTags", "favicon"];
export const isPageSeoField = (key: string): key is PageSeoField => (PAGE_SEO_FIELDS as readonly string[]).includes(key);

interface SeoRecord {
  _id: ObjectId;
  page_name: string;
  page_path: string;
  h1tag?: string;
  page_banner?: string;
  metaTitle?: string;
  metaKeywords?: string;
  metaDescription?: string;
  banner_alt?: string;
  open_graph?: string;
  openGraphTags?: string;
  schemaMarkup?: string;
  status: "Active" | "Inactive";
  created_by: string;
  updated_by?: string | null;
  deletedAt?: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
}
interface SitePageRecord {
  key: string;
  title?: string;
  path?: string;
  seo?: Record<string, unknown>;
  definition?: { sections?: { key: string }[] };
}

const seoRecords = () => database().collection<SeoRecord>("seos");
const sitePages = () => database().collection<SitePageRecord>("ngt_site_pages");

const MARKER = /<!--ngt-editor:([\s\S]*?)-->/g;
const str = (value: unknown) => (typeof value === "string" ? value : "");

/** "/About/" and "about" -> "/About" (case kept: NGT has case-sensitive paths such as /join/memberForm) */
export function seoPathOf(route: string): string {
  const path = `/${route.trim().split(/[?#]/)[0].replace(/^\/+|\/+$/g, "")}`;
  return path === "/home" || path === "/index" ? "/" : path;
}
const candidatesOf = (path: string) => (path === "/" ? ["/", "/home", ""] : [path]);

function readMarker(tags: string): Record<string, unknown> {
  for (const [, json] of [...tags.matchAll(MARKER)].reverse()) {
    try {
      const value: unknown = JSON.parse(json);
      if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
    } catch {
      // an older, valid marker may follow
    }
  }
  return {};
}
const withoutMarker = (tags: string) => tags.replace(MARKER, "").trim();
/** The page icon saved inside the share tags of an SEO record, or "" */
export const faviconOf = (tags: unknown) => str(readMarker(str(tags)).favicon).trim();
function writeMarker(tags: string, extra: Record<string, unknown>): string {
  const marker = `<!--ngt-editor:${JSON.stringify(extra).replace(/</g, "\\u003c").replace(/-->/g, "\\u002d\\u002d>")}-->`;
  const html = withoutMarker(tags);
  return html ? `${html}\n${marker}` : marker;
}

function fromRecord(record: SeoRecord): PageSeo {
  const tags = str(record.openGraphTags);
  const extra = readMarker(tags);
  return currentSearchText(seoPathOf(record.page_path || "/"), {
    metaTitle: str(record.metaTitle),
    metaDescription: str(record.metaDescription),
    metaKeywords: str(record.metaKeywords),
    h1Heading: str(record.h1tag),
    ogTitle: str(extra.ogTitle),
    ogDescription: str(extra.ogDescription),
    ogImage: str(record.open_graph),
    canonicalUrl: str(extra.canonicalUrl),
    canonicalTag: str(extra.canonicalTag),
    breadcrumbName: str(extra.breadcrumbName),
    schemaMarkup: str(record.schemaMarkup),
    robotsIndex: extra.robotsIndex !== false,
    robotsFollow: extra.robotsFollow !== false,
    openGraphTags: withoutMarker(tags),
    favicon: str(extra.favicon),
  });
}

/** The SEO a page has from Pages & CMS, before it has an SEO record */
export function fromSitePage(seo: Record<string, unknown>): PageSeo {
  return {
    metaTitle: str(seo.metaTitle),
    metaDescription: str(seo.metaDescription),
    metaKeywords: str(seo.metaKeywords),
    h1Heading: str(seo.h1Tag),
    ogTitle: str(seo.ogTitle),
    ogDescription: str(seo.ogDescription),
    ogImage: str(seo.ogImage),
    canonicalUrl: str(seo.canonicalUrl),
    canonicalTag: str(seo.canonicalTag),
    breadcrumbName: str(seo.breadcrumbName),
    schemaMarkup: str(seo.schemaMarkup),
    robotsIndex: seo.robotsIndex !== false,
    robotsFollow: seo.robotsFollow !== false,
    openGraphTags: withoutMarker(str(seo.openGraphTags)),
    favicon: "",
  };
}

/** Every page that has an SEO record, by its path */
export async function readAllPageSeo(): Promise<Map<string, PageSeo>> {
  const records = await seoRecords().find({ status: "Active", deletedAt: null }).toArray();
  return new Map(records.map((record) => [seoPathOf(record.page_path), fromRecord(record)]));
}

const EMPTY: PageSeo = { metaTitle: "", metaDescription: "", metaKeywords: "", h1Heading: "", ogTitle: "", ogDescription: "", ogImage: "", canonicalUrl: "", canonicalTag: "", breadcrumbName: "", schemaMarkup: "", robotsIndex: true, robotsFollow: true, openGraphTags: "", favicon: "" };

export interface StoredPageSeo {
  path: string;
  /** "record": an active SEO record; "site_page": the Pages & CMS SEO the API falls back to; "none": nothing saved */
  source: "record" | "site_page" | "none";
  pageName: string;
  seo: PageSeo;
}

export async function readPageSeo(route: string): Promise<StoredPageSeo> {
  const path = seoPathOf(route);
  const candidates = candidatesOf(path);
  const record = await seoRecords().findOne({ page_path: { $in: candidates }, status: "Active", deletedAt: null });
  if (record) return { path, source: "record", pageName: record.page_name, seo: fromRecord(record) };
  const page = mainPage(await sitePages().find({ path: { $in: candidates }, key: { $not: /^ui/ } }, { projection: { title: 1, seo: 1, "definition.sections.key": 1 } }).toArray());
  if (page?.seo && typeof page.seo === "object") return { path, source: "site_page", pageName: str(page.title) || path, seo: currentSearchText(path, fromSitePage(page.seo)) };
  return { path, source: "none", pageName: page?.title || path, seo: { ...EMPTY } };
}

/** Every active SEO record and Pages & CMS SEO, keyed by path (for the issue list) */
export async function allPageSeo(): Promise<Map<string, PageSeo>> {
  const map = new Map<string, PageSeo>();
  const pages = await sitePages().find({ key: { $not: /^ui/ } }, { projection: { path: 1, seo: 1, "definition.sections.key": 1 } }).limit(1000).toArray();
  const byPath = new Map<string, SitePageRecord[]>();
  for (const page of pages) if (page.path) byPath.set(seoPathOf(page.path), [...(byPath.get(seoPathOf(page.path)) ?? []), page]);
  for (const [path, sharing] of byPath) {
    const seo = mainPage(sharing)?.seo;
    if (seo && typeof seo === "object") map.set(path, currentSearchText(path, fromSitePage(seo)));
  }
  const records = await seoRecords().find({ status: "Active", deletedAt: null }).limit(2000).toArray();
  for (const record of records) map.set(seoPathOf(record.page_path || "/"), fromRecord(record));
  return map;
}

function recordSet(next: PageSeo): Partial<SeoRecord> {
  return {
    metaTitle: next.metaTitle.slice(0, SEO_TITLE_LIMIT),
    metaDescription: next.metaDescription.slice(0, SEO_DESCRIPTION_LIMIT),
    metaKeywords: next.metaKeywords,
    h1tag: next.h1Heading,
    open_graph: next.ogImage,
    schemaMarkup: next.schemaMarkup,
    openGraphTags: writeMarker(next.openGraphTags, {
      canonicalUrl: next.canonicalUrl,
      canonicalTag: next.canonicalTag,
      ogTitle: next.ogTitle,
      ogDescription: next.ogDescription,
      breadcrumbName: next.breadcrumbName,
      robotsIndex: next.robotsIndex,
      robotsFollow: next.robotsFollow,
      ...(next.favicon ? { favicon: next.favicon } : {}),
    }),
  };
}

export class StalePageSeoError extends Error {}

/**
 * Writes `patch` over the page's current SEO. With `expected`, the write only happens while every field in it still
 * holds that value (a rollback must not overwrite a newer edit): StalePageSeoError otherwise.
 * `pageName` names a record created here. Returns the SEO as stored after the write.
 */
export async function writePageSeo(route: string, patch: Partial<PageSeo>, actor: string, expected?: Partial<PageSeo>, pageName?: string): Promise<PageSeo> {
  const current = await readPageSeo(route);
  if (expected) {
    for (const [key, value] of Object.entries(expected)) {
      if (!isPageSeoField(key)) continue;
      const now = current.seo[key];
      const same = typeof now === "string" ? now.trim() === str(value).trim() : now === value;
      if (!same) throw new StalePageSeoError(`${key} changed`);
    }
  }
  const next: PageSeo = { ...current.seo, ...patch };
  const set = recordSet(next);
  const now = new Date();
  if (current.source === "record") {
    const saved = await seoRecords().findOneAndUpdate({ page_path: { $in: candidatesOf(current.path) }, status: "Active", deletedAt: null }, { $set: { ...set, updated_by: actor, updatedAt: now } }, { returnDocument: "after" });
    if (!saved) throw new StalePageSeoError("record removed");
    return fromRecord(saved);
  }
  // No active record: revive an archived/inactive one for the same path, else create it
  const revived = await seoRecords().findOneAndUpdate(
    { page_path: current.path },
    { $set: { ...set, status: "Active", deletedAt: null, updated_by: actor, updatedAt: now } },
    { returnDocument: "after" },
  );
  if (revived) return fromRecord(revived);
  const record: SeoRecord = { _id: new ObjectId(), page_name: pageName || current.pageName || current.path, page_path: current.path, page_banner: "", banner_alt: "", status: "Active", created_by: actor, updated_by: actor, deletedAt: null, createdAt: now, updatedAt: now, ...set };
  try {
    await seoRecords().insertOne(record);
  } catch (error) {
    // two fixes at once: the other one created the record first, so write over it
    if ((error as { code?: number }).code === 11000) return writePageSeo(route, patch, actor, expected, pageName);
    throw error;
  }
  return next;
}
