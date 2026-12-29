import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { MongoClient } from "mongodb";
import { applyDatabase as applyPlans, patchImages as patch, planDatabase as plan } from "../scripts/cmsImageMigration.js";
import { assetFor, copyAssets, imageValues, migration, seedTargets } from "../scripts/migrate-ann-sewa-images-to-cloudinary.js";
import * as ayushBkr from "../scripts/migrate-ayush-bkr-images-to-cloudinary.js";
import { seedPhotos } from "../scripts/seed-photos.js";
import { imageChanges } from "../scripts/seed-katha-images.js";
import { SITE_PAGE_DEFAULTS } from "../src/models/site_pages/sitePageDefaults.js";
import { SHRIMAD_BHAGWAT_KATHA_PAGE_KEY } from "../src/models/site_pages/sitePageDefaultsShrimadBhagwatKatha.js";

const targets = seedTargets();
const source = targets.find(target => target.label === "annSewa").template.sections.hero.image;
const destination = "https://res.cloudinary.com/seed-test/image/upload/v123/seed/hero.png";
const urls = new Map([[source, destination]]);
const staffPhoto = "https://res.cloudinary.com/seed-test/image/upload/v1/namo-gange/content/staff-choice.jpg";
const patchImages = (current, template, images, report) => patch(current, template, images, { assetFor, report });
const planDatabase = (db, targets, images, report) => plan(db, targets, images, { assetFor, report });
const applyDatabase = (connection, db, targets, images) => applyPlans(connection, db, targets, images, migration);
let replica;
let client;
before(async () => {
  replica = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  client = await new MongoClient(replica.getUri()).connect();
});
after(async () => { await client?.close(); await replica?.stop(); });

test("all committed image slots have manifest originals and stable card identities", () => {
  assert.equal(targets.length, 13);
  for (const target of targets) {
    for (const image of imageValues(target.template)) assert.ok(assetFor(image).original.includes("/image/upload/v"));
    assert.deepEqual(patchImages(target.create ?? target.template, target.template, new Map()), target.create ?? target.template);
  }
  // The website recognises a copied picture by its name (ngt_frontend/components/missions/ann-sewa/realImages.ts).
  assert.match(assetFor(source).publicId, /^namo-gange\/ann-sewa\/seed\/ann-sewa-hero-enhanced-[0-9a-f]{12}$/);
  const assets = targets.flatMap(target => [...imageValues(target.template)].map(assetFor));
  assert.equal(new Set(assets.map(asset => asset.publicId)).size, new Set(assets.map(asset => asset.original)).size);
  assert.equal(assetFor("https://untrusted.example/picture.png"), null);
  assert.throws(() => assetFor(source.replace("ann-sewa-hero-enhanced.png", "unknown.png")), /manifest/);
});

test("reordered cards keep their text/order and receive the correct image; renamed cards are reported and left alone", () => {
  const template = { items: [{ id: "ann", image: source }, { id: "other", image: "/keep.webp" }] };
  const current = { heading: "Staff edited", items: [{ id: "other", image: "/custom.webp" }, { id: "ann", image: "/old.webp", title: "Custom title" }] };
  const next = patchImages(current, template, urls);
  assert.equal(next.heading, "Staff edited");
  assert.deepEqual(next.items[0], current.items[0]);
  assert.equal(next.items[1].title, "Custom title");
  assert.equal(next.items[1].image, destination);
  assert.equal(current.items[1].image, "/old.webp");
  const left = [];
  const renamed = { items: [{ id: "renamed", image: "/old.webp" }] };
  assert.deepEqual(patchImages(renamed, template, urls, (path, reason) => left.push([path, reason])), renamed);
  assert.match(left[0].join(" "), /items "ann" card renamed or removed/);
});

