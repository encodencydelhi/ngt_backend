// The one website the SEO tools look at: WEBSITE_URL. Every page fetch is limited to that host so no staff input can
// make this server request another address.
import { type Config, websiteOrigin } from "../env.ts";

export const SITE_NAME = "Namo Gange Trust";
export const SITE_ID = "namo-gange";

const bare = (host: string) => host.toLowerCase().replace(/^www\./, "");

export function siteOrigin(config: Pick<Config, "WEBSITE_URL">): string {
  return websiteOrigin(config);
}

export function siteHost(config: Pick<Config, "WEBSITE_URL">): string {
  return new URL(siteOrigin(config)).hostname;
}

/** True when the URL is on the configured website (with or without www). */
export function isSiteUrl(config: Pick<Config, "WEBSITE_URL">, raw: string): boolean {
  try {
    const url = new URL(raw);
    return ["http:", "https:"].includes(url.protocol) && bare(url.hostname) === bare(siteHost(config)) && !url.username && !url.password;
  } catch {
    return false;
  }
}

/** "/about", "about", "home", "" or a full site URL to a normalized path ("/" for the home page). */
export function toRoutePath(value: string): string {
  let raw = value.trim();
  if (/^https?:\/\//i.test(raw)) {
    try { raw = new URL(raw).pathname; } catch { raw = "/"; }
  }
  raw = raw.split(/[?#]/)[0] ?? "";
  const cleaned = raw.replace(/^\/+|\/+$/g, "");
  if (!cleaned || cleaned === "home" || cleaned === "index") return "/";
  return "/" + cleaned;
}

export function routeUrl(config: Pick<Config, "WEBSITE_URL">, route: string): string {
  const path = toRoutePath(route);
  return siteOrigin(config) + (path === "/" ? "/" : path);
}

export interface SiteResponse {
  url: string;
  finalUrl: string;
  status: number;
  redirected: boolean;
  hops: Array<{ url: string; status: number }>;
  headers: Headers;
  body: string;
  bytes: number;
  elapsedMs: number;
  ttfbMs: number;
  contentType: string | null;
}

const MAX_BODY = 4 * 1024 * 1024;

async function readCapped(response: Response, maxBytes: number): Promise<{ text: string; bytes: number }> {
  if (!response.body) return { text: "", bytes: 0 };
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > maxBytes) {
      await reader.cancel();
      break;
    }
    chunks.push(value);
  }
  return { text: Buffer.concat(chunks).toString("utf8"), bytes };
}

/**
 * GET a page of the configured site. Redirects are followed by hand, at most 5, and only while they stay on the site.
 * Throws when the URL is not on the site; network failures reject with the fetch error.
 */
export async function fetchSitePage(config: Pick<Config, "WEBSITE_URL">, url: string, options: { timeoutMs?: number; method?: "GET" | "HEAD"; userAgent?: string; maxBytes?: number } = {}): Promise<SiteResponse> {
  if (!isSiteUrl(config, url)) throw new Error("Only pages of the configured website can be fetched");
  const started = Date.now();
  const hops: Array<{ url: string; status: number }> = [];
  let current = url;
  for (let hop = 0; hop < 6; hop++) {
    const hopStarted = Date.now();
    const response = await fetch(current, {
      method: options.method ?? "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(options.timeoutMs ?? 15_000),
      headers: { "User-Agent": options.userAgent ?? "NGT-SEO-Audit/1.0 (+site health check)", Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" },
    });
    const ttfbMs = Date.now() - hopStarted;
    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location && hop < 5) {
      hops.push({ url: current, status: response.status });
      const next = new URL(location, current).toString();
      await response.body?.cancel();
      if (!isSiteUrl(config, next)) {
        return { url, finalUrl: next, status: response.status, redirected: true, hops, headers: response.headers, body: "", bytes: 0, elapsedMs: Date.now() - started, ttfbMs, contentType: null };
      }
      current = next;
      continue;
    }
    const { text, bytes } = options.method === "HEAD" ? { text: "", bytes: 0 } : await readCapped(response, options.maxBytes ?? MAX_BODY);
    hops.push({ url: current, status: response.status });
    return {
      url, finalUrl: current, status: response.status, redirected: hops.length > 1, hops, headers: response.headers,
      body: text, bytes, elapsedMs: Date.now() - started, ttfbMs, contentType: response.headers.get("content-type"),
    };
  }
  throw new Error("Too many redirects");
}
