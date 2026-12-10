import { BaseProvider, normalizeUrl, stripHtml } from "./baseProvider.js";

/**
 * RSS/Atom feed provider for discovering articles from publisher RSS feeds.
 * Supports both RSS 2.0 and Atom formats with basic XML parsing.
 */
export class RSSProvider extends BaseProvider {
  constructor() {
    super("rss");
    // Configurable list of RSS feeds - each with publisher name and feed URL
    // Only verified URLs should be added here. Currently empty - admins add via DB.
    this.feeds = [];
  }

  /**
   * Parse a simple XML feed manually (avoiding external parser dependency).
   * This handles RSS 2.0 <item> and Atom <entry> elements.
   * @param {string} xml - Raw XML content
   * @returns {Array} Array of parsed items {title, link, pubDate, description, author, image}
   */
  parseFeed(xml) {
    const items = [];

    // RSS 2.0 item parsing
    const rssItemRegex = /<item[^>]*>([\s\S]*?)<\/item>/gi;
    let match;
    while ((match = rssItemRegex.exec(xml)) !== null) {
      const itemContent = match[1];
      items.push({
        title: this.extractTag(itemContent, "title"),
        link: this.extractTag(itemContent, "link"),
        pubDate: this.extractTag(itemContent, "pubDate") || this.extractTag(itemContent, "dc:date"),
        description: this.extractTag(itemContent, "description"),
        guid: this.extractTag(itemContent, "guid"),
        author: this.extractTag(itemContent, "dc:creator") || this.extractTag(itemContent, "author"),
        image: this.extractMediaContent(itemContent),
      });
    }

    // Atom entry parsing (if no RSS items found)
    if (items.length === 0) {
      const atomEntryRegex = /<entry[^>]*>([\s\S]*?)<\/entry>/gi;
      while ((match = atomEntryRegex.exec(xml)) !== null) {
        const entryContent = match[1];
        // Atom links: <link href="..." rel="alternate" />
        const linkMatch = entryContent.match(/<link[^>]*href="([^"]+)"[^>]*rel="alternate"[^>]*\/?>/i) ||
                           entryContent.match(/<link[^>]*href="([^"]+)"[^>]*\/?>/i);
        const link = linkMatch ? linkMatch[1] : "";
        items.push({
          title: this.extractTag(entryContent, "title"),
          link,
          pubDate: this.extractTag(entryContent, "published") || this.extractTag(entryContent, "updated"),
          description: this.extractTag(entryContent, "summary") || this.extractTag(entryContent, "content"),
          guid: this.extractTag(entryContent, "id"),
          author: this.extractTag(entryContent, "name"),
          image: this.extractMediaContent(entryContent),
        });
      }
    }

    return items.filter((i) => i.title && i.link);
  }

  /**
   * Extract a single XML tag's text content.
   */
  extractTag(content, tagName) {
    const regex = new RegExp(`<${tagName}[^>]*>([\\s\\S]*?)</${tagName}>`, "i");
    const match = content.match(regex);
    if (!match) return "";
    return match[1]
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
      .trim();
  }

  /**
   * Extract media:image or enclosure image URL.
   */
  extractMediaContent(content) {
    // media:content url="..."
    const mediaContent = content.match(/<media:content[^>]*url="([^"]+)"/i);
    if (mediaContent) return mediaContent[1];

    // media:thumbnail url="..."
    const mediaThumb = content.match(/<media:thumbnail[^>]*url="([^"]+)"/i);
    if (mediaThumb) return mediaThumb[1];

    // enclosure image
    const enclosure = content.match(/<enclosure[^>]*type="image[^"]*"[^>]*url="([^"]+)"/i) ||
                      content.match(/<enclosure[^>]*url="([^"]+)"[^>]*type="image[^"]*"/i);
    if (enclosure) return enclosure[1];

    // itunes:image href="..."
    const itunesImg = content.match(/<itunes:image[^>]*href="([^"]+)"/i);
    if (itunesImg) return itunesImg[1];

    return null;
  }

  /**
   * Fetch and parse an RSS feed from a URL.
   * @param {string} feedUrl - RSS feed URL
   * @param {string} publisher - Publisher name (e.g., "Times of India")
   * @returns {Promise<Array>} Normalized media items
   */
  async fetchFeed(feedUrl, publisher) {
    try {
      const res = await fetch(feedUrl, {
        headers: {
          "Accept": "application/rss+xml, application/atom+xml, application/xml, text/xml",
          "User-Agent": "NamoGange-MediaDiscovery/1.0"
        },
        timeout: 15000
      });

      if (!res.ok) {
        console.warn(`RSS feed error ${res.status} for ${feedUrl}`);
        return [];
      }

      const xml = await res.text();
      const items = this.parseFeed(xml);

      return items
        .map((item) => {
          let publishedAt = null;
          if (item.pubDate) {
            const parsed = new Date(item.pubDate);
            if (!isNaN(parsed.getTime())) publishedAt = parsed;
          }

          const description = stripHtml(item.description || "");
          const shortSummary = description.length > 500
            ? description.slice(0, 500) + "..."
            : description;

          return {
            title: item.title,
            summary: shortSummary || undefined,
            url: item.link,
            canonicalUrl: normalizeUrl(item.link),
            publisher: publisher || item.author || "RSS Feed",
            publishedAt,
            thumbnail: item.image || null,
            mediaType: null,
            kind: "news",
            platform: "news",
            format: "article",
            durationSec: null,
            discoverySource: this.name,
            discoveryQuery: "", // RSS doesn't have a query - filtered by feed
            rawMetadata: { guid: item.guid, author: item.author },
          };
        })
        .filter((i) => i.title && i.url);
    } catch (err) {
      console.error(`RSS fetch error for ${feedUrl}:`, err.message);
      return [];
    }
  }

  /**
   * Discover articles from RSS feeds.
   * For RSS, the "query" concept is the feed itself. This provider fetches
   * recent items from all configured feeds and filters for brand relevance.
   * @param {Object} queryConfig - SearchQuery config
   * @param {Object} [options] - Options
   * @param {Array} [options.feeds] - Array of {url, publisher} to fetch (overrides this.feeds)
   * @returns {Promise<Array>} Normalized media items relevant to brands
   */
  async discover(queryConfig, options = {}) {
    const feeds = options.feeds || this.feeds;

    if (!feeds.length) {
      console.warn("RSS provider: no feeds configured");
      return [];
    }

    const brandTerms = queryConfig.brands || ["namo gange", "moksha sewa", "moksha voyage"];

    const allItems = [];

    for (const feed of feeds) {
      const items = await this.fetchFeed(feed.url, feed.publisher);

      // Filter for brand relevance
      const relevant = items.filter((item) => {
        const titleLower = (item.title || "").toLowerCase();
        const summaryLower = (item.summary || "").toLowerCase();
        return brandTerms.some((brand) =>
          titleLower.includes(brand.toLowerCase()) ||
          summaryLower.includes(brand.toLowerCase())
        );
      });

      // Set the discovery query for tracking
      relevant.forEach((i) => {
        i.discoveryQuery = queryConfig.query || `RSS:${feed.publisher}`;
      });

      allItems.push(...relevant);
    }

    return allItems;
  }
}