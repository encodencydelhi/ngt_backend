import { Router } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import type { createAuth, Permission } from "./auth.ts";
import { HttpError, parse } from "./http.ts";
import { ip, limit as rateLimit } from "./rate.ts";
import { audit, database, live } from "./store.ts";
import { objectId, text } from "./validation.ts";

/**
 * Blog categories (admin: Blogs → Categories; website: category cards, filters, category pages and the public forms).
 * Posts keep the category's name, so renaming a category renames it on its live posts in the same request.
 * The five editorial pillars of the handoff are the fallback while no category is published.
 */
export const defaultBlogCategories = [
  "Women's Empowerment", "Health & Holistic Wellness", "Nature & Environment", "Kala & Sanskriti", "Humanitarian Services",
] as const;

type CategoryRow = {
  _id: ObjectId;
  name: string;
  slug: string;
  /** Set only while the row is live, so an archived category frees its name and slug (unique sparse indexes) */
  liveName?: string;
  liveSlug?: string;
  shortDescription?: string;
  description?: string;
  parentCategory?: string;
  icon?: string;
  image?: string;
  bannerImage?: string;
  displayInNavigation: boolean;
  menuLabel?: string;
  menuPosition?: number;
  order: number;
  featured: boolean;
  color?: string;
  visibility: "Published" | "Hidden";
  seo: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
  deletedBy?: ObjectId | null;
};

const categories = () => database().collection<CategoryRow>("blog_categories");
const blogs = () => database().collection<{ category?: string; status?: string; deletedAt?: Date | null; updatedAt?: Date }>("blogs");

const empty = z.strictObject({});
const idParams = z.strictObject({ id: objectId });
const slug = z.string().trim().toLowerCase().min(2).max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const optional = (max: number) => z.preprocess(value => typeof value === "string" && !value.trim() ? undefined : value, text(1, max).optional());
const longOptional = (max: number) => z.preprocess(value => typeof value === "string" && !value.trim() ? undefined : value,
  z.string().max(max * 2).transform(value => value.replace(/\r\n?/g, "\n").trim()).pipe(z.string().max(max)).optional());
const link = z.preprocess(value => typeof value === "string" && !value.trim() ? undefined : value, z.string().trim().max(2048).refine(value => {
  if (/^\/(?![/\\])[^\s\\]*$/.test(value)) return true;
  const url = URL.parse(value);
  return Boolean(url && url.protocol === "https:" && !url.username && !url.password);
}, "Use a site path or an https:// link").optional());

const seoInput = z.strictObject({
  metaTitle: optional(160), metaDescription: optional(320), metaKeywords: optional(300), canonicalUrl: link,
  schemaEnabled: z.boolean().optional(), ogImage: link, ogTitle: optional(160), ogDescription: optional(320),
});

const categoryInput = z.strictObject({
  name: text(2, 100),
  slug: slug.optional(),
  shortDescription: longOptional(160),
  description: longOptional(2000),
  parentCategory: optional(100),
  icon: link,
  image: link,
  bannerImage: link,
  displayInNavigation: z.boolean().default(true),
  menuLabel: optional(60),
  menuPosition: z.number().int().min(0).max(1000).optional(),
  order: z.number().int().min(0).max(1000).default(0),
  featured: z.boolean().default(false),
  color: z.preprocess(value => value === "" ? undefined : value, z.string().regex(/^#[0-9a-fA-F]{6}$/).optional()),
  visibility: z.enum(["Published", "Hidden"]).default("Published"),
  seo: seoInput.default({}),
});

const optionalFields = ["shortDescription", "description", "parentCategory", "icon", "image", "bannerImage", "menuLabel", "menuPosition", "color"] as const;

function toSlug(value: string) {
  return value.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/&/g, " ").replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "").slice(0, 100).replace(/-+$/g, "");
}

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const sameName = (name: string) => new RegExp("^" + escapeRegex(name) + "$", "i");
const duplicate = (error: unknown) => Boolean(error && typeof error === "object" && "code" in error && error.code === 11000);
const publishedPosts = { ...live, $or: [{ status: { $in: ["Active", "active"] } }, { status: { $exists: false } }] };

export async function blogCategoryIndexes() {
  await Promise.all([
    categories().createIndex({ liveSlug: 1 }, { unique: true, sparse: true }),
    categories().createIndex({ liveName: 1 }, { unique: true, sparse: true }),
    categories().createIndex({ deletedAt: 1, visibility: 1, order: 1 }),
  ]);
}

