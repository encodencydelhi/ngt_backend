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
