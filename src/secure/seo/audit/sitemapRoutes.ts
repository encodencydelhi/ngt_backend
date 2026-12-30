import { publicPages } from "../publicPages.ts";
import type { SitemapEntry } from "./siteChecks.service.ts";

const hostOf = (address: string) => URL.canParse(address) ? new URL(address).hostname.replace(/^www\./, "") : null;

export function sitemapHost(entries: SitemapEntry[], origin: string): string | null {
  const own = hostOf(origin);
  const listed = new Set(entries.map(({ loc }) => hostOf(loc)).filter(host => host !== null));
  return listed.has(own ?? "") || listed.size !== 1 ? own : [...listed][0];
}

/** Every page of this website that its sitemap lists, once and in order */
export function sitemapRoutes(entries: SitemapEntry[], origin: string) {
  const unique = new Map<string, Omit<SitemapEntry, "loc"> & { path: string }>();
  const host = sitemapHost(entries, origin);
  for (const { loc, lastmod, priority, changefreq } of entries) {
    if (!host || hostOf(loc) !== host) continue;
    const path = new URL(loc).pathname.replace(/\/$/, "") || "/";
    unique.set(path, { path, lastmod, priority, changefreq });
  }
  return Array.from(unique.values());
}

/** The page selector and crawler must use the same bounded, ordered inventory. */
export function auditSitemapRoutes(entries: SitemapEntry[], origin: string) {
  return sitemapRoutes(entries, origin).slice(0, 2000);
}

/** The addresses of all location pages, and of those that an audit reads */
export interface AuditedLocations { all: ReadonlySet<string>; chosen: ReadonlySet<string> }

// Keep a failed sitemap distinguishable from a partial deployment. Never replace
// the previous report with a crawl of just the fixed pages during an outage.
export function auditPageRoutes(entries: SitemapEntry[], origin: string, locations?: AuditedLocations) {
  const everything = sitemapRoutes(entries, origin);
  if (!everything.length) return [];
  const seen = new Set(everything.map(route => route.path));
  const listed = everything.filter(({ path }) => !locations?.all.has(path));
  const missing = [...publicPages].filter(path => !seen.has(path)).map(path => ({
    path, lastmod: null, priority: null, changefreq: null, inSitemap: false,
  }));
  // Location pages last: however many there are, every other page has its place
  return [...[...listed, ...missing].slice(0, 2000), ...everything.filter(({ path }) => locations?.all.has(path) && locations.chosen.has(path))];
}
