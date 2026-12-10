/**
 * Base provider interface for media discovery providers.
 * Each provider must implement discover() returning normalized media items.
 */
export class BaseProvider {
  /**
   * @param {string} name - Provider identifier (e.g., 'gdelt', 'youtube', 'rss')
   */
  constructor(name) {
    this.name = name;
  }

  /**
   * Discover media items for a given query.
   * @param {Object} queryConfig - Search query configuration from SearchQuery model
   * @param {Object} options - Additional options (dateRange, maxResults, etc.)
   * @param {Date} [options.startDate] - Start date filter
   * @param {Date} [options.endDate] - End date filter
   * @param {number} [options.maxResults] - Maximum results to fetch
   * @returns {Promise<Array>} Array of normalized media items
   */
  async discover(queryConfig, options = {}) {
    throw new Error(`Provider ${this.name} must implement discover()`);
  }

  /**
   * Normalize a provider-specific record into the common schema.
   * @param {Object} raw - Raw provider record
   * @returns {Object} Normalized media object
   */
  normalize(raw) {
    throw new Error(`Provider ${this.name} must implement normalize()`);
  }
}

/**
 * Helper: Normalize URL by removing tracking params and sorting query params.
 */
export function normalizeUrl(url) {
  if (!url) return "";
  try {
    const u = new URL(url);
    // Remove common tracking params
    const trackingParams = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "fbclid", "gclid"];
    trackingParams.forEach((p) => u.searchParams.delete(p));
    // Sort remaining params for consistent comparison
    const sortedParams = Array.from(u.searchParams.entries()).sort((a, b) =>
      a[0].localeCompare(b[0])
    );
    u.search = "";
    sortedParams.forEach(([k, v]) => u.searchParams.append(k, v));
    return u.toString();
  } catch {
    return url.trim().toLowerCase();
  }
}

/**
 * Helper: Clean HTML tags and decode entities from text.
 */
export function stripHtml(text) {
  if (!text) return "";
  return text
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}