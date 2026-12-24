/**
 * Real Google PageSpeed Insights (Lighthouse) integration.
 *
 * Calls Google's public PSI endpoint for one URL + strategy and maps the
 * lighthouseResult audits onto a flat snapshot. There is NO synthetic
 * fallback here: when Google does not return a score the field is null and
 * the report shows the check as "not available" — never a fabricated number.
 */

import type { PageSpeedSnapshot } from "./types.ts";
import { isLocalSite } from "./seoSite.ts";
import { seoConfig } from "../runtime.ts";

const PSI_ENDPOINT = "https://www.googleapis.com/pagespeedonline/v5/runPagespeed";
const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours, mirrors Google's own cadence

const pending = new Map<string, Promise<PageSpeedSnapshot>>();
const cache = new Map<string, { at: number; payload: PageSpeedSnapshot }>();

function num(audit: unknown): number | null {
  const value = (audit as { numericValue?: number } | undefined)?.numericValue;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function scoreOf(categories: Record<string, { score?: number | null }> | undefined, key: string): number | null {
  const score = categories?.[key]?.score;
  return typeof score === "number" ? Math.round(score * 100) : null;
}

/**
 * What is returned when Google PageSpeed could not be asked or did not answer: no run, no numbers. Every score and
 * metric is null and `ok` is false, so the report says "not measured" instead of showing invented values.
 */
export function noPageSpeed(url: string, strategy: "mobile" | "desktop", message: string): PageSpeedSnapshot {
  return {
    ok: false,
    message,
    url,
    strategy,
    fetchedAt: new Date().toISOString(),
    cached: false,
    scores: { performance: null, accessibility: null, bestPractices: null, seo: null },
    metrics: {
      fcpMs: null, lcpMs: null, tbtMs: null, ttiMs: null, cls: null, siMs: null, ttfbMs: null, htmlKb: null, payloadKb: null,
      totalRequests: null, domNodes: null, imageRequests: null, javascriptKb: null, cssKb: null, fontKb: null, otherKb: null,
    },
    fieldData: { available: false, overall: null },
  };
}

const unavailable = noPageSpeed;

type Row = Record<string, unknown>;
const rowsOf = (audit: unknown): Row[] => {
  const items = (audit as { details?: { items?: unknown[] } } | undefined)?.details?.items;
  return Array.isArray(items) ? (items as Row[]) : [];
};
const shortUrl = (u: unknown): string => {
  const s = String(u ?? "");
  try {
    const p = new URL(s);
    return `${p.hostname}${p.pathname}`.slice(0, 120);
  } catch {
    return s.slice(0, 120);
  }
};

/**
 * The causes Lighthouse found, read from the same run (Lighthouse 12 audit ids and the newer "insight" ids). Only what
 * Google returned is used; anything missing stays empty.
 */
function readDiagnostics(audits: Record<string, unknown>, pageUrl: string): NonNullable<PageSpeedSnapshot["diagnostics"]> {
  // LCP: the element and the four parts of its time
  let lcpElement: string | null = null;
  let lcpBreakdown: Array<{ label: string; ms: number }> = [];
  for (const part of rowsOf(audits["lcp-breakdown-insight"] ?? audits["largest-contentful-paint-element"])) {
    const p = part as { type?: string; items?: Row[]; nodeLabel?: string; snippet?: string; node?: { nodeLabel?: string; snippet?: string } };
    if (p.nodeLabel || p.snippet) lcpElement = String(p.nodeLabel || p.snippet).slice(0, 200);
    for (const it of p.items ?? []) {
      const node = (it as { node?: { nodeLabel?: string; snippet?: string } }).node;
      if (node && !lcpElement) lcpElement = String(node.nodeLabel || node.snippet || "").slice(0, 200) || null;
      const label = (it as { label?: string; phase?: string }).label ?? (it as { phase?: string }).phase;
      const ms = Number((it as { duration?: number; timing?: number }).duration ?? (it as { timing?: number }).timing);
      if (label && Number.isFinite(ms)) lcpBreakdown.push({ label: String(label), ms: Math.round(ms) });
    }
  }
  lcpBreakdown = lcpBreakdown.slice(0, 6);

  const renderBlocking = rowsOf(audits["render-blocking-insight"] ?? audits["render-blocking-resources"])
    .map((r) => ({ url: shortUrl(r.url), ms: Math.round(Number(r.wastedMs) || 0) }))
    .filter((r) => r.url && r.ms > 0)
    .sort((a, b) => b.ms - a.ms)
    .slice(0, 6);

  const unusedJs = rowsOf(audits["unused-javascript"])
    .map((r) => ({ url: shortUrl(r.url), kb: Math.round((Number(r.wastedBytes) || 0) / 1024) }))
    .filter((r) => r.url && r.kb > 0)
    .sort((a, b) => b.kb - a.kb)
    .slice(0, 6);

  const scriptCpu = rowsOf(audits["bootup-time"])
    .filter((r) => r.url && r.url !== "Unattributable" && String(r.url).split("#")[0] !== pageUrl.split("#")[0])
    .map((r) => ({ url: shortUrl(r.url), ms: Math.round(Number(r.scripting ?? r.total) || 0) }))
    .filter((r) => r.ms > 0)
    .sort((a, b) => b.ms - a.ms)
    .slice(0, 6);

  return { lcpElement, lcpBreakdown, renderBlocking, unusedJs, scriptCpu };
}

/** Runs a real Lighthouse pass via Google's PageSpeed Insights API. */
export async function runPageSpeed(
  url: string,
  strategy: "mobile" | "desktop" = "mobile",
  refresh = false,
): Promise<PageSpeedSnapshot> {
  if (isLocalSite(url)) return unavailable(url, strategy, "PageSpeed requires a publicly accessible website.");
  const cacheKey = strategy + ":" + new URL(url).href;
  const active = pending.get(cacheKey);
  if (active) return active;
  const hit = cache.get(cacheKey);
  // Keep failures briefly so a poll arriving just after completion receives the actual error.
  if (!refresh && hit && Date.now() - hit.at < (hit.payload.ok ? CACHE_TTL_MS : 15_000)) {
    return { ...hit.payload, cached: true };
  }
  const run = measurePageSpeed(url, strategy).then(payload => {
    cache.set(cacheKey, { at: Date.now(), payload });
    return payload;
  }).finally(() => pending.delete(cacheKey));
  pending.set(cacheKey, run);
  return run;
}

async function measurePageSpeed(url: string, strategy: "mobile" | "desktop"): Promise<PageSpeedSnapshot> {
  const key = seoConfig().PAGESPEED_API_KEY;
  const buildParams = (categories: string[]) => {
    const p = new URLSearchParams({ url, strategy, source: "seo-audit-admin" });
    categories.forEach((category) => p.append("category", category));
    if (key) p.set("key", key);
    return p;
  };

  try {
    // Google sometimes answers 429 (quota burst) or 500/503 (its Lighthouse run timed out): ask again,
    // and if all 4 categories time out (PROTOCOL_TIMEOUT), fall back to performance-only.
    let response: Response | null = null;
    const attempts: string[][] = [
      ["performance", "accessibility", "best-practices", "seo"],
      ["performance", "accessibility", "best-practices", "seo"],
      ["performance"],
    ];
    for (let attempt = 0; attempt < attempts.length; attempt++) {
      const p = buildParams(attempts[attempt]);
      response = await fetch(`${PSI_ENDPOINT}?${p.toString()}`, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(120_000),
      });
      if (response.ok || ![429, 500, 502, 503, 504].includes(response.status) || attempt === attempts.length - 1) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 3000 * (attempt + 1)));
    }

    if (!response || !response.ok) {
      const status = response?.status ?? 0;
      await response?.body?.cancel().catch(() => undefined);
      const reason =
        status === 429
          ? "Google PageSpeed quota is used up for now; try again in a few minutes"
          : `Google PageSpeed could not measure this page (HTTP ${status}).`;
      return unavailable(url, strategy, reason);
    }

    const raw = (await response.json()) as {
      lighthouseResult?: {
        categories?: Record<string, { score?: number | null }>;
        audits?: Record<string, unknown>;
      };
      loadingExperience?: { overall_category?: string; metrics?: Record<string, unknown>; initial_record?: { metrics?: Record<string, unknown> } };
    };

    const categories = raw.lighthouseResult?.categories;
    const audits = raw.lighthouseResult?.audits || {};
    if (!categories) {
      return unavailable(url, strategy, "PageSpeed Insights returned no lighthouseResult for this URL");
    }

    const fieldMetrics = (raw.loadingExperience as { metrics?: Record<string, unknown> } | undefined)?.metrics || raw.loadingExperience?.initial_record?.metrics;
    const hasFieldData = Boolean(fieldMetrics && Object.keys(fieldMetrics).length > 0);

    const percentile = (key: string) => {
      const metric = fieldMetrics?.[key];
      if (!metric || typeof metric !== "object" || !("percentile" in metric)) return null;
      const value = metric.percentile;
      return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
    };
    // PSI reports field CLS in hundredths. Lighthouse reports a unitless score.
    const clsHundredths = percentile("CUMULATIVE_LAYOUT_SHIFT_SCORE");

    type ResourceRow = { resourceType?: string; requestCount?: number; transferSize?: number };
    const resourceSummary = (audits["resource-summary"] as { details?: { items?: ResourceRow[] } } | undefined)?.details?.items || [];
    const getResource = (type: string) => resourceSummary.find((item) => item.resourceType === type);
    const resourceKb = (type: string): number | null => {
      const bytes = getResource(type)?.transferSize;
      return bytes ? Math.round(bytes / 1024) : null;
    };

    const payload: PageSpeedSnapshot = {
      ok: true,
      url,
      strategy,
      fetchedAt: new Date().toISOString(),
      cached: false,
      scores: {
        performance: scoreOf(categories, "performance"),
        accessibility: scoreOf(categories, "accessibility"),
        bestPractices: scoreOf(categories, "best-practices"),
        seo: scoreOf(categories, "seo"),
      },
      metrics: {
        fcpMs: num(audits["first-contentful-paint"]),
        lcpMs: num(audits["largest-contentful-paint"]),
        tbtMs: num(audits["total-blocking-time"]),
        ttiMs: num(audits["interactive"]),
        cls: num(audits["cumulative-layout-shift"]),
        siMs: num(audits["speed-index"]),
        ttfbMs: num(audits["server-response-time"]),
        htmlKb: resourceKb("Document"),
        payloadKb: num(audits["total-byte-weight"]) ? Math.round(num(audits["total-byte-weight"])! / 1024) : null,
        totalRequests: getResource("total")?.requestCount ?? null,
        domNodes: num(audits["dom-size"]),
        imageRequests: getResource("Image")?.requestCount ?? null,
        javascriptKb: resourceKb("Script"),
        cssKb: resourceKb("Stylesheet"),
        fontKb: resourceKb("Font"),
        otherKb: resourceKb("Other"),
      },
      fieldData: {
        available: hasFieldData,
        inpMs: percentile("INTERACTION_TO_NEXT_PAINT") ?? percentile("EXPERIMENTAL_INTERACTION_TO_NEXT_PAINT"),
        lcpMs: percentile("LARGEST_CONTENTFUL_PAINT_MS"),
        cls: clsHundredths == null ? null : clsHundredths / 100,
        overall: hasFieldData ? (raw.loadingExperience?.overall_category ?? null) : null,
      },
    };

    payload.diagnostics = readDiagnostics(audits, url);
    return payload;
  } catch (caught) {
    return unavailable(
      url,
      strategy,
      caught instanceof Error && caught.name === "TimeoutError" ? "PageSpeed timed out. Please retry." : "PageSpeed Insights is unreachable right now",
    );
  }
}