test("a photo chosen in the admin panel is never replaced, while every seeded one is", () => {
  const template = { hero: { image: source } };
  const left = [];
  const chosen = { hero: { image: staffPhoto, title: "Live title" } };
  assert.deepEqual(patchImages(chosen, template, urls, (path) => left.push(path)), chosen);
  assert.deepEqual(left, ["hero.image"]);
  for (const seeded of [undefined, null, "", "/old.webp", source, "https://res.cloudinary.com/any/image/upload/v1/site_pages/defaults/hero.png",
    "https://res.cloudinary.com/any/image/upload/v1/namo-gange/ann-sewa/seed/0a1b.png"]) {
    assert.equal(patchImages({ hero: { image: seeded } }, template, urls).hero.image, destination, String(seeded));
  }
});

test("a seeded photo that already differs from the current default stays the same picture", () => {
  const other = [...imageValues(targets.find((item) => item.label === "annSewa").template)].find((image) => image !== source);
  const images = new Map([...urls, [other, "https://res.cloudinary.com/seed-test/image/upload/v1/other.png"]]);
  const moved = patchImages({ image: other }, { image: source }, images);
  assert.equal(moved.image, images.get(other));
  assert.deepEqual(patchImages(moved, { image: source }, images), moved, "a second run changes nothing");
});

