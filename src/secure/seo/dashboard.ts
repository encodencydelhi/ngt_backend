// Live sources for the admin dashboard: GA4, Search Console, PageSpeed, index coverage and site status
// (ported from the Moksha Sewa dashboard service). Every number comes from a live call or the database; when a source
// is not configured it says so and returns no data.
import dns from "node:dns/promises";
import tls from "node:tls";
import type { Config } from "../env.ts";
import { log } from "../log.ts";
import { database, live } from "../store.ts";
import {
  dimensionText, GOOGLE_SCOPES, googleAccessToken, hasGoogleServiceAccount, inspectUrl, metricNumber, querySearchConsole,
  runGa4Report, safeGoogleMessage, searchConsoleSitemaps,
} from "./google.ts";
import { runPageSpeed } from "./audit/psi.service.ts";
import { searchConsoleSite } from "./runtime.ts";
import { fetchSitePage, siteOrigin } from "./site.ts";

export const DASHBOARD_RANGES = ["1h", "24h", "7d", "28d", "30d", "90d", "this_month", "prev_month"] as const;
export type DashboardRangeKey = (typeof DASHBOARD_RANGES)[number];
type Status = "connected" | "not_connected" | "error";

export interface Source<T> {
  status: Status;
  provider?: string;
  message: string;
  updatedAt: string;
  fetchedAt: string;
  data: T | null;
}

const RANGE_LABELS: Record<DashboardRangeKey, string> = {
  "1h": "Last 1 Hour", "24h": "Last 24 Hours", "7d": "Last 7 Days", "28d": "Last 28 Days", "30d": "Last 30 Days",
  "90d": "Last 90 Days", this_month: "This Month", prev_month: "Previous Month",
};

interface Range {
  key: DashboardRangeKey;
  label: string;
  start: Date;
  end: Date;
  prevStart: Date;
  prevEnd: Date;
  hourly: boolean;
  gscStart: string;
  gscEnd: string;
  gscPrevStart: string;
  gscPrevEnd: string;
}

const DAY = 86_400_000;
const isoDate = (d: Date) => d.toISOString().slice(0, 10);

export function resolveRange(key: DashboardRangeKey, now = new Date()): Range {
  let start: Date;
  let end = new Date(now);
  let prevStart: Date;
  let prevEnd: Date;
  if (key === "1h" || key === "24h") {
    const span = key === "1h" ? 3_600_000 : DAY;
    start = new Date(now.getTime() - span);
    prevEnd = new Date(start.getTime() - 1);
    prevStart = new Date(start.getTime() - span);
  } else if (key === "this_month") {
    start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const span = Math.max(DAY, now.getTime() - start.getTime());
    prevEnd = new Date(start.getTime() - 1);
    prevStart = new Date(prevEnd.getTime() - span);
  } else if (key === "prev_month") {
    start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0, 23, 59, 59, 999));
    prevStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, 1));
    prevEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 0, 23, 59, 59, 999));
  } else {
    const days = key === "28d" ? 28 : key === "30d" ? 30 : key === "90d" ? 90 : 7;
    // Google includes both dates. Start at midnight so comparison periods never overlap.
    start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - days + 1));
    prevEnd = new Date(start.getTime() - 1);
    prevStart = new Date(start.getTime() - days * DAY);
  }
  // Search Console has no data for the last ~2 days and no hourly data
  const subDay = key === "1h" || key === "24h";
  const gscEnd = subDay ? new Date(now.getTime() - 2 * DAY) : new Date(Math.min(end.getTime(), now.getTime() - 2 * DAY));
  const gscSpan = subDay ? 2 : Math.max(0, Math.floor((end.getTime() - start.getTime()) / DAY));
  const gscStart = key === "this_month" || key === "prev_month" ? start : new Date(gscEnd.getTime() - gscSpan * DAY);
  const gscPrevEnd = new Date(gscStart.getTime() - DAY);
  const gscPrevStart = new Date(gscPrevEnd.getTime() - gscSpan * DAY);
  return {
    key, label: RANGE_LABELS[key], start, end, prevStart, prevEnd, hourly: key === "24h",
    gscStart: isoDate(gscStart), gscEnd: isoDate(gscEnd), gscPrevStart: isoDate(gscPrevStart), gscPrevEnd: isoDate(gscPrevEnd),
  };
}

function pctChange(current: number, previous: number): number | null {
  if (!Number.isFinite(previous) || previous <= 0) return null;
  return Number((((current - previous) / previous) * 100).toFixed(1));
}

function source<T>(status: Status, message: string, data: T | null, provider?: string): Source<T> {
  const now = new Date().toISOString();
  return { status, provider, message, updatedAt: now, fetchedAt: now, data };
}

/** Short-lived cache so the dashboard's polling does not spend Google quota on every request. */
const cache = new Map<string, { expiresAt: number; value: unknown }>();
const inFlight = new Map<string, Promise<unknown>>();
async function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() < hit.expiresAt) return hit.value as T;
  const running = inFlight.get(key);
  if (running) return running as Promise<T>;
  const promise = load().then(value => {
    cache.set(key, { expiresAt: Date.now() + ttlMs, value });
    return value;
  }).finally(() => inFlight.delete(key));
  inFlight.set(key, promise);
  return promise;
}

/* ------------------------------------------------------------------ GA4 */

export interface AnalyticsData {
  sourceName: "GA4";
  rangeLabel: string;
  users: number;
  sessions: number;
  pageViews: number;
  averageSessionSeconds: number;
  bounceRate: number;
  conversions: number;
  daily: Array<{ date: string; users: number; pageViews: number }>;
  pages: Array<{ path: string; views: number; visitors: number; averageSessionSeconds: number; bounceRate: number }>;
  growth: { users: number | null; sessions: number | null; pageViews: number | null; averageSession: number | null; bounceRate: number | null; conversionRate: number | null };
}

