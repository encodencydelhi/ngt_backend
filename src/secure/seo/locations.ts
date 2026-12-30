import { Router } from "express";
import { z } from "zod";
import { HttpError, parse } from "../http.ts";
import { ip, limit } from "../rate.ts";
import { audit, database, live } from "../store.ts";
import { text } from "../validation.ts";
import { locationPath, locationSlug } from "./locationPath.ts";
import { listedPlacePages, placeIndexes } from "./places.ts";
import { type LocationRow, locationSample } from "./audit/auditSample.ts";
import type { AuditedLocations } from "./audit/sitemapRoutes.ts";
import type { Auth } from "./routes.ts";
import { listedTopicPages, topicPageIndexes } from "./topicPages.ts";
import type { ReadTopics } from "./topics.ts";

const slug = z.string().max(120).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const empty = z.strictObject({});
const fields = z.strictObject({
  slug, service: text(2, 90), city: text(2, 80), title: text(2, 65), description: text(10, 155),
  content: z.string().trim().min(40).max(8000), published: z.boolean(),
});
type Location = z.infer<typeof fields> & { revision: number; updatedAt: Date; topic?: string };
const locations = () => database().collection<Location & { _id: string }>("ngt_seo_locations");
/** The pages of places (places.ts) and of topics in a place (topicPages.ts) share the collection and its addresses. Here only a service in a city is read or changed. */
const servicePage = { level: { $exists: false }, topic: { $exists: false }, ...live };
/** What search engines may list: every published service page, and the other pages with enough text of their own */
const listed = { published: true, $or: [servicePage, { listed: true }] };

export async function locationIndexes() {
  await Promise.all([locations().createIndex({ published: 1, service: 1, city: 1 }), placeIndexes(), topicPageIndexes()]);
}

/** Whether an address of the website is a location page, and whether visitors can open it now */
export async function locationState(path: string): Promise<"published" | "hidden" | null> {
  const at = locationSlug(path);
  const page = at && await locations().findOne({ _id: at.slug }, { projection: { published: 1, service: 1 } });
  if (!page) return at?.service ? "hidden" : null;
  return page.published && locationPath({ slug: page._id, service: page.service }) === path ? "published" : "hidden";
}

export async function publishedLocations(readTopics: ReadTopics) {
  const rows = await locations().find(listed, { projection: { _id: 0, slug: 1, updatedAt: 1, topic: 1, service: 1 } }).toArray();
  // A page about a mission or an event that is not on the website now answers 404, so it is not in the sitemap either
  const isPath = (topic?: string) => topic?.startsWith("/");
  const topics = rows.some(({ topic }) => isPath(topic)) ? await readTopics() : undefined;
  return rows.flatMap(({ updatedAt, topic, ...page }) => topic && isPath(topic) && !topics?.has(topic) ? [] : [{ path: locationPath(page), updatedAt }]);
}

/** Which of the location pages that search engines may list an audit reads */
export async function auditedLocations(): Promise<AuditedLocations> {
  const found = await database().collection<Omit<LocationRow, "path"> & { slug: string; service?: string }>("ngt_seo_locations")
    .find(listed, { projection: { slug: 1, service: 1, level: 1, topic: 1, place: 1, ancestors: 1 } }).toArray();
  const rows = found.map((row) => ({ ...row, path: locationPath(row) }));
  return { all: new Set(rows.map(({ path }) => path)), chosen: new Set(locationSample(rows).map(({ path }) => path)) };
}

/** The published location pages with their text, for the SEO writer */
export async function publishedLocationPages() {
  const [services, ...others] = await Promise.all([
    locations().find({ ...servicePage, published: true }, { projection: { _id: 0, slug: 1, service: 1, title: 1, description: 1, content: 1 } }).limit(500).toArray(),
    listedPlacePages(), listedTopicPages(),
  ]);
  return [...services, ...others.flat()].map((page) => ({ path: locationPath(page), slug: page.slug, title: page.title, description: page.description, content: page.content }));
}

export function createSeoLocations(auth: Auth) {
  const router = Router();
  router.get("/public/locations/:slug", async (req, res) => {
    await limit(req, "location-page", ip(req), 120, 15 * 60_000);
    parse(empty, req.query);
    const params = parse(z.strictObject({ slug }), req.params);
    const page = await locations().findOne({ ...servicePage, _id: params.slug, published: true });
    if (!page) throw new HttpError(404, "Location page not found");
    const related = await locations().find({ published: true, service: page.service, _id: { $ne: page._id } },
      { projection: { _id: 0, slug: 1, city: 1 } }).sort({ city: 1 }).limit(24).toArray();
    const { service, city, title, description, content } = page;
    res.set("Cache-Control", "no-store").json({ success: true, data: { service, city, title, description, content, related } });
  });

  router.get("/seo-audit/locations", ...auth.requirePermission("seo.read"), async (req, res) => {
    parse(empty, req.query);
    const pages = await locations().find(servicePage, { projection: { _id: 0 } }).sort({ service: 1, city: 1 }).toArray();
    res.json({ success: true, data: pages });
  });

  router.post("/seo-audit/locations", ...auth.requirePermission("seo.manage"), async (req, res) => {
    parse(empty, req.query);
    const { revision, ...input } = parse(fields.extend({ revision: z.number().int().min(0).max(1_000_000) }), req.body);
    const next = { ...input, revision: revision + 1, updatedAt: new Date() };
    const conflict = new HttpError(409, "This URL already exists or the page has changed. Reload before editing.");
    if (revision === 0) {
      try {
        await locations().insertOne({ _id: input.slug, ...next });
      } catch (error) {
        if (error && typeof error === "object" && "code" in error && error.code === 11000) throw conflict;
        throw error;
      }
    } else {
      const previous = await locations().findOneAndUpdate({ ...servicePage, _id: input.slug, revision }, { $set: next });
      if (!previous) throw conflict;
    }
    await audit(req, "SEO_LOCATION_SAVED", "seo_location", input.slug, { revision }, { revision: next.revision, published: next.published });
    res.json({ success: true, data: next });
  });
  return router;
}
