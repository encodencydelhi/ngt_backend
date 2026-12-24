// Moves every blog image to Cloudinary as a WebP of at most 100 KB, then points the saved records at it.
//
// Step 1 (upload): each image of the blog pages (website /public/blog files and the old /communication/blog page's
// shared photos) is encoded as WebP at its own resolution, lowering the quality only as far as needed to fit
// 100 KB (and the width only if even the lowest quality does not fit), then uploaded to the "namo-gange/blogs"
// folder. The result is written to scripts/blogImageMap.json (old address -> Cloudinary address).
// An image already on Cloudinary under the same name is reused, so running it again uploads nothing new.
//
// Step 2 (records): every saved value equal to an old address in blogs, blog_categories and the blogDetail CMS
// page is replaced by its Cloudinary address. Each update is conditional on the old value and leaves an audit row.
//
// Usage: node scripts/blog-images.ts upload <website public dir>            (dry run: sizes only)
//        node scripts/blog-images.ts upload <website public dir> --apply    (uploads, writes the map)
//        node scripts/blog-images.ts records                               (dry run: lists the changes)
//        node scripts/blog-images.ts records --apply                       (updates the records)
import "dotenv/config";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import mongoose from "mongoose";
import sharp from "sharp";
import { z } from "zod";
import { loadConfig } from "../src/secure/env.ts";
import cloudinary, { isCloudinaryConfigured } from "../src/secure/media/deps.ts";
import { safeFetch } from "../src/secure/media/ssrf.ts";
import { audits, database } from "../src/secure/store.ts";

// Under 100 KB as browsers and DevTools count a download (1 KB = 1000 bytes, response headers included)
const MAX_BYTES = 98_000;
const MAX_WIDTH = 2000;
const FOLDER = "namo-gange/blogs";
const MAP_FILE = new URL("./blogImageMap.json", import.meta.url);

// Every image the blog pages use. Website files are read from the given public directory.
const LOCAL_FILES = [
  "a_mindful_kitchen_garden", "before-you-apply", "cleaner-ganga", "download_5", "encouraging_every_girls_potential",
  "fc5c5b4e-6ce6-4d54-9d29-caf2c43e0777", "health_and_holistic_wellness", "hero-banner", "join-conversation",
  "kala_and_sanskriti", "learning_beyond_the_classroom", "learning_through_culture", "listening_as_an_act_of_sewa",
  "listening_through_our_programmes", "nature_and_environment", "not-finding-article", "protecting_a_shared_heritage",
  "review-submission", "share_a_meaningful_perspective", "the_craft_behind_block_printing", "wellness-education",
  "womens_empowerment",
].map(name => ({ from: "/blog/" + name + ".webp", name }));
// Shared site photos used by the old blog page. They stay where they are for the other pages; the blog gets its own copy.
const CLOUD = "https://res.cloudinary.com/dq8fqakjf/image/upload/";
const REMOTE_FILES = [
  { from: CLOUD + "v1796985466/site_pages/defaults/gallery_activity.jpg", name: "blog-detail-activity" },
  { from: CLOUD + "v1796985465/site_pages/defaults/gallery_events.jpg", name: "blog-detail-events" },
];
// A saved address that no longer exists on Cloudinary (404), replaced by the photo it named
const MISSING = { [CLOUD + "v1797000024/site_pages/defaults/blogdetail_gallery-activity.jpg"]: REMOTE_FILES[0].from };