export async function fetchAnalytics(config: Config, range: Range): Promise<Source<AnalyticsData>> {
  const propertyId = config.GA4_PROPERTY_ID;
  if (!propertyId || !hasGoogleServiceAccount(config)) {
    return source<AnalyticsData>("not_connected", "Google Analytics 4 is not connected. Set GA4_PROPERTY_ID and the Google service account in Admin → Settings → Keys & integrations (or the backend .env).", null, "ga4");
  }
  try {
    const token = await googleAccessToken(config, [GOOGLE_SCOPES.analytics]);
    if (range.key === "1h") {
      const rows = await runGa4Report(token, propertyId, {
        minuteRanges: [{ name: "last60m", startMinutesAgo: 59, endMinutesAgo: 0 }],
        dimensions: [{ name: "unifiedScreenName" }],
        metrics: [{ name: "activeUsers" }, { name: "screenPageViews" }, { name: "keyEvents" }],
        limit: 8,
      }, true);
      const users = rows.reduce((sum, row) => sum + metricNumber(row, 0), 0);
      const pageViews = rows.reduce((sum, row) => sum + metricNumber(row, 1), 0);
      return source<AnalyticsData>("connected", "GA4 Realtime (last 60 minutes)", {
        sourceName: "GA4", rangeLabel: range.label, users, sessions: users, pageViews, averageSessionSeconds: 0, bounceRate: 0,
        conversions: rows.reduce((sum, row) => sum + metricNumber(row, 2), 0),
        daily: [{ date: "Last 1h", users, pageViews }],
        pages: rows.map(row => ({ path: dimensionText(row, 0) || "/", views: metricNumber(row, 1), visitors: metricNumber(row, 0), averageSessionSeconds: 0, bounceRate: 0 })),
        growth: { users: null, sessions: null, pageViews: null, averageSession: null, bounceRate: null, conversionRate: null },
      }, "ga4");
    }
    const current = { startDate: isoDate(range.start), endDate: isoDate(range.end) };
    const previous = { startDate: isoDate(range.prevStart), endDate: isoDate(range.prevEnd) };
    const timeDimension = range.hourly ? "dateHour" : "date";
    const [summary, series, pages] = await Promise.all([
      runGa4Report(token, propertyId, {
        dateRanges: [current, previous],
        metrics: [{ name: "totalUsers" }, { name: "sessions" }, { name: "screenPageViews" }, { name: "averageSessionDuration" }, { name: "bounceRate" }, { name: "keyEvents" }],
      }),
      runGa4Report(token, propertyId, {
        dateRanges: [current], dimensions: [{ name: timeDimension }], metrics: [{ name: "totalUsers" }, { name: "screenPageViews" }],
        orderBys: [{ dimension: { dimensionName: timeDimension } }], limit: 100,
      }),
      runGa4Report(token, propertyId, {
        dateRanges: [current], dimensions: [{ name: "pagePath" }],
        metrics: [{ name: "screenPageViews" }, { name: "totalUsers" }, { name: "averageSessionDuration" }, { name: "bounceRate" }],
        orderBys: [{ metric: { metricName: "screenPageViews" }, desc: true }], limit: 8,
      }),
    ]);
    // With two date ranges GA4 adds a "dateRange" dimension: date_range_0 is the current window
    const rangeRow = (name: string) => summary.find(row => dimensionText(row, 0) === name);
    const now = rangeRow("date_range_0");
    const before = rangeRow("date_range_1");
    const users = metricNumber(now, 0);
    const sessions = metricNumber(now, 1);
    const pageViews = metricNumber(now, 2);
    const averageSession = metricNumber(now, 3);
    const bounce = metricNumber(now, 4) * 100;
    const conversions = metricNumber(now, 5);
    const prevSessions = metricNumber(before, 1);
    const prevConversions = metricNumber(before, 5);
    const label = (raw: string) => raw.length === 10 ? raw.slice(4, 6) + "/" + raw.slice(6, 8) + " " + raw.slice(8, 10) + ":00" : raw;
    return source<AnalyticsData>("connected", "Google Analytics 4 connected (" + range.label + ")", {
      sourceName: "GA4",
      rangeLabel: range.label,
      users, sessions, pageViews,
      averageSessionSeconds: Math.round(averageSession),
      bounceRate: Number(bounce.toFixed(1)),
      conversions,
      daily: series.map(row => ({ date: label(dimensionText(row, 0)), users: metricNumber(row, 0), pageViews: metricNumber(row, 1) })),
      pages: pages.map(row => ({
        path: dimensionText(row, 0) || "/", views: metricNumber(row, 0), visitors: metricNumber(row, 1),
        averageSessionSeconds: Math.round(metricNumber(row, 2)), bounceRate: Number((metricNumber(row, 3) * 100).toFixed(1)),
      })),
      growth: {
        users: pctChange(users, metricNumber(before, 0)),
        sessions: pctChange(sessions, prevSessions),
        pageViews: pctChange(pageViews, metricNumber(before, 2)),
        averageSession: pctChange(averageSession, metricNumber(before, 3)),
        bounceRate: pctChange(bounce, metricNumber(before, 4) * 100),
        conversionRate: sessions > 0 && prevSessions > 0 ? pctChange(conversions / sessions, prevConversions / prevSessions) : null,
      },
    }, "ga4");
  } catch (error) {
    log.warn({ event: "seo_ga4_failed" }, "GA4 report failed");
    return source<AnalyticsData>("error", safeGoogleMessage(error, "Google Analytics could not be reached right now."), null, "ga4");
  }
}

/* ------------------------------------------------------------------ Search Console */

export interface SearchConsoleData {
  rangeLabel: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
  growth: { clicks: number | null; impressions: number | null; ctr: number | null; position: number | null };
  daily: Array<{ date: string; clicks: number; impressions: number; ctr: number; position: number }>;
  queries: Array<{ query: string; clicks: number; impressions: number; ctr: number; position: number }>;
  topPages: Array<{ path: string; clicks: number }>;
  indexedPagesCount?: number;
}

