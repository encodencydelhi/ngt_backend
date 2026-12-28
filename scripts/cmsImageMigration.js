/**
 * Shared by the CMS photo migrations (Ann Sewa, Ayush Mitra and Bachchon Ki Rangshala).
 *
 * A migration moves the photos the site was seeded with to the server's own Cloudinary account.
 * It must never replace a photo that staff chose in the admin panel, and one edited card or a
 * record that does not exist yet must not stop the rest of the run.
 */
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { MongoClient } from "mongodb";
import { SITE_PAGE_DEFAULTS } from "../src/models/site_pages/sitePageDefaults.js";
import { syncDocWithDefaults } from "../src/controllers/site_pages/sitePageController.js";

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const cardIdentityFields = ["id", "slug", "title", "name", "label", "heading", "eyebrow"];

// Photos put in place by a seed, never by the admin uploader (which saves to namo-gange/content, pages, seo and blogs).
const seededPhotos = [
  /^\/(?!\/)/, // a file from the website's public folder
  /\/site_pages\/defaults\//,
  /\/namo-gange\/ann-sewa\/seed\//,
  /\/namo-gange\/(?:ayush-mitra|bachchon-ki-rangshala|grand-master-of-yoga|acharyaji-online)\/.+-[0-9a-f]{12}\.\w+$/,
  /\/namo-gange\/blogs\/(?:download_5|listening_as_an_act_of_sewa)\.webp$/, // earlier starter articles
];

/** True for an empty photo field or one that still holds a photo a seed put there. */
export function isSeededPhoto(value) {
  if (value === undefined || value === null) return true;
  if (typeof value !== "string") return false;
  return !value.trim() || seededPhotos.some((pattern) => pattern.test(value.trim()));
}

/** Every photo inside `value` that `assetFor` recognises as one this migration can copy. */
export function collectImages(value, assetFor, found = new Set()) {
  if (assetFor(value)) found.add(value);
  else if (Array.isArray(value)) value.forEach((item) => collectImages(item, assetFor, found));
  else if (isRecord(value)) Object.values(value).forEach((item) => collectImages(item, assetFor, found));
  return found;
}

/**
 * Returns `current` with its seeded photos moved to the server's account; `current` itself is not changed.
 * Text, card order and photos chosen by staff stay as they are. Cards are matched by identity, never
 * by position. `report(path, reason)` is called for everything that was deliberately left alone.
 */
export function patchImages(current, template, urls, { assetFor, report = () => {}, path = "" }) {
  const next = (child, childTemplate, key) =>
    patchImages(child, childTemplate, urls, { assetFor, report, path: path ? `${path}.${key}` : String(key) });

  if (assetFor(template)) {
    const target = urls.get(template) ?? template;
    if (current === target) return current;
    // A photo this migration also copies stays the same picture, on this run and on every later one.
    if (urls.has(current)) return urls.get(current);
    if ([...urls.values()].includes(current)) return current;
    if (isSeededPhoto(current)) return target;
    report(path, "photo chosen in the admin panel");
    return current;
  }
  if (Array.isArray(template)) {
    if (!Array.isArray(current)) {
      report(path, "list not saved for this page");
      return current;
    }
    const matched = new Map();
    for (const item of template) {
      if (!collectImages(item, assetFor).size) continue;
      const field = isRecord(item) && cardIdentityFields.find((key) => typeof item[key] === "string" && item[key]);
      if (!field) throw new Error(`No stable card identity at ${path}.`);
      const matches = current.flatMap((row, index) => (row?.[field] === item[field] ? [index] : []));
      if (matches.length === 1) matched.set(matches[0], item);
      else report(`${path} "${item[field]}"`, matches.length ? "more than one card with this name" : "card renamed or removed in the admin panel");
    }
    return current.map((row, index) => (matched.has(index) ? next(row, matched.get(index), index) : row));
  }
  if (!isRecord(template)) return current;
  const result = isRecord(current) ? { ...current } : {};
  for (const [key, value] of Object.entries(template)) {
    if (!collectImages(value, assetFor).size) continue;
    const patched = next(result[key], value, key);
    if (patched !== undefined) result[key] = patched;
  }
  return result;
}

/**
 * The record as the CMS serves it today. Fields never edited in the admin panel follow the current
 * defaults first; otherwise changing one photo in a list would freeze that list on its old text.
 */
async function upToDate(target, record) {
  if (target.collection !== "ngt_site_pages") return record;
  const page = { ...record, markModified() {} };
  await syncDocWithDefaults(page, SITE_PAGE_DEFAULTS[record.key]);
  delete page.markModified;
  return page;
}

/** The records that would change. Reads only. `report(label, path, reason)` receives what is left alone. */
export async function planDatabase(db, targets, urls, { assetFor, session, report = () => {} }) {
  const plans = [];
  for (const target of targets) {
    const rows = await db.collection(target.collection).find(target.filter, { session }).limit(2).toArray();
    if (rows.length > 1) throw new Error(`Duplicate records for ${target.label}; resolve them first.`);
    const before = rows[0];
    if (before?.deletedAt) {
      report(target.label, "", "archived");
      continue;
    }
    if (!before && !target.create) {
      report(target.label, "", "not created on this server yet, so there is nothing to update");
      continue;
    }
    const base = before ? await upToDate(target, before) : target.create;
    const patch = patchImages(base, target.template, urls, {
      assetFor,
      report: (path, reason) => report(target.label, path, reason),
    });
    const after = { ...base, ...patch };
    if (!before || !same(base, after)) plans.push({ ...target, before, after });
  }
  return plans;
}

