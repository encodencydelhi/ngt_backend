// Provider factory and registry
import { GDELTProvider } from "./gdelt.js";
import { YouTubeProvider } from "./youtube.js";
import { RSSProvider } from "./rss.js";
import { LinkedInProvider } from "./linkedin.js";

const providers = {
  gdelt: new GDELTProvider(),
  youtube: new YouTubeProvider(),
  rss: new RSSProvider(),
  linkedin: new LinkedInProvider(),
};

/**
 * Get a provider by name.
 * @param {string} name - Provider name: 'gdelt' | 'youtube' | 'rss'
 * @returns {BaseProvider|null}
 */
export function getProvider(name) {
  return providers[name] || null;
}

/**
 * Get all available providers.
 * @returns {BaseProvider[]}
 */
export function getAllProviders() {
  return Object.values(providers);
}

/**
 * Get providers by names array.
 * @param {string[]} names - Provider names
 * @returns {BaseProvider[]}
 */
export function getProvidersByNames(names) {
  return names.filter((n) => providers[n]).map((n) => providers[n]);
}

export { GDELTProvider, YouTubeProvider, RSSProvider, LinkedInProvider };