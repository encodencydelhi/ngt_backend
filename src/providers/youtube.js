import { BaseProvider, normalizeUrl, stripHtml } from "./baseProvider.js";

/**
 * YouTube Data API v3 provider for discovering relevant videos.
 * Docs: https://developers.google.com/youtube/v3
 *
 * This provider searches for videos mentioning Namo Gange Trust brands
 * and retrieves video metadata (ID, title, description, channel, thumbnails,
 * published date, duration, etc.).
 */
export class YouTubeProvider extends BaseProvider {
  constructor() {
    super("youtube");
    this.baseUrl = "https://www.googleapis.com/youtube/v3";
    this.apiKey = process.env.YOUTUBE_API_KEY || "";
  }

  /**
   * Check if YouTube API is configured.
   */
  isConfigured() {
    return !!this.apiKey;
  }

  /**
   * Build YouTube search API parameters.
   * @param {Object} queryConfig - SearchQuery config
   * @param {Object} [options] - Search options
   * @param {string} [options.pageToken] - Pagination token
   * @param {number} [options.maxResults=50] - Max results per page (1-50)
   * @param {string} [options.order="relevance"] - Sort order: date, rating, relevance, title, videoCount, viewCount
   * @param {Date} [options.publishedAfter] - Filter by published date (ISO 8601)
   * @param {Date} [options.publishedBefore] - Filter by published date (ISO 8601)
   * @returns {URLSearchParams}
   */
  buildSearchParams(queryConfig, options = {}) {
    const params = new URLSearchParams();

    params.append("key", this.apiKey);
    params.append("part", "snippet");
    params.append("type", "video");
    params.append("maxResults", String(Math.min(options.maxResults || 50, 50)));
    params.append("order", options.order || "relevance");
    params.append("safeSearch", "none");

    // Build query string from queryConfig
    let q = queryConfig.query || "";
    if (queryConfig.brands && queryConfig.brands.length > 0) {
      // Add brand terms as OR conditions
      const brandTerms = queryConfig.brands.join(" OR ");
      q = q ? `${q} OR (${brandTerms})` : `(${brandTerms})`;
    }
    params.append("q", q);

    // Language
    if (queryConfig.language === "hi") {
      params.append("relevanceLanguage", "hi");
    } else if (queryConfig.language === "en") {
      params.append("relevanceLanguage", "en");
    }

    // Date filters
    if (options.publishedAfter) {
      params.append("publishedAfter", new Date(options.publishedAfter).toISOString());
    }
    if (options.publishedBefore) {
      params.append("publishedBefore", new Date(options.publishedBefore).toISOString());
    }

    // Pagination
    if (options.pageToken) {
      params.append("pageToken", options.pageToken);
    }

    return params;
  }

  /**
   * Fetch video details (duration, statistics) for a list of video IDs.
   * @param {string[]} videoIds - Array of YouTube video IDs
   * @returns {Promise<Object>} Map of videoId -> {durationSec, viewCount, likeCount, etc.}
   */
  async fetchVideoDetails(videoIds) {
    if (!videoIds.length) return {};

    const params = new URLSearchParams();
    params.append("key", this.apiKey);
    params.append("part", "contentDetails,statistics");
    params.append("id", videoIds.join(","));

    try {
      const res = await fetch(`${this.baseUrl}/videos?${params.toString()}`, {
        headers: { "Accept": "application/json" },
        timeout: 15000
      });

      if (!res.ok) {
        console.warn(`YouTube videos API error ${res.status}`);
        return {};
      }

      const data = await res.json();
      const details = {};

      for (const item of data.items || []) {
        const id = item.id;
        const durationSec = this.parseDuration(item.contentDetails?.duration);
        details[id] = {
          durationSec,
          viewCount: parseInt(item.statistics?.viewCount || "0", 10),
          likeCount: parseInt(item.statistics?.likeCount || "0", 10),
          commentCount: parseInt(item.statistics?.commentCount || "0", 10),
        };
      }

      return details;
    } catch (err) {
      console.error("YouTube video details error:", err.message);
      return {};
    }
  }

  /**
   * Parse ISO 8601 duration (e.g., "PT1H30M45S") to seconds.
   */
  parseDuration(isoDuration) {
    if (!isoDuration) return null;
    const match = isoDuration.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
    if (!match) return null;
    const hours = parseInt(match[1] || "0", 10);
    const minutes = parseInt(match[2] || "0", 10);
    const seconds = parseInt(match[3] || "0", 10);
    return hours * 3600 + minutes * 60 + seconds;
  }

  /**
   * Search YouTube for videos matching the query.
   * @param {Object} queryConfig - SearchQuery config
   * @param {Object} [options] - Search options
   * @returns {Promise<Array>} Array of raw video items from YouTube
   */
  async searchVideos(queryConfig, options = {}) {
    if (!this.isConfigured()) {
      console.warn("YouTube API key not configured - skipping YouTube search");
      return [];
    }

    const params = this.buildSearchParams(queryConfig, options);
    const url = `${this.baseUrl}/search?${params.toString()}`;

    try {
      const res = await fetch(url, {
        headers: { "Accept": "application/json" },
        timeout: 15000
      });

      if (!res.ok) {
        const errText = await res.text();
        console.warn(`YouTube search error ${res.status}: ${errText.slice(0, 200)}`);
        return [];
      }

      const data = await res.json();
      return data.items || [];
    } catch (err) {
      console.error("YouTube search error:", err.message);
      return [];
    }
  }

  /**
   * Discover relevant YouTube videos.
   * @param {Object} queryConfig - SearchQuery config
   * @param {Object} [options] - Search options (maxResults, publishedAfter, etc.)
   * @returns {Promise<Array>} Normalized media items
   */
  async discover(queryConfig, options = {}) {
    const maxResults = options.maxResults || 50;

    // First search for videos
    const videos = await this.searchVideos(queryConfig, { maxResults });

    if (!videos.length) return [];

    // Extract video IDs and fetch detailed metadata
    const videoIds = videos
      .filter((v) => v.id?.videoId)
      .map((v) => v.id.videoId);

    const details = await this.fetchVideoDetails(videoIds);

    const results = [];

    for (const video of videos) {
      try {
        const videoId = video.id?.videoId;
        if (!videoId) continue;

        const snippet = video.snippet || {};
        const title = snippet.title || "";
        const description = stripHtml(snippet.description || "");
        const channelTitle = snippet.channelTitle || "";
        const publishedAtStr = snippet.publishedAt || "";
        const thumbnails = snippet.thumbnails || {};

        // Use best available thumbnail
        const thumbnail = thumbnails.high?.url ||
                         thumbnails.medium?.url ||
                         thumbnails.default?.url ||
                         thumbnails.standard?.url ||
                         thumbnails.maxres?.url ||
                         `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`;

        const url = `https://www.youtube.com/watch?v=${videoId}`;
        const canonicalUrl = normalizeUrl(url);
        const detail = details[videoId] || {};

        let publishedAt = null;
        if (publishedAtStr) {
          const parsed = new Date(publishedAtStr);
          if (!isNaN(parsed.getTime())) publishedAt = parsed;
        }

        if (!title) continue;

        // Determine format based on duration
        let format = "video";
        if (detail.durationSec !== null && detail.durationSec <= 60) {
          format = "short";
        }

        results.push({
          title,
          summary: description || undefined,
          url,
          canonicalUrl,
          publisher: channelTitle,
          publishedAt,
          thumbnail,
          mediaType: "video",
          kind: "social",
          platform: "youtube",
          format,
          durationSec: detail.durationSec,
          discoverySource: this.name,
          discoveryQuery: queryConfig.query || "",
          rawMetadata: {
            videoId,
            channelId: snippet.channelId,
            channelTitle,
            tags: snippet.tags,
            categoryId: snippet.categoryId,
            ...detail,
          },
        });
      } catch (e) {
        console.warn("Error parsing YouTube video:", e.message);
        continue;
      }
    }

    // Filter for brand relevance
    const brandTerms = queryConfig.brands || ["namo gange", "moksha sewa", "moksha voyage"];

    const relevant = results.filter((item) => {
      const titleLower = (item.title || "").toLowerCase();
      const summaryLower = (item.summary || "").toLowerCase();

      return brandTerms.some((brand) =>
        titleLower.includes(brand.toLowerCase()) ||
        summaryLower.includes(brand.toLowerCase())
      );
    });

    return relevant;
  }
}