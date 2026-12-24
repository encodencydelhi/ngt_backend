// Loads the blog design's starter content (NGT_Blog_Page_Final_16_Screens_A4.docx): the five category pillars and the
// sample articles the website shows until real posts exist. After this runs, everything is edited in the admin
// (Blogs → Categories, Blogs → posts). Only missing rows are added: a slug that exists, even archived, is left alone,
// so running it again never overwrites staff edits or brings back an archived post.
//
// Usage: node scripts/seed-blog-content.ts            (dry run: lists what would be added)
//        node scripts/seed-blog-content.ts --apply    (adds the missing rows)
import "dotenv/config";
import { readFileSync } from "node:fs";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import { z } from "zod";
import { blogCategoryIndexes } from "../src/secure/blogCategories.ts";
import { loadConfig } from "../src/secure/env.ts";
import { escapeHtml, sanitizeRichHtml } from "../src/secure/richHtml.ts";
import { audits, database } from "../src/secure/store.ts";

const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const sitePath = z.string().regex(/^\/(?![/\\])[^\s\\]*$/);
// Images live on Cloudinary (scripts/blog-images.ts); a site path still works for a local file
const image = z.union([sitePath, z.string().regex(/^https:\/\/res\.cloudinary\.com\/[a-z0-9_-]+\/image\/upload\/[^\s"'<>]+$/)]);
const starter = z.strictObject({
  categories: z.array(z.strictObject({
    name: z.string().min(2).max(100), slug, shortDescription: z.string().max(160), image, imageAlt: z.string().max(160), order: z.number().int(),
  })).max(20),
  posts: z.array(z.strictObject({
    title: z.string().min(1).max(250), slug, category: z.string().min(2).max(100), author: z.string().min(1).max(120),
    authorRole: z.string().max(500).optional(), authorBio: z.string().max(500).optional(),
    language: z.enum(["English", "Hindi", "English / Hindi"]), readingTime: z.string().max(40), publishedAt: z.iso.datetime(),
    excerpt: z.string().max(500), image, image_alt: z.string().max(500),
    relatedMissionName: z.string().max(200), relatedMissionHref: sitePath,
    featured: z.boolean().optional(), isEditorsPick: z.boolean().optional(), isExpertInsight: z.boolean().optional(),
    sections: z.array(z.strictObject({ id: slug, heading: z.string().min(1).max(200), body: z.string().min(1).max(16_000) })).min(1).max(30),
  })).max(50),
});

async function run() {
  const [flag, ...extra] = process.argv.slice(2);
  if ((flag && flag !== "--apply") || extra.length) throw new Error("Usage: node scripts/seed-blog-content.ts [--apply]");
  const apply = flag === "--apply";
  const content = starter.parse(JSON.parse(readFileSync(new URL("./blogStarterContent.json", import.meta.url), "utf8")));
  const config = loadConfig();
  await mongoose.connect(config.MONGO_URL, { serverSelectionTimeoutMS: 5000 });
  if (apply) await blogCategoryIndexes();
  const categories = database().collection("blog_categories");
  const blogs = database().collection("blogs");
  const now = new Date();
  const added: string[] = [];
  const kept: string[] = [];

  for (const item of content.categories) {
    if (await categories.findOne({ $or: [{ slug: item.slug }, { liveName: item.name.toLowerCase() }] }, { projection: { _id: 1 } })) {
      kept.push("category " + item.slug);
      continue;
    }
    added.push("category " + item.slug);
    if (!apply) continue;
    const _id = new ObjectId();
    await categories.insertOne({
      _id, name: item.name, slug: item.slug, liveName: item.name.toLowerCase(), liveSlug: item.slug,
      shortDescription: item.shortDescription, image: item.image, displayInNavigation: true, order: item.order, featured: false,
      visibility: "Published", seo: { ogImage: item.image }, createdAt: now, updatedAt: now, deletedAt: null,
    });
    await audits().insertOne({ actorName: "Blog starter content", entityId: _id.toHexString(), entityType: "blog_category",
      action: "BLOG_CATEGORY_CREATED", ip: "local", at: now });
  }

  for (const post of content.posts) {
    if (await blogs.findOne({ $or: [{ slug: post.slug }, { editorSlug: post.slug }] }, { projection: { _id: 1 } })) {
      kept.push("post " + post.slug);
      continue;
    }
    added.push("post " + post.slug);
    if (!apply) continue;
    // The admin editor edits one rich-text body, so the sections become h2 headings in it (the website builds its
    // table of contents from those headings).
    const description = sanitizeRichHtml(post.sections.map(section =>
      `<h2 id="${section.id}">${escapeHtml(section.heading)}</h2>${section.body}`).join("\n"));
    const _id = new ObjectId();
    const { sections: _sections, publishedAt, ...fields } = post;
    await blogs.insertOne({
      _id, ...fields, editorSlug: post.slug, description, tags: [], views: 0, featured: Boolean(post.featured),
      isEditorsPick: Boolean(post.isEditorsPick), isExpertInsight: Boolean(post.isExpertInsight),
      bannerImage: post.image, bannerImageAlt: post.image_alt, status: "Active", publishedAt: new Date(publishedAt),
      createdAt: now, updatedAt: now, deletedAt: null,
    });
    await audits().insertOne({ actorName: "Blog starter content", entityId: _id.toHexString(), entityType: "blog",
      action: "CONTENT_CREATED", ip: "local", at: now });
  }

  process.stdout.write(`${apply ? "Added" : "Would add"} ${added.length}: ${added.join(", ") || "-"}\nAlready present ${kept.length}: ${kept.join(", ") || "-"}\n`);
  if (!apply && added.length) process.stdout.write("Dry run only. Run again with --apply to add them.\n");
}

run().then(() => mongoose.disconnect()).catch(async error => {
  process.stderr.write("Blog starter content failed: " + (error instanceof Error ? error.message : "unknown error") + "\n");
  await mongoose.disconnect().catch(() => undefined);
  process.exitCode = 1;
});
