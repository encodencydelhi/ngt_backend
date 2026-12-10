import { BaseProvider, normalizeUrl, stripHtml } from "./baseProvider.js";

/**
 * GDELT DOC API v2 provider.
 * Docs: https://blog.gdeltproject.org/gdelt-doc-2-0-api-debuts/
 *
 * This provider searches for global news coverage relevant to Namo Gange Trust brands.
 * GDELT DOC returns article metadata including title, URL, publisher, date, etc.
 *
 * Note: GDELT DOC API requires an API key and has rate limits.
 * See https://kgsearch.google.com/docs for the Knowledge Graph API alternative,
 * but GDELT DOC uses a different endpoint structure.
 */
export class GDELTProvider extends BaseProvider {
  constructor() {
    super("gdelt");
    this.baseUrl = "https://api.gdeltproject.org/api/v2/doc";
    // The GDELT DOC API is free but requires understanding of its parameters.
    // We'll use the simple search endpoint.
  }

  /**
   * Build GDELT DOC API search parameters.
   * @param {Object} queryConfig - SearchQuery config with query string
   * @param {Object} [options] - Search options
   * @param {Date} [options.startDate] - Start date (ISO string or Date)
   * @param {Date} [options.endDate] - End date (ISO string or Date)
   * @param {number} [options.maxResults=50] - Maximum articles to return
   * @returns {Object} URLSearchParams for the API request
   */
  buildSearchParams(queryConfig, options = {}) {
    const params = new URLSearchParams();

    // The GDELT DOC simple search endpoint format:
    // https://api.gdeltproject.org/api/v2/doc/doc?query=SEARCH_QUERY&mode=ArtList&lang=EN&format=json
    // We'll use a simpler approach with the KG search or the doc API.

    // Basic query parameter
    if (queryConfig.query) {
      params.append("query", queryConfig.query);
    }

    // Language filter
    if (queryConfig.language && queryConfig.language !== "both") {
      params.append("lang", queryConfig.language === "en" ? "EN" : "HI");
    } else {
      params.append("lang", "EN"); // default to English
    }

    // Date range (GDELT uses date format YYYYMMDD or YYYYMMDD~YYYYMMDD for range)
    if (options.startDate) {
      const start = new Date(options.startDate);
      params.append("startdate", start.toISOString().slice(0, 8).replace(/-//g, ""));
    }
    if (options.endDate) {
      const end = new Date(options.endDate);
      params.append("enddate", end.toISOString().slice(0, 8).replace(/-//g, ""));
    }

    // Result limits
    params.append("maxrecords", String(options.maxResults || 50));
    params.append("format", "json");

    return params;
  }

  /**
   * Fetch articles from GDELT DOC API for a given search query.
   * @param {Object} queryConfig - SearchQuery config
   * @param {Object} [options] - Search options
   * @returns {Promise<Array>} Array of normalized media item objects
   */
  async fetchArticles(queryConfig, options = {}) {
    const params = this.buildSearchParams(queryConfig, options);
    const url = `${this.baseUrl}?${params.toString()}`;

    try {
      const res = await fetch(url, {
        headers: {
          "Accept": "application/json",
          "User-Agent": "NamoGange-MediaDiscovery/1.0"
        },
        timeout: 30000
      });

      if (!res.ok) {
        const errText = await res.text();
        console.warn(`GDELT API error ${res.status}: ${errText.slice(0, 200)}`);
        return [];
      }

      const data = await res.json();
      return this.parseGDELTResults(data);
    } catch (err) {
      console.error("GDELT fetch error:", err.message);
      return [];
    }
  }

  /**
   * Parse GDELT DOC API results into normalized media items.
   * @param {Object} data - Raw API response
   * @returns {Array} Normalized media items
   */
  parseGDELTResults(data) {
    const results = [];

    // GDELT DOC returns results in various structures depending on the endpoint.
    // For the doc API, results are typically in data.articles or data.results or data.body.
    let articles = [];

    // Handle different possible response structures
    if (data && data.articles && Array.isArray(data.articles)) {
      articles = data.articles;
    } else if (data && data.results && Array.isArray(data.results)) {
      articles = data.results;
    } else if (data && data.body && Array.isArray(data.body)) {
      articles = data.body;
    } else if (data && Array.isArray(data)) {
      articles = data;
    }

    for (const article of articles) {
      try {
        // Normalize fields from GDELT DOC
        const title = article.headlines ? article.headlines.main : (article.title || article.headline || "");
        const url = article.urls ? article.urls.main : (article.url || article.link || "");
        const publisher = article.sourceContext ? article.sourceContext.identifier : (article.publisher || article.source || "");
        const publishedAtStr = article.dates ? article.dates[0] : (article.publishDate || article.publishedAt || article.date || "");
        const description = stripHtml(article.descriptions ? article.descriptions.main : (article.summary || article.description || ""));
        const thumbnail = article.images ? article.images[0] : null;

        // Parse date - GDELT uses various formats
        let publishedAt = null;
        if (publishedAtStr) {
          const parsed = new Date(publishedAtStr);
          if (!isNaN(parsed.getTime())) {
            publishedAt = parsed;
          }
        }

        if (!title || !url) continue;

        results.push({
          title,
          summary: description || undefined,
          url,
          canonicalUrl: normalizeUrl(url),
          publisher: publisher || "GDELT",
          publishedAt,
          mediaType: "article",
          kind: "news",
          platform: "news",
          format: "article",
          durationSec: null,
          discoverySource: this.name,
          discoveryQuery: queryConfig.query || "",
          rawMetadata: article,
        });
      } catch (e) {
        console.warn("Error parsing GDELT article:", e.message);
        continue;
      }
    }

    return results;
  }

  /**
   * Discover media items relevant to the given search query.
   * @param {Object} queryConfig - SearchQuery config {query, language, brands}
   * @param {Object} [options] - Options: startDate, endDate, maxResults
   * @returns {Promise<Array>} Normalized media items ready for MediaFeed upsert
   */
  async discover(queryConfig, options = {}) {
    const articles = await this.fetchArticles(queryConfig, options);

    // Filter to relevant brands and ensure only real verified URLs would pass
    const brandTerms = queryConfig.brands || ["namo gange", "moksha sewa", "moksha voyage"];

    const relevant = articles.filter((item) => {
      const titleLower = (item.title || "").toLowerCase();
      const urlLower = (item.url || "").toLowerCase();

      // Check if any brand term appears in title or URL
      const matchesBrand = brandTerms.some((brand) =>
        titleLower.includes(brand.toLowerCase()) || urlLower.includes(brand.toLowerCase())
      );

      if (!matchesBrand) return false;

      // Basic URL validation - skip clearly invalid URLs
      if (!urlLower.startsWith("http://") && !urlLower.startsWith("https://")) return false;

      return true;
    });

    return relevant;
  }
}