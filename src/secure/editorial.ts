import { Router } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import type { createAuth, Permission } from "./auth.ts";
import { HttpError, parse } from "./http.ts";
import { sanitizeRichHtml } from "./richHtml.ts";
import { audit, database, live } from "./store.ts";
import { objectId, text } from "./validation.ts";

const empty = z.strictObject({});
const slug = z.string().trim().toLowerCase().max(160).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const optionalText = text(0, 500).optional();
const html = z.string().trim().min(1).max(48_000).transform(sanitizeRichHtml).pipe(z.string().min(1));
const image = z.string().trim().max(2048).refine(value =>
  value === "" || /^\/(?![/\\])[^\s\\]*$/.test(value) || Boolean(URL.parse(value)?.protocol === "https:" && !URL.parse(value)?.username && !URL.parse(value)?.password));
const seo = z.strictObject({
  metaTitle: optionalText, metaDescription: optionalText, metaKeywords: optionalText,
  canonicalUrl: image.optional(), ogTitle: optionalText, ogDescription: optionalText, ogImage: image.optional(),
  ogImageAlt: optionalText, ogImageWidth: z.number().int().positive().optional(), ogImageHeight: z.number().int().positive().optional(),
  twitterCard: z.enum(["summary", "summary_large_image"]).optional(), twitterTitle: optionalText,
  twitterDescription: optionalText, twitterImage: image.optional(), twitterImageAlt: optionalText,
  schemaMarkup: z.string().max(6000).optional(),
  h1Tag: optionalText, breadcrumbName: optionalText, robotsIndex: z.boolean().optional(), robotsFollow: z.boolean().optional(),
  internalLinks: z.array(z.strictObject({ label: text(1, 160), url: image })).max(30).optional(),
});
const blogSection = z.strictObject({
  id: text(1, 80),
  heading: text(1, 200),
  body: z.string().trim().min(1).max(16_000).transform(sanitizeRichHtml).pipe(z.string().min(1)),
});
const blog = z.strictObject({
  title: text(1, 250), slug, content: html, excerpt: optionalText, category: optionalText,
  author: text(1, 120), authorRole: optionalText, authorBio: optionalText,
  language: z.enum(["English", "Hindi", "English / Hindi"]).optional(),
  readingTime: optionalText,
  tags: z.array(text(1, 60)).max(30).optional(),
  sections: z.array(blogSection).max(30).optional(),
  relatedMissionName: optionalText, relatedMissionHref: image.optional(),
  coverImage: image.optional(), coverImageAlt: optionalText, bannerImage: image.optional(), bannerImageAlt: optionalText,
  isPublished: z.boolean().optional(), featured: z.boolean().optional(),
  isEditorsPick: z.boolean().optional(), isExpertInsight: z.boolean().optional(),
  isAwareness: z.boolean().optional(), seo: seo.optional(),
});
const faq = z.strictObject({
  question: text(1, 500), answer: z.string().trim().min(1).max(6000).transform(sanitizeRichHtml).pipe(z.string().min(1)),
  category: text(1, 100), subCategory: optionalText, shortAnswer: optionalText, metaTitle: optionalText, metaDescription: optionalText,
  slug: z.union([slug, z.literal("")]).optional(), isActive: z.boolean().optional(), featured: z.boolean().optional(),
  visibility: z.enum(["Public", "Members Only", "Internal"]).optional(), order: z.number().int().min(0).max(10_000).optional(),
});
type EditorialRow = Record<string, unknown> & { _id: ObjectId; slug?: string; updatedAt?: Date };
const definitions = [
  { kind: "blog", path: "/blog/admin", collection: "blogs", schema: blog },
  { kind: "faq", path: "/faqs/admin", collection: "faqs", schema: faq },
] as const;

function active(row: EditorialRow) {
  return row.status === undefined || row.status === "Active" || row.status === "active";
}

function serialize(kind: "blog" | "faq", row: EditorialRow) {
  const { _id, createdAt, updatedAt, slug, category, featured } = row;
  const common = { _id, createdAt, updatedAt, slug, category, featured };
  if (kind === "faq") return {
    ...common, views: typeof row.views === "number" ? row.views : 0, votes: typeof row.votes === "number" ? row.votes : 0,
    question: row.question, answer: sanitizeRichHtml(String(row.answer ?? "")), subCategory: row.subCategory,
    shortAnswer: row.shortAnswer, visibility: row.visibility ?? "Public", order: row.order ?? 0, isActive: active(row),
    metaTitle: row.metaTitle, metaDescription: row.metaDescription,
  };
  return {
    ...common, title: row.title, author: row.author ?? "Namo Gange Trust",
    authorRole: row.authorRole, authorBio: row.authorBio,
    language: row.language ?? "English / Hindi", readingTime: row.readingTime,
    excerpt: row.excerpt,
    content: sanitizeRichHtml(String(row.description ?? "")),
    sections: Array.isArray(row.sections) ? row.sections : [],
    relatedMissionName: row.relatedMissionName, relatedMissionHref: row.relatedMissionHref,
    coverImage: row.image,
    coverImageAlt: row.image_alt ?? row.imageAlt, bannerImage: row.bannerImage, bannerImageAlt: row.bannerImageAlt,
    tags: row.tags ?? [], views: typeof row.views === "number" ? row.views : 0,
    isPublished: active(row), isEditorsPick: Boolean(row.isEditorsPick), isExpertInsight: Boolean(row.isExpertInsight),
    isAwareness: row.isAwareness, seo: row.seo, publishedAt: row.publishedAt,
  };
}

