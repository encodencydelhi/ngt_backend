import { BaseProvider, normalizeUrl, stripHtml } from "./baseProvider.js";

/**
 * LinkedIn provider for discovering relevant LinkedIn posts.
 *
 * LinkedIn blocks direct fetching (HTTP 999 / login auth-wall), so post URLs
 * returned here are NEVER verified by fetching linkedin.com directly. They
 * come from a search API (Serper.dev or Google Custom Search) that already
 * indexed the post, or from the official LinkedIn Organization API when
 * LINKEDIN_ACCESS_TOKEN (+ LINKEDIN_ORG_ID) is configured.
 *
 * All post URLs are normalized to the canonical URN permalink form
 * (https://www.linkedin.com/feed/update/urn:li:activity:<id>/) which works
 * in browsers regardless of the /posts/<slug>-activity-<id>-<suffix> shape
 * a search result may carry.
 */

// Brands that exist as MediaFeed.brandMatches enum values.
const BRAND_TERMS = [
  ["namo gange", ["namo gange", "namogange", "namo-gange"]],
  ["moksha sewa", ["moksha sewa", "moksha seva", "mokshasewa"]],
  ["moksha voyage", ["moksha voyage", "mokshavoyage", "moksha-voyage"]],
  ["health & wellness", ["health & wellness", "health and wellness", "ihwe"]],
  ["yogshala", ["yogshala", "yog shala"]],
];

// Authors treated as official brand accounts when they publish a post.
const OFFICIAL_PUBLISHERS = [
  "namo gange trust",
  "namo gange wellness",
  "moksha voyage",
  "moksha sewa",
];

/**
 * Extract the post/activity id from any LinkedIn URL or URN shape:
 *  - /posts/<slug>-activity-<id>-<suffix>
 *  - /feed/update/urn:li:activity:<id>/
 *  - urn:li:share:<id> (Organization API)
 */
export function extractLinkedInId(urlOrUrn) {
  if (!urlOrUrn) return null;
  const match = String(urlOrUrn).match(
    /(?:activity[-:]|urn:li:(?:activity|share):)(\d+)/
  );
  return match ? match[1] : null;
}

/** Canonical, browser-safe permalink for a LinkedIn post id. */
export function linkedInPermalink(idOrUrl) {
  const id = extractLinkedInId(idOrUrl) || String(idOrUrl || "").match(/\d+/)?.[0];
  return id ? `https://www.linkedin.com/feed/update/urn:li:activity:${id}/` : "";
}

/** Normalize any LinkedIn post URL to its URN permalink; other URLs pass through normalizeUrl. */
export function normalizeLinkedInUrl(url) {
  if (!url) return "";
  const id = extractLinkedInId(url);
  return id ? linkedInPermalink(id) : normalizeUrl(url);
}

/** Match brand enum values mentioned in text (title/summary/url slug). */
export function matchBrands(text) {
  const haystack = String(text || "").toLowerCase().replace(/[-_]+/g, " ");
  const brands = [];
  for (const [brand, terms] of BRAND_TERMS) {
    if (terms.some((term) => haystack.includes(term.replace(/[-_]+/g, " ")))) {
      brands.push(brand);
    }
  }
  return brands;
}

function parseDate(value) {
  if (!value) return null;
  const parsed = new Date(value);
  return isNaN(parsed.getTime()) ? null : parsed;
}

export class LinkedInProvider extends BaseProvider {
  constructor() {
    super("linkedin");
  }

  // Env is read lazily: providers are constructed at registry import time,
  // which can happen before dotenv.config() runs in server.js.
  get serperApiKey() {
    return process.env.SERPER_API_KEY || "";
  }

  get gcseApiKey() {
    return process.env.GOOGLE_CSE_API_KEY || "";
  }

  get gcseCx() {
    return process.env.GOOGLE_CSE_CX || "";
  }

  get linkedInToken() {
    return process.env.LINKEDIN_ACCESS_TOKEN || "";
  }

  get linkedInOrgId() {
    return process.env.LINKEDIN_ORG_ID || "";
  }

  isConfigured() {
    return Boolean(
      this.serperApiKey ||
        (this.gcseApiKey && this.gcseCx) ||
        (this.linkedInToken && this.linkedInOrgId)
    );
  }

  activeSource() {
    if (this.serperApiKey) return "serper";
    if (this.gcseApiKey && this.gcseCx) return "gcse";
    if (this.linkedInToken && this.linkedInOrgId) return "linkedin-org";
    return null;
  }

