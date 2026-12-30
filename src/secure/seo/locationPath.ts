import { publicPages } from "./publicPages.ts";

export const DIRECTORY_PATH = "/locations";
/** First parts of the website's own addresses. A place with such a name gets a longer address. */
const OWN = new Set(["api", "auth", "gallery", "initiatives", "join", "locations", "objectives", "public", "uploads", ...[...publicPages].map((path) => path.split("/")[1])]);
export const isOwnAddress = (slug: string) => OWN.has(slug);

/** Pages of places and of topics are at the root. A service page written by hand keeps its older address, which can be known to search engines. */
export const locationPath = ({ slug, service }: { slug: string; service?: unknown }) => (service ? DIRECTORY_PATH + "/" : "/") + slug;

/** The slug in an address that can be a location page */
export function locationSlug(path: string): { slug: string; service: boolean } | null {
  const [, folder, slug] = /^\/(locations\/)?([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(path) ?? [];
  return !slug || slug.length > 120 || (!folder && isOwnAddress(slug)) ? null : { slug, service: Boolean(folder) };
}
