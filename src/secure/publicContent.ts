import { publishedLocations } from "./seo/locations.ts";
import type { ReadTopics } from "./seo/topics.ts";
import { Router } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { parse } from "./http.ts";
import { ip, limit as rateLimit } from "./rate.ts";
import { database } from "./store.ts";
import { sanitizeRichHtml } from "./richHtml.ts";
import donationCatalog from "./donation-catalog.json" with { type: "json" };

const pageQuery = z.strictObject({
  page: z.coerce.number().int().min(1).max(1000).optional(),
  limit: z.coerce.number().int().min(1).max(1000).optional(),
});
const galleryQuery = z.strictObject({
  t: z
    .string()
    .regex(/^\d{1,16}$/)
    .optional(),
  page: z.coerce.number().int().min(1).max(1000).optional(),
  limit: z.coerce.number().int().min(1).max(1000).optional(),
});
const defaultLimit = 1000;

type PublicRead = {
  path: string;
  collection: string;
  key: "gallery" | "data";
  fields: string[];
  defaults?: Record<string, unknown>;
  images?: "images" | "pages_images";
  detailPrefix?: "obj" | "ini" | "alb";
};

// Keep the legacy collection, public fields, sort order and defaults. Website
// content lists expose active rows, including older rows with the default status.
const reads: PublicRead[] = [
  {
    path: "/galleryimage",
    collection: "galleryimages",
    key: "gallery",
    fields: ["images", "image_alt", "category", "slug"],
    images: "images",
    detailPrefix: "alb",
  },
  {
    path: "/blog",
    collection: "blogs",
    key: "data",
    fields: ["title", "slug", "category", "author", "image", "image_alt", "imageAlt", "description"],
    defaults: { image_alt: "" },
  },
  {
    path: "/faq",
    collection: "faqs",
    key: "data",
    fields: ["question", "answer", "category"],
    defaults: { category: "General" },
  },
  {
    path: "/objectives",
    collection: "objectives",
    key: "data",
    fields: ["title", "slug", "desc", "image", "image_alt", "logo", "logo_alt", "link", "meta_desc"],
    detailPrefix: "obj",
  },
  {
    path: "/initiatives",
    collection: "initiatives",
    key: "data",
    fields: ["title", "slug", "link", "desc", "page_description", "image", "image_alt", "logo_alt", "pages_images", "objective_catagory"],
    defaults: { link: "", page_description: "" },
    images: "pages_images",
    detailPrefix: "ini",
  },
  {
    path: "/social-media/get",
    collection: "socialmedias",
    key: "data",
    fields: ["facebook", "instagram", "twitter", "linkedin", "youtube", "whatsappNumber", "whatsappMessage", "callNumber", "callNumber2", "mail", "mail2", "address"],
  },
];

function publicImages(value: unknown) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return value;
  return value.map((item: unknown) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return item;
    const { _id = new ObjectId(), url, alt = "" } = item as Record<string, unknown>;
    return { _id, url, alt };
  });
}

export function createPublicContent(readTopics: ReadTopics) {
  const router = Router();
  for (const read of reads) {
    const projection = Object.fromEntries(["_id", "status", "createdAt", "updatedAt", ...read.fields].map(field => [field, 1]));
    router.get(read.path, async (req, res) => {
      await rateLimit(req, "public-content:" + read.path, ip(req), 120, 15 * 60_000);
      const q = parse(read.key === "gallery" ? galleryQuery : pageQuery, req.query);
      const size = q.limit ?? defaultLimit;
      const skip = ((q.page ?? 1) - 1) * size;
      const filter = read.path === "/social-media/get" ? {} : {
        deletedAt: null,
        ...(read.path === "/faq" && { visibility: { $in: [null, "Public"] } }),
        $or: [{ status: { $in: ["Active", "active"] } }, { status: { $exists: false } }],
      };
      const items = await database().collection<Record<string, unknown>>(read.collection).find(filter, { projection }).sort(read.path === "/faq" ? { order: 1, createdAt: -1, _id: -1 } : { createdAt: -1 }).skip(skip).limit(size).toArray();
      const defaults = { status: "Active", ...read.defaults };
      const hidden = read.detailPrefix && items.length ? new Set((await database().collection<{ key: string }>("ngt_site_pages").find({
        key: { $in: items.map(item => read.detailPrefix + String(item._id)) },
        $or: [{ "publish.status": "Draft" }, { "publish.visibility": "Private" }],
      }, { projection: { key: 1 } }).toArray()).map(page => page.key)) : new Set<string>();
      const data = items.filter(item => !hidden.has(read.detailPrefix + String(item._id))).map(item => {
        // The legacy Mongoose read filled only missing fields, not explicit nulls.
        for (const [field, value] of Object.entries(defaults)) {
          if (item[field] === undefined) item[field] = value;
        }
        if (read.images) item[read.images] = publicImages(item[read.images]);
        for (const field of ["description", "desc", "page_description", "answer"]) {
          const value = item[field];
          if (typeof value === "string" && value.includes("<")) item[field] = sanitizeRichHtml(value);
        }
        return item;
      });
      res.json({ success: true, [read.key]: data });
    });
  }
  router.get("/public/sitemap-entries", async (req, res) => {
    await rateLimit(req, "public-content:/public/sitemap-entries", ip(req), 120, 15 * 60_000);
    const activeFilter = { deletedAt: null, $or: [{ status: { $in: ["Active", "active"] } }, { status: { $exists: false } }] };
    const [blogs, initiatives, objectives, gallery, hiddenPages, locations] = await Promise.all([
      database().collection<{ slug?: string; updatedAt?: Date }>("blogs").find(activeFilter, { projection: { slug: 1, updatedAt: 1 } }).toArray(),
      database().collection<{ _id: ObjectId; slug?: string; updatedAt?: Date }>("initiatives").find(activeFilter, { projection: { slug: 1, updatedAt: 1 } }).toArray(),
      database().collection<{ _id: ObjectId; slug?: string; updatedAt?: Date }>("objectives").find(activeFilter, { projection: { slug: 1, updatedAt: 1 } }).toArray(),
      database().collection<{ _id: ObjectId; slug?: string; updatedAt?: Date }>("galleryimages").find(activeFilter, { projection: { slug: 1, updatedAt: 1 } }).toArray(),
      database().collection<{ key: string }>("ngt_site_pages").find(
        { $or: [{ "publish.status": "Draft" }, { "publish.visibility": "Private" }] },
        { projection: { key: 1 } },
      ).toArray(),
      publishedLocations(readTopics),
    ]);
    const hidden = new Set(hiddenPages.map(p => p.key));
    const entries: Array<{ path: string; updatedAt?: string }> = [];
    const push = (path: string, updatedAt?: Date) => {
      entries.push({ path, ...(updatedAt instanceof Date && { updatedAt: updatedAt.toISOString() }) });
    };
    for (const item of locations) push(item.path, item.updatedAt);
    for (const item of blogs) if (item.slug) push(`/communication/blog/${item.slug}`, item.updatedAt);
    for (const item of initiatives) if (item.slug && !hidden.has("ini" + String(item._id))) push(`/initiatives/${item.slug}`, item.updatedAt);
    for (const item of objectives) if (item.slug && !hidden.has("obj" + String(item._id))) push(`/objectives/${item.slug}`, item.updatedAt);
    for (const item of gallery) if (item.slug && !hidden.has("alb" + String(item._id))) push(`/gallery/photos/${item.slug}`, item.updatedAt);
    for (const item of donationCatalog) if (item.status === "Active" && item.slug) push(`/donate/${item.slug}`);
    res.json({ success: true, entries });
  });

  return router;
}
