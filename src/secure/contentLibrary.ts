import { Router } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import type { createAuth } from "./auth.ts";
import { HttpError, parse } from "./http.ts";
import { ip, limit } from "./rate.ts";
import { audit, database } from "./store.ts";
import { objectId, pagination, text } from "./validation.ts";

export const sections = {
  "blog-experts": { area: "blog", href: "/blogs/experts", label: "Blog Experts" },
  "blog-updates": { area: "blog", href: "/blogs/updates", label: "Blog Updates" },
  "blog-reports": { area: "blog", href: "/blogs/reports", label: "Blog Reports" },
  "services": { area: "home", href: "/services", label: "Services" },
  "trusted-leaders": { area: "about", href: "/trusted-leaders", label: "Trusted Leaders" },
  "advisory-board-members": { area: "about", href: "/advisory-board-members", label: "Advisory Board Members" },
  "partners": { area: "about", href: "/partners", label: "Partners" },
  "testimonials": { area: "home", href: "/testimonials", label: "Testimonials" },
  "exhibitor-testimonials": { area: "about", href: "/exhibitor-testimonials", label: "Exhibitor Testimonials" },
  "testimonial-videos": { area: "home", href: "/testimonial-videos", label: "Testimonial Videos" },
  "feedback-reviews": { area: "about", href: "/feedback-reviews", label: "Feedback & Reviews" },
  "google-reviews": { area: "about", href: "/google-reviews", label: "Google Reviews" },
} as const;
export const sectionKey = z.enum(sectionsKeys());
function sectionsKeys() {
  return Object.keys(sections).filter((key): key is keyof typeof sections => Object.hasOwn(sections, key));
}
const empty = z.strictObject({});
const link = z.string().trim().max(1500).refine(value => {
  if (!value) return true;
  if (/[\\\s]/.test(value) || !URL.canParse(value, "https://example.org")) return false;
  if (value.startsWith("/")) return !value.startsWith("//");
  const url = new URL(value, "https://example.org");
  return value.startsWith("https://") && !url.username && !url.password;
});
const fields = z.strictObject({
  title: text(2, 140), subtitle: text(0, 120), body: z.string().trim().min(1).max(2000),
  asset: link, link, order: z.number().int().min(0).max(10000), published: z.boolean(),
});
const params = z.strictObject({ section: sectionKey });
const itemParams = params.extend({ id: objectId });
type Item = z.infer<typeof fields> & { _id: ObjectId; section: keyof typeof sections; version: number; createdAt: Date; updatedAt: Date; deletedAt: Date | null };
const items = () => database().collection<Item>("ngt_content_library");
const order = { order: 1, createdAt: -1, _id: -1 } as const;
const visible = ({ _id, section, title, subtitle, body, asset, link, order }: Item) => ({ _id, section, title, subtitle, body, asset, link, order });
const staffView = (row: Item) => ({ ...visible(row), published: row.published, version: row.version, updatedAt: row.updatedAt });
export function libraryIndexes() {
  return items().createIndex({ section: 1, deletedAt: 1, published: 1, ...order });
}

export function createContentLibrary(auth: ReturnType<typeof createAuth>) {
  const router = Router();
  const path = "/admin/content-library/:section";
  const read = auth.requirePermission("content.read");
  router.get("/public/content-library/:area", async (req, res) => {
    await limit(req, "library-pages", ip(req), 120, 60000);
    const { area } = parse(z.strictObject({ area: z.enum(["home", "about", "blog"]) }), req.params);
    parse(empty, req.query);
    const groups = await Promise.all(sectionsKeys().filter(key => sections[key].area === area).map(async section => {
      const rows = await items().find({ section, published: true, deletedAt: null }).sort(order).limit(12).toArray();
      return { label: sections[section].label, items: rows.map(visible) };
    }));
    res.json(groups.filter(group => group.items.length));
  });
  router.get(path, ...read, async (req, res) => {
    const { section } = parse(params, req.params);
    const { page, limit, id } = parse(z.strictObject({ ...pagination, id: objectId.optional() }), req.query);
    const filter = { section, deletedAt: null, ...(id && { _id: new ObjectId(id) }) };
    const [rows, total] = await Promise.all([items().find(filter).sort(order).skip((page - 1) * limit).limit(limit).toArray(), items().countDocuments(filter)]);
    res.json({ items: rows.map(staffView), total });
  });
  const save = (create: boolean) => [...auth.requirePermission(create ? "content.create" : "content.update"),
    (async (req, res) => {
      parse(empty, req.query);
      const { section } = parse(create ? params : itemParams, req.params);
      const id = create ? undefined : parse(itemParams, req.params).id;
      const { version, ...data } = parse(fields.extend({ version: z.number().int().nonnegative() }), req.body);
      if ((create && version !== 0) || (!create && !version)) throw new HttpError(400, "Invalid record version");
      if (data.asset && (!data.asset.startsWith("https://") || !URL.canParse(data.asset) || new URL(data.asset).hostname !== "res.cloudinary.com" || !new URL(data.asset).pathname.includes("/upload/"))) throw new HttpError(400, "Upload a website asset");
      if (data.published && ["blog-reports", "testimonial-videos"].includes(section) && !data.asset) throw new HttpError(400, "Upload a file before publishing");
      if (data.published && section === "google-reviews" && !/^https:\/\/(?:www\.)?(?:google\.com|maps\.app\.goo\.gl|g\.page)\//.test(data.link))
        throw new HttpError(400, "Provide the original Google review link");
      const now = new Date();
      const itemId = id ? new ObjectId(id) : new ObjectId();
      const filter = { section, _id: itemId, version, deletedAt: null };
      const before = create ? null : await items().findOne(filter);
      if (!create && !before) throw new HttpError(409, "Record changed or archived. Reload before saving.");
      if (data.published || before?.published) auth.checkPermission(res, "content.manage");
      const next: Item = { ...data, _id: filter._id, section, createdAt: before?.createdAt ?? now, updatedAt: now, deletedAt: null, version: version + 1 };
      if (create) await items().insertOne(next);
      else if (!(await items().replaceOne(filter, next)).matchedCount) throw new HttpError(409, "Record changed. Reload before saving.");
      await audit(req, create ? "LIBRARY_CREATED" : "LIBRARY_UPDATED", section, next._id.toHexString(), before && { version, published: before.published }, { version: next.version, published: next.published });
      res.status(create ? 201 : 200).json(staffView(next));
    }) satisfies import("express").RequestHandler];
  router.post(path, ...save(true));
  router.put(path + "/:id", ...save(false));
  router.delete(path + "/:id", ...auth.requirePermission("content.archive"), async (req, res) => {
    const { section, id } = parse(itemParams, req.params);
    const { version } = parse(z.strictObject({ version: z.coerce.number().int().positive() }), req.query);
    const filter = { section, _id: new ObjectId(id), deletedAt: null, version };
    const row = await items().findOne(filter);
    if (!row) throw new HttpError(409, "Record changed or archived.");
    if (row.published) auth.checkPermission(res, "content.manage");
    const result = await items().updateOne(filter, { $set: { deletedAt: new Date(), published: false }, $inc: { version: 1 } });
    if (!result.matchedCount) throw new HttpError(409, "Record changed or archived.");
    await audit(req, "LIBRARY_ARCHIVED", section, id, { version, published: row.published });
    res.json({ success: true });
  });
  return router;
}