/** Category names the public blog forms accept: the published categories, or the five pillars while none is published */
export async function publicBlogCategoryNames(): Promise<string[]> {
  const rows = await categories().find({ ...live, visibility: "Published" }, { projection: { name: 1 } }).sort({ order: 1, name: 1 }).limit(200).toArray();
  return rows.length ? rows.map(row => row.name) : [...defaultBlogCategories];
}

async function postCounts(filter: Record<string, unknown>) {
  const rows = await database().collection("blogs").aggregate<{ _id: string; count: number }>([
    { $match: { ...filter, category: { $type: "string" } } },
    { $group: { _id: { $toLower: "$category" }, count: { $sum: 1 } } },
  ]).toArray();
  return new Map(rows.map(row => [row._id, row.count]));
}

function adminView(row: CategoryRow, counts: Map<string, number>) {
  const { liveName: _name, liveSlug: _slug, deletedBy: _deletedBy, ...fields } = row;
  return { ...fields, seo: row.seo ?? {}, postCount: counts.get(row.name.toLowerCase()) ?? 0 };
}

export function createBlogCategories(auth: ReturnType<typeof createAuth>) {
  const router = Router();
  const permit = (verb: "read" | "create" | "update" | "archive") => auth.requirePermission(("content." + verb) as Permission);

  /* ================= PUBLIC ================= */
  router.get("/blog/categories", async (req, res) => {
    await rateLimit(req, "public-content:/blog/categories", ip(req), 120, 15 * 60_000);
    parse(empty, req.query);
    const [rows, counts] = await Promise.all([
      categories().find({ ...live, visibility: "Published" }).sort({ order: 1, name: 1 }).limit(200).toArray(),
      postCounts(publishedPosts),
    ]);
    res.json({
      success: true,
      data: rows.map(row => ({
        _id: row._id, name: row.name, slug: row.slug, shortDescription: row.shortDescription ?? "", description: row.description ?? "",
        parentCategory: row.parentCategory ?? "", icon: row.icon ?? "", image: row.image ?? "", bannerImage: row.bannerImage ?? "",
        displayInNavigation: row.displayInNavigation, menuLabel: row.menuLabel ?? "", order: row.order, featured: row.featured,
        color: row.color ?? "", seo: row.seo ?? {}, postCount: counts.get(row.name.toLowerCase()) ?? 0,
      })),
    });
  });

  /* ================= ADMIN ================= */
  router.get("/blog-categories/admin", ...permit("read"), async (req, res) => {
    parse(empty, req.query);
    const [rows, counts] = await Promise.all([
      categories().find(live).sort({ order: 1, name: 1 }).limit(500).toArray(),
      postCounts(live),
    ]);
    res.json(rows.map(row => adminView(row, counts)));
  });

  router.get("/blog-categories/admin/:id", ...permit("read"), async (req, res) => {
    parse(empty, req.query);
    const { id } = parse(idParams, req.params);
    const row = await categories().findOne({ _id: new ObjectId(id), ...live });
    if (!row) throw new HttpError(404, "Category not found");
    res.json(adminView(row, await postCounts({ ...live, category: sameName(row.name) })));
  });

  async function checkParent(parent: string | undefined, name: string) {
    if (!parent) return;
    if (parent.toLowerCase() === name.toLowerCase()) throw new HttpError(400, "A category cannot be its own parent");
    if (!await categories().findOne({ ...live, liveName: parent.toLowerCase() }, { projection: { _id: 1 } })) {
      throw new HttpError(400, "Choose an existing parent category");
    }
  }

  function fieldsOf(input: z.infer<typeof categoryInput>, finalSlug: string) {
    const set: Record<string, unknown> = {
      name: input.name, slug: finalSlug, liveName: input.name.toLowerCase(), liveSlug: finalSlug,
      displayInNavigation: input.displayInNavigation, order: input.order, featured: input.featured,
      visibility: input.visibility, seo: Object.fromEntries(Object.entries(input.seo).filter(([, value]) => value !== undefined)),
    };
    const unset: Record<string, ""> = {};
    for (const key of optionalFields) {
      if (input[key] === undefined) unset[key] = "";
      else set[key] = input[key];
    }
    return { set, unset };
  }

  router.post("/blog-categories/admin", ...permit("create"), async (req, res) => {
    parse(empty, req.query);
    const input = parse(categoryInput, req.body);
    const finalSlug = input.slug ?? toSlug(input.name);
    if (finalSlug.length < 2) throw new HttpError(400, "Invalid fields: slug");
    await checkParent(input.parentCategory, input.name);
    const now = new Date();
    const { set } = fieldsOf(input, finalSlug);
    const row = { _id: new ObjectId(), ...set, createdAt: now, updatedAt: now, deletedAt: null } as CategoryRow;
    try { await categories().insertOne(row); }
    catch (error) {
      if (duplicate(error)) throw new HttpError(409, "A category with this name or slug already exists");
      throw error;
    }
    await audit(req, "BLOG_CATEGORY_CREATED", "blog_category", row._id.toHexString(), undefined, { name: row.name, slug: row.slug, visibility: row.visibility });
    res.status(201).json(adminView(row, new Map()));
  });

  // The editor always sends the whole category, so a field left empty is removed
  router.put("/blog-categories/admin/:id", ...permit("update"), async (req, res) => {
    parse(empty, req.query);
    const { id } = parse(idParams, req.params);
    const input = parse(categoryInput, req.body);
    const previous = await categories().findOne({ _id: new ObjectId(id), ...live });
    if (!previous) throw new HttpError(404, "Category not found");
    const finalSlug = input.slug ?? previous.slug;
    await checkParent(input.parentCategory, input.name);
    const { set, unset } = fieldsOf(input, finalSlug);
    let updated: CategoryRow | null;
    try {
      updated = await categories().findOneAndUpdate(
        { _id: previous._id, ...live, updatedAt: previous.updatedAt },
        { $set: { ...set, updatedAt: new Date() }, ...(Object.keys(unset).length && { $unset: unset }) },
        { returnDocument: "after" },
      );
    } catch (error) {
      if (duplicate(error)) throw new HttpError(409, "A category with this name or slug already exists");
      throw error;
    }
    if (!updated) throw new HttpError(409, "This category changed meanwhile. Reload and try again.");

    let renamedPosts = 0;
    if (previous.name !== updated.name) {
      // Posts store the category name: carry the rename over, and keep child categories attached
      const now = new Date();
      renamedPosts = (await blogs().updateMany({ ...live, category: sameName(previous.name) }, { $set: { category: updated.name, updatedAt: now } })).modifiedCount;
      await categories().updateMany({ ...live, parentCategory: sameName(previous.name) }, { $set: { parentCategory: updated.name, updatedAt: now } });
    }
    await audit(req, "BLOG_CATEGORY_UPDATED", "blog_category", id,
      { name: previous.name, slug: previous.slug, visibility: previous.visibility },
      { name: updated.name, slug: updated.slug, visibility: updated.visibility, renamedPosts });
    res.json(adminView(updated, await postCounts({ ...live, category: sameName(updated.name) })));
  });

  // Archive only: the row stays, and a category that still has live posts cannot be archived
  router.delete("/blog-categories/admin/:id", ...permit("archive"), async (req, res) => {
    parse(empty, req.query);
    parse(z.union([empty, z.undefined()]), req.body);
    const { id } = parse(idParams, req.params);
    const row = await categories().findOne({ _id: new ObjectId(id), ...live });
    if (!row) throw new HttpError(404, "Category not found");
    const used = await blogs().countDocuments({ ...live, category: sameName(row.name) });
    if (used) throw new HttpError(409, `Move this category's ${used} post${used === 1 ? "" : "s"} to another category first.`);
    const children = await categories().countDocuments({ ...live, parentCategory: sameName(row.name) });
    if (children) throw new HttpError(409, "Move or archive its sub-categories first.");
    const now = new Date();
    const archived = await categories().updateOne(
      { _id: row._id, ...live, updatedAt: row.updatedAt },
      { $set: { deletedAt: now, deletedBy: res.locals.actor._id, updatedAt: now }, $unset: { liveName: "", liveSlug: "" } },
    );
    if (!archived.modifiedCount) throw new HttpError(409, "This category changed meanwhile. Reload and try again.");
    await audit(req, "BLOG_CATEGORY_ARCHIVED", "blog_category", id, { name: row.name, slug: row.slug });
    res.json({ success: true });
  });

  return router;
}
