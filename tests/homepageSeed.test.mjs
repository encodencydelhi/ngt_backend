import assert from "node:assert/strict";
import { test } from "node:test";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { MongoClient } from "mongodb";
import { seedHomepage } from "../scripts/seed-homepage-2026-12-30.js";
import snapshot from "../scripts/homepage-content-2026-12-30.json" with { type: "json" };
import { syncDocWithDefaults } from "../src/controllers/site_pages/sitePageController.js";

test("the homepage seed previews, backs up, applies and verifies only the captured sections", async (t) => {
  const offline = await seedHomepage(["--plan"], { env: {}, log() {} });
  assert.deepEqual(offline.sections, Object.keys(snapshot));
  const replica = await MongoMemoryReplSet.create({
    binary: { version: process.env.MONGOMS_VERSION || "8.0.10" }, replSet: { count: 1 },
  });
  t.after(() => replica.stop());
  const uri = replica.getUri("homepage_seed_test");
  const client = await new MongoClient(uri).connect();
  t.after(() => client.close());
  const db = client.db();
  const pages = db.collection("ngt_site_pages");
  const backups = db.collection("ngt_content_migration_backups");
  const audit = db.collection("ngt_audit_events");
  const settings = { env: { MONGO_URL: uri }, log() {} };
  await pages.insertOne({
    key: "home", title: "Live Home", path: "/", updatedAt: new Date("2026-12-29T00:00:00Z"),
    sections: { featuredMissions: { items: [] }, ourJourney: { heading: "Keep this live copy" } },
    defaults: { ourJourney: { heading: "Previous default" } },
    saved: { ourJourney: "keep" }, seo: { metaTitle: "Live SEO" },
    publish: { status: "Published", visibility: "Public" },
  });
  await pages.insertOne({ key: "aboutUs", sections: { intro: { title: "Keep this page" } } });
  const before = await pages.findOne({ key: "home" });
  const otherPage = await pages.findOne({ key: "aboutUs" });

  assert.deepEqual((await seedHomepage([], settings)).sections, Object.keys(snapshot));
  assert.deepEqual(await pages.findOne({ key: "home" }), before);
  assert.equal(await backups.countDocuments(), 0);
  const { sections, runId } = await seedHomepage(["--apply"], settings);
  assert.deepEqual(sections, Object.keys(snapshot));
  const after = await pages.findOne({ key: "home" });
  assert.deepEqual(await pages.findOne({ key: "aboutUs" }), otherPage);
  assert.deepEqual(after.sections.ourJourney, before.sections.ourJourney);
  assert.deepEqual(after.defaults.ourJourney, before.defaults.ourJourney);
  assert.equal(after.saved.ourJourney, before.saved.ourJourney);
  assert.deepEqual(after.seo, before.seo);
  assert.deepEqual(after.publish, before.publish);
  assert.deepEqual((await backups.findOne({ runId })).before, before);
  assert.equal(await audit.countDocuments({ runId, action: "HOMEPAGE_CONTENT_SEEDED" }), 1);
  const publicCopy = await syncDocWithDefaults({ ...after, markModified() {} });
  for (const key of sections) assert.deepEqual(publicCopy.sections[key], snapshot[key], key);
  assert.deepEqual((await seedHomepage(["--apply"], settings)).sections, []);
  assert.equal(await backups.countDocuments(), 1);
});
