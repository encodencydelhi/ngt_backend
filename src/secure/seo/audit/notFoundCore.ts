// Matching a missing address to the closest live page (pure functions ported from the Moksha Sewa audit).
import { isValidFromPath, normalizeFromPath } from "./redirectsExport.ts";
import { getSiteHost, getSiteOrigin } from "./seoSite.ts";

export const MAX_TRACKED = 5000;
export const MAX_REFERRERS = 15;
/** Used by the admin-triggered matcher only: below this similarity no redirect is created */
export const AUTO_MIN_CONFIDENCE = 0.6;

export function normalizeMissingPath(raw: string): string | null {
  let p = (raw || "").trim();
  try {
    if (/^https?:\/\//i.test(p)) {
      const u = new URL(p);
      if (u.hostname.replace(/^www\./, "") !== getSiteHost().replace(/^www\./, "")) return null;
      p = u.pathname;
    }
  } catch {
    return null;
  }
  // the query / hash is dropped; what remains must be a plain path (no wildcard, placeholder, backslash, control char ...)
  p = normalizeFromPath(p);
  if (p === "/" || !isValidFromPath(p)) return null;
  // static assets and well-known bot probes are noise, not pages
  if (/\.(png|jpe?g|gif|webp|svg|ico|css|js|map|woff2?|ttf|txt|xml|json|php|asp|env)$/i.test(p)) return null;
  return p;
}

// ---- proof that the origin really answers 404/410 for a path (a client report alone is never trusted) ----
const verifyCache = new Map<string, { at: number; missing: boolean }>();
let budgetWindow = 0;
let budgetCount = 0;
const VERIFY_TTL_MS = 10 * 60 * 1000;
const VERIFY_PER_MINUTE = 30;

export async function originAnswersMissing(path: string): Promise<boolean> {
  const hit = verifyCache.get(path);
  if (hit && Date.now() - hit.at < VERIFY_TTL_MS) return hit.missing;
  const now = Date.now();
  if (now - budgetWindow > 60_000) {
    budgetWindow = now;
    budgetCount = 0;
  }
  if (++budgetCount > VERIFY_PER_MINUTE) return false; // fail closed
  let missing = false;
  try {
    const origin = getSiteOrigin();
    const url = new URL(path, origin);
    if (url.origin !== new URL(origin).origin) return false;
    const res = await fetch(url, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(4000) });
    missing = res.status === 404 || res.status === 410;
  } catch {
    missing = false;
  }
  if (verifyCache.size > 2000) verifyCache.clear();
  verifyCache.set(path, { at: Date.now(), missing });
  return missing;
}

export function cleanReferrer(raw: string): string {
  if (!raw) return "";
  try {
    const u = new URL(raw);
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    return `${u.protocol}//${u.host}${u.pathname}`.slice(0, 512);
  } catch {
    return "";
  }
}

/** Words of a path, with a plural "s" dropped so /service and /services match */
const words = (p: string) => (p.toLowerCase().match(/[a-z0-9]+/g) || []).filter((w) => w.length > 1).map((w) => (w.length > 3 ? w.replace(/s$/, "") : w));

/** Similarity of two paths: share of words in common, boosted when one slug contains the other */
export function pathSimilarity(a: string, b: string): number {
  const wa = new Set(words(a));
  const wb = new Set(words(b));
  if (!wa.size || !wb.size) return 0;
  let common = 0;
  wa.forEach((w) => {
    if (wb.has(w)) common += 1;
  });
  const jaccard = common / (wa.size + wb.size - common);
  const last = (p: string) => p.split("/").filter(Boolean).pop() || "";
  const la = last(a);
  const lb = last(b);
  const contained = la.length > 3 && lb.length > 3 && (la.includes(lb) || lb.includes(la)) ? 0.25 : 0;
  return Math.min(1, jaccard + contained);
}

/** Live (HTTP 200, indexable) page paths from the latest crawl */
export function bestMatch(missing: string, live: string[]): { path: string; confidence: number } | null {
  let best: { path: string; confidence: number } | null = null;
  for (const l of live) {
    if (l === "/" || l === missing) continue;
    const c = pathSimilarity(missing, l);
    if (c > (best?.confidence ?? 0)) best = { path: l, confidence: Math.round(c * 100) / 100 };
  }
  return best;
}