/** All changes and their backups commit together; a concurrent CMS edit aborts the transaction. */
export async function applyDatabase(client, db, targets, urls, { assetFor, migration, action, actorName }) {
  const session = client.startSession();
  const runId = randomUUID();
  const write = { session, ignoreUndefined: true };
  let count = 0;
  try {
    await session.withTransaction(async () => {
      const plans = await planDatabase(db, targets, urls, { assetFor, session });
      count = plans.length;
      for (const { collection, filter, label, template, before, after } of plans) {
        const now = new Date();
        await db.collection("ngt_content_migration_backups").insertOne(
          { runId, migration, collection, selector: filter, before: before ?? null, at: now }, write);
        if (before) {
          // Publication, SEO text and every other field of the record stay as they are.
          const names = [...Object.keys(template), ...(collection === "ngt_site_pages" ? ["defaults", "definition"] : [])];
          const fields = Object.fromEntries(names.filter((name) => after[name] !== undefined).map((name) => [name, after[name]]));
          await db.collection(collection).updateOne({ _id: before._id }, { $set: { ...fields, updatedAt: now } }, write);
        } else {
          await db.collection(collection).insertOne({ ...after, createdAt: now, updatedAt: now }, write);
        }
        await db.collection("ngt_audit_events").insertOne(
          { action, actorName, entityType: collection, entityId: label, runId, at: now, ip: "server-script" }, write);
      }
    }, { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } });
  } finally {
    await session.endSession();
  }
  if ((await planDatabase(db, targets, urls, { assetFor })).length) {
    throw new Error("Post-write verification failed; inspect the migration backup run.");
  }
  return { runId, count };
}

/** Cloudinary's Admin API nests the status under `error`; the uploader and tests put it at the top level. */
export const isMissingAsset = (error) => (error?.http_code ?? error?.error?.http_code) === 404;

const requiredSettings = ["MONGO_URL", "CLOUDINARY_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"];

/**
 * Runs one or more photo seeds: `--plan` (offline list), no option (dry run) or `--apply`.
 * Every seed is checked against the database and Cloudinary before the first one writes anything.
 * A seed is `{ name, seedTargets, imageValues, copyImages, migration }`.
 */
export async function runPhotoSeeds(args, { command, seeds, env = process.env, provider, log = (line) => process.stdout.write(line + "\n") }) {
  if (args.length > 1 || args.some((arg) => !["--apply", "--plan"].includes(arg))) {
    throw new Error(`Usage: npm run ${command} -- [--plan | --apply]`);
  }
  const jobs = seeds.map((seed) => {
    const targets = seed.seedTargets();
    return { ...seed, targets, images: new Set(targets.flatMap((target) => [...seed.imageValues(target.template)])) };
  });
  if (args[0] === "--plan") {
    for (const { name, targets, images } of jobs) {
      log(`${name}: ${targets.length} records, ${images.size} photos`);
      targets.forEach((target) => log(`- ${target.label}`));
    }
    log("Offline plan. No connections or writes.");
    return;
  }
  for (const key of requiredSettings) {
    if (!env[key]?.trim()) throw new Error(`Configure ${key} in the server environment.`);
  }
  if (!/^mongodb(?:\+srv)?:\/\//.test(env.MONGO_URL) || !/^[a-z0-9_-]+$/.test(env.CLOUDINARY_NAME)) {
    throw new Error("Invalid database URI or Cloudinary account name.");
  }
  const client = new MongoClient(env.MONGO_URL, { serverSelectionTimeoutMS: 10000 });
  try {
    await client.connect();
    const db = client.db();
    if (["test", "admin", "local", "config"].includes(db.databaseName)) throw new Error("Use an explicit application database in MONGO_URL.");
    log(`Destination database: ${db.databaseName}; Cloudinary: ${env.CLOUDINARY_NAME}`);
    for (const { name, targets, images, copyImages, migration } of jobs) {
      log(`\n${name}`);
      const plans = await planDatabase(db, targets, await copyImages(images, env, false, provider), {
        assetFor: migration.assetFor,
        report: (label, path, reason) => log(`Left as it is: ${label}${path ? ` ${path}` : ""} (${reason})`),
      });
      plans.forEach((plan) => log(`${plan.before ? "Update photos" : "Create page"}: ${plan.label}`));
      if (!plans.length) log("Already up to date.");
    }
    if (args[0] !== "--apply") {
      log("\nDRY RUN complete. No uploads or database writes. Run with --apply on the intended server to execute.");
      return;
    }
    const hello = await db.admin().command({ hello: 1 });
    if (!hello.setName && hello.msg !== "isdbgrid") throw new Error("MongoDB replica set/Atlas is required for atomic backups and writes.");
    log("");
    for (const { name, targets, images, copyImages, migration } of jobs) {
      const result = await applyDatabase(client, db, targets, await copyImages(images, env, true, provider), migration);
      log(`${name}: ${result.count} records changed and verified. Backup run: ${result.runId}`);
    }
    log("DONE.");
  } finally {
    await client.close();
  }
}

/** Runs `task` when its script was started from the command line, not when it is imported. */
export function runAsCommand(moduleUrl, task) {
  if (!process.argv[1] || moduleUrl !== pathToFileURL(process.argv[1]).href) return;
  task(process.argv.slice(2)).catch((error) => {
    // Never print MongoDB or provider errors: they may contain connection strings or signed URLs.
    process.stderr.write((error?.constructor === Error
      ? error.message
      : "Migration failed. Check configuration/network; no raw provider details are logged.") + "\n");
    process.exitCode = 1;
  });
}