const imageMap = z.record(z.string().min(1), z.string().regex(/^https:\/\/res\.cloudinary\.com\/[a-z0-9_-]+\/image\/upload\/[^\s"'<>]+\.webp$/));

/**
 * WebP of at most MAX_BYTES. Sharpness depends on both resolution and quality, so for each width (the image's own,
 * then 10% steps down) it finds the highest quality that fits and takes the first width that fits at quality 70 or
 * more; otherwise the best quality found at any width of at least 1200px.
 */
export async function compress(input: Buffer) {
  const meta = await sharp(input, { limitInputPixels: 40_000_000 }).metadata();
  const own = Math.min(meta.width ?? MAX_WIDTH, MAX_WIDTH);
  const encode = (width: number, quality: number) => sharp(input, { limitInputPixels: 40_000_000 }).rotate()
    .resize({ width, withoutEnlargement: true }).webp({ quality, effort: 6, smartSubsample: true }).toBuffer();
  let best: { output: Buffer; quality: number; width: number } | undefined;
  for (let width = own; width >= 640; width = Math.round(width * 0.9)) {
    for (let quality = 86; quality >= 60; quality -= 2) {
      const output = await encode(width, quality);
      if (output.length > MAX_BYTES) continue;
      if (quality >= 70) return { output, quality, width };
      if (!best || (width >= 1200 && quality > best.quality)) best = { output, quality, width };
      break;
    }
  }
  if (!best) throw new Error("cannot fit 100 KB");
  return best;
}

async function source(from: string, publicDir: string) {
  if (from.startsWith("/")) {
    const path = join(publicDir, from);
    if (!existsSync(path)) throw new Error("missing file " + from);
    return readFileSync(path);
  }
  const res = await safeFetch(from, { timeoutMs: 30_000 });
  if (!res.ok) throw new Error("download failed " + res.status);
  return Buffer.from(await res.arrayBuffer());
}

async function upload(buffer: Buffer, name: string) {
  return new Promise<string>((done, fail) => {
    cloudinary.uploader.upload_stream(
      { folder: FOLDER, public_id: name, overwrite: true, invalidate: true, resource_type: "image", timeout: 120_000 },
      (error, result) => (error || !result ? fail(error ?? new Error("upload failed")) : done(result.secure_url)),
    ).end(buffer);
  });
}

async function uploadStep(publicDir: string, apply: boolean) {
  if (apply && !isCloudinaryConfigured()) throw new Error("Cloudinary keys are not set");
  const map: Record<string, string> = existsSync(MAP_FILE) ? imageMap.parse(JSON.parse(readFileSync(MAP_FILE, "utf8"))) : {};
  for (const file of [...LOCAL_FILES, ...REMOTE_FILES]) {
    const input = await source(file.from, publicDir);
    const meta = await sharp(input).metadata();
    // An image already within the limit is kept byte for byte (re-encoding would only lose quality)
    const fits = input.length <= MAX_BYTES && meta.format === "webp";
    const result = fits ? { output: input, quality: "kept", width: meta.width } : await compress(input);
    const url = apply ? map[file.from] ?? await upload(result.output, file.name) : map[file.from] ?? "(not uploaded)";
    if (apply) map[file.from] = url;
    process.stdout.write(`${basename(file.from).padEnd(44)} ${String(Math.round(input.length / 1024)).padStart(4)} KB -> ${String(Math.round(result.output.length / 1024)).padStart(3)} KB  ${meta.width}px -> ${result.width}px  q=${result.quality}  ${url}\n`);
  }
  if (apply) writeFileSync(MAP_FILE, JSON.stringify(map, null, 2) + "\n");
  else process.stdout.write("Dry run only. Run again with --apply to upload.\n");
}

/** Replaces exact old addresses in a nested value; returns the changed paths */
function swap(value: unknown, map: Record<string, string>, path: string, changes: string[]): unknown {
  if (typeof value === "string") {
    const target = map[value] ?? (MISSING[value] ? map[MISSING[value]] : undefined);
    if (target && target !== value) { changes.push(path); return target; }
    return value;
  }
  if (Array.isArray(value)) return value.map((item, index) => swap(item, map, path + "." + index, changes));
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, swap(item, map, path ? path + "." + key : key, changes)]));
  }
  return value;
}

async function recordsStep(apply: boolean) {
  if (!existsSync(MAP_FILE)) throw new Error("Run the upload step with --apply first");
  const map = imageMap.parse(JSON.parse(readFileSync(MAP_FILE, "utf8")));
  const config = loadConfig();
  await mongoose.connect(config.MONGO_URL, { serverSelectionTimeoutMS: 5000 });
  const now = new Date();
  let changed = 0;
  const targets = [
    { collection: "blogs", entity: "blog", action: "CONTENT_UPDATED", fields: ["image", "bannerImage", "seo"], filter: {} },
    { collection: "blog_categories", entity: "blog_category", action: "BLOG_CATEGORY_UPDATED", fields: ["image", "bannerImage", "seo"], filter: {} },
    { collection: "ngt_site_pages", entity: "site_page", action: "SITE_PAGE_UPDATED", fields: ["sections", "defaults", "seo"], filter: { key: "blogDetail" } },
  ];
  for (const target of targets) {
    const rows = await database().collection(target.collection).find(target.filter).toArray();
    for (const row of rows) {
      const changes: string[] = [];
      const set: Record<string, unknown> = {};
      const before: Record<string, unknown> = {};
      for (const field of target.fields) {
        if (row[field] === undefined) continue;
        const count = changes.length;
        const next = swap(row[field], map, field, changes);
        if (changes.length > count) { set[field] = next; before[field] = row[field]; }
      }
      if (!changes.length) continue;
      changed++;
      const label = String(row.slug ?? row.key ?? row._id);
      process.stdout.write(`${target.collection} ${label}: ${changes.join(", ")}\n`);
      if (!apply) continue;
      // Conditional on the values just read, so a staff edit made meanwhile is never overwritten
      const result = await database().collection(target.collection).updateOne({ _id: row._id, ...before }, { $set: { ...set, updatedAt: now } });
      if (!result.modifiedCount) { process.stdout.write(`  skipped (changed meanwhile)\n`); continue; }
      await audits().insertOne({ actorName: "Blog image migration", entityId: String(row._id), entityType: target.entity,
        action: target.action, ip: "local", at: now, after: { images: changes.length } });
    }
  }
  process.stdout.write(`${apply ? "Updated" : "Would update"} ${changed} record(s).\n`);
  if (!apply && changed) process.stdout.write("Dry run only. Run again with --apply to update them.\n");
  await mongoose.disconnect();
}

async function run() {
  const [step, ...rest] = process.argv.slice(2);
  const apply = rest.includes("--apply");
  const args = rest.filter(arg => arg !== "--apply");
  if (step === "upload" && args.length === 1) return uploadStep(resolve(args[0]), apply);
  if (step === "records" && !args.length) return recordsStep(apply);
  throw new Error("Usage: node scripts/blog-images.ts upload <public dir> [--apply] | records [--apply]");
}

if (import.meta.url === new URL(process.argv[1] ?? "", "file://").href) {
  run().catch(async error => {
    process.stderr.write("Blog images failed: " + (error instanceof Error ? error.message : "unknown error") + "\n");
    await mongoose.disconnect().catch(() => undefined);
    process.exitCode = 1;
  });
}
