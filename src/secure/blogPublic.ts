import { Router } from "express";
import { z } from "zod";
import { parse } from "./http.ts";
import { ip, limit as rateLimit } from "./rate.ts";
import { sanitizeRichHtml } from "./richHtml.ts";
import { database, live } from "./store.ts";

const listQuery = z.strictObject({
  page: z.coerce.number().int().min(1).max(1000).optional(),
  limit: z.coerce.number().int().min(1).max(1000).optional(),
  q: z.string().trim().max(200).optional(),
  category: z.string().trim().max(120).optional(),
  language: z.string().trim().max(60).optional(),
  sort: z.enum(["latest", "oldest", "popular"]).optional(),
  featured: z.enum(["true", "false"]).optional(),
  expertInsight: z.enum(["true", "false"]).optional(),
  editorsPick: z.enum(["true", "false"]).optional(),
  tag: z.string().trim().max(80).optional(),
});

const empty = z.strictObject({});
const slugParam = z.string().trim().toLowerCase().max(180).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

const ACTIVE_STATUS = {
  $or: [{ status: { $in: ["Active", "active"] } }, { status: { $exists: false } }],
};

const PUBLIC_PROJECTION = {
  _id: 1,
  title: 1,
  slug: 1,
  category: 1,
  author: 1,
  authorRole: 1,
  authorBio: 1,
  language: 1,
  readingTime: 1,
  excerpt: 1,
  description: 1,
  sections: 1,
  relatedMissionName: 1,
  relatedMissionHref: 1,
  image: 1,
  image_alt: 1,
  imageAlt: 1,
  bannerImage: 1,
  bannerImageAlt: 1,
  tags: 1,
  views: 1,
  featured: 1,
  isEditorsPick: 1,
  isExpertInsight: 1,
  isAwareness: 1,
  seo: 1,
  publishedAt: 1,
  status: 1,
  createdAt: 1,
  updatedAt: 1,
};

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function formatPublicBlog(item: Record<string, unknown>) {
  const description = typeof item.description === "string" && item.description.includes("<")
    ? sanitizeRichHtml(item.description)
    : item.description;
  return {
    ...item,
    status: item.status ?? "Active",
    image_alt: item.image_alt ?? item.imageAlt ?? "",
    language: item.language ?? "English / Hindi",
    views: typeof item.views === "number" ? item.views : 0,
    tags: Array.isArray(item.tags) ? item.tags : [],
    sections: Array.isArray(item.sections) ? item.sections : [],
    description,
  };
}

export function createBlogPublic() {
  const router = Router();
  const blogs = () => database().collection<Record<string, unknown>>("blogs");

  router.get("/blog", async (req, res) => {
    await rateLimit(req, "public-content:/blog", ip(req), 120, 15 * 60_000);
    const q = parse(listQuery, req.query);
    const size = q.limit ?? 1000;
    const page = q.page ?? 1;
    const skip = (page - 1) * size;

    const conditions: Record<string, unknown>[] = [{ ...live }, ACTIVE_STATUS];

    if (q.q) {
      const rx = new RegExp(escapeRegex(q.q), "i");
      conditions.push({
        $or: [
          { title: rx },
          { excerpt: rx },
          { description: rx },
          { category: rx },
          { author: rx },
          { tags: rx },
        ],
      });
    }

    if (q.category && q.category.toLowerCase() !== "all") {
      conditions.push({ category: new RegExp(`^${escapeRegex(q.category)}$`, "i") });
    }

    if (q.language && q.language.toLowerCase() !== "all") {
      conditions.push({
        $or: [
          { language: new RegExp(escapeRegex(q.language), "i") },
          ...(q.language.toLowerCase().includes("english") ? [{ language: { $exists: false } }] : []),
        ],
      });
    }

    if (q.featured === "true") conditions.push({ featured: true });
    if (q.featured === "false") conditions.push({ featured: { $ne: true } });
    if (q.expertInsight === "true") conditions.push({ isExpertInsight: true });
    if (q.editorsPick === "true") conditions.push({ isEditorsPick: true });
    if (q.tag) conditions.push({ tags: new RegExp(`^${escapeRegex(q.tag)}$`, "i") });

    const filter = conditions.length === 1 ? conditions[0] : { $and: conditions };
    const sortSpec: Record<string, 1 | -1> =
      q.sort === "oldest"
        ? { publishedAt: 1, createdAt: 1 }
        : q.sort === "popular"
          ? { views: -1, publishedAt: -1, createdAt: -1 }
          : { publishedAt: -1, createdAt: -1 };

    const [items, total] = await Promise.all([
      blogs().find(filter, { projection: PUBLIC_PROJECTION }).sort(sortSpec).skip(skip).limit(size).toArray(),
      blogs().countDocuments(filter),
    ]);

    const hasQuery = Object.keys(req.query).length > 0;
    if (!hasQuery) {
      res.json({
        success: true,
        data: items.map(formatPublicBlog),
      });
      return;
    }

    res.json({
      success: true,
      data: items.map(formatPublicBlog),
      total,
      page,
      limit: size,
      totalPages: Math.max(1, Math.ceil(total / size)),
    });
  });

  router.get("/blog/slug/:slug", async (req, res) => {
    await rateLimit(req, "public-content:/blog/slug", ip(req), 180, 15 * 60_000);
    parse(empty, req.query);
    const slug = parse(slugParam, req.params.slug);

    const updated = await blogs().findOneAndUpdate(
      { slug, ...live, ...ACTIVE_STATUS },
      { $inc: { views: 1 } as never },
      { returnDocument: "after", projection: PUBLIC_PROJECTION },
    );

    if (!updated) {
      res.status(404).json({ success: false, message: "Article not found" });
      return;
    }

    const relatedFilter: Record<string, unknown> = {
      ...live,
      ...ACTIVE_STATUS,
      slug: { $ne: slug },
      ...(updated.category ? { category: updated.category } : {}),
    };

    const relatedCursor = blogs()
      .find(relatedFilter, { projection: PUBLIC_PROJECTION })
      .sort({ publishedAt: -1, createdAt: -1 })
      .limit(4);
    let related = await relatedCursor.toArray();

    if (related.length < 4) {
      const excludeSlugs = [slug, ...related.map(r => String(r.slug ?? ""))];
      const fallback = await blogs()
        .find({ ...live, ...ACTIVE_STATUS, slug: { $nin: excludeSlugs } }, { projection: PUBLIC_PROJECTION })
        .sort({ publishedAt: -1, createdAt: -1 })
        .limit(4 - related.length)
        .toArray();
      related = [...related, ...fallback];
    }

    res.json({
      success: true,
      data: formatPublicBlog(updated),
      related: related.map(formatPublicBlog),
    });
  });

  return router;
}
