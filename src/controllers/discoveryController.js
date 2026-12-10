import DiscoveryEngine from "../services/discoveryEngine.js";
import SearchQuery from "../models/searchQuery.js";
import MediaFeed from "../models/mediaFeed/mediaFeedModel.js";

/**
 * POST /api/v1/discovery/run
 * Trigger manual discovery run for all active queries
 * Body: { maxResultsPerProvider?: number }
 */
export const runDiscovery = async (req, res) => {
  try {
    const { maxResultsPerProvider = 50 } = req.body || {};

    const result = await DiscoveryEngine.runHistorical({ maxResultsPerProvider });

    res.status(200).json({
      success: true,
      message: "Discovery completed",
      data: result,
    });
  } catch (err) {
    console.error("Discovery run error:", err);
    res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * POST /api/v1/discovery/run-single
 * Trigger discovery for a single query (by ID or ad-hoc query text)
 * Body: { queryId?: string, queryText?: string, provider?: string, maxResults?: number }
 */
export const runSingleDiscovery = async (req, res) => {
  try {
    const { queryId, queryText, provider = "gdelt", maxResults = 20 } = req.body || {};

    let queryConfig;

    if (queryId) {
      const q = await SearchQuery.findById(queryId);
      if (!q) {
        return res.status(404).json({ success: false, message: "Search query not found" });
      }
      queryConfig = q;
    } else if (queryText) {
      queryConfig = {
        query: queryText,
        language: "en",
        brands: ["namo gange", "moksha sewa", "moksha voyage"],
      };
    } else {
      return res.status(400).json({ success: false, message: "Either queryId or queryText is required" });
    }

    const result = await DiscoveryEngine.runQuery(queryConfig, { maxResultsPerProvider: maxResults });

    res.status(200).json({
      success: true,
      message: "Single discovery completed",
      data: result,
    });
  } catch (err) {
    console.error("Single discovery error:", err);
    res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * GET /api/v1/discovery/manual
 * Test a provider with a manual query (for development/debug)
 * Query: ?q=search+terms&provider=gdelt
 */
export const manualDiscovery = async (req, res) => {
  try {
    const { q, provider = "gdelt" } = req.query;

    if (!q) {
      return res.status(400).json({ success: false, message: "Query parameter 'q' is required" });
    }

    const result = await DiscoveryEngine.runManual(q, provider);

    res.status(200).json({
      success: true,
      data: result,
    });
  } catch (err) {
    console.error("Manual discovery error:", err);
    res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * GET /api/v1/discovery/queries
 * List all search queries with their last run info
 */
export const listQueries = async (req, res) => {
  try {
    const queries = await SearchQuery.find().sort({ createdAt: -1 }).lean();
    res.status(200).json({ success: true, data: queries });
  } catch (err) {
    console.error("List queries error:", err);
    res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * POST /api/v1/discovery/queries
 * Create a new search query
 * Body: { query, language?, brands?, sources?, enabled?, frequency? }
 */
export const createQuery = async (req, res) => {
  try {
    const { query, language = "en", brands = [], sources = [], enabled = true, frequency = "daily" } = req.body || {};

    if (!query) {
      return res.status(400).json({ success: false, message: "Query text is required" });
    }

    const created = await SearchQuery.create({
      query,
      language,
      brands,
      sources,
      enabled,
      frequency,
    });

    res.status(201).json({
      success: true,
      message: "Search query created",
      data: created,
    });
  } catch (err) {
    console.error("Create query error:", err);
    res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * PUT /api/v1/discovery/queries/:id
 * Update a search query
 */
export const updateQuery = async (req, res) => {
  try {
    const { query, language, brands, sources, enabled, frequency } = req.body || {};

    const updates = {};
    if (query !== undefined) updates.query = query;
    if (language !== undefined) updates.language = language;
    if (brands !== undefined) updates.brands = brands;
    if (sources !== undefined) updates.sources = sources;
    if (enabled !== undefined) updates.enabled = enabled;
    if (frequency !== undefined) updates.frequency = frequency;

    const updated = await SearchQuery.findByIdAndUpdate(req.params.id, updates, { new: true });

    if (!updated) {
      return res.status(404).json({ success: false, message: "Search query not found" });
    }

    res.status(200).json({ success: true, message: "Search query updated", data: updated });
  } catch (err) {
    console.error("Update query error:", err);
    res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * DELETE /api/v1/discovery/queries/:id
 * Delete a search query
 */
export const deleteQuery = async (req, res) => {
  try {
    const deleted = await SearchQuery.findByIdAndDelete(req.params.id);

    if (!deleted) {
      return res.status(404).json({ success: false, message: "Search query not found" });
    }

    res.status(200).json({ success: true, message: "Search query deleted" });
  } catch (err) {
    console.error("Delete query error:", err);
    res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * GET /api/v1/discovery/stats
 * Get discovery statistics
 */
export const getDiscoveryStats = async (req, res) => {
  try {
    const [
      totalQueries,
      activeQueries,
      totalDiscovered,
      pendingVerification,
      bySource,
    ] = await Promise.all([
      SearchQuery.countDocuments(),
      SearchQuery.countDocuments({ enabled: true }),
      MediaFeed.countDocuments({ origin: "auto" }),
      MediaFeed.countDocuments({ origin: "auto", verificationStatus: "pending" }),
      MediaFeed.aggregate([
        { $match: { origin: "auto" } },
        { $group: { _id: "$discoverySource", count: { $sum: 1 } } },
      ]),
    ]);

    res.status(200).json({
      success: true,
      data: {
        totalQueries,
        activeQueries,
        totalDiscovered,
        pendingVerification,
        bySource: Object.fromEntries(bySource.map((s) => [s._id, s.count])),
      },
    });
  } catch (err) {
    console.error("Discovery stats error:", err);
    res.status(500).json({ success: false, message: err.message });
  }
};