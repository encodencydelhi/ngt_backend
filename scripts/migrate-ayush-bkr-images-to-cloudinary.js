/**
 * Server-side Ayush Mitra & Bachchon Ki Rangshala image migration (Approach 2).
 * Reads compressed <100KB WebP assets bundled in scripts/ayush-bkr-assets/,
 * uploads them to the target environment's Cloudinary account, and atomically
 * updates ngt_site_pages in MongoDB with full backups.
 *
 * Usage:
 *   npm run seed:ayush-bkr -- --plan     (offline check)
 *   npm run seed:ayush-bkr               (dry run against DB & Cloudinary)
 *   npm run seed:ayush-bkr -- --apply    (upload + transactional DB update)
 */
import "dotenv/config";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { MongoClient } from "mongodb";
import { v2 as cloudinary } from "cloudinary";
import { SITE_PAGE_DEFAULTS } from "../src/models/site_pages/sitePageDefaults.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ASSETS_DIR = path.join(__dirname, "ayush-bkr-assets");

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const clone = (value) => structuredClone(value);
const out = (message) => process.stdout.write(message + "\n");

export function assetFor(value) {
  if (typeof value !== "string" || !value.startsWith("/")) return null;
  const clean = value.split("?")[0].split("#")[0].replace(/^\/+/, "");
  if (!clean) return null;
  const localPath = path.join(ASSETS_DIR, clean);
  if (!existsSync(localPath) || !statSync(localPath).isFile()) return null;
  const digest = createHash("sha256").update(readFileSync(localPath)).digest("hex");
  const folder = clean.includes("rangshala")
    ? "namo-gange/bachchon-ki-rangshala"
    : clean.includes("grand-master-of-yoga")
      ? "namo-gange/grand-master-of-yoga"
      : "namo-gange/ayush-mitra";
  const publicId = `${folder}/${clean.replace(/\.[^.]+$/, "")}`;
  return { rel: value, clean, localPath, digest, publicId };
}

export function imageValues(value, found = new Set()) {
  if (assetFor(value)) found.add(value);
  else if (Array.isArray(value)) value.forEach((item) => imageValues(item, found));
  else if (value && typeof value === "object") Object.values(value).forEach((item) => imageValues(item, found));
  return found;
}

export function patchImages(current, template, urls, pathStr = "") {
  if (assetFor(template)) return urls.get(template) ?? template;
  if (Array.isArray(template)) {
    if (!Array.isArray(current)) throw new Error(`Missing image list at ${pathStr}; restore its CMS structure first.`);
    const affected = template.filter((item) => imageValues(item).size);
    const pairs = affected.map((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error(`Unsupported image list at ${pathStr}.`);
      const field = ["id", "slug", "title", "label", "heading", "eyebrow"].find((key) => typeof item[key] === "string" && item[key]);
      if (!field) throw new Error(`No stable card identity at ${pathStr}.`);
      const matches = current.map((row, index) => (row?.[field] === item[field] ? index : -1)).filter((index) => index >= 0);
      if (matches.length !== 1) throw new Error(`Changed or duplicate card identity at ${pathStr}; reconcile this CMS list before applying.`);
      return [matches[0], item];
    });
    return current.map((row, index) => {
      const pair = pairs.find(([position]) => position === index);
      return pair ? patchImages(row, pair[1], urls, `${pathStr}.${index}`) : row;
    });
  }
  if (!template || typeof template !== "object") return current;
  const result = current && typeof current === "object" && !Array.isArray(current) ? { ...current } : {};
  for (const [key, value] of Object.entries(template)) {
    if (!imageValues(value).size) continue;
    result[key] = patchImages(result[key], value, urls, pathStr ? `${pathStr}.${key}` : key);
  }
  return result;
}

export function seedTargets() {
  return Object.entries(SITE_PAGE_DEFAULTS)
    .filter(([, value]) => imageValues(value.sections).size)
    .map(([key, value]) => ({
      collection: "ngt_site_pages",
      filter: { key },
      label: key,
      template: { sections: value.sections, seo: value.seo },
      create: {
        key,
        ...clone(value),
        defaults: clone(value.sections),
        publish: { status: "Published", visibility: "Public" },
      },
    }));
}

export async function planDatabase(db, targets, urls, session) {
  const plans = [];
  for (const target of targets) {
    const rows = await db.collection(target.collection).find(target.filter, { session }).limit(2).toArray();
    if (rows.length > 1) throw new Error(`Duplicate records for ${target.label}; resolve them first.`);
    const before = rows[0];
    if (before?.deletedAt) continue;
    const base = before ?? target.create;
    const after = { ...base, ...patchImages(base, target.template, urls) };
    if (!before || !same(before, after)) plans.push({ ...target, before, after });
  }
  return plans;
}