function stored(input: Partial<z.infer<typeof blog> & z.infer<typeof faq>>, previous?: EditorialRow) {
  const { content, coverImage, coverImageAlt, isPublished, isActive, ...fields } = input;
  return {
    ...fields,
    ...(content !== undefined && { description: content }),
    ...(coverImage !== undefined && { image: coverImage }),
    ...(coverImageAlt !== undefined && { image_alt: coverImageAlt }),
    ...(isPublished !== undefined && { status: isPublished ? "Active" : "Inactive" }),
    ...(isActive !== undefined && { status: isActive ? "Active" : "Inactive" }),
    ...(isPublished === true && (!previous || !active(previous)) && { publishedAt: new Date() }),
  };
}

export async function editorialIndexes() {
  // Older rows keep their original indexes. Every new post gets a case-normalized slug key.
  await database().collection("blogs").createIndex({ editorSlug: 1 }, { unique: true, sparse: true });
}

export function createEditorial(auth: ReturnType<typeof createAuth>) {
  const router = Router();
  const permit = (verb: "read" | "create" | "update" | "archive") => auth.requirePermission(("content." + verb) as Permission);
  for (const { kind, path, collection, schema } of definitions) {
    const rows = () => database().collection<EditorialRow>(collection);
    const selector = (id: unknown) => ({ _id: new ObjectId(parse(objectId, id)), ...live });
    async function slugOwner(value: string, excludeId?: string) {
      const filter = { slug: value, ...live, ...(excludeId && { _id: { $ne: new ObjectId(excludeId) } }) };
      return rows().findOne(filter, { projection: { title: 1 } });
    }
    if (kind === "blog") router.get(path + "/slug-check", ...permit("read"), async (req, res) => {
      const input = parse(z.strictObject({ slug, excludeId: objectId.optional() }), req.query);
      const owner = await slugOwner(input.slug, input.excludeId);
      res.json({ slug: input.slug, available: !owner, usedBy: owner ? { id: owner._id, title: owner.title } : null });
    });
    router.get(path, ...permit("read"), async (req, res) => {
      parse(empty, req.query);
      const result = await rows().find(live).sort({ createdAt: -1, _id: -1 }).limit(1000).toArray();
      res.json(result.map(row => serialize(kind, row)));
    });
    router.get(path + "/:id", ...permit("read"), async (req, res) => {
      parse(empty, req.query);
      const row = await rows().findOne(selector(req.params.id));
      if (!row) throw new HttpError(404, "Content not found");
      res.json(serialize(kind, row));
    });
    router.post(path, ...permit("create"), async (req, res) => {
      parse(empty, req.query);
      const input = kind === "blog" ? parse(blog, req.body) : parse(faq, req.body);
      if (kind === "blog" && input.slug && await slugOwner(input.slug)) throw new HttpError(409, "Blog slug is already in use");
      const now = new Date();
      const row = {
        _id: new ObjectId(), status: "Inactive", ...(kind === "faq" && { visibility: "Public" }), ...stored(input),
        ...(kind === "blog" && { editorSlug: input.slug }), createdAt: now, updatedAt: now, deletedAt: null,
      };
      await rows().insertOne(row);
      await audit(req, "CONTENT_CREATED", kind, row._id.toHexString());
      res.status(201).json(serialize(kind, row));
    });
    router.put(path + "/:id", ...permit("update"), async (req, res) => {
      parse(empty, req.query);
      const filter = selector(req.params.id);
      const input = parse(schema.partial(), req.body);
      if (!Object.keys(input).length) throw new HttpError(400, "No changes supplied");
      const previous = await rows().findOne(filter);
      if (!previous) throw new HttpError(404, "Content not found");
      if (kind === "blog" && input.slug && await slugOwner(input.slug, filter._id.toHexString())) throw new HttpError(409, "Blog slug is already in use");
      const updated = await rows().findOneAndUpdate({ ...filter, updatedAt: previous.updatedAt ?? { $exists: false } }, {
        $set: { ...stored(input, previous), ...(kind === "blog" && input.slug && { editorSlug: input.slug }), updatedAt: new Date() },
      }, { returnDocument: "after" });
      if (!updated) throw new HttpError(409, "Content changed. Reload and try again");
      await audit(req, "CONTENT_UPDATED", kind, filter._id.toHexString(), undefined, { fields: Object.keys(input) });
      res.json(serialize(kind, updated));
    });
    router.delete(path + "/:id", ...permit("archive"), async (req, res) => {
      parse(empty, req.query);
      parse(empty.optional(), req.body);
      const filter = selector(req.params.id);
      const now = new Date();
      const updated = await rows().updateOne(filter, { $set: { deletedAt: now, deletedBy: res.locals.actor._id, updatedAt: now } });
      if (!updated.matchedCount) throw new HttpError(404, "Content not found");
      await audit(req, "CONTENT_ARCHIVED", kind, filter._id.toHexString());
      res.sendStatus(204);
    });
  }
  return router;
}