export async function fetchSearchConsole(config: Config, range: Range): Promise<Source<SearchConsoleData>> {
  const siteUrl = searchConsoleSite(config);
  if (!config.GSC_SITE_URL || !siteUrl || !hasGoogleServiceAccount(config)) {
    return source<SearchConsoleData>("not_connected", "Google Search Console is not connected. Set GSC_SITE_URL and the Google service account in Admin → Settings → Keys & integrations (or the backend .env).", null, "gsc");
  }
  try {
    const token = await googleAccessToken(config, [GOOGLE_SCOPES.searchConsole]);
    const [currentTotals, previousTotals, dailyRows, queryRows, pageRows] = await Promise.all([
      querySearchConsole(token, siteUrl, { startDate: range.gscStart, endDate: range.gscEnd }),
      querySearchConsole(token, siteUrl, { startDate: range.gscPrevStart, endDate: range.gscPrevEnd }),
      querySearchConsole(token, siteUrl, { startDate: range.gscStart, endDate: range.gscEnd, dimensions: ["date"], rowLimit: 100 }),
      querySearchConsole(token, siteUrl, { startDate: range.gscStart, endDate: range.gscEnd, dimensions: ["query"], rowLimit: 10 }),
      querySearchConsole(token, siteUrl, { startDate: range.gscStart, endDate: range.gscEnd, dimensions: ["page"], rowLimit: 1000 }),
    ]);
    const now = currentTotals[0] ?? {};
    const before = previousTotals[0] ?? {};
    const clicks = now.clicks ?? 0;
    const impressions = now.impressions ?? 0;
    const ctr = Number(((now.ctr ?? 0) * 100).toFixed(2));
    const position = Number((now.position ?? 0).toFixed(1));
    return source<SearchConsoleData>("connected", "Search Console connected (" + range.gscStart + " to " + range.gscEnd + ")", {
      rangeLabel: range.gscStart + " – " + range.gscEnd,
      clicks, impressions, ctr, position,
      growth: {
        clicks: pctChange(clicks, before.clicks ?? 0),
        impressions: pctChange(impressions, before.impressions ?? 0),
        ctr: pctChange(ctr, (before.ctr ?? 0) * 100),
        position: pctChange(position, before.position ?? 0),
      },
      daily: dailyRows.map(row => ({
        date: row.keys?.[0] ?? "", clicks: row.clicks ?? 0, impressions: row.impressions ?? 0,
        ctr: Number(((row.ctr ?? 0) * 100).toFixed(2)), position: Number((row.position ?? 0).toFixed(1)),
      })).sort((a, b) => a.date.localeCompare(b.date)),
      queries: queryRows.map(row => ({
        query: row.keys?.[0] ?? "", clicks: row.clicks ?? 0, impressions: row.impressions ?? 0,
        ctr: Number(((row.ctr ?? 0) * 100).toFixed(2)), position: Number((row.position ?? 0).toFixed(1)),
      })),
      topPages: pageRows.flatMap(row => {
        const url = row.keys?.[0];
        if (!url || !URL.canParse(url) || !row.clicks || row.clicks < 1) return [];
        const page = new URL(url);
        if (page.protocol !== "https:" && page.protocol !== "http:") return [];
        return [{ path: page.pathname, clicks: row.clicks }];
      }).sort((a, b) => b.clicks - a.clicks).slice(0, 5),
      // Pages that earned at least one impression in the window: Google has them in its index
      indexedPagesCount: pageRows.length,
    }, "gsc");
  } catch (error) {
    log.warn({ event: "seo_gsc_failed" }, "Search Console query failed");
    return source<SearchConsoleData>("error", safeGoogleMessage(error, "Search Console could not be reached right now."), null, "gsc");
  }
}

/* ------------------------------------------------------------------ PageSpeed */

interface MetricsGroup { performanceScore: number | null; fcp: number | null; lcp: number | null; ttfb: number | null; tbt: number | null; cls: number | null }
export interface PageSpeedData {
  strategy: "mobile";
  lighthouseAvailable: boolean;
  performanceScore: number | null;
  seoScore: number;
  lcp: number | null;
  inp: number | null;
  fieldVitals?: { lcp: number | null; cls: number | null };
  cls: number | null;
  fcp: number | null;
  ttfb: number | null;
  tbt: number | null;
  mobile?: MetricsGroup;
  desktop?: MetricsGroup;
  seoChecks: Array<{ key: string; label: string; status: "good" | "needs_work" | "not_checked"; score: number | null }>;
}

