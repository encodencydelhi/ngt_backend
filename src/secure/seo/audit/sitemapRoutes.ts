import { publicPages } from "../publicPages.ts";
import type { SitemapEntry } from "./siteChecks.service.ts";

const hostOf = (address: string) => URL.canParse(address) ? new URL(address).hostname.replace(/^www\./, "") : null;

export function sitemapHost(entries: SitemapEntry[], origin: string): string | null {
  const own = hostOf(origin);
  const listed = new Set(entries.map(({ loc }) => hostOf(loc)).filter(host => host !== null));
  return listed.has(own ?? "") || listed.size !== 1 ? own : [...listed][0];
}

/** The page selector and crawler must use the same bounded, ordered inventory. */
export function auditSitemapRoutes(entries: SitemapEntry[], origin: string) {
  const unique = new Map<string, Omit<SitemapEntry, "loc"> & { path: string }>();
  const host = sitemapHost(entries, origin);
  for (const { loc, lastmod, priority, changefreq } of entries) {
    if (!host || hostOf(loc) !== host) continue;
    const path = new URL(loc).pathname.replace(/\/$/, "") || "/";
    unique.set(path, { path, lastmod, priority, changefreq });
  }
  return Array.from(unique.values()).slice(0, 2000);
}

// Keep a failed sitemap distinguishable from a partial deployment. Never replace
// the previous report with a crawl of just the fixed pages during an outage.
export function auditPageRoutes(entries: SitemapEntry[], origin: string) {
  const listed = auditSitemapRoutes(entries, origin);
  if (!listed.length) return [];
  const seen = new Set(listed.map(route => route.path));
  const missing = [...publicPages].filter(path => !seen.has(path)).map(path => ({
    path, lastmod: null, priority: null, changefreq: null, inSitemap: false,
  }));
  return [...listed, ...missing].slice(0, 2000);
}
