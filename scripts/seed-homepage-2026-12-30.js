/**
 * Copy the published local 30 Dec homepage snapshot into the destination site's existing CMS page.
 * Deploy the accompanying frontend build and backend defaults first. Run with the live
 * backend's MONGO_URL, preview the changes, then use --apply. The backup uses the usual
 * ngt_content_migration_backups collection so the before-state can be inspected by run ID.
 */
import "dotenv/config";
import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { MongoClient } from "mongodb";
import { sectionSchema } from "../src/controllers/site_pages/sitePageController.js";
import { PUBLISH_PROTECTED_SITE_PAGE_KEYS, SITE_PAGE_DEFAULTS } from "../src/models/site_pages/sitePageDefaults.js";
import { runAsCommand } from "./cmsImageMigration.js";
import snapshot from "./homepage-content-2026-12-30.json" with { type: "json" };

const key = "home";
const migration = "homepage-2026-12-30";
const collection = "ngt_site_pages";
const sectionKeys = ["heroSlider", "sewaQuickActions", "fiveAreasOfWork", "featuredMissions", "chairmanMessage", "csrPartnerships"];

class SeedError extends Error {}

function verifySnapshot() {
  const { definition } = SITE_PAGE_DEFAULTS[key];
  if (Object.keys(snapshot).length !== sectionKeys.length) throw new SeedError("Unexpected homepage snapshot scope.");
  for (const sectionKey of sectionKeys) {
    const meta = definition.sections.find(({ key }) => key === sectionKey);
    if (!meta || !sectionSchema(meta, PUBLISH_PROTECTED_SITE_PAGE_KEYS.has(key)).safeParse(snapshot[sectionKey]).success) {
      throw new SeedError(`Invalid homepage snapshot section: ${sectionKey}.`);
    }
  }
}

function planHomepage(page) {
  const sections = [];
  const fields = {};
  for (const sectionKey of sectionKeys) {
    const content = snapshot[sectionKey];
    const defaults = SITE_PAGE_DEFAULTS[key].sections[sectionKey];
    // Match the CMS section save format so an imported choice survives default syncing.
    const saved = createHash("sha1").update(JSON.stringify(content)).digest("hex").slice(0, 16);
    if (isDeepStrictEqual(page.sections?.[sectionKey], content) &&
        isDeepStrictEqual(page.defaults?.[sectionKey], defaults) && page.saved?.[sectionKey] === saved) continue;
    sections.push(sectionKey);
    fields[`sections.${sectionKey}`] = content;
    fields[`defaults.${sectionKey}`] = defaults;
    fields[`saved.${sectionKey}`] = saved;
  }
  return { sections, fields };
}

async function applyHomepage(client, db, page, plan) {
  const hello = await db.admin().command({ hello: 1 });
  if (!hello.setName && hello.msg !== "isdbgrid") throw new SeedError("MongoDB replica set/Atlas is required for atomic backup and seed writes.");
  const session = client.startSession();
  const runId = randomUUID();
  const pages = db.collection(collection);
  try {
    await session.withTransaction(async () => {
      const at = new Date();
      const selector = { _id: page._id, key, updatedAt: Object.hasOwn(page, "updatedAt") ? page.updatedAt : { $exists: false } };
      const result = await pages.updateOne(selector, { $set: { ...plan.fields, updatedAt: at } }, { session });
      if (result.matchedCount !== 1) throw new SeedError("Homepage CMS changed during the seed. Run the dry run again before applying.");
      await db.collection("ngt_content_migration_backups").insertOne({
        runId, migration, collection, selector: { key }, before: page, at,
      }, { session });
      await db.collection("ngt_audit_events").insertOne({
        action: "HOMEPAGE_CONTENT_SEEDED", actorName: "Homepage CMS seed", entityType: collection,
        entityId: key, runId, at, ip: "server-script",
      }, { session });
    }, { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } });
  } finally {
    await session.endSession();
  }
  const stored = await pages.findOne({ _id: page._id, key });
  if (!stored || planHomepage(stored).sections.length) throw new SeedError(`Homepage seed verification failed. Backup run: ${runId}.`);
  return runId;
}

export async function seedHomepage(args, { env = process.env, log = (line) => process.stdout.write(line + "\n") } = {}) {
  if (args.length > 1 || args.some((arg) => arg !== "--plan" && arg !== "--apply")) {
    throw new Error(`Usage: npm run seed:${migration} -- [--plan | --apply]`);
  }
  try {
    verifySnapshot();
  } catch (error) {
    if (error instanceof SeedError) throw new Error(error.message);
    throw error;
  }
  if (args[0] === "--plan") {
    log(`Offline homepage snapshot: ${sectionKeys.join(", ")}.`);
    log(`Featured Missions: ${snapshot.featuredMissions.items.length} cards. No connections or writes.`);
    return { sections: sectionKeys };
  }
  if (!/^mongodb(?:\+srv)?:\/\//.test(env.MONGO_URL ?? "")) throw new Error("Configure MONGO_URL in the destination backend environment.");

  let client;
  try {
    client = new MongoClient(env.MONGO_URL, { serverSelectionTimeoutMS: 10_000 });
    await client.connect();
    const db = client.db();
    if (["test", "admin", "local", "config"].includes(db.databaseName)) throw new SeedError("Use an explicit application database in MONGO_URL.");
    const page = await db.collection(collection).findOne({ key });
    if (!page) throw new SeedError("The destination has no Home CMS record. Save the Home page in CMS before applying the seed.");
    const plan = planHomepage(page);
    log(`Destination database: ${db.databaseName}.`);
    if (!plan.sections.length) {
      log("Homepage already matches the snapshot.");
      return { sections: [] };
    }
    log(`Homepage sections to update: ${plan.sections.join(", ")}.`);
    if (args[0] !== "--apply") {
      log("Dry run complete. Run with --apply to write these sections and back up the previous record.");
      return { sections: plan.sections };
    }
    const runId = await applyHomepage(client, db, page, plan);
    log(`Updated and verified ${plan.sections.length} homepage sections. Backup run: ${runId}.`);
    return { sections: plan.sections, runId };
  } catch (error) {
    if (error instanceof SeedError) throw new Error(error.message);
    throw new Error("Homepage seed failed. Check the destination MongoDB configuration and connectivity.");
  } finally {
    await client?.close();
  }
}

runAsCommand(import.meta.url, seedHomepage);
