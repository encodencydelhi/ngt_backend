/**
 * Real Google Search Console data for the audit (service account from src/secure/seo/google.ts).
 * Without credentials it reports `available: false`; it never substitutes placeholder metrics.
 */

import { GOOGLE_SCOPES, googleAccessToken, hasGoogleServiceAccount, querySearchConsole, safeGoogleMessage } from "../google.ts";
import { searchConsoleSite, seoConfig } from "../runtime.ts";

export const GSC_SCOPE = GOOGLE_SCOPES.searchConsole;

export interface GscPageRow {
  page: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface GscResult {
  available: boolean;
  message: string | null;
  siteUrl: string | null;
  rangeStart: string | null;
  rangeEnd: string | null;
  totals: { clicks: number; impressions: number; ctr: number; position: number } | null;
  pages: GscPageRow[];
  fetchedAt: string | null;
}

function notAvailable(message: string, siteUrl: string | null = null): GscResult {
  return {
    available: false,
    message,
    siteUrl,
    rangeStart: null,
    rangeEnd: null,
    totals: null,
    pages: [],
    fetchedAt: null,
  };
}

/**
 * Fetches real Search Console clicks/impressions/position for the last
 * `days` days, broken down by `dimension` ("page" by default, or "query"
 * for top search queries). Returns `available: false` when credentials are absent.
 */
export async function fetchSearchAnalytics(days = 28, dimension: "page" | "query" = "page"): Promise<GscResult> {
  const config = seoConfig();
  const siteUrl = searchConsoleSite(config);
  if (!hasGoogleServiceAccount(config) || !siteUrl) {
    return notAvailable("Search Console is not connected. Set GOOGLE_SERVICE_ACCOUNT_EMAIL, GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY and GSC_SITE_URL, and add the service account as a user of the property.");
  }
  try {
    const token = await googleAccessToken(config, [GSC_SCOPE]);
    // Search Console data lags about two days behind
    const end = new Date(Date.now() - 2 * 86_400_000);
    const start = new Date(end.getTime() - days * 86_400_000);
    const rangeStart = start.toISOString().split("T")[0];
    const rangeEnd = end.toISOString().split("T")[0];
    const rows = await querySearchConsole(token, siteUrl, { startDate: rangeStart, endDate: rangeEnd, dimensions: [dimension], rowLimit: 250, startRow: 0 }, 30_000);
    const pages: GscPageRow[] = rows.map((row) => ({
      page: row.keys?.[0] ?? "",
      clicks: row.clicks ?? 0,
      impressions: row.impressions ?? 0,
      ctr: Number(((row.ctr ?? 0) * 100).toFixed(2)),
      position: Number((row.position ?? 0).toFixed(1)),
    }));
    const totals = pages.reduce(
      (acc, row) => ({ clicks: acc.clicks + row.clicks, impressions: acc.impressions + row.impressions, ctr: 0, position: 0 }),
      { clicks: 0, impressions: 0, ctr: 0, position: 0 },
    );
    totals.ctr = totals.impressions ? Number(((totals.clicks / totals.impressions) * 100).toFixed(2)) : 0;
    totals.position = totals.impressions ? Number((pages.reduce((a, p) => a + p.position * p.impressions, 0) / totals.impressions).toFixed(1)) : 0;
    return { available: true, message: null, siteUrl, rangeStart, rangeEnd, totals, pages, fetchedAt: new Date().toISOString() };
  } catch (err) {
    return notAvailable(safeGoogleMessage(err, "Search Console could not be reached right now."), siteUrl);
  }
}

/** True when service-account credentials are present. */
export function isSearchConsoleConfigured(): boolean {
  return hasGoogleServiceAccount(seoConfig());
}
