import mongoose from "mongoose";
import { getProvider, getAllProviders } from "../providers/index.js";
import MediaFeed from "../models/mediaFeed/mediaFeedModel.js";
import SearchQuery from "../models/searchQuery.js";
import { normalizeUrl } from "../providers/baseProvider.js";
import { extractLinkedInId } from "../providers/linkedin.js";

// Brand term sets for rules-based relevance classification
const BRAND_TERMS = {
  namo_gange: ["namo gange", "nmg", "namogange"],
  moksha_sewa: ["moksha sewa", "moksha seva", "msewa"],
  moksha_voyage: ["moksha voyage", "moksha yatra", "mvy"],
  health_wellness: ["health & wellness", "wellness", "health"],
  yogshala: ["yogshala", "yog shala", "yogavihar"],
};

/**
 * Normalize text for comparison: lowercase, strip accents, remove extra spaces.
 */
function normalizeText(text) {
  if (!text) return "";
  return text
    .toLowerCase()
    .replace(/[^\w\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Check if a title/summary contains any brand term.
 */
function hasBrandMatch(text) {
  const normalized = normalizeText(text);
  return Object.values(BRAND_TERMS).some((terms) =>
    terms.some((term) => normalized.includes(term))
  );
}

/**
 * Compute simple title similarity: word overlap ratio.
 * Returns 0-1 range.
 */
function titleSimilarity(titleA, titleB) {
  if (!titleA || !titleB) return 0;
  const wordsA = new Set(normalizeText(titleA).split(" "));
  const wordsB = new Set(normalizeText(titleB).split(" "));
  if (wordsA.size === 0 || wordsB.size === 0) return 0;
  const intersection = [...wordsA].filter((w) => wordsB.has(w));
  return intersection.length / Math.max(wordsA.size, wordsB.size);
}

/**
 * Duplicate detection logic.
 * Returns the existing MediaFeed document this item duplicates,
 * or null if it is distinct. Callers must not overwrite manual records.
 */
async function detectDuplicate(item, existingItems = []) {
  if (!item.url && !item.canonicalUrl) return null;

  const canonical = item.canonicalUrl || normalizeUrl(item.url);
  const itemLinkedInId = extractLinkedInId(item.canonicalUrl || item.url || "");

  for (const existing of existingItems) {
    // 1. Same discovery key (providers use the manual seed key scheme)
    if (item.key && existing.key === item.key) {
      return existing;
    }

    // 2. Exact canonical URL match
    if (existing.canonicalUrl && existing.canonicalUrl === canonical) {
      return existing;
    }

    // 3. LinkedIn activity id match across URL shapes
    // (/posts/<slug>-activity-<id>-<suffix> vs urn:li:activity:<id> vs key)
    if (item.platform === "linkedin" && existing.platform === "linkedin") {
      const existingLinkedInId =
        extractLinkedInId(existing.canonicalUrl || existing.url || "") ||
        extractLinkedInId(existing.key || "");
      if (itemLinkedInId && existingLinkedInId === itemLinkedInId) {
        return existing;
      }
    }

    // 4. Same publisher + same published date (±24h) + high title similarity
    if (
      existing.publisher &&
      existing.publisher.toLowerCase().includes(item.publisher?.toLowerCase() || "") &&
      existing.publishedAt &&
      item.publishedAt &&
      Math.abs(existing.publishedAt - item.publishedAt) < 86400000 && // 24h
      titleSimilarity(existing.title, item.title) > 0.6
    ) {
      return existing;
    }

    // 5. YouTube video ID match (same video, different description/publisher)
    if (
      item.platform === "youtube" &&
      existing.platform === "youtube" &&
      existing.url.includes(`watch?v=${item.url.split("v=")[1] || ""}`) ||
      (item.url.includes("watch?v=") && existing.url.includes(`watch?v=${item.url.split("v=")[1] || ""}`))
    ) {
      return existing;
    }
  }

  return null;
}

/**
 * Rules-based relevance classification.
 * @param {Object} item - Normalized media item
 * @returns {Object} { relevanceStatus, relevanceConfidence, relevanceReason }
 */
function classifyRelevance(item) {
  const titleLower = normalizeText(item.title || "");
  const summaryLower = item.summary ? normalizeText(item.summary) : "";
  const urlLower = normalizeText(item.url || "");

  let status = "irrelevant";
  let confidence = 0;
  let reason = "";

  // 1. Brand match check - strongest signal
  if (hasBrandMatch(titleLower) || hasBrandMatch(summaryLower)) {
    status = "relevant";
    confidence = 85;
    reason = "Brand name (Namo Gange/Moksha) detected in title or summary";

    // Check tone indicators
    if (summaryLower.includes("positive") || summaryLower.includes("good") || summaryLower.includes("welcomed")) {
      confidence += 10;
    }
    if (summaryLower.includes("controversy") || summaryLower.includes("criticism") || summaryLower.includes("criticized")) {
      confidence -= 5;
    }
  }
  // 2. Ganga/Kumbh/Maha related but no explicit brand
  else if (
    titleLower.includes("ganga") ||
    titleLower.includes("kumbh") ||
    titleLower.includes("maha") ||
    summaryLower.includes("ganga") ||
    summaryLower.includes("kumbh")
  ) {
    status = "possibly_relevant";
    confidence = 45;
    reason = "Ganga/Kumbh/Maha topic mentioned but brand not explicitly identified";
  }
  // 3. Finance/legal related (funeral packages, etc.) - contextually relevant
  else if (
    titleLower.includes("funeral") ||
    titleLower.includes("cremation") ||
    titleLower.includes("last rites") ||
    titleLower.includes("pre-booking") ||
    summaryLower.includes("advance funeral")
  ) {
    status = "possibly_relevant";
    confidence = 55;
    reason = "Funeral/pre-booking topic contextually relevant to Moksha brands";
  }
  // 4. Purely informational/media with no clear relevance
  else {
    status = "irrelevant";
    confidence = 20;
    reason = "No explicit brand match or contextual relevance detected";
  }

  return { relevanceStatus: status, relevanceConfidence: confidence, relevanceReason: reason };
}

/**
 * Automated Media Discovery Engine Service.
 * Orchestrates providers, duplicate detection, and relevance classification.
 */
export default class DiscoveryEngine {
  /**
   * Run discovery for a specific search query.
   * @param {Object} queryConfig - SearchQuery document
   * @param {Object} [options] - Options: runAll, maxResultsPerProvider
   * @returns {Promise<Object>} { discoveredCount, savedCount, skippedCount, errors }
   */
  static async runQuery(queryConfig, options = {}) {
    const { runAll = false, maxResultsPerProvider = 50 } = options;

    let providersToRun = [];
    if (runAll) {
      providersToRun = getAllProviders();
    } else {
      // Default: run providers relevant to the query language and brands
      const lang = queryConfig.language || "en";
      providersToRun = [
        getProvider("gdelt") || { discover: () => [] },
      ];
      if (lang !== "hi") {
        providersToRun.push(getProvider("youtube") || { discover: () => [] });
      }
      // RSS always runs if feeds configured
      providersToRun.push(getProvider("rss") || { discover: () => [] });
      // LinkedIn runs for brand-targeted queries (provider returns [] with a
      // warning when no search API key is configured).
      const targetText = [
        queryConfig.query || "",
        ...((queryConfig.brands || []).join(" ")),
      ].join(" ").toLowerCase();
      if (
        targetText.includes("namo gange") ||
        targetText.includes("moksha sewa") ||
        targetText.includes("moksha voyage") ||
        (queryConfig.sources || []).includes("linkedin")
      ) {
        providersToRun.push(getProvider("linkedin") || { discover: () => [] });
      }
    }

    const brandTerms = queryConfig.brands || [
      "namo gange",
      "moksha sewa",
      "moksha voyage",
      "health & wellness",
      "yogshala",
    ];

    let allNewItems = [];

    // Run each provider and collect results
    for (const provider of providersToRun) {
      try {
        const discovered = await provider.discover(
          { query: queryConfig.query, language: queryConfig.language, brands: brandTerms },
          { maxResults: maxResultsPerProvider }
        );
        // Normalize discoveryQuery for each item
        for (const item of discovered) {
          item.discoveryQuery = queryConfig.query || item.discoveryQuery || `provider:${provider.name}`;
          allNewItems.push(item);
        }
      } catch (err) {
        console.error(`Provider ${provider.name} error:`, err.message);
        // Continue with other providers
      }
    }

    if (!allNewItems.length) {
      return { discoveredCount: 0, savedCount: 0, skippedCount: 0, errors: [] };
    }

    // Fetch existing MediaFeed items for duplicate detection
    // Filter by brandMatches roughly - we'll check all approved + pending items
    const existingItems = await MediaFeed.find({
      $or: [
        { brandMatches: { $in: brandTerms } },
        { title: { $regex: new RegExp(queryConfig.query || "", "i") } },
      ],
      status: "published",
    }).lean();

    // For each new item, detect duplicates and classify relevance
    const savedResults = {
      discoveredCount: allNewItems.length,
      savedCount: 0,
      skippedCount: 0,
      errors: [],
    };

    for (const item of allNewItems) {
      // Duplicate detection
      const existingDup = await detectDuplicate(item, existingItems);

      if (existingDup) {
        // Never overwrite manually curated records (e.g. seeded LinkedIn
        // posts); only refresh fields on auto-discovered duplicates.
        if (existingDup.origin !== "manual") {
          await MediaFeed.findByIdAndUpdate(existingDup._id, {
            $set: {
              discoverySource: item.discoverySource,
              discoveredAt: new Date(),
              // Keep a curated existing title if the fresh one is a generic
              // search artifact ("<Author>'s Post").
              title:
                /['’]s? Post$/.test(item.title || "") &&
                !/['’]s? Post$/.test(existingDup.title || "")
                  ? existingDup.title
                  : item.title,
              summary: item.summary,
              url: item.url,
              canonicalUrl: item.canonicalUrl,
              brandMatches: item.brandMatches || existingDup.brandMatches,
              thumbnail: item.thumbnail || existingDup.thumbnail,
            },
          });
        }
        savedResults.skippedCount++;
        continue;
      }

      // Classify relevance
      const classification = classifyRelevance(item);

      // Create MediaFeed payload
      const payload = {
        key: item.key || `discovery:${provider.name}:${Date.now()}:${Math.random().toString(36).slice(2)}`,
        kind: item.kind || "news",
        platform: item.platform || "news",
        format: item.format || "article",
        section: item.section || "",
        tab: item.tab || "",
        featured: false,
        official: false,
        pinned: false,
        rank: 0,
        status:
          item.platform === "linkedin" &&
          classification.relevanceStatus === "relevant"
            ? "published"
            : "review", // LinkedIn search-verified relevant posts auto-publish; others await admin review
        origin: "auto",
        brandMatches: item.brandMatches || (hasBrandMatch(normalizeText(item.title + " " + (item.summary || ""))) ? [item.brand || "namo gange"] : []),
        aiVerdict: {
          relevant: classification.relevanceStatus === "relevant",
          tone: "positive", // default - admin can change
          note: classification.relevanceReason,
          at: new Date(),
        },
        mediaUrl: item.mediaUrl || item.url || item.canonicalUrl,
        mediaType: item.mediaType || null,
        durationSec: item.durationSec || null,
        language: item.language || "en",
        thumbnail: item.thumbnail || "",
        publishedAt: item.publishedAt || null,
        title: item.title || "Untitled Discovery",
        summary: item.summary || "",
        url: item.url || item.canonicalUrl || "",
        canonicalUrl: item.canonicalUrl || normalizeUrl(item.url || ""),
        discoverySource: item.discoverySource || provider.name,
        discoveryQuery: item.discoveryQuery || (queryConfig.query || ""),
        discoveredAt: new Date(),
        verificationStatus:
          item.platform === "linkedin" &&
          classification.relevanceStatus === "relevant"
            ? "verified"
            : "pending",
        relevanceStatus: classification.relevanceStatus,
        relevanceConfidence: classification.relevanceConfidence,
        relevanceReason: classification.relevanceReason,
        canonicalUrl: item.canonicalUrl || normalizeUrl(item.url || ""),
        duplicateGroupId: "",
      };

      // Upsert into MediaFeed
      try {
        const created = await MediaFeed.findOneAndUpdate(
          { key: payload.key },
          { $set: payload },
          { upsert: true, new: true }
        );
        savedResults.savedCount++;
      } catch (err) {
        console.error("Error saving media item:", err.message);
        savedResults.errors.push({
          key: payload.key,
          error: err.message,
        });
      }
    }

    // Update SearchQuery lastRun
    try {
      await SearchQuery.findByIdAndUpdate(queryConfig._id, {
        lastRun: new Date(),
        nextRun: new Date(Date.now() + 86400000), // tomorrow if daily
      });
    } catch (err) {
      // ignore - search query update is best-effort
    }

    return savedResults;
  }

  /**
   * Run historical discovery - process all active SearchQueries.
   * Designed for one-shot execution (e.g., admin trigger or cron job).
   * @param {Object} [options] - Options: maxResultsPerProvider
   * @returns {Promise<Object>} Summary of all discovery runs
   */
  static async runHistorical(options = {}) {
    const { maxResultsPerProvider = 50 } = options;

    // Fetch all active search queries
    const queries = await SearchQuery.find({ enabled: true }).lean();

    if (!queries.length) {
      return { totalQueries: 0, totalDiscovered: 0, totalSaved: 0, perQuery: [] };
    }

    const perQuery = [];
    let totalDiscovered = 0;
    let totalSaved = 0;

    for (const queryConfig of queries) {
      const result = await this.runQuery(queryConfig, {
        maxResultsPerProvider,
      });
      perQuery.push({
        query: queryConfig.query,
        discovered: result.discoveredCount,
        saved: result.savedCount,
        skipped: result.skippedCount,
        errors: result.errors.length,
      });
      totalDiscovered += result.discoveredCount;
      totalSaved += result.savedCount;
    }

    return {
      totalQueries: queries.length,
      totalDiscovered,
      totalSaved,
      perQuery,
    };
  }

  /**
   * Run a single discovery pass for testing/development.
   * @param {string} queryText - Manual search query string
   * @param {string} [providerName] - Specific provider: 'gdelt' | 'youtube' | 'rss' | 'linkedin'
   * @returns {Promise<Object>} Discovery results
   */
  static async runManual(queryText, providerName = "gdelt") {
    const provider = getProvider(providerName);
    if (!provider) {
      return { error: `Provider ${providerName} not available` };
    }

    const queryConfig = {
      query: queryText,
      language: "en",
      brands: ["namo gange", "moksha sewa", "moksha voyage"],
    };

    const discovered = await provider.discover(queryConfig, { maxResults: 20 });

    // Simple on-the-fly relevance classification
    const results = discovered.map((item) => {
      const classification = classifyRelevance(item);
      return { ...item, ...classification };
    });

    return { query: queryText, provider: providerName, discovered: results, total: results.length };
  }
}