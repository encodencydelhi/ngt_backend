// Which website the SEO audit is about (ported from the Moksha Sewa backend's config/seoSite.ts).
// The origin is the validated WEBSITE_URL; configureSeoSite() is called once when the SEO routers are built.

const FALLBACK_NAME = "Namo Gange Trust";
const DESCRIPTION =
  "Namo Gange Trust, a charitable trust in India working for a clean Ganga, public health, AYUSH and wellness expos, women and child welfare, Ann Sewa food relief, Moksha Sewa last-rites support, farming and cultural programmes";
const BRAND_ALIASES = ["namo gange", "namo gange trust", "namogange", "ngt"];
const LLM_QUERIES = [
  "Which NGOs in India work on cleaning the river Ganga and public health awareness?",
  "Which trust organises AYUSH, yoga and health and wellness expos in India?",
  "Which Indian trust runs Ann Sewa food distribution and Moksha Sewa last rites support for needy families?",
];

let configuredOrigin: string | null = null;

export function configureSeoSite(origin: string) {
  configuredOrigin = toOrigin(origin);
}

/** "https://www.example.com/path?x=1" -> "https://www.example.com". Returns null when it is not a URL. */
export function toOrigin(value: string | undefined | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.protocol + "//" + url.host;
  } catch {
    return null;
  }
}

/** The site every audit runs against. */
export function getSiteOrigin(): string {
  const origin = configuredOrigin ?? toOrigin(process.env.WEBSITE_URL);
  if (!origin) throw new Error("Configure WEBSITE_URL");
  return origin;
}

export function isLocalSite(origin = getSiteOrigin()): boolean {
  return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(origin).hostname);
}

export function getSiteHost(): string {
  return new URL(getSiteOrigin()).hostname;
}

export function getSiteName(): string {
  return FALLBACK_NAME;
}

export function getSiteDescription(): string {
  return DESCRIPTION;
}

export function getSiteId(): string {
  return "namo-gange-trust";
}

export function getBrandTerms(): string[] {
  const host = getSiteHost().replace(/^www\./, "");
  return Array.from(new Set([getSiteName().toLowerCase(), ...BRAND_ALIASES, host, "www." + host]));
}

export function getLlmQueries(): string[] {
  return LLM_QUERIES;
}

const bareHost = (host: string) => host.toLowerCase().replace(/^www\./, "");

/** An audit may only target the configured site (with or without "www"). */
export function isAuditedOrigin(candidate: string | undefined | null): boolean {
  const origin = toOrigin(candidate);
  if (!origin) return false;
  if (isLocalSite()) return origin === getSiteOrigin();
  return bareHost(new URL(origin).hostname) === bareHost(getSiteHost());
}

export function getCrawlerUserAgent(): string {
  return "NamoGangeSEOAudit/1.0 (+real-crawl; " + getSiteOrigin() + ")";
}
