import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { before, after, test } from "node:test";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { loadConfig } from "../src/secure/env.ts";
import { database, secureIndexes } from "../src/secure/store.ts";
// @ts-expect-error The Express entry point is JavaScript.
import { createApp } from "../server.js";

const origin = "http://localhost:3003";
const config = loadConfig({
  WEBSITE_URL: "https://site.example.test",
  NODE_ENV: "test",
  HOST: "127.0.0.1",
  PORT: "8000",
  MONGO_URL: "mongodb://localhost/unused",
  ADMIN_ORIGIN: origin,
  CORS_ORIGINS: origin,
  COOKIE_NAME: "ngt-public-contract",
  COOKIE_SECURE: "false",
  COOKIE_SAME_SITE: "strict",
  ACCESS_TOKEN_KEY: randomBytes(32).toString("hex"),
  DATA_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
});
let memory: MongoMemoryServer;
let server: { close(): void; address(): { port: number } };
let api: string;

const imageId = new ObjectId();
const image = "https://example.test/image.jpg";
const paths = [
  {
    path: "/galleryimage",
    collection: "galleryimages",
    key: "gallery",
    fields: (index: number) => ({ images: [{ _id: imageId, url: image }], category: "Album " + index, slug: "album-" + index, image_alt: "Gallery" }),
    defaults: { images: [{ _id: imageId, url: image, alt: "" }] },
  },
  {
    path: "/blog",
    collection: "blogs",
    key: "data",
    fields: (index: number) => ({ title: "Post " + index, slug: "post-" + index, category: "Updates", author: "Trust", image, imageAlt: "Legacy blog caption", description: "<p>News</p>" }),
    defaults: { image_alt: "" },
  },
  { path: "/faq", collection: "faqs", key: "data", fields: (index: number) => ({ question: "Question " + index, answer: "Answer" }), defaults: { category: "General" } },
  {
    path: "/objectives",
    collection: "objectives",
    key: "data",
    fields: (index: number) => ({
      title: "Objective " + index,
      slug: "objective-" + index,
      desc: "Objective",
      image,
      link: "/initiatives",
      meta_desc: "Legacy metadata",
      logo: image,
      image_alt: "Objective picture",
      logo_alt: "Logo",
    }),
    defaults: {},
  },
  {
    path: "/initiatives",
    collection: "initiatives",
    key: "data",
    fields: (index: number) => ({
      title: "Initiative " + index,
      slug: "initiative-" + index,
      desc: "Initiative",
      image,
      image_alt: "Hero",
      logo_alt: "Legacy logo caption",
      objective_catagory: "Health",
      pages_images: [{ _id: imageId, url: image }],
    }),
    defaults: { link: "", page_description: "", pages_images: [{ _id: imageId, url: image, alt: "" }] },
  },
  {
    path: "/social-media/get",
    collection: "socialmedias",
    key: "data",
    fields: (index: number) => ({
      facebook: "https://example.test/page/" + index,
      instagram: "https://example.test/instagram",
      twitter: "https://example.test/twitter",
      linkedin: "https://example.test/linkedin",
      youtube: "https://example.test/youtube",
      whatsappNumber: "1234567890",
      whatsappMessage: "Hello",
      callNumber: "1234567890",
      callNumber2: "1234567891",
      mail: "public@example.test",
      mail2: "contact@example.test",
      address: "Public address",
    }),
    defaults: {},
  },
] as const;

const internalFields = new Set(["__v", "createdBy", "updatedBy", "created_by", "updated_by", "deletedAt", "staffEmail", "notes"]);
const privateFields = {
  __v: 0,
  createdBy: "staff@example.test",
  updatedBy: "staff@example.test",
  created_by: "staff@example.test",
  updated_by: "staff@example.test",
  staffEmail: "staff@example.test",
  notes: "internal",
};
const expected = new Map<string, unknown[]>();
const publicFields = (row: Record<string, unknown>) => Object.fromEntries(Object.entries(row).filter(([field]) => !internalFields.has(field)));

