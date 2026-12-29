import { Router } from "express";
import { z } from "zod";
import { HttpError, parse } from "../http.ts";
import { ip, limit } from "../rate.ts";
import { audit, database } from "../store.ts";
import { text } from "../validation.ts";
import type { Auth } from "./routes.ts";

const slug = z.string().max(120).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const empty = z.strictObject({});
const fields = z.strictObject({
  slug, service: text(2, 90), city: text(2, 80), title: text(2, 65), description: text(10, 155),
  content: z.string().trim().min(40).max(8000), published: z.boolean(),
});
type Location = z.infer<typeof fields> & { revision: number; updatedAt: Date };
const locations = () => database().collection<Location & { _id: string }>("ngt_seo_locations");

export async function locationIndexes() {
  await locations().createIndex({ published: 1, service: 1, city: 1 });
}

export async function publishedLocationExists(path: string) {
  const result = slug.safeParse(path.slice("/locations/".length));
  return result.success && Boolean(await locations().findOne({ _id: result.data, published: true }, { projection: { _id: 1 } }));
}

export function publishedLocations() {
  return locations().find({ published: true }, { projection: { _id: 0, slug: 1, updatedAt: 1 } }).toArray();
}

/** The published location pages with their text, for the SEO writer */
export function publishedLocationPages() {
  return locations().find({ published: true }, { projection: { _id: 0, slug: 1, title: 1, description: 1, content: 1 } }).limit(500).toArray();
}

export function createSeoLocations(auth: Auth) {
  const router = Router();
  router.get("/public/locations/:slug", async (req, res) => {
    await limit(req, "location-page", ip(req), 120, 15 * 60_000);
    parse(empty, req.query);
    const params = parse(z.strictObject({ slug }), req.params);
    const page = await locations().findOne({ _id: params.slug, published: true });
    if (!page) throw new HttpError(404, "Location page not found");
    const related = await locations().find({ published: true, service: page.service, _id: { $ne: page._id } },
      { projection: { _id: 0, slug: 1, city: 1 } }).sort({ city: 1 }).limit(24).toArray();
    const { service, city, title, description, content } = page;
    res.set("Cache-Control", "no-store").json({ success: true, data: { service, city, title, description, content, related } });
  });

  router.get("/seo-audit/locations", ...auth.requirePermission("seo.read"), async (req, res) => {
    parse(empty, req.query);
    const pages = await locations().find({}, { projection: { _id: 0 } }).sort({ service: 1, city: 1 }).toArray();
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
      const previous = await locations().findOneAndUpdate({ _id: input.slug, revision }, { $set: next });
      if (!previous) throw conflict;
    }
    await audit(req, "SEO_LOCATION_SAVED", "seo_location", input.slug, { revision }, { revision: next.revision, published: next.published });
    res.json({ success: true, data: next });
  });
  return router;
}