async function homepageSeoChecks(config: Config): Promise<PageSpeedData["seoChecks"]> {
  const origin = siteOrigin(config);
  const [page, robots, sitemap] = await Promise.allSettled([
    fetchSitePage(config, origin + "/", { timeoutMs: 10_000 }),
    fetchSitePage(config, origin + "/robots.txt", { timeoutMs: 8_000, maxBytes: 256 * 1024 }),
    fetchSitePage(config, origin + "/sitemap.xml", { timeoutMs: 8_000, maxBytes: 2 * 1024 * 1024 }),
  ]);
  const html = page.status === "fulfilled" && page.value.status === 200 ? page.value.body : "";
  const robotsOk = robots.status === "fulfilled" && robots.value.status === 200 && /user-agent/i.test(robots.value.body);
  const sitemapOk = sitemap.status === "fulfilled" && sitemap.value.status === 200 && /<urlset|<sitemapindex/i.test(sitemap.value.body);
  const h1Count = (html.match(/<h1[\s>]/gi) ?? []).length;
  const check = (key: string, label: string, ok: boolean) => ({
    key, label, status: html ? (ok ? "good" as const : "needs_work" as const) : "not_checked" as const, score: html ? (ok ? 100 : 0) : null,
  });
  return [
    check("title", "Page title present", /<title[^>]*>[^<]+<\/title>/i.test(html)),
    check("description", "Meta description present", /<meta[^>]+name=["']description["'][^>]+content=["'][^"']+/i.test(html)),
    check("canonical", "Canonical tag valid", /<link[^>]+rel=["']canonical["'][^>]+href=["'][^"']+/i.test(html)),
    check("og", "Open Graph (OG) social tags active", /<meta[^>]+property=["']og:(title|description|image)["'][^>]+content=["'][^"']+/i.test(html)),
    check("h1-schema", "One H1 & JSON-LD structured data", h1Count === 1 && /application\/ld\+json/i.test(html)),
    { key: "robots-sitemap", label: "Robots.txt & XML sitemap accessible", status: robotsOk && sitemapOk ? "good" : "needs_work", score: robotsOk && sitemapOk ? 100 : 0 },
  ];
}

export async function pageSpeedSource(config: Config, force = false): Promise<Source<PageSpeedData>> {
  if (force) cache.delete("pagespeed");
  return cached("pagespeed", 15 * 60_000, async () => {
    const url = siteOrigin(config) + "/";
    const [checks, mobile, desktop] = await Promise.all([
      homepageSeoChecks(config).catch(() => []),
      runPageSpeed(url, "mobile", true).catch(() => null),
      runPageSpeed(url, "desktop", true).catch(() => null),
    ]);
    const group = (run: typeof mobile): MetricsGroup | undefined => run?.ok ? {
      performanceScore: run.scores.performance, fcp: run.metrics.fcpMs, lcp: run.metrics.lcpMs, ttfb: run.metrics.ttfbMs, tbt: run.metrics.tbtMs, cls: run.metrics.cls,
    } : undefined;
    const mobileGroup = group(mobile);
    const desktopGroup = group(desktop);
    const primary = mobileGroup ?? desktopGroup;
    const field = mobile?.ok ? mobile.fieldData : desktop?.fieldData;
    const good = checks.filter(check => check.status === "good").length;
    const fallbackSeo = checks.length ? Math.round((good / checks.length) * 100) : 0;
    return source<PageSpeedData>("connected", primary ? "PageSpeed Insights live" : "Live HTML SEO checks (PageSpeed unavailable: " + (mobile?.message ?? "no answer") + ")", {
      strategy: "mobile",
      lighthouseAvailable: Boolean(primary),
      performanceScore: primary?.performanceScore ?? null,
      seoScore: (mobile?.ok ? mobile.scores.seo : null) ?? fallbackSeo,
      lcp: primary?.lcp ?? null,
      inp: field?.inpMs ?? null,
      fieldVitals: { lcp: field?.lcpMs ?? null, cls: field?.cls ?? null },
      cls: primary?.cls ?? null,
      fcp: primary?.fcp ?? null,
      ttfb: primary?.ttfb ?? null,
      tbt: primary?.tbt ?? null,
      mobile: mobileGroup,
      desktop: desktopGroup,
      seoChecks: checks,
    }, "pagespeed");
  });
}

/* ------------------------------------------------------------------ Index coverage */

export interface IndexCoverageData {
  indexed: number | null;
  total: number;
  notIndexed: number | null;
  robotsValid: boolean;
  sitemapIndexed: boolean;
  urls: Array<{ url: string; indexed: boolean; coverageState?: string }>;
}

async function sitemapUrls(config: Config): Promise<string[] | null> {
  const origin = siteOrigin(config);
  try {
    const res = await fetchSitePage(config, origin + "/sitemap.xml", { timeoutMs: 10_000, maxBytes: 4 * 1024 * 1024 });
    if (res.status !== 200 || !/<urlset|<sitemapindex/i.test(res.body)) return null;
    const locs = Array.from(res.body.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi), match => match[1]);
    if (!/<sitemapindex/i.test(res.body)) return Array.from(new Set(locs));
    const children = await Promise.all(locs.slice(0, 8).map(async loc => {
      try {
        const child = await fetchSitePage(config, loc, { timeoutMs: 10_000, maxBytes: 4 * 1024 * 1024 });
        return Array.from(child.body.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi), match => match[1]);
      } catch {
        return [];
      }
    }));
    return Array.from(new Set(children.flat()));
  } catch {
    return null;
  }
}

const MAX_INSPECTED = 60;

export async function indexCoverageSource(config: Config, force = false): Promise<Source<IndexCoverageData>> {
  if (force) cache.delete("index-coverage");
  return cached("index-coverage", 6 * 3_600_000, async () => {
    const origin = siteOrigin(config);
    const [urls, robots] = await Promise.all([
      sitemapUrls(config),
      fetchSitePage(config, origin + "/robots.txt", { timeoutMs: 8_000, maxBytes: 256 * 1024 }).then(res => res.status === 200 && /user-agent/i.test(res.body)).catch(() => false),
    ]);
    const total = urls?.length ?? 0;
    const siteUrl = searchConsoleSite(config);
    if (!config.GSC_SITE_URL || !siteUrl || !hasGoogleServiceAccount(config)) {
      return source<IndexCoverageData>("connected", "Live sitemap checked. Connect Search Console to see Google's indexing.", {
        indexed: null, total, notIndexed: null, robotsValid: robots, sitemapIndexed: false, urls: [],
      }, "sitemap");
    }
    try {
      const token = await googleAccessToken(config, [GOOGLE_SCOPES.searchConsole]);
      const submitted = await searchConsoleSitemaps(token, siteUrl).catch(() => []);
      const sitemapIndexed = submitted.some(entry => Number(entry.errors ?? 0) === 0 && Boolean(entry.lastDownloaded));
      const sample = (urls ?? []).slice(0, MAX_INSPECTED);
      const inspected: IndexCoverageData["urls"] = [];
      for (let index = 0; index < sample.length; index += 3) {
        const batch = sample.slice(index, index + 3);
        const results = await Promise.all(batch.map(url => inspectUrl(token, siteUrl, url).then(result => ({ url, result })).catch(() => ({ url, result: null }))));
        for (const { url, result } of results) {
          if (result) inspected.push({ url, indexed: result.verdict === "PASS", coverageState: result.coverageState });
        }
      }
      const indexed = inspected.filter(entry => entry.indexed).length;
      const message = inspected.length
        ? "Google URL Inspection: " + indexed + " of " + inspected.length + " sitemap pages indexed" + (total > inspected.length ? " (first " + inspected.length + " of " + total + " checked)" : "")
        : "Sitemap read; Google did not answer the URL inspection";
      return source<IndexCoverageData>("connected", message, {
        indexed: inspected.length ? indexed : null, total: inspected.length || total, notIndexed: inspected.length ? inspected.length - indexed : null,
        robotsValid: robots, sitemapIndexed, urls: inspected,
      }, "gsc");
    } catch (error) {
      return source<IndexCoverageData>("error", safeGoogleMessage(error, "Search Console could not be reached right now."), {
        indexed: null, total, notIndexed: null, robotsValid: robots, sitemapIndexed: false, urls: [],
      }, "gsc");
    }
  });
}

/* ------------------------------------------------------------------ Site status */

export interface SiteStatusData {
  online: boolean;
  responseTimeMs: number;
  httpStatus: number;
  sslValid: boolean;
  sslExpiresAt: string | null;
  sslIssuer: string | null;
  certificateDaysRemaining: number | null;
  finalUrl: string;
  redirected: boolean;
  ipAddress: string | null;
  securityHeaders: { present: number; total: number; details: Record<string, boolean> };
  nodeVersion: string;
}

function probeTls(hostname: string): Promise<{ valid: boolean; issuer: string | null; expiresAt: string | null; days: number | null }> {
  return new Promise(resolve => {
    const socket = tls.connect({ host: hostname, port: 443, servername: hostname, timeout: 6000 }, () => {
      const cert = socket.getPeerCertificate();
      const validTo = cert?.valid_to ? new Date(cert.valid_to) : null;
      const issuerName = cert?.issuer?.O ?? cert?.issuer?.CN ?? null;
      socket.end();
      resolve({
        valid: socket.authorized,
        issuer: Array.isArray(issuerName) ? issuerName[0] ?? null : issuerName,
        expiresAt: validTo ? validTo.toISOString() : null,
        days: validTo ? Math.floor((validTo.getTime() - Date.now()) / DAY) : null,
      });
    });
    socket.on("error", () => resolve({ valid: false, issuer: null, expiresAt: null, days: null }));
    socket.on("timeout", () => {
      socket.destroy();
      resolve({ valid: false, issuer: null, expiresAt: null, days: null });
    });
  });
}

export async function siteStatusSource(config: Config, force = false): Promise<Source<SiteStatusData>> {
  if (force) cache.delete("site-status");
  return cached("site-status", 2 * 60_000, async () => {
    const origin = siteOrigin(config);
    const url = new URL(origin);
    const started = Date.now();
    const [certificate, ip, page] = await Promise.all([
      url.protocol === "https:" ? probeTls(url.hostname) : Promise.resolve({ valid: false, issuer: null, expiresAt: null, days: null }),
      dns.lookup(url.hostname).then(result => result.address).catch(() => null),
      fetchSitePage(config, origin + "/", { timeoutMs: 10_000, maxBytes: 512 * 1024 }).catch(() => null),
    ]);
    const headerKeys = ["strict-transport-security", "content-security-policy", "x-frame-options", "x-content-type-options", "referrer-policy", "permissions-policy"];
    const details: Record<string, boolean> = {};
    for (const key of headerKeys) details[key] = Boolean(page?.headers.get(key));
    const present = Object.values(details).filter(Boolean).length;
    return source<SiteStatusData>(page ? "connected" : "error", page ? "Live check (" + (Date.now() - started) + "ms)" : "Unable to reach the website", {
      online: Boolean(page && page.status >= 200 && page.status < 400),
      responseTimeMs: page?.ttfbMs ?? Date.now() - started,
      httpStatus: page?.status ?? 0,
      sslValid: certificate.valid,
      sslExpiresAt: certificate.expiresAt,
      sslIssuer: certificate.issuer,
      certificateDaysRemaining: certificate.days,
      finalUrl: page?.finalUrl ?? origin,
      redirected: Boolean(page?.redirected),
      ipAddress: ip,
      securityHeaders: { present, total: headerKeys.length, details },
      nodeVersion: process.version,
    }, "probe");
  });
}

/* ------------------------------------------------------------------ Internal (database) */

export interface InternalData {
  totalPages: number;
  totalPosts: number;
  totalEnquiries: number;
  enquiriesInRange: number;
  enquiriesMtd: number;
  totalRequests: number;
  growth: { posts: number | null; enquiriesMtd: number | null; enquiriesRange: number | null };
  recentSubmissions: Array<{ id: string; name: string; type: string; city?: string; createdAt: string }>;
  topLocations: Array<{ city: string; count: number }>;
}

type IntakeRow = { _id: { toHexString(): string }; kind: string; name?: string; data?: { city?: unknown; cityState?: unknown; cityDistrict?: unknown }; createdAt: Date };

async function internalSource(range: Range, permissions: readonly string[]): Promise<Source<InternalData>> {
  const db = database();
  const canContacts = permissions.includes("contact.read");
  const canContent = permissions.includes("content.read") || permissions.includes("seo.read");
  const monthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
  const prevMonthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 1, 1));
  const intake = db.collection<IntakeRow>("ngt_public_intake");
  const count = (filter: Record<string, unknown>) => canContacts ? intake.countDocuments({ ...live, ...filter }) : Promise.resolve(0);
  const [seoPages, sitePages, posts, total, inRange, inPrev, mtd, prevMtd, recent, cities] = await Promise.all([
    canContent ? db.collection("seos").countDocuments({ status: "Active", deletedAt: null }) : 0,
    canContent ? db.collection("ngt_site_pages").estimatedDocumentCount() : 0,
    canContent ? db.collection("blogs").countDocuments({ status: "Active", ...live }) : 0,
    count({}),
    count({ createdAt: { $gte: range.start, $lte: range.end } }),
    count({ createdAt: { $gte: range.prevStart, $lte: range.prevEnd } }),
    count({ createdAt: { $gte: monthStart } }),
    count({ createdAt: { $gte: prevMonthStart, $lt: monthStart } }),
    canContacts ? intake.find({ ...live, createdAt: { $gte: range.start, $lte: range.end } }, { projection: { kind: 1, name: 1, "data.city": 1, "data.cityState": 1, "data.cityDistrict": 1, createdAt: 1 } }).sort({ createdAt: -1 }).limit(6).toArray() : [],
    canContacts ? intake.aggregate<{ _id: string; count: number }>([
      { $match: { ...live, createdAt: { $gte: range.start, $lte: range.end } } },
      { $project: { city: { $ifNull: ["$data.city", { $ifNull: ["$data.cityState", "$data.cityDistrict"] }] } } },
      { $match: { city: { $type: "string", $ne: "" } } },
      { $group: { _id: "$city", count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 5 },
    ]).toArray() : [],
  ]);
  const cityOf = (row: IntakeRow) => [row.data?.city, row.data?.cityState, row.data?.cityDistrict].find((value): value is string => typeof value === "string" && value.length > 0);
  return source<InternalData>("connected", "Database synced (" + range.label + ")", {
    totalPages: seoPages + sitePages,
    totalPosts: posts,
    totalEnquiries: total,
    enquiriesInRange: inRange,
    enquiriesMtd: mtd,
    totalRequests: total,
    growth: { posts: null, enquiriesMtd: pctChange(mtd, prevMtd), enquiriesRange: pctChange(inRange, inPrev) },
    recentSubmissions: recent.map(row => ({
      id: row._id.toHexString(), name: row.name ?? "Enquiry", type: row.kind, city: cityOf(row), createdAt: row.createdAt.toISOString(),
    })),
    topLocations: cities.map(row => ({ city: row._id, count: row.count })),
  }, "database");
}

/* ------------------------------------------------------------------ Overview */

export async function buildDashboardOverview(config: Config, key: DashboardRangeKey, permissions: readonly string[]) {
  const range = resolveRange(key);
  const canSeo = permissions.includes("seo.read");
  const denied = <T>(): Source<T> => source<T>("not_connected", "You do not have permission to view SEO and analytics data.", null);
  // Probes that take seconds are answered from their cache, or "checking" while the first run is in progress
  const pending = <T>(message: string): Source<T> => source<T>("not_connected", message, null);
  const peek = <T>(cacheKey: string, start: () => Promise<Source<T>>, message: string): Source<T> => {
    const hit = cache.get(cacheKey);
    if (hit && Date.now() < hit.expiresAt) return hit.value as Source<T>;
    void start().catch(() => undefined);
    return pending<T>(message);
  };
  const [analytics, searchConsole, internal] = await Promise.all([
    canSeo ? cached("ga4:" + key, 60_000, () => fetchAnalytics(config, range)) : denied<AnalyticsData>(),
    canSeo ? cached("gsc:" + key, 5 * 60_000, () => fetchSearchConsole(config, range)) : denied<SearchConsoleData>(),
    internalSource(range, permissions),
  ]);
  return {
    generatedAt: new Date().toISOString(),
    range: { key: range.key, label: range.label, startDate: range.start.toISOString(), endDate: range.end.toISOString() },
    sources: {
      internal,
      analytics,
      searchConsole,
      pageSpeed: canSeo ? peek("pagespeed", () => pageSpeedSource(config), "Checking PageSpeed…") : denied<PageSpeedData>(),
      indexCoverage: canSeo ? peek("index-coverage", () => indexCoverageSource(config), "Checking the sitemap and Google index…") : denied<IndexCoverageData>(),
      siteStatus: peek("site-status", () => siteStatusSource(config), "Checking site health…"),
    },
  };
}
