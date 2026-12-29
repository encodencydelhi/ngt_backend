// An audit of a copy of the website on this computer. Its pages name the public address in their canonical links and
// sitemap, and its server is the development one: neither says anything about the live website.
import type { CheckupGroup } from "./types.ts";
import type { CrawlResult } from "./crawler.service.ts";
import { sitemapHost } from "./sitemapRoutes.ts";
import type { SitemapEntry } from "./siteChecks.service.ts";

/** Reads an address on the site's public host as the same page of this copy */
export function ownAddress(entries: SitemapEntry[], origin: string) {
  const host = sitemapHost(entries, origin);
  return (address: string) => {
    if (!URL.canParse(address)) return address;
    const url = new URL(address);
    if (url.hostname.replace(/^www\./, "") !== host) return address;
    return origin + (url.pathname === "/" ? "" : url.pathname) + url.search + url.hash;
  };
}

const pathOf = (address: string) => new URL(address).pathname.replace(/\/+$/, "").toLowerCase();

export function asOwnPage(crawl: CrawlResult, read: (address: string) => string): CrawlResult {
  const canonical = crawl.canonical ? read(crawl.canonical) : crawl.canonical;
  const moved = canonical !== crawl.canonical && canonical && URL.canParse(canonical) && URL.canParse(crawl.url);
  return {
    ...crawl,
    canonical,
    canonicalStatus: moved && pathOf(canonical) === pathOf(crawl.url) && !new URL(canonical).search ? "self" : crawl.canonicalStatus,
    hreflang: (crawl.hreflang ?? []).map((tag) => ({ ...tag, href: read(tag.href) })),
  };
}

/** What only the live server can answer: HTTPS, speed, compressed files and the robots.txt that a copy closes on purpose */
const SERVER_CHECKS = new Set([
  "robots-txt", "ttfb", "http2", "ssl", "http-redirect", "hsts", "canonicalization", "disallow", "psi-unavailable", "text-html-ratio",
  ...[4, 26, 111, 129, 130, 131, 132, 133, 134, 135].map((id) => `audit-${id}`),
]);
export function withoutServerChecks(groups: CheckupGroup[], score: (tests: CheckupGroup["tests"]) => number): CheckupGroup[] {
  return groups.map((group) => ({ ...group, tests: group.tests.filter(({ id }) => !SERVER_CHECKS.has(id)) }))
    .filter(({ tests }) => tests.length).map((group) => ({ ...group, score: score(group.tests) }));
}
