// What the website's sitemap.xml has to know about every page (draft or not, index or not, canonical), in one read.
// Asking for each page's CMS record and SEO on its own took about 190 requests, and one slow answer failed the sitemap.
import { Router } from "express";
import { z } from "zod";
import { parse } from "../http.ts";
import { ip, limit } from "../rate.ts";
import { mainPage, type PageContent } from "../sharedPages.ts";
import { database } from "../store.ts";
import type { CmsSource } from "./generate.ts";
import { locationSlug } from "./locationPath.ts";
import { publishedLocations } from "./locations.ts";
import { seoPathOf } from "./pageSeo.ts";
import type { ReadTopics } from "./topics.ts";

type Values = Record<string, unknown>;
type Page = PageContent & { key: string; path?: string; updatedAt?: Date };

const empty = z.strictObject({});
const SEO_FIELDS = ["canonicalUrl", "canonicalTag", "openGraphTags", "robotsIndex", "robotsFollow"] as const;
const isHidden = (publish?: Values | null) => publish?.status === "Draft" || publish?.visibility === "Private";
/** The stored SEO; a field left blank keeps the page's built-in value, as the page itself shows it */
function indexing(defaults: Values, saved: Values): Values {
  const entries = SEO_FIELDS.map((field) => [field, saved[field] == null || saved[field] === "" ? defaults[field] : saved[field]]);
  return Object.fromEntries(entries.filter(([, value]) => value != null && value !== ""));
}

export async function sitemapPages(source: CmsSource, readTopics: ReadTopics) {
  const [records, stored, about, locations] = await Promise.all([
    database().collection<{ page_path?: string; openGraphTags?: string }>("seos").find({ status: "Active", deletedAt: null }, { projection: { _id: 0, page_path: 1, openGraphTags: 1 } }).toArray(),
    database().collection<Page>("ngt_site_pages").find({ key: { $not: /^ui/ } }, { projection: { _id: 0, key: 1, path: 1, seo: 1, publish: 1, updatedAt: 1, "definition.sections.key": 1 } }).toArray(),
    database().collection<{ status?: string; publish?: Values }>("aboutpages").findOne({}, { projection: { status: 1, publish: 1 } }),
    publishedLocations(readTopics),
  ]);
  const saved = new Map(stored.map((page) => [page.key, page]));
  const byPath = new Map<string, Page[]>();
  const pages: Record<string, Values> = {};
  for (const key of new Set([...Object.keys(source.defaults), ...saved.keys()])) {
    if (key.startsWith("ui")) continue;
    const page = saved.get(key), defaults = source.defaults[key];
    const publish = { status: page?.publish?.status, visibility: page?.publish?.visibility };
    const seo = indexing(defaults?.seo ?? {}, page?.seo ?? {});
    pages[key] = isHidden(publish) ? { publish } : { publish, seo, ...(page?.updatedAt && { updatedAt: page.updatedAt }) };
    const path = defaults?.path ?? page?.path;
    if (path) byPath.set(seoPathOf(path), [...(byPath.get(seoPathOf(path)) ?? []), { ...(defaults ?? page), key, seo, publish }]);
  }
  // Pages visitors cannot open are not described here at all
  const hidden = new Set<string>();
  const seo: Record<string, Values> = {};
  for (const [path, sharing] of byPath) {
    const main = mainPage(sharing);
    if (isHidden(main?.publish)) hidden.add(path);
    else if (main?.seo && Object.keys(main.seo).length) seo[path] = main.seo;
  }
  if (isHidden(about?.publish) || about?.status === "Inactive") hidden.add("/about");
  const shown = new Set(locations.map(({ path }) => path));
  for (const { page_path, openGraphTags } of records) {
    const path = seoPathOf(page_path ?? "");
    if (hidden.has(path) || (!byPath.has(path) && locationSlug(path) && !shown.has(path))) continue;
    seo[path] = { openGraphTags: openGraphTags ?? "" };
  }
  return { pages, seo };
}

export function createSitemapPages(source: CmsSource, readTopics: ReadTopics) {
  const router = Router();
  router.get("/public/sitemap-pages", async (req, res) => {
    await limit(req, "public_sitemap_pages", ip(req), 60, 60_000);
    parse(empty, req.query);
    res.set("Cache-Control", "no-store").json({ success: true, data: await sitemapPages(source, readTopics) });
  });
  return router;
}