  /**
   * Search LinkedIn posts for a query via Serper.dev.
   * @returns {Promise<Array>} Raw results {title, link, snippet, date, image}
   */
  async searchWithSerper(queryText, maxResults) {
    // Free Serper accounts reject num > 10 ("Query pattern not allowed for
    // free accounts", HTTP 400); clamp and retry once at 10 on any 400.
    const doFetch = (num) =>
      fetch("https://google.serper.dev/search", {
        method: "POST",
        headers: {
          "X-API-KEY": this.serperApiKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ q: queryText, num }),
        signal: AbortSignal.timeout(15000),
      });
    let res = await doFetch(Math.min(maxResults, 10));
    if (res.status === 400) {
      res = await doFetch(10);
    }
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      console.warn(`LinkedIn(Serper) search error ${res.status}: ${errText.slice(0, 160)}`);
      return [];
    }
    const data = await res.json();
    return (data.organic || []).map((item) => ({
      title: item.title || "",
      link: item.link || "",
      snippet: item.snippet || "",
      date: item.date || "",
      publisher: item.source || "",
      image: "",
    }));
  }

  /**
   * Search LinkedIn posts via Google Custom Search Engine.
   * @returns {Promise<Array>} Raw results {title, link, snippet, date, image}
   */
  async searchWithGcse(queryText, maxResults) {
    const params = new URLSearchParams({
      key: this.gcseApiKey,
      cx: this.gcseCx,
      q: queryText,
      num: String(Math.min(maxResults, 10)),
    });
    const res = await fetch(
      `https://www.googleapis.com/customsearch/v1?${params.toString()}`,
      { signal: AbortSignal.timeout(15000) }
    );
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      console.warn(`LinkedIn(GCSE) search error ${res.status}: ${errText.slice(0, 160)}`);
      return [];
    }
    const data = await res.json();
    return (data.items || []).map((item) => {
      const metatags = item.pagemap?.metatags?.[0] || {};
      const thumbnail =
        item.pagemap?.cse_thumbnail?.[0]?.src ||
        item.pagemap?.cse_image?.[0]?.src ||
        item.pagemap?.imageobject?.[0]?.contenturl ||
        metatags["og:image"] ||
        "";
      return {
        title: item.title || "",
        link: item.link || "",
        snippet: item.snippet || "",
        date: "",
        publisher: item.displayLink || "",
        image: thumbnail,
      };
    });
  }

  /**
   * Fetch the organization's own posts via the official LinkedIn API.
   * Only runs when LINKEDIN_ACCESS_TOKEN and LINKEDIN_ORG_ID are both set.
   * @returns {Promise<Array>} Raw results {title, link, snippet, date, image, publisher}
   */
  async searchWithLinkedInOrgApi(maxResults) {
    const params = new URLSearchParams({
      author: `urn:li:organization:${this.linkedInOrgId}`,
      count: String(maxResults),
    });
    const res = await fetch(
      `https://api.linkedin.com/rest/posts?${params.toString()}`,
      {
        headers: {
          Authorization: `Bearer ${this.linkedInToken}`,
          "Linkedin-Version": "20240101",
        },
        signal: AbortSignal.timeout(15000),
      }
    );
    if (!res.ok) {
      console.warn(`LinkedIn(Org API) error ${res.status}`);
      return [];
    }
    const data = await res.json();
    return (data.elements || []).map((post) => ({
      title: stripHtml(post.commentary || "").slice(0, 140),
      link: post.id || "",
      snippet: stripHtml(post.commentary || ""),
      date: post.createdAt ? new Date(post.createdAt).toISOString() : "",
      publisher: "",
      image: "",
    }));
  }

  /**
   * Remove the " | LinkedIn" / " | <Author>" suffix search engines append
   * to LinkedIn titles, and capture the author when present.
   */
  cleanTitle(rawTitle) {
    const title = stripHtml(rawTitle || "").trim();
    const suffix = title.match(/^(.*?)\s*\|\s*([^|]+)$/);
    if (!suffix) return { title, author: "" };
    const [, main, tail] = suffix;
    if (/linkedin/i.test(tail)) return { title: main.trim(), author: "" };
    return { title: main.trim(), author: tail.trim() };
  }

  /**
   * Normalize a raw search result into the MediaFeed item shape.
   * Returns null for results that are not posts (no activity id, e.g.
   * plain company pages) — unverifiable URLs are never fabricated.
   */
  normalize(raw) {
    const activityId = extractLinkedInId(raw.link);
    if (!activityId) return null;

    const { title, author } = this.cleanTitle(raw.title);
    const summary = stripHtml(raw.snippet || "").trim();
    if (!title) return null;

    // Search engines often title LinkedIn posts as "<Author>'s Post";
    // fall back to the snippet's first sentence for a displayable title.
    let displayTitle = title;
    if (/['’]s? Post$/.test(title) && summary) {
      const candidate = summary.split(/\.\s+/)[0].trim().slice(0, 110);
      if (/[a-zA-Z\u0900-\u097F]{5,}/.test(candidate)) displayTitle = candidate;
    }

    const publisher =
      raw.publisher && !/linkedin\.com/i.test(raw.publisher)
        ? raw.publisher
        : author || "LinkedIn";
    const permalink = linkedInPermalink(activityId);
    const brandText = `${displayTitle} ${summary} ${raw.link}`;

    return {
      key: `social:linkedin:${activityId}`,
      title: displayTitle,
      summary: summary || undefined,
      url: permalink,
      canonicalUrl: permalink,
      publisher,
      publishedAt: parseDate(raw.date),
      thumbnail: raw.image || "",
      kind: "social",
      platform: "linkedin",
      format: "post",
      section: "social",
      tab: "linkedin",
      mediaType: null,
      official: OFFICIAL_PUBLISHERS.includes(publisher.toLowerCase()),
      brandMatches: matchBrands(brandText),
      discoverySource: this.name,
      rawMetadata: {
        activityId,
        sourceUrl: raw.link,
        source: raw.source || this.activeSource() || "linkedin",
      },
    };
  }

  /**
   * Search LinkedIn posts for a query string (or a query config object).
   * @param {string|Object} query - Search text, or {query, brands} config
   * @param {Object} [options] - {maxResults}
   * @returns {Promise<Array>} Normalized MediaFeed-shaped items
   */
  async search(query, options = {}) {
    const queryText = typeof query === "string" ? query : query?.query || "";
    if (!queryText) return [];

    const source = this.activeSource();
    if (!source) {
      console.warn(
        "LinkedIn discovery skipped: no API configured. Set SERPER_API_KEY, " +
          "or GOOGLE_CSE_API_KEY + GOOGLE_CSE_CX, or LINKEDIN_ACCESS_TOKEN + LINKEDIN_ORG_ID in .env."
      );
      return [];
    }

    const maxResults = Math.min(options.maxResults || 20, 50);
    let rawResults = [];

    try {
      if (source === "linkedin-org") {
        rawResults = await this.searchWithLinkedInOrgApi(maxResults);
      } else {
        // Post permalinks appear under both /posts/ and /feed/update/ in
        // search indexes; query both shapes. Only results carrying an
        // activity id (i.e. actual posts) survive normalization.
        const siteQueries = [
          `${queryText} site:linkedin.com/posts`,
          `${queryText} site:linkedin.com/feed/update`,
        ];
        for (const siteQuery of siteQueries) {
          const results =
            source === "serper"
              ? await this.searchWithSerper(siteQuery, maxResults)
              : await this.searchWithGcse(siteQuery, maxResults);
          for (const raw of results) {
            rawResults.push({ ...raw, source });
          }
        }
      }
    } catch (err) {
      console.error(`LinkedIn search error (${source}):`, err.message);
      return [];
    }

    const seen = new Set();
    const items = [];
    for (const raw of rawResults) {
      const item = this.normalize(raw);
      if (!item || seen.has(item.key)) continue;
      seen.add(item.key);
      items.push(item);
    }
    return items;
  }

  /**
   * Provider entry point used by DiscoveryEngine: search + brand relevance
   * filter (mirrors YouTubeProvider.discover).
   */
  async discover(queryConfig, options = {}) {
    const items = await this.search(queryConfig, options);
    if (!items.length) return [];

    const brandTerms = queryConfig.brands || [
      "namo gange",
      "moksha sewa",
      "moksha voyage",
    ];
    const wanted = new Set(brandTerms.map((b) => b.toLowerCase()));

    return items.filter((item) => {
      item.discoveryQuery = queryConfig.query || "";
      if (item.brandMatches.length) {
        return item.brandMatches.some((b) => wanted.has(b));
      }
      const text = `${item.title} ${item.summary || ""}`.toLowerCase();
      return brandTerms.some((term) => text.includes(term.toLowerCase()));
    });
  }
}