test("dry run never uploads; apply deduplicates originals and retries reuse verified copies", async () => {
  const resources = new Map();
  let uploads = 0;
  const provider = { config() {}, api: { async resource(id) {
    if (!resources.has(id)) throw { error: { http_code: 404, message: "Resource not found" } }; // the Admin API's real shape
    return resources.get(id);
  } }, uploader: { async upload(original, options) {
    uploads++;
    assert.equal(options.overwrite, false);
    assert.equal(original, assetFor(source).original);
    const result = { resource_type: "image", context: { custom: options.context }, secure_url: `https://res.cloudinary.com/seed-test/image/upload/v123/${options.public_id}.png` };
    resources.set(options.public_id, result);
    return result;
  } } };
  const config = { CLOUDINARY_NAME: "seed-test" };
  const values = new Set([source, assetFor(source).original]);
  await copyAssets(values, config, false, provider);
  assert.equal(uploads, 0);
  const applied = await copyAssets(values, config, true, provider);
  assert.equal(uploads, 1);
  assert.match(applied.get(source), /\/upload\/f_auto,q_auto,c_limit\/v123\//);
  assert.deepEqual(await copyAssets(values, config, false, provider), applied);
  assert.deepEqual(await copyAssets(values, config, true, provider), applied);
  assert.equal(uploads, 1);
  resources.values().next().value.context.custom.ann_sewa_source = "different";
  await assert.rejects(copyAssets(values, config, true, provider), /verification/);
});

const target = { collection: "ngt_site_pages", label: "annSewa", filter: { key: "annSewa" }, template: { sections: { hero: { image: source } } },
  create: { key: "annSewa", sections: { hero: { image: source, title: "Seed title" } }, defaults: { hero: { image: source } }, publish: { status: "Published" } } };

test("existing CMS updates are backed up/audited, preserve publication and retry without writes", async () => {
  const db = client.db("seed_existing");
  await db.collection(target.collection).insertOne({ key: "annSewa", sections: { hero: { image: "/old.webp", title: "Live title" } }, publish: { status: "Draft" } });
  assert.equal((await planDatabase(db, [target], urls)).length, 1);
  assert.equal(await db.collection("ngt_content_migration_backups").countDocuments(), 0);
  assert.equal((await applyDatabase(client, db, [target], urls)).count, 1);
  const page = await db.collection(target.collection).findOne({ key: "annSewa" });
  assert.equal(page.sections.hero.title, "Live title");
  assert.equal(page.sections.hero.image, destination);
  assert.equal(page.publish.status, "Draft");
  assert.equal((await db.collection("ngt_content_migration_backups").findOne()).before.sections.hero.image, "/old.webp");
  assert.equal((await applyDatabase(client, db, [target], urls)).count, 0);
  assert.equal(await db.collection("ngt_audit_events").countDocuments(), 1);
});

test("missing CMS uses committed content, missing blogs are skipped and duplicate records block", async () => {
  const db = client.db("seed_missing");
  assert.equal((await applyDatabase(client, db, [target], urls)).count, 1);
  const page = await db.collection(target.collection).findOne({ key: "annSewa" });
  assert.equal(page.defaults.hero.image, source);
  assert.equal(page.sections.hero.image, destination);
  const left = [];
  const blog = { ...target, collection: "blogs", label: "blog:none", create: undefined };
  assert.deepEqual(await planDatabase(db, [blog], urls, (label, path, reason) => left.push(`${label} ${reason}`)), []);
  assert.match(left[0], /^blog:none not created on this server yet/);
  await db.collection(target.collection).insertOne({ key: "annSewa" });
  await assert.rejects(planDatabase(db, [target], urls), /Duplicate/);
});

test("a write failure rolls back both the CMS update and its backup", async () => {
  const db = client.db("seed_failure");
  await db.collection(target.collection).insertOne({ key: "annSewa", sections: { hero: { image: "/old.webp" } } });
  await db.createCollection("ngt_audit_events", { validator: { action: "never-accept-this-migration" } });
  await assert.rejects(applyDatabase(client, db, [target], urls));
  assert.equal((await db.collection(target.collection).findOne()).sections.hero.image, "/old.webp");
  assert.equal(await db.collection("ngt_content_migration_backups").countDocuments(), 0);
});

test("archived records stay unchanged", async () => {
  const db = client.db("seed_archived");
  await db.collection(target.collection).insertOne({ key: "annSewa", deletedAt: new Date() });
  assert.equal((await applyDatabase(client, db, [target], urls)).count, 0);
});

test("a page saved from older defaults keeps following them: only edited text and photos stay", async () => {
  const db = client.db("seed_older_defaults");
  const page = seedTargets().find((item) => item.label === "home");
  const current = SITE_PAGE_DEFAULTS.home.sections.supportACause;
  const old = { ...current, items: current.items.map((card) => ({ ...card, description: "Text of an earlier release", image: "/home/earlier.webp" })) };
  await db.collection("ngt_site_pages").insertOne({
    key: "home", sections: { supportACause: { ...old, heading: "Heading typed by staff" } }, defaults: { supportACause: old }, publish: { status: "Published" },
  });
  const images = new Map([...imageValues(page.template)].map((image, index) => [image, `https://res.cloudinary.com/seed-test/image/upload/v1/${index}.jpg`]));
  assert.equal((await applyDatabase(client, db, [page], images)).count, 1);
  const saved = (await db.collection("ngt_site_pages").findOne({ key: "home" })).sections.supportACause;
  assert.equal(saved.heading, "Heading typed by staff");
  assert.deepEqual(saved.items.map((card) => card.description), current.items.map((card) => card.description));
  assert.equal(saved.items[0].image, images.get(current.items[0].image));
  assert.equal((await applyDatabase(client, db, [page], images)).count, 0);
});

test("Ayush Mitra and Rangshala photos move the same way and keep the admin's photo", async () => {
  const db = client.db("seed_ayush_bkr");
  const pages = ayushBkr.seedTargets();
  const all = new Set(pages.flatMap((page) => [...ayushBkr.imageValues(page.template)]));
  const images = new Map([...all].map((image) => [image, `https://res.cloudinary.com/seed-test/image/upload/v1/${ayushBkr.assetFor(image).publicId}.webp`]));
  const hero = SITE_PAGE_DEFAULTS.ayushMitra.sections.hero;
  await db.collection("ngt_site_pages").insertOne({ key: "ayushMitra", sections: { hero: { ...hero, image: staffPhoto } }, defaults: SITE_PAGE_DEFAULTS.ayushMitra.sections });
  assert.equal((await applyPlans(client, db, pages, images, ayushBkr.migration)).count, pages.length);
  const saved = await db.collection("ngt_site_pages").findOne({ key: "ayushMitra" });
  assert.equal(saved.sections.hero.image, staffPhoto);
  assert.equal(saved.sections.about.image, images.get(SITE_PAGE_DEFAULTS.ayushMitra.sections.about.image));
  assert.equal((await applyPlans(client, db, pages, images, ayushBkr.migration)).count, 0);
});

test("seed:photos runs both seeds in one command: a dry run writes nothing, a failed check writes nothing, a second run changes nothing", async () => {
  const resources = new Map();
  let broken = "";
  const provider = { config() {}, api: { async resource(id) {
    if (broken && id.startsWith(broken)) throw { error: { http_code: 401 } };
    if (!resources.has(id)) throw { error: { http_code: 404 } };
    return resources.get(id);
  } }, uploader: { async upload(_original, options) {
    const result = { resource_type: "image", context: { custom: options.context }, secure_url: `https://res.cloudinary.com/seed-test/image/upload/v1/${options.public_id}.webp` };
    resources.set(options.public_id, result);
    return result;
  } } };
  const env = { MONGO_URL: replica.getUri("seed_photos"), CLOUDINARY_NAME: "seed-test", CLOUDINARY_API_KEY: "key", CLOUDINARY_API_SECRET: "secret" };
  const pages = client.db("seed_photos").collection("ngt_site_pages");
  await pages.insertOne({ key: "donate", sections: { hero: { image: staffPhoto } } });
  const run = async (...args) => {
    const lines = [];
    await seedPhotos(args, { env, provider, log: (line) => lines.push(line) });
    return lines.join("\n");
  };
  await assert.rejects(run("--force"), /Usage: npm run seed:photos/);
  assert.match(await run(), /Left as it is: donate sections\.hero\.image[\s\S]*Create page: ayushMitra[\s\S]*DRY RUN complete/);
  broken = "namo-gange/ayush-mitra";
  await assert.rejects(run("--apply"), /lookup failed/);
  assert.equal(resources.size + await pages.countDocuments(), 1);
  broken = "";
  // AcharyaJi Online starts with hosted photos and has its own command (seed:acharyaji-online), so it is not among these
  assert.match(await run("--apply"), /Ann Sewa photos: 10 records changed[\s\S]*Yoga photos: 10 records changed[\s\S]*DONE\./);
  assert.equal(await pages.countDocuments({ key: "acharyajiOnline" }), 0);
  assert.equal((await pages.findOne({ key: "donate" })).sections.hero.image, staffPhoto);
  assert.ok((await pages.findOne({ key: "yogaApplicationStatus" })).sections.pageHeader.image);
  const missions = JSON.stringify((await pages.findOne({ key: "missions" })).sections.directory);
  assert.match(missions, /seed-test\/[^"]*namo-gange\/ann-sewa\/seed\//);
  assert.match(missions, /seed-test\/[^"]*namo-gange\/ayush-mitra\//);
  assert.match(await run("--apply"), /Already up to date\.[\s\S]*Already up to date\.[\s\S]*: 0 records changed[\s\S]*: 0 records changed/);
});

test("the Katha seed leaves photos chosen by staff and renamed gallery cards alone", () => {
  const seeded = structuredClone(SITE_PAGE_DEFAULTS[SHRIMAD_BHAGWAT_KATHA_PAGE_KEY].sections);
  assert.deepEqual(imageChanges(seeded), { changes: {}, unused: [] });
  const edited = structuredClone(seeded);
  Object.assign(edited.hero, { image: staffPhoto, imageAlt: "Staff text" });
  Object.assign(edited.about, { image: "/old.webp" });
  Object.assign(edited.glimpses.items[0], { label: "Renamed", title: "Renamed" });
  edited.glimpses.items[1].image = staffPhoto;
  const { changes, unused } = imageChanges(edited);
  assert.deepEqual(changes, { "sections.about.image": seeded.about.image });
  assert.deepEqual(unused, [seeded.hero.image, seeded.glimpses.items[0].image, seeded.glimpses.items[1].image]);
});