before(async () => {
  memory = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  await mongoose.connect(memory.getUri("ngt_public_contract"));
  await secureIndexes();
  for (const fixture of paths) {
    const isSocial = fixture.path === "/social-media/get";
    const statuses = isSocial ? ["Active", "Inactive", "Draft", "Archived", undefined] : ["Active", "Inactive", "Draft", "Archived", undefined, "active", "inactive", null, "Active"];
    const rows = statuses.map((status, index) => {
      const createdAt = new Date(Date.UTC(2026, 0, 1 + index));
      return {
        ...fixture.fields(index),
        _id: new ObjectId(),
        createdAt,
        updatedAt: createdAt,
        ...privateFields,
        ...(status === undefined ? {} : { status }),
        ...(status === "Archived" || (!isSocial && index === 8) ? { deletedAt: createdAt } : {}),
      };
    });
    await database().collection(fixture.collection).insertMany(rows);
    // The public content API now exposes only active, default-active and non-deleted rows.
    // Social-media settings retain their existing separate response contract.
    expected.set(
      fixture.path,
      JSON.parse(
        JSON.stringify(
          rows
            .filter((_, index) => isSocial || [0, 4, 5].includes(index))
            .map(row => ({
              ...publicFields(row),
              ...fixture.defaults,
              status: row.status ?? "Active",
            }))
            .reverse(),
        ),
      ),
    );
  }
  server = await new Promise(resolve => {
    const running = createApp(config).listen(0, "127.0.0.1", () => resolve(running));
  });
  api = "http://127.0.0.1:" + server.address().port + "/api/v1";
});

after(async () => {
  server?.close();
  await mongoose.disconnect();
  await memory?.stop();
});

for (const fixture of paths) {
  test(`legacy public contract: ${fixture.path} preserves public fields, defaults, allowed statuses and newest-first order`, async () => {
    const response = await fetch(api + fixture.path);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const body = await response.json();
    assert.deepEqual(Object.keys(body).sort(), [fixture.key, "success"].sort());
    assert.equal(body.success, true);
    assert(Array.isArray(body[fixture.key]));
    assert.deepEqual(body[fixture.key].map(publicFields), expected.get(fixture.path));
    // The public contract permits the explicitly identified internal fields to disappear.
    // Query validation must remain unchanged.
    assert.equal((await fetch(api + fixture.path + "?extra=1")).status, 400);
  });
}

test("gallery's cache-buster and case-insensitive legacy spelling remain supported", async () => {
  for (const path of ["/galleryimage?t=1797500000000", "/galleryImage?t=1797500000000"]) {
    const response = await fetch(api + path);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body.gallery.map(publicFields), expected.get("/galleryimage"));
  }
  for (const query of ["?t=abc", "?t=1&t=2", "?t=12345678901234567"]) {
    assert.equal((await fetch(api + "/galleryimage" + query)).status, 400);
  }
});
test("public content omits internal fields and reading never changes stored documents", async () => {
  for (const fixture of paths) {
    const collection = database().collection(fixture.collection);
    const before = await collection.find().sort({ _id: 1 }).toArray();
    const response = await fetch(api + fixture.path);
    const body = await response.json();
    for (const item of body[fixture.key] as Record<string, unknown>[]) {
      for (const field of internalFields) assert(!Object.hasOwn(item, field), fixture.path + " returned " + field);
    }
    assert.deepEqual(await collection.find().sort({ _id: 1 }).toArray(), before);
  }
});

test("public reads cap results at 1000, retaining the newest rows first", async () => {
  const faqs = database().collection("faqs");
  const initialCount = await faqs.countDocuments();
  const rows = Array.from({ length: 1002 }, (_, index) => ({
    question: "Cap " + index,
    answer: "Answer",
    createdAt: new Date(Date.UTC(2026, 1, 1) + index * 1000),
    status: "Active",
  }));
  await faqs.insertMany(rows);
  const hidden = ["Inactive", "Draft", "Archived"].map((status, index) => ({ question: "Hidden " + index, answer: "Private", createdAt: new Date(Date.UTC(2026, 2, 1)), status }));
  await faqs.insertMany(hidden);
  const response = await fetch(api + "/faq");
  assert.equal(response.status, 200);
  const { data } = await response.json();
  assert.equal(data.length, 1000);
  assert.equal(data[0].question, "Cap 1001");
  assert.equal(data.at(-1).question, "Cap 2");
  assert.equal(await faqs.countDocuments(), initialCount + rows.length + hidden.length);
});
