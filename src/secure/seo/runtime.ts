// The validated configuration the SEO modules read (set once when the SEO routers are created).
import type { Config } from "../env.ts";
import { configureSeoSite } from "./audit/seoSite.ts";

let current: Config | null = null;

export function configureSeo(config: Config) {
  current = config;
  const local = config.NODE_ENV === "development" && config.WEBSITE_URL_LOCAL;
  if (local && !["localhost", "127.0.0.1", "[::1]"].includes(new URL(local).hostname)) {
    throw new Error("WEBSITE_URL_LOCAL must be a loopback origin");
  }
  configureSeoSite(local || config.WEBSITE_URL || "");
}

export function seoConfig(): Config {
  if (!current) throw new Error("SEO module is not configured");
  return current;
}

/** GSC property: GSC_SITE_URL, else the website origin as a URL-prefix property. */
export function searchConsoleSite(config: Config = seoConfig()): string | null {
  if (config.GSC_SITE_URL) return config.GSC_SITE_URL;
  return config.WEBSITE_URL ? config.WEBSITE_URL + "/" : null;
}
