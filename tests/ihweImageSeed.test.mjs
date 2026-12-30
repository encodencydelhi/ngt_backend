import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { promisify } from "node:util";
import { MongoClient } from "mongodb";
import { MongoMemoryServer } from "mongodb-memory-server";

const run = promisify(execFile);
const script = fileURLToPath(new URL("../scripts/seed-ihwe-images.js", import.meta.url));
const official = "/event/international-health-wellness-expo/official/";
const oldAsset = "https://res.cloudinary.com/example/image/upload/v100/site_pages/defaults/event/international-health-wellness-expo/";

test("IHWE image seed creates a missing record and updates an older record without losing CMS edits", async t => {
  const db = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  const uri = db.getUri("ihwe_image_seed_test");
  const client = new MongoClient(uri);
  t.after(async () => {
    await client.close();
    await db.stop();
  });
  const seed = async (...args) => (await run(process.execPath, [script, ...args], { env: { ...process.env, MONGO_URL: uri } })).stdout;
  const pages = client.db().collection("ngt_site_pages");
  const filter = { key: "healthWellnessExpo" };
  assert.match(await seed(), /Dry run.*would be created/);
  assert.equal(await pages.findOne(filter), null);
  assert.match(await seed("--apply"), /Created and verified/);

  const initial = await pages.findOne(filter);
  assert.equal(initial.sections.hero.desktopImage, official + "expo-banner.webp");
  const [first, second, ...rest] = initial.sections.sectors.items;
  const customAlt = "Staff photo of the Ayurveda pavilion";
  const sectors = [{ ...second, image: "/uploads/ihwe-staff.webp", imageAlt: customAlt }, { ...first, image: oldAsset + "sector-01.png", imageAlt: "Old alt", pointOne: "Edited card copy" }, ...rest];
  const publish = { status: "Published", visibility: "Public" };
  await pages.updateOne(filter, {
    $set: {
      "sections.hero.desktopImage": oldAsset + "hero-reference.webp",
      "sections.sectors.items": sectors,
      "sections.missionVision": null,
      "sections.about.title": "Edited section title",
      "sections.about.isActive": false,
      "seo.ogTitle": "Edited sharing title",
      publish,
    },
  });

  const before = await pages.findOne(filter);
  assert.match(await seed(), /Dry run.*would change/);
  assert.deepEqual(await pages.findOne(filter), before);
  assert.match(await seed("--apply"), /Saved and verified/);
  const current = await pages.findOne(filter);
  assert.equal(current.sections.hero.desktopImage, official + "expo-banner.webp");
  assert.equal(current.sections.missionVision.missionImage, official + "mission-expo-demo.webp");
  assert.deepEqual(current.sections.sectors.items[0], sectors[0]);
  assert.equal(current.sections.sectors.items[1].image, official + "sector-01.webp");
  assert.equal(current.sections.sectors.items[1].imageAlt, first.imageAlt);
  assert.equal(current.sections.sectors.items[1].pointOne, "Edited card copy");
  assert.equal(current.sections.about.title, "Edited section title");
  assert.equal(current.sections.about.isActive, false);
  assert.equal(current.seo.ogTitle, "Edited sharing title");
  assert.deepEqual(current.publish, publish);
  assert.match(await seed("--apply"), /already current/);
  assert.deepEqual(await pages.findOne(filter), current);
});
