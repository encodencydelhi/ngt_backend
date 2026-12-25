import { publicPages } from "../publicPages.ts";
import type { SitemapEntry } from "./siteChecks.service.ts";

function pathFromUrl(loc: string, origin: string): string | null {
  try {
    const url = new URL(loc);
    const host = new URL(origin).hostname.replace(/^www\./, "");
    if (url.hostname.replace(/^www\./, "") !== host) return null;
    return url.pathname.replace(/\/$/, "") || "/";
  } catch {
    return null;
  }
}

/** The page selector and crawler must use the same bounded, ordered inventory. */
export function auditSitemapRoutes(entries: SitemapEntry[], origin: string) {
  const unique = new Map<string, Omit<SitemapEntry, "loc"> & { path: string }>();
  for (const { loc, lastmod, priority, changefreq } of entries) {
    const path = pathFromUrl(loc, origin);
    if (path) unique.set(path, { path, lastmod, priority, changefreq });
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