export async function applyDatabase(client, db, targets, urls) {
  const session = client.startSession();
  const runId = randomUUID();
  let count = 0;
  try {
    await session.withTransaction(
      async () => {
        const plans = await planDatabase(db, targets, urls, session);
        count = plans.length;
        for (const plan of plans) {
          const now = new Date();
          await db.collection("ngt_content_migration_backups").insertOne(
            {
              runId,
              migration: "ayush-bkr-cloudinary",
              collection: plan.collection,
              selector: plan.filter,
              before: plan.before ?? null,
              at: now,
            },
            { session },
          );
          if (plan.before) {
            const fields = Object.fromEntries(Object.keys(plan.template).map((key) => [key, plan.after[key]]));
            await db.collection(plan.collection).updateOne({ _id: plan.before._id }, { $set: { ...fields, updatedAt: now } }, { session });
          } else {
            await db.collection(plan.collection).insertOne({ ...plan.after, createdAt: now, updatedAt: now }, { session });
          }
          await db.collection("ngt_audit_events").insertOne(
            {
              action: "AYUSH_BKR_IMAGES_SEEDED",
              actorName: "Ayush & BKR server seed",
              entityType: plan.collection,
              entityId: plan.label,
              runId,
              at: now,
              ip: "server-script",
            },
            { session },
          );
        }
      },
      { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } },
    );
  } finally {
    await session.endSession();
  }
  if ((await planDatabase(db, targets, urls)).length) throw new Error("Post-write verification failed; inspect the migration backup run.");
  return { runId, count };
}

export async function uploadAssets(values, config, apply, provider = cloudinary) {
  provider.config({
    cloud_name: config.CLOUDINARY_NAME,
    api_key: config.CLOUDINARY_API_KEY,
    api_secret: config.CLOUDINARY_API_SECRET,
    secure: true,
  });
  const urls = new Map();
  for (const source of values) {
    const asset = assetFor(source);
    const id = `${asset.publicId}-${asset.digest.slice(0, 12)}`;
    let result;
    try {
      result = await provider.api.resource(id, { resource_type: "image", context: true, timeout: 60000 });
    } catch (error) {
      if (error?.http_code !== 404) throw new Error("Destination Cloudinary lookup failed. Check account credentials and network.");
    }
    if (!result && !apply) {
      urls.set(source, `https://res.cloudinary.com/${config.CLOUDINARY_NAME}/image/upload/${id}.webp`);
      continue;
    }
    if (!result) {
      try {
        result = await provider.uploader.upload(asset.localPath, {
          public_id: id,
          resource_type: "image",
          overwrite: false,
          unique_filename: false,
          context: { ayush_bkr_source: asset.digest },
          timeout: 120000,
        });
      } catch {
        throw new Error(`Image upload failed for ${asset.clean}; database has not been changed.`);
      }
    }
    if (
      result.context?.custom?.ayush_bkr_source !== asset.digest ||
      result.resource_type !== "image" ||
      !result.secure_url?.startsWith(`https://res.cloudinary.com/${config.CLOUDINARY_NAME}/image/upload/`)
    ) {
      throw new Error(`Destination asset verification failed for ${asset.clean}; database has not been changed.`);
    }
    urls.set(source, result.secure_url);
  }
  return urls;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.some((arg) => !["--apply", "--plan"].includes(arg)) || (args.includes("--apply") && args.includes("--plan"))) {
    throw new Error("Usage: npm run seed:ayush-bkr -- [--plan | --apply]");
  }
  const targets = seedTargets();
  const values = new Set(targets.flatMap((target) => [...imageValues(target.template)]));
  if (args.includes("--plan")) {
    out(`Offline plan: ${targets.length} records, ${values.size} local WebP assets. No connections or writes.`);
    targets.forEach((target) => out(`- ${target.label}`));
    return;
  }
  for (const key of ["MONGO_URL", "CLOUDINARY_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"]) {
    if (!process.env[key]?.trim()) throw new Error(`Configure ${key} in the server environment.`);
  }
  if (!/^mongodb(?:\+srv)?:\/\//.test(process.env.MONGO_URL) || !/^[a-z0-9_-]+$/.test(process.env.CLOUDINARY_NAME)) {
    throw new Error("Invalid database URI or Cloudinary account name.");
  }
  const client = new MongoClient(process.env.MONGO_URL, { serverSelectionTimeoutMS: 10000 });
  try {
    await client.connect();
    const db = client.db();
    if (["test", "admin", "local", "config"].includes(db.databaseName)) throw new Error("Use an explicit application database in MONGO_URL.");
    out(`Destination database: ${db.databaseName}; Cloudinary: ${process.env.CLOUDINARY_NAME}`);
    const preview = await uploadAssets(values, process.env, false);
    const plans = await planDatabase(db, targets, preview);
    plans.forEach((plan) => out(`${plan.before ? "Update images" : "Create CMS page"}: ${plan.label}`));
    if (!args.includes("--apply")) {
      out("DRY RUN complete. No uploads or database writes. Run with --apply on the intended server to execute.");
      return;
    }
    const hello = await db.admin().command({ hello: 1 });
    if (!hello.setName && hello.msg !== "isdbgrid") throw new Error("MongoDB replica set/Atlas is required for atomic backups and writes.");
    const urls = await uploadAssets(values, process.env, true);
    const result = await applyDatabase(client, db, targets, urls);
    out(`Verified ${result.count} changed records. Backup run: ${result.runId}`);
  } finally {
    await client.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    const message = error?.constructor === Error ? error.message : "Migration failed. Check configuration/network; no raw provider details are logged.";
    process.stderr.write(message + "\n");
    process.exitCode = 1;
  });
}
