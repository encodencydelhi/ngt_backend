import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { MongoClient } from "mongodb";
import { applyDatabase, assetFor, copyAssets, imageValues, patchImages, planDatabase, seedTargets } from "../scripts/migrate-ann-sewa-images-to-cloudinary.js";

const targets = seedTargets();
const source = targets.find(target => target.label === "annSewa").template.sections.hero.image;
const destination = "https://res.cloudinary.com/seed-test/image/upload/v123/seed/hero.png";
const urls = new Map([[source, destination]]);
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
  assert.equal(assetFor("https://untrusted.example/picture.png"), null);
  assert.throws(() => assetFor(source.replace("ann-sewa-hero-enhanced.png", "unknown.png")), /manifest/);
});

test("reordered cards keep their text/order and receive the correct image; renamed cards fail closed", () => {
  const template = { items: [{ id: "ann", image: source }, { id: "other", image: "/keep.webp" }] };
  const current = { heading: "Staff edited", items: [{ id: "other", image: "/custom.webp" }, { id: "ann", image: "/old.webp", title: "Custom title" }] };
  const next = patchImages(current, template, urls);
  assert.equal(next.heading, "Staff edited");
  assert.deepEqual(next.items[0], current.items[0]);
  assert.equal(next.items[1].title, "Custom title");
  assert.equal(next.items[1].image, destination);
  assert.equal(current.items[1].image, "/old.webp");
  assert.throws(() => patchImages({ items: [] }, template, urls), /identity/);
});

test("dry run never uploads; apply deduplicates originals and retries reuse verified copies", async () => {
  const resources = new Map();
  let uploads = 0;
  const provider = { config() {}, api: { async resource(id) {
    if (!resources.has(id)) throw { http_code: 404 };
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

test("missing CMS uses committed content, while missing blogs and duplicate records block", async () => {
  const db = client.db("seed_missing");
  assert.equal((await applyDatabase(client, db, [target], urls)).count, 1);
  const page = await db.collection(target.collection).findOne({ key: "annSewa" });
  assert.equal(page.defaults.hero.image, source);
  assert.equal(page.sections.hero.image, destination);
  await assert.rejects(planDatabase(db, [{ ...target, collection: "blogs", create: undefined }], urls), /Missing/);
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
