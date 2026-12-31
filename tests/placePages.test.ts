import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import jwt from "jsonwebtoken";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { newTotp, packSecret, randomToken } from "../src/secure/crypto.ts";
import { loadConfig } from "../src/secure/env.ts";
import { type PostOffice, postOffices } from "../src/secure/pincode.ts";
import { auditedLocations, locationIndexes } from "../src/secure/seo/locations.ts";
import { nameKey, nearlySame, pinArea } from "../src/secure/seo/pinArea.ts";
import { problemWith, searchTexts, withoutBadSentences } from "../src/secure/seo/textWriter.ts";
import { places } from "../src/secure/seo/places.ts";
import { topicPages, topicSeo } from "../src/secure/seo/topicPages.ts";
import type { CrawlResult } from "../src/secure/seo/audit/crawler.service.ts";
import { computePendingState } from "../src/secure/seo/pending.ts";
import { type AuditSnapshotDoc, auditSnapshots, seoIndexes } from "../src/secure/seo/store.ts";
import { audits, counters, database, roles, secureIndexes, sessions, staff } from "../src/secure/store.ts";
// @ts-expect-error The Express entry point is JavaScript.
import { createApp } from "../server.js";

const origin = "http://localhost:3003";
const secret = () => randomBytes(32).toString("hex");
const config = loadConfig({ WEBSITE_URL: "https://site.example.test", NGT_SSR_READ_KEY: secret(), NODE_ENV: "test", HOST: "127.0.0.1", PORT: "8000", MONGO_URL: "mongodb://localhost/unused",
  ADMIN_ORIGIN: origin, CORS_ORIGINS: origin, COOKIE_NAME: "ngt-places-test", COOKIE_SECURE: "false", COOKIE_SAME_SITE: "strict", ACCESS_TOKEN_KEY: secret(), DATA_ENCRYPTION_KEY: secret() });

const office = (Name: string, Block: string, District: string, State: string, DeliveryStatus = "Delivery"): PostOffice => ({ Name, Block, District, State, DeliveryStatus });
// What the public directory answers for these PIN codes, with its own spellings
const DIRECTORY: Record<string, PostOffice[]> = {
  "201007": [office("Mohan Nagar (Ghaziabad)", "Ghaziabad", "Ghaziabad", "Uttar Pradesh")],
  "201002": [office("Kavi Nagar", "Ghaziabad", "Ghaziabad", "Uttar Pradesh"), office("Police Line", "NA", "Ghaziabad", "Uttar Pradesh", "Non-Delivery"), office("Ghaziabad ", "Ghaziabad", "Ghaziabad", "Uttar Pradesh")],
  // A PIN code that is not in our own copy of the directory yet
  "209999": [office("New Colony", "Ghaziabad", "Ghaziabad", "Uttar Pradesh")],
  "201204": [office("Modi Nagar", "Modinagar", "Ghaziabad", "Uttar Pradesh"), office("Niwari", "Modinagar", "Ghaziabad", "Uttar Pradesh"), office("Khanjarpur", "Hapur", "Ghaziabad", "Uttar Pradesh")],
  "110019": [office("Kalkaji", "New Delhi", "South Delhi", "Delhi"), office("Nehru Place", "New Delhi", "South Delhi", "Delhi", "Non-Delivery")],
  "249401": [office("Bhimgoda", "Hardwar", "Haridwar", "Uttarakhand", "Non-Delivery"), office("Haridwar", "Haridwar", "Haridwar", "Uttarakhand")],
  "249408": [office("Kankhal", "Hardwar", "Haridwar", "Uttarakhand")],
  "605001": [office("Pondicherry", "Pondicherry", "Pondicherry", "Pondicherry")],
  // Two cities of one state with one name, far apart
  "244901": [office("Rampur City", "Rampur", "Rampur", "Uttar Pradesh")],
  "247451": [office("Rampur Maniharan", "Rampur", "Saharanpur", "Uttar Pradesh")],
};
const realFetch = globalThis.fetch;
let directoryDown = false;
/** Calls to the PIN code directory, and an answer that is not in its format */
let asked: string[] = [];
let strange: unknown;
/** What OpenAI answers to a prompt; null is a failed call */
let aiAnswer: (prompt: string) => unknown = () => null;

let memory: MongoMemoryServer;
let server: ReturnType<ReturnType<typeof createApp>["listen"]>;
let base: string;
let editor: string;
let reader: string;
let outsider: string;

async function token(label: string, permissionIds: string[], superAdmin = false) {
  const _id = new ObjectId(), roleId = new ObjectId(), sid = new ObjectId(), now = new Date(), expiresAt = new Date(now.getTime() + 600_000);
  await roles().insertOne({ _id: roleId, name: label, slug: label.toUpperCase(), permissionIds, status: "ACTIVE", createdAt: now });
  await staff().insertOne({ _id, first_name: label, last_name: "Fixture", username: label, email: `${label}@example.invalid`, mobile: "+910000000000", password: "unused", status: "Active", superAdmin,
    ...(!superAdmin && { roleId }), encryptedTotp: packSecret(newTotp(), config.DATA_ENCRYPTION_KEY, _id.toHexString()), createdAt: now });
  await sessions().insertOne({ _id: sid, staffId: _id, credentialVersion: 0, createdAt: now, digest: randomToken(), expiresAt, idleUntil: expiresAt });
  return jwt.sign({ sid: sid.toHexString() }, Buffer.from(config.ACCESS_TOKEN_KEY, "hex"), { subject: _id.toHexString(), algorithm: "HS256", issuer: "ngt-staff", audience: "ngt-admin", expiresIn: 600 });
}

before(async () => {
  memory = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  await mongoose.connect(memory.getUri("ngt_places_test"));
  await Promise.all([secureIndexes(), seoIndexes(), locationIndexes()]);
  [editor, reader, outsider] = await Promise.all([token("placeeditor", [], true), token("placereader", ["seo.read"]), token("placeoutsider", ["contact.read"])]);
  await database().collection("blogs").insertOne({ title: "Clean ghats guide", slug: "clean-ghats-guide", status: "Active", deletedAt: null, createdAt: new Date() });
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input).startsWith("https://api.openai.com/")) {
      const { messages } = JSON.parse(String(init?.body)) as { messages: { content: string }[] };
      const value = aiAnswer(messages[1].content);
      return value ? Response.json({ choices: [{ message: { content: JSON.stringify(value) } }] }) : new Response("no", { status: 500 });
    }
    const pin = /^https:\/\/api\.postalpincode\.in\/pincode\/(\d{6})$/.exec(String(input))?.[1];
    if (!pin) return realFetch(input, init);
    asked.push(pin);
    if (directoryDown) throw new TypeError("offline");
    if (strange) return Response.json(strange);
    const offices = DIRECTORY[pin];
    return Response.json([offices ? { Status: "Success", PostOffice: offices } : { Status: "Error", PostOffice: null }]);
  }) as typeof fetch;
  server = await new Promise((resolve) => { const running = createApp(config).listen(0, "127.0.0.1", () => resolve(running)); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
});
after(async () => { globalThis.fetch = realFetch; server?.close(); await mongoose.disconnect(); await memory?.stop(); });

function call(path: string, auth: string | null = editor, method = "GET", body?: unknown, headers: Record<string, string> = {}) {
  return realFetch(base + path, { method, headers: { Origin: origin, "Content-Type": "application/json", ...(auth && { Authorization: "Bearer " + auth }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
}
// The website's own server, which has its own rate limit
const visit = (path: string) => call(path, null, "GET", undefined, { "x-ngt-website-read": config.NGT_SSR_READ_KEY ?? "" });
const data = async (response: Response) => (await response.json()).data;
const make = (pincode: string, city: string, localities: string[], auth: string | null = editor) => call("/seo-audit/places", auth, "POST", { pincode, city, localities });
const edit = async (slug: string, changes: Record<string, unknown> = {}, auth = editor) => {
  const { name, title, description, content, links, published, revision } = await data(await call("/seo-audit/places/" + slug));
  return call("/seo-audit/places/" + slug, auth, "PUT", { name, title, description, content, links, published, revision, ...changes });
};
const inSitemap = async (slug: string) => (await (await visit("/public/sitemap-entries")).json()).entries.some((entry: { path: string }) => entry.path === "/" + slug);
const slugs = (rows: { slug: string }[]) => rows.map(({ slug }) => slug);
const about = (place: string, extra = "") => `Volunteers in ${place} pack dry ration kits on the first Sunday of every month and hand them to families they know. ${extra} `.repeat(3).trim();

test("directory names become one place each, whatever their spelling", () => {
  assert.equal(nameKey("Modi Nagar"), nameKey("Modinagar (Ghaziabad)"));
  assert.ok(nearlySame("Hardwar", "Haridwar"));
  assert.ok(nearlySame("Rishieksh", "Rishikesh"));
  assert.ok(!nearlySame("Agra", "Agar"));
  assert.ok(!nearlySame("Kanpur", "Nagpur"));
  const names = (pin: string, city?: string) => pinArea(pin, DIRECTORY[pin], city)?.chain.map(({ name }) => name);
  assert.deepEqual(names("201007"), ["India", "Uttar Pradesh", "Ghaziabad"]);
  assert.deepEqual(names("201204"), ["India", "Uttar Pradesh", "Ghaziabad", "Modinagar"]);
  assert.deepEqual(names("201204", "Ghaziabad"), ["India", "Uttar Pradesh", "Ghaziabad"]);
  assert.deepEqual(names("110019"), ["India", "Delhi", "South Delhi"]);
  assert.deepEqual(names("249408"), ["India", "Uttarakhand", "Haridwar"]);
  assert.deepEqual(names("605001"), ["India", "Puducherry"]);
  assert.equal(pinArea("201007", DIRECTORY["201007"], "Mumbai"), null);
  assert.equal(pinArea("999999", []), null);
  // A post office inside a building is offered, not chosen; the city's own post office is the city
  assert.deepEqual(pinArea("201002", DIRECTORY["201002"])?.localities, [{ name: "Kavi Nagar", suggested: true }, { name: "Police Line", suggested: false }]);
});

test("place pages need a login, the SEO permission and valid input", async () => {
  for (const [path, method, body] of [["/seo-audit/places", "GET"], ["/seo-audit/place-links", "GET"], ["/seo-audit/pincodes/201007", "GET"], ["/seo-audit/places/india", "GET"],
    ["/seo-audit/places", "POST", {}], ["/seo-audit/places/india", "PUT", {}]] as const) {
    assert.equal((await call(path, null, method, body)).status, 401, method + " " + path);
    assert.equal((await call(path, outsider, method, body)).status, 403, method + " " + path);
  }
  assert.equal((await make("201007", "Ghaziabad", [], reader)).status, 403);
  assert.equal((await call("/seo-audit/places/india", reader, "PUT", {})).status, 403);
  for (const pin of ["12345", "012345", "20100a"]) assert.equal((await call("/seo-audit/pincodes/" + pin)).status, 400, pin);
  assert.equal((await call("/seo-audit/pincodes/999999")).status, 404);
  assert.equal((await make("201007", "Mumbai", [])).status, 404);
  assert.equal((await make("201007", "Ghaziabad", ["Bandra"])).status, 400);
  assert.equal((await call("/seo-audit/places", editor, "POST", { pincode: "201007", city: "Ghaziabad", localities: [], published: true })).status, 400);
  directoryDown = true;
  try {
    assert.equal((await call("/seo-audit/pincodes/209999")).status, 503);
    assert.deepEqual((await data(await call("/seo-audit/pincodes/110020"))).cities, ["South Delhi"], "without India Post our own copy still answers");
  } finally { directoryDown = false; }
  assert.equal(await places().countDocuments({}), 0);
});

test("one PIN code makes every page from the country down, and the next one adds only what is new", async () => {
  const preview = await data(await call("/seo-audit/pincodes/201007", reader));
  assert.ok(preview.chain.every((step: { slug: string | null }) => step.slug === null));
  assert.equal(await places().countDocuments({}), 0, "looking a PIN code up saves nothing");

  const first = await make("201007", "Ghaziabad", ["Mohan Nagar"]);
  assert.equal(first.status, 201);
  assert.deepEqual(slugs((await data(first)).created), ["india", "uttar-pradesh", "ghaziabad", "mohan-nagar-ghaziabad"]);
  assert.deepEqual((await audits().findOne({ action: "SEO_PLACES_CREATED" }))?.after, { created: ["india", "uttar-pradesh", "ghaziabad", "mohan-nagar-ghaziabad"], existing: 0 });

  const repeated = await make("201007", "Ghaziabad", ["Mohan Nagar"]);
  assert.equal(repeated.status, 200);
  assert.deepEqual((await data(repeated)).created, []);

  const known = await data(await call("/seo-audit/pincodes/201002"));
  assert.deepEqual(known.chain.map((step: { slug: string | null }) => step.slug), ["india", "uttar-pradesh", "ghaziabad"]);
  assert.deepEqual(slugs((await data(await make("201002", "Ghaziabad", ["Kavi Nagar"]))).created), ["kavi-nagar-ghaziabad"]);
  assert.deepEqual(slugs((await data(await make("201204", "Modinagar", ["Niwari"]))).created), ["modinagar", "niwari-modinagar"]);
  assert.deepEqual((await places().findOne({ _id: "ghaziabad" }))?.pincodes, ["201007", "201002", "201204"]);

  // The other spelling of a city that has a page
  assert.deepEqual(slugs((await data(await make("249401", "Haridwar", []))).created), ["uttarakhand", "haridwar"]);
  assert.deepEqual(slugs((await data(await make("249408", "Haridwar", ["Kankhal"]))).created), ["kankhal-haridwar"]);
});

test("two people adding the same PIN code at once get one page for each place", async () => {
  const results = await Promise.all(Array.from({ length: 4 }, () => make("110019", "South East Delhi", ["Kalkaji", "Nehru Place"])));
  const created = (await Promise.all(results.map(data))).flatMap((result) => slugs(result.created));
  assert.deepEqual(created.sort(), ["delhi", "kalkaji-south-east-delhi", "nehru-place-south-east-delhi", "south-east-delhi"]);
  assert.equal(await places().countDocuments({ nameKey: "delhi" }), 1);
});

test("a new page opens for visitors at once; search engines get it when it has text of its own", async () => {
  const page = await data(await visit("/public/locations/mohan-nagar-ghaziabad"));
  assert.equal(page.kind, "place");
  assert.deepEqual(page.crumbs, [{ name: "India", level: "country", slug: "india" }, { name: "Uttar Pradesh", level: "state", slug: "uttar-pradesh" }, { name: "Ghaziabad", level: "district", slug: "ghaziabad" }]);
  assert.deepEqual(page.pincodes, ["201007"]);
  assert.equal(page.listed, false);
  for (const field of ["_id", "nameKey", "contentKey", "revision", "ancestors"]) assert.ok(!(field in page), field);
  assert.deepEqual(slugs((await data(await visit("/public/locations/ghaziabad"))).children), ["modinagar", "kavi-nagar-ghaziabad", "mohan-nagar-ghaziabad"]);
  assert.equal(await inSitemap("mohan-nagar-ghaziabad"), false);
  assert.equal((await data(await visit("/public/locations"))).listed, false);

  assert.equal((await edit("mohan-nagar-ghaziabad", { content: about("Mohan Nagar") })).status, 200);
  assert.equal(await inSitemap("mohan-nagar-ghaziabad"), true);
  assert.equal((await data(await visit("/public/locations"))).listed, true);
  assert.deepEqual((await audits().findOne({ action: "SEO_PLACE_SAVED" }))?.after, { revision: 2, published: true, listed: true });

  assert.equal((await edit("mohan-nagar-ghaziabad", { published: false })).status, 200);
  assert.equal(await inSitemap("mohan-nagar-ghaziabad"), false);
  assert.equal((await visit("/public/locations/mohan-nagar-ghaziabad")).status, 404);
  assert.ok(await places().findOne({ _id: "mohan-nagar-ghaziabad" }), "a hidden page is kept");
  // Adding the PIN code again neither repeats nor republishes a page staff have hidden
  assert.deepEqual((await data(await make("201007", "Ghaziabad", ["Mohan Nagar"]))).created, []);
  assert.equal((await visit("/public/locations/mohan-nagar-ghaziabad")).status, 404);
  assert.equal((await edit("mohan-nagar-ghaziabad", { published: true })).status, 200);
});

test("every place has complete, unique search text from its first moment, and a rename reaches the pages below", async () => {
  const all = await places().find().toArray();
  assert.ok(all.length >= 14);
  const pages = await Promise.all(all.map(({ slug }) => visit("/public/locations/" + slug).then(data)));
  for (const { name, title, description } of pages) {
    assert.ok(title.includes(name) && title.length <= 65, title);
    assert.ok(description.includes(name) && description.length >= 50 && description.length <= 155, description);
  }
  assert.equal(new Set(pages.map(({ title }) => title)).size, pages.length, "no two pages share a title");
  assert.equal(new Set(pages.map(({ description }) => description)).size, pages.length, "no two pages share a description");

  const titleOf = async (slug: string) => (await data(await visit("/public/locations/" + slug))).title;
  assert.equal((await edit("haridwar", { name: "Haridwar City" })).status, 200);
  assert.equal(await titleOf("kankhal-haridwar"), "Kankhal, Haridwar City – Missions, Events & Donation");
  assert.equal((await edit("haridwar", { title: "Haridwar programmes" })).status, 200);
  assert.equal(await titleOf("haridwar"), "Haridwar programmes");
  // Clearing the title brings the automatic one back
  assert.equal((await edit("haridwar", { title: "", name: "Haridwar" })).status, 200);
  assert.equal(await titleOf("haridwar"), "Haridwar, Uttarakhand – Missions, Events & Donation");
  assert.equal((await edit("haridwar", { title: "H" })).status, 400);
});

test("the same text with another place name is refused, and so is a save from an old copy", async () => {
  const copied = await edit("kavi-nagar-ghaziabad", { content: about("Kavi Nagar") });
  assert.equal(copied.status, 409);
  assert.match((await copied.json()).message, /Mohan Nagar already has this text/);
  assert.equal((await edit("kavi-nagar-ghaziabad", { content: about("Kavi Nagar", "The yoga group meets in the park.") })).status, 200);
  assert.equal((await edit("kavi-nagar-ghaziabad", { revision: 1 })).status, 409);
  // A renamed page is still the same place
  assert.equal((await edit("modinagar", { name: "Modi Nagar City" })).status, 200);
  assert.deepEqual((await data(await make("201204", "Modinagar", []))).created, []);
});

test("missions, events and donation pages chosen for a place also show on the places below it", async () => {
  const options: { path: string; title: string; group: string }[] = await data(await call("/seo-audit/place-links"));
  assert.deepEqual([...new Set(options.map(({ group }) => group))].sort(), ["blog", "donate", "event", "mission", "page"]);
  assert.ok(!options.some(({ path }) => path === "/" || path.startsWith("/locations") || path.endsWith("policy")));
  const [mission, event] = ["/activities/missions/ann-sewa", "/event/shrimad-bhagwat-katha"];
  assert.equal((await edit("ghaziabad", { links: ["/admin"] })).status, 400);
  assert.equal((await edit("ghaziabad", { links: [event] })).status, 200);
  assert.equal((await edit("mohan-nagar-ghaziabad", { links: [mission] })).status, 200);
  const shown = async (slug: string) => (await data(await visit("/public/locations/" + slug))).links.map(({ path }: { path: string }) => path);
  assert.deepEqual(await shown("mohan-nagar-ghaziabad"), [mission, event]);
  assert.deepEqual(await shown("uttar-pradesh"), []);
});

test("service-in-city pages keep their own editor, and neither kind can take the other's address", async () => {
  const service = { slug: "ann-sewa-in-ghaziabad", service: "Ann Sewa", city: "Ghaziabad", title: "Ann Sewa in Ghaziabad", description: "Dry ration kits for families in Ghaziabad",
    content: "The programme information is provided for this test only.", published: true, revision: 0 };
  assert.equal((await call("/seo-audit/locations", editor, "POST", service)).status, 200);
  assert.deepEqual(slugs(await data(await call("/seo-audit/locations"))), [service.slug]);
  assert.equal((await call("/seo-audit/locations", editor, "POST", { ...service, slug: "ghaziabad" })).status, 409);
  const { revision } = await data(await call("/seo-audit/places/ghaziabad"));
  assert.equal((await call("/seo-audit/locations", editor, "POST", { ...service, slug: "ghaziabad", revision })).status, 409);
  assert.equal((await call("/seo-audit/places/" + service.slug)).status, 404);
  assert.deepEqual((await data(await visit("/public/locations/ghaziabad"))).services, [{ slug: service.slug, service: service.service }]);
  const page = await data(await visit("/public/locations/" + service.slug));
  assert.deepEqual(Object.keys(page).sort(), ["city", "content", "description", "related", "service", "title"]);
  // It keeps the address it had, and the shorter one is not in the sitemap too
  assert.equal(await inSitemap("locations/" + service.slug), true);
  assert.equal(await inSitemap(service.slug), false);
});

test("staff find a place by name or PIN code in the list and in the global search", async () => {
  const top = await data(await call("/seo-audit/places", reader));
  assert.deepEqual(slugs(top.rows), ["india"]);
  assert.equal(top.rows[0].children, 3);
  const inside = await data(await call("/seo-audit/places?parent=ghaziabad"));
  assert.deepEqual(slugs(inside.crumbs), ["india", "uttar-pradesh", "ghaziabad"]);
  assert.deepEqual(slugs((await data(await call("/seo-audit/places?search=kalka"))).rows), ["kalkaji-south-east-delhi"]);
  assert.deepEqual(slugs((await data(await call("/seo-audit/places?search=201007"))).rows), ["ghaziabad", "mohan-nagar-ghaziabad"]);
  assert.deepEqual(slugs((await data(await call("/seo-audit/places?level=city"))).rows), ["modinagar"]);
  assert.equal((await call("/seo-audit/places?parent=nowhere")).status, 404);
  assert.equal((await call("/seo-audit/places?sort=title")).status, 400);

  const search = (auth: string, query: string) => call("/admin/search", auth, "POST", { query, category: "content" });
  const { results } = await (await search(reader, "Kalkaji")).json();
  assert.deepEqual(results.map(({ href, status }: { href: string; status: string }) => [href, status]), [["/seo?tab=locations&open=kalkaji-south-east-delhi", "Published"]]);
  assert.equal((await search(outsider, "Kalkaji")).status, 403);
});

test("staff choose which levels of a PIN code get a page, and a place without one gets it later", async () => {
  const add = (body: Record<string, unknown>) => call("/seo-audit/places", editor, "POST", { pincode: "605001", city: "Puducherry", localities: [], ...body });
  assert.equal((await add({ levels: ["planet"] })).status, 400);
  const first = await data(await add({ levels: ["state"], home: false }));
  assert.deepEqual(first.created.map(({ slug, published }: { slug: string; published: boolean }) => [slug, published]), [[null, false]]);
  assert.deepEqual(first.picked, ["puducherry"]);
  assert.equal((await visit("/public/locations/puducherry")).status, 404);
  // It is only the place that pages about a mission or an event belong to, so it is in no list yet
  assert.deepEqual((await data(await call("/seo-audit/places?status=hidden"))).rows, []);
  assert.deepEqual((await data(await call("/seo-audit/places?search=puducherry"))).rows, []);

  assert.deepEqual(slugs((await data(await add({ levels: ["state"] }))).created), ["puducherry"]);
  assert.equal((await visit("/public/locations/puducherry")).status, 200);
  assert.equal((await edit("puducherry", { published: false })).status, 200);
  assert.deepEqual(slugs((await data(await call("/seo-audit/places?status=hidden"))).rows), ["puducherry"]);
  assert.deepEqual((await data(await add({ levels: ["state"] }))).created, [], "a hidden page is opened only when staff choose it");
  const opened = await data(await add({ levels: ["state"], open: ["puducherry"] }));
  assert.deepEqual(slugs(opened.created), ["puducherry"]);
  assert.equal((await visit("/public/locations/puducherry")).status, 200);
  assert.deepEqual((await data(await add({ levels: ["state"] }))).created, []);
  // A level that is not chosen now keeps the page it has
  await add({ levels: [] });
  assert.equal((await visit("/public/locations/india")).status, 200);

  const { counts, rows } = await data(await call("/seo-audit/places?status=text&search=kalkaji"));
  assert.deepEqual(rows.map(({ parentName }: { parentName: string }) => parentName), ["South East Delhi"]);
  assert.equal(counts.total, await places().countDocuments({ level: { $exists: true } }));
  assert.equal(counts.total, counts.listed + counts.text + counts.hidden);
});

const topicCall = (body: Record<string, unknown>, auth: string | null = editor) => call("/seo-audit/topic-pages", auth, "POST", { places: ["ghaziabad"], topics: [], own: [], ...body });
const topicPage = async (slug: string) => data(await call("/seo-audit/topic-pages/" + slug));
const editTopic = async (slug: string, changes: Record<string, unknown> = {}, auth = editor) => {
  const { title, description, content, published, revision } = await topicPage(slug);
  return call("/seo-audit/topic-pages/" + slug, auth, "PUT", { title, description, content, published, revision, ...changes });
};
const MISSION = "/activities/missions/ann-sewa", EVENT = "/event/shrimad-bhagwat-katha", DONATE = "/donate/ann-sewa", POST = "/blog/clean-ghats-guide";

test("pages for a topic in a place need a login, the SEO permission and valid input", async () => {
  assert.equal((await topicCall({ topics: [MISSION] }, null)).status, 401);
  assert.equal((await topicCall({ topics: [MISSION] }, reader)).status, 403);
  assert.equal((await call("/seo-audit/topic-pages", outsider)).status, 403);
  assert.equal((await call("/seo-audit/topic-pages/visibility", reader, "POST", { slugs: ["x"], published: false })).status, 403);
  for (const body of [{}, { topics: ["/admin"] }, { topics: ["/"] }, { places: [], topics: [MISSION] }, { places: ["nowhere"], topics: [MISSION] }, { own: ["सेवा"] }, { topics: [MISSION], more: 1 }]) {
    assert.equal((await topicCall(body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await call("/seo-audit/topic-pages?status=nothing")).status, 400);
  assert.equal(await topicPages().countDocuments({ topic: { $exists: true } }), 0);
});

test("one choice makes every mission, event, donation page, post and own name in every chosen place, once", async () => {
  const at = ["uttar-pradesh", "ghaziabad", "mohan-nagar-ghaziabad"];
  const body = { places: at, topics: [MISSION, EVENT, DONATE, POST], own: ["Free Eye Check-up"] };
  const both = await Promise.all([topicCall(body), topicCall(body)]);
  const results = await Promise.all(both.map(data));
  assert.equal(results[0].created + results[1].created, 15);
  assert.equal(await topicPages().countDocuments({ topic: { $exists: true } }), 15);
  const again = await topicCall({ ...body, own: ["free eye check up"] });
  assert.equal(again.status, 200);
  assert.deepEqual(await data(again), { created: 0, existing: 15, missing: 0 });

  const { rows, counts, total } = await data(await call("/seo-audit/topic-pages?place=ghaziabad&limit=100"));
  // "ann-sewa-in-ghaziabad" is already the address of a service page
  assert.deepEqual(slugs(rows).sort(), ["clean-ghats-guide-in-ghaziabad", "donate-ann-sewa-in-ghaziabad", "free-eye-check-up-in-ghaziabad", "mission-ann-sewa-in-ghaziabad", "shrimad-bhagwat-katha-in-ghaziabad"]);
  assert.equal(total, 5);
  assert.deepEqual(counts, { total: 15, listed: 0, text: 15, hidden: 0, drafts: 0, removed: 0 });
  assert.equal((await data(await call("/seo-audit/topic-pages?group=event&search=mohan"))).total, 1);
});

test("every topic page has complete, unique search text from its first moment", async () => {
  const { rows } = await data(await call("/seo-audit/topic-pages?limit=100"));
  const pages = await Promise.all(slugs(rows).map(async (slug) => data(await visit("/public/locations/" + slug))));
  for (const { title, description, place, topic, listed } of pages) {
    assert.ok(title.length >= 10 && title.length <= 65, title);
    assert.ok(description.length >= 30 && description.length <= 155, description);
    assert.ok(title.includes(place.name) && description.includes(place.name) && description.includes(topic.name), description);
    assert.equal(listed, false);
  }
  assert.equal(new Set(pages.map(({ title }) => title)).size, pages.length);
  assert.equal(new Set(pages.map(({ description }) => description)).size, pages.length);
  const donate = await data(await visit("/public/locations/donate-ann-sewa-in-ghaziabad"));
  assert.equal(donate.title, "Donate for Ann Sewa from Ghaziabad, Uttar Pradesh");
  assert.deepEqual([donate.topic.name, donate.topic.path], ["Ann Sewa", DONATE]);
  // The cards show the website's own picture and words
  assert.match(donate.topic.picture, /^https:\/\/res\.cloudinary\.com\//);
  assert.ok(donate.topic.photo.startsWith("https://") && donate.topic.photo !== donate.topic.picture);
  assert.ok(donate.topic.about.length > 40 && donate.topic.about.length <= 170);
  assert.deepEqual(donate.crumbs.map(({ slug }: { slug: string }) => slug), ["india", "uttar-pradesh", "ghaziabad"]);
  assert.equal(donate.here.length, 4);
  assert.deepEqual(donate.elsewhere.map(({ name }: { name: string }) => name), ["Uttar Pradesh", "Mohan Nagar"]);
  // A long name loses its own end, never the place
  const long = topicSeo({ topic: "own:x", topicName: "", group: "own", title: "", description: "" }, "Community health and wellness awareness programme for young volunteers", { name: "Mohan Nagar", level: "locality", parentName: "Ghaziabad" });
  assert.match(long.title, / in Mohan Nagar, Ghaziabad$/);
  assert.ok(long.title.length <= 65 && long.description.length <= 155);
});

test("a topic page goes to search engines only with its own text, and can be hidden with others", async () => {
  const slug = "shrimad-bhagwat-katha-in-ghaziabad";
  assert.equal(await inSitemap(slug), false);
  assert.equal((await editTopic(slug, { content: about("Ghaziabad", "Shrimad Bhagwat Katha buses leave from the town hall.") }, reader)).status, 403);
  assert.equal((await editTopic(slug, { content: about("Ghaziabad", "Shrimad Bhagwat Katha buses leave from the town hall.") })).status, 200);
  assert.equal(await inSitemap(slug), true);
  assert.equal((await data(await visit("/public/locations/" + slug))).listed, true);
  // An audit reads location pages that search engines may list
  const audited = async () => { const { all, chosen } = await auditedLocations(); return [all.has("/" + slug), chosen.has("/" + slug), all.has("/donate-ann-sewa-in-ghaziabad")]; };
  assert.deepEqual(await audited(), [true, true, false]);
  const copied = await editTopic("free-eye-check-up-in-uttar-pradesh", { content: about("Uttar Pradesh", "Free Eye Check-up buses leave from the town hall.") });
  assert.equal(copied.status, 409);
  assert.match((await copied.json()).message, /shrimad-bhagwat-katha-in-ghaziabad already has this text/);
  assert.equal((await editTopic(slug, { revision: 1 })).status, 409);

  const show = (published: boolean) => call("/seo-audit/topic-pages/visibility", editor, "POST", { slugs: [slug, "donate-ann-sewa-in-ghaziabad"], published });
  assert.deepEqual(await data(await show(false)), { changed: 2 });
  assert.deepEqual(await audited(), [false, false, false]);
  assert.equal((await visit("/public/locations/" + slug)).status, 404);
  assert.equal(await inSitemap(slug), false);
  assert.deepEqual(await data(await show(true)), { changed: 2 });
  assert.equal(await inSitemap(slug), true);
  assert.equal(await inSitemap("donate-ann-sewa-in-ghaziabad"), false);
  assert.ok(await audits().findOne({ action: "SEO_TOPIC_PAGES_HIDDEN" }));
});

test("each page of the website knows the places it has pages for, and a place shows its topics", async () => {
  const strip = async (path: string) => data(await visit("/public/locations?page=" + encodeURIComponent(path)));
  assert.deepEqual(await strip(MISSION), { name: "Ann Sewa", total: 3, words: {}, pages: [
    { slug: "ann-sewa-in-uttar-pradesh", name: "Uttar Pradesh" }, { slug: "mission-ann-sewa-in-ghaziabad", name: "Ghaziabad" }, { slug: "ann-sewa-in-mohan-nagar-ghaziabad", name: "Mohan Nagar" }] });
  assert.deepEqual(await strip("/activities/missions/ngt-farms"), { name: "NGT Farms", pages: [], total: 0, words: {} });
  assert.deepEqual(await strip("/no-such-page"), { name: "", pages: [], total: 0, words: {} });
  // The words of the strip are written under Pages & CMS
  const words = (isActive: boolean) => database().collection("ngt_site_pages").updateOne({ key: "uilocations" }, { $set: { "sections.Stripattheendofotherpages": { isActive, labelStripOnHomeText: "We are near you", labelStripWithLongNameText: " " } } }, { upsert: true });
  await words(true);
  assert.deepEqual((await strip(MISSION)).words, { labelStripOnHomeText: "We are near you" });
  await words(false);
  assert.deepEqual((await strip("/")).words, {}, "a group that is switched off shows the first words again");
  const home = await strip("/");
  assert.equal(home.pages[0].slug, "india");
  assert.ok(home.pages.length <= 12 && home.total >= home.pages.length);
  assert.equal((await visit("/public/locations?page=https://evil.example")).status, 400);
  const place = await data(await visit("/public/locations/mohan-nagar-ghaziabad"));
  assert.ok(place.services.some(({ slug, service }: { slug: string; service: string }) => slug === "donate-ann-sewa-in-mohan-nagar-ghaziabad" && service === "Donate: Ann Sewa"));
  const kinds = (rows: { group: string }[]) => [...new Set(rows.map(({ group }) => group))];
  const inPlace = kinds(place.services);
  assert.deepEqual(inPlace, ["mission", "event", "donate", "own", "blog", "page"].filter((kind) => inPlace.includes(kind)));
  assert.equal(inPlace[0], "mission");
  const directory = await data(await visit("/public/locations"));
  assert.deepEqual(directory.places.map(({ slug }: { slug: string }) => slug), ["india"], "visitors go down from the country");
  assert.ok(slugs(directory.places[0].below).includes("uttar-pradesh"), "one or two places name the places inside them");
  assert.ok((await data(await visit("/public/locations/ghaziabad"))).children.every((child: object) => !("below" in child)));
  assert.deepEqual(directory.missions.find(({ path }: { path: string }) => path === MISSION).title, "Ann Sewa");
  assert.ok(directory.services.every(({ group }: { group?: string }) => !group), "a mission's pages are named in their places");
  const { results } = await (await call("/admin/search", reader, "POST", { query: "Free Eye Check", category: "content" })).json();
  assert.ok(results.some(({ href }: { href: string }) => href === "/seo?tab=locations&open=free-eye-check-up-in-ghaziabad"));
});

test("when a post leaves the website, its pages in every place leave with it", async (t) => {
  const slug = "clean-ghats-guide-in-ghaziabad";
  assert.equal((await editTopic(slug, { content: about("Ghaziabad", "This guide lists the ghats they clean.") })).status, 200);
  assert.equal(await inSitemap(slug), true);
  await database().collection("blogs").updateOne({ slug: "clean-ghats-guide" }, { $set: { status: "Inactive" } });
  // The list of topics is shared, and never used longer than five minutes
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 301_000 });
  assert.equal((await visit("/public/locations/" + slug)).status, 404);
  assert.equal(await inSitemap(slug), false);
  const row = await topicPage(slug);
  assert.deepEqual([row.live, row.published, row.listed, row.name], [false, true, false, "Clean ghats guide"]);
});

test("reading public pages changes nothing and an unknown visitor is rate limited", async () => {
  const saved = async () => JSON.stringify(await database().collection("ngt_seo_locations").find().sort({ _id: 1 }).toArray());
  const before = await saved();
  await visit("/public/locations");
  await visit("/public/locations/india");
  assert.equal((await visit("/public/locations/../india")).status, 404);
  assert.equal((await visit("/public/locations/Not_A_Slug")).status, 400);
  assert.equal((await visit("/public/locations/nowhere")).status, 404);
  assert.equal(await saved(), before);
  const statuses = await Promise.all(Array.from({ length: 125 }, () => call("/public/locations/india", null).then(({ status }) => status)));
  assert.equal(statuses.filter((status) => status === 200).length, 120);
  assert.equal(statuses.filter((status) => status === 429).length, 5);
  assert.equal((await visit("/public/locations/india")).status, 200);
});

test("two texts or two names saved in one moment cannot both get through", async () => {
  const shared = (place: string) => about(place, "Two people save this text in the same second.");
  const saves = await Promise.all([edit("kalkaji-south-east-delhi", { content: shared("Kalkaji") }), edit("nehru-place-south-east-delhi", { content: shared("Nehru Place") })]);
  assert.deepEqual(saves.map(({ status }) => status).sort(), [200, 409]);
  await assert.rejects(places().updateMany({ _id: { $in: ["kalkaji-south-east-delhi", "nehru-place-south-east-delhi"] } }, { $set: { contentKey: "one-key" } }), { code: 11000 });

  // A place cannot take the name of the place beside it, in any spelling, before or after a rename
  const taken = await edit("niwari-modinagar", { name: "Kalkaji" });
  assert.equal(taken.status, 200, "the name is used in another city");
  assert.equal((await edit("nehru-place-south-east-delhi", { name: "Kalka Ji" })).status, 409);
  const renames = await Promise.all([edit("kalkaji-south-east-delhi", { name: "Temple Road" }), edit("nehru-place-south-east-delhi", { name: "Temple Road" })]);
  assert.deepEqual(renames.map(({ status }) => status).sort(), [200, 409]);
  // The PIN code still finds the renamed place
  assert.deepEqual((await data(await make("110019", "South East Delhi", ["Kalkaji", "Nehru Place"]))).created, []);
});

test("two cities of one name in a state stay two places, and staff are told", async () => {
  const add = (pincode: string, city: string) => make(pincode, city, []);
  assert.deepEqual(slugs((await data(await add("244901", "Rampur"))).created), ["rampur"]);
  // A city of that name in another district, made under its own district
  const parent = await data(await call("/seo-audit/places/named", editor, "POST", { parent: "uttar-pradesh", level: "district", names: ["Saharanpur"] }));
  assert.deepEqual(slugs(parent.created), ["saharanpur"]);
  const preview = await data(await call("/seo-audit/pincodes/247451?city=" + encodeURIComponent("Rampur")));
  const city = preview.chain.at(-1);
  assert.deepEqual([city.name, city.slug, city.namesake], ["Rampur", null, "Uttar Pradesh"]);
  assert.deepEqual(slugs((await data(await add("247451", "Rampur"))).created), ["rampur-saharanpur"]);
  assert.deepEqual((await places().find({ nameKey: "rampur" }).toArray()).map(({ parent }) => parent).sort(), ["saharanpur", "uttar-pradesh"]);
});

test("the PIN code directory is asked once, and an answer in another format is an error", async () => {
  asked = [];
  await Promise.all([postOffices("249408"), postOffices("249408"), call("/seo-audit/pincodes/249408"), call("/seo-audit/pincodes/249408")]);
  assert.ok(asked.length <= 1, "one PIN code is asked for once at a time and then kept");
  try {
    for (strange of [{ Status: "Success" }, [{ Status: "Success", PostOffice: [{ Name: 5 }] }], "gone"]) assert.equal((await call("/seo-audit/pincodes/809999")).status, 503, JSON.stringify(strange));
  } finally { strange = undefined; }
  assert.equal((await call("/seo-audit/pincodes/809999")).status, 404, "a wrong answer is not kept");
});

test("staff change the heading, pictures and parts of one page, and only of that page", async () => {
  const look = { heading: "Seva in Ghaziabad", lead: "Meet the volunteers of Ghaziabad and join them.", picture: "https://res.cloudinary.com/demo/image/upload/v1/namo-gange/content/hero.webp", photo: "/home/area-01-hd.webp", hide: ["donate", "donate"] };
  for (const [name, wrong] of [["picture", "https://evil.example/a.webp"], ["photo", "javascript:alert(1)"], ["picture", "//evil.example/a.webp"], ["heading", "x".repeat(91)], ["hide", ["hero"]], ["html", "<b>"]] as const) {
    assert.equal((await edit("ghaziabad", { look: { ...look, [name]: wrong } })).status, 400, name);
  }
  assert.equal((await edit("ghaziabad", { look })).status, 200);
  assert.equal((await editTopic("mission-ann-sewa-in-ghaziabad", { look: { ...look, heading: "", lead: "", photo: "", hide: [] } })).status, 200);
  const shown = async (slug: string) => (await data(await visit("/public/locations/" + slug))).look;
  assert.deepEqual(await shown("ghaziabad"), { ...look, hide: ["donate"] });
  assert.deepEqual(await shown("mission-ann-sewa-in-ghaziabad"), { picture: look.picture });
  assert.equal(await shown("uttar-pradesh"), undefined);
  // An editor that does not know the look leaves it as it is
  assert.equal((await edit("ghaziabad", {})).status, 200);
  assert.equal((await shown("ghaziabad")).heading, look.heading);
  assert.equal((await data(await call("/seo-audit/places/ghaziabad"))).look.heading, look.heading);
  assert.equal((await edit("ghaziabad", { look: { heading: "", lead: "", picture: "", photo: "", hide: [] } })).status, 200);
  assert.equal(await shown("ghaziabad"), undefined);
});

const named = (body: Record<string, unknown>, auth: string | null = editor) => call("/seo-audit/places/named", auth, "POST", { parent: null, level: "country", names: ["United Kingdom"], ...body });

test("staff make places of any country by name, with the type names of that country", async () => {
  assert.equal((await named({}, null)).status, 401);
  assert.equal((await named({}, reader)).status, 403);
  for (const body of [{ names: [] }, { names: ["12345"] }, { names: ["लंदन"] }, { level: "city" }, { parent: "nowhere", level: "city" }, { parent: "ghaziabad", level: "state" }, { published: true }]) {
    assert.equal((await named(body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await named({ home: false })).status, 201);
  const uk = await places().findOne({ nameKey: nameKey("United Kingdom") });
  assert.deepEqual([uk?._id, uk?.published], ["united-kingdom", false]);
  assert.deepEqual(slugs((await data(await named({ parent: "united-kingdom", level: "state", label: "County", names: ["Bedfordshire"] }))).created), ["bedfordshire"]);
  const towns = { parent: "bedfordshire", level: "city", label: "Town", names: ["Luton", "Dunstable", "luton"] };
  const both = await Promise.all([named(towns), named(towns)]);
  assert.deepEqual((await Promise.all(both.map(data))).flatMap(({ created }) => slugs(created)).sort(), ["dunstable", "luton"]);
  const luton = await data(await visit("/public/locations/luton"));
  assert.deepEqual([luton.label, luton.crumbs], ["Town", [{ name: "United Kingdom", level: "country", slug: null }, { name: "Bedfordshire", level: "state", label: "County", slug: "bedfordshire" }]]);
  assert.match(luton.title, /^Luton, Bedfordshire/);
  assert.deepEqual((await audits().findOne({ action: "SEO_PLACES_CREATED", entityId: "united-kingdom", "after.created": "bedfordshire" }))?.after, { created: ["bedfordshire"], existing: 0 });
  // The country has no page, so the directory shows what is inside it; India is one entry with everything else inside
  const directory = await data(await visit("/public/locations"));
  assert.deepEqual(directory.places.map(({ slug, parentName }: { slug: string; parentName?: string }) => [slug, parentName]), [["india", undefined], ["bedfordshire", "United Kingdom"]]);
  assert.equal(directory.total, 2);
  assert.equal(directory.places[1].inside, 2);
});

test("when making places stops halfway, staff learn what was made, and the next try makes the rest", async (t) => {
  const collection = Object.getPrototypeOf(places());
  const insertOne = collection.insertOne;
  let inserts = 0;
  t.mock.method(collection, "insertOne", function (this: unknown, document: { level?: string }, ...rest: unknown[]) {
    if (document.level && (inserts += 1) > 2) throw new Error("connection lost");
    return insertOne.call(this, document, ...rest);
  });
  const names = ["Bedford", "Kempston", "Sandy", "Biggleswade"];
  const stopped = await named({ parent: "bedfordshire", level: "city", names });
  assert.equal(stopped.status, 503);
  const { message } = await stopped.json();
  assert.match(message, /^2 places were made, then the work stopped\..*nothing is made twice/);
  assert.ok(!message.includes("connection lost"));
  assert.ok(await audits().findOne({ action: "SEO_PLACES_CREATED", "after.stopped": true, "after.created": ["bedford", "kempston"] }));
  t.mock.restoreAll();
  assert.deepEqual(slugs((await data(await named({ parent: "bedfordshire", level: "city", names }))).created), ["sandy", "biggleswade"]);
});

const aiCall = (path: string, body: unknown, auth: string | null = editor) => call("/seo-audit/location-texts/" + path, auth, "POST", body);
/** A text that follows every rule; `mark` makes it different from the other pages */
const aiText = (place: string, mark: string) => ({
  intro: [`People in ${place} who care about ${mark} can take part in this work of the Trust. The page tells what the programme does and how a family can join it with little effort.`,
    `Nobody has to travel far to begin with ${mark}. A message to the team in Delhi is the first step, and the team answers with what is needed at that moment.`],
  sections: ["What the programme does", "How to take part", "Before you write"].map((heading, index) => ({
    heading, text: `Part ${"abc"[index]} of ${mark} is described here in plain words, so that readers from ${place} know what to expect. It names the work and the people it serves, and it leaves out what nobody can promise.`,
    points: [`Read about ${mark} ${"abc"[index]}`, "Write to the team"],
  })),
  questions: ["Who can join", "What does it cost"].map((question, index) => ({ question, answer: `For ${mark} the answer ${"ab"[index]} is short: ask the team, and they tell you what is open for people who live in ${place}.` })),
});
/** This file asks more often than one address may in a quarter of an hour; the limits have tests of their own */
const freshLimits = () => counters().updateMany({}, { $set: { hits: [] } });
const placeIn = (prompt: string) => /^Name: (.+)$/m.exec(prompt)?.[1] ?? "";
const finished = async (jobId: string) => {
  for (let tries = 0; tries < 300; tries++) {
    const status = await data(await call("/seo-audit/status/" + jobId));
    if (["completed", "failed", "cancelled"].includes(status.state)) return status;
    await sleep(50);
  }
  throw new Error("the job did not finish");
};

test("a text of AI is refused when it copies, invents a number or gives contact details", () => {
  const subject = { home: false, title: "Ann Sewa in Luton", place: "Luton", names: ["Ann Sewa", "Luton"], facts: "Name: Luton", source: "Ann Sewa serves 350 families.", others: [] as { text: string; names: string[] }[] };
  const good = `Ann Sewa helps families in Luton with dry rations. ${"Volunteers pack rice, flour and pulses for homes that need them, and people of Luton can join. ".repeat(12)}`;
  assert.equal(problemWith(good, subject), "");
  assert.equal(problemWith(good + " It serves 350 families.", subject), "");
  assert.match(problemWith(good + " It serves 900 families.", subject), /numbers that are not in the data: 900/);
  assert.match(problemWith(good + " Write to team@example.invalid.", subject), /email address/);
  assert.match(problemWith("Ann Sewa in Luton. In Luton.", subject), /characters/);
  for (const about of ["The information describes a seven-day programme.", "This page lists the ways to help.", "The available data has no dates."]) assert.match(problemWith(`${good} ${about}`, subject), /about the page or about the data/, about);
  assert.equal(problemWith(good + " Share the information our team asks for.", subject), "");
  assert.match(problemWith(good.replaceAll("Luton", "the town"), subject), /name Luton at least twice/);
  assert.match(problemWith(good, { ...subject, others: [{ text: good.replaceAll("Luton", "Leeds"), names: ["Leeds", "Ann Sewa"] }] }), /Another page already has these sentences/);
});

test("one bad sentence of AI does not cost the text, and a bad title leaves the automatic one", () => {
  const subject = { home: false, title: "Ann Sewa in Luton", place: "Luton", names: ["Ann Sewa", "Luton"], facts: "Name: Luton", source: "Ann Sewa serves 350 families.",
    others: [{ text: "Volunteers of the Trust pack rice and flour for homes in Leeds.", names: ["Leeds"] }] };
  const reply = { ...aiText("Luton", "rations"), title: "", description: "" };
  const intro = [...reply.intro, "It serves 900 families. It serves 350 families.", "Volunteers of the Trust pack rice and flour for homes in Luton."];
  const questions = [...reply.questions, { question: "How many", answer: "Yes. It serves 900 families." }];
  assert.deepEqual(withoutBadSentences({ ...reply, intro, questions }, subject), { ...reply, intro: [...reply.intro, "It serves 350 families."] });
  assert.equal(withoutBadSentences({ ...reply, intro: ["It serves 900 families."] }, subject), null, "a text needs its opening");
  const title = "Ann Sewa Dry Ration Help in Luton", description = "Join Ann Sewa from Luton: give your time, donate online or ask the team of the Trust how dry ration help reaches families who need it.";
  assert.deepEqual(searchTexts({ title, description }, subject), { title, description });
  assert.deepEqual(searchTexts({ title: "Ann Sewa Dry Ration Help in Leeds", description: "Short, in Luton." }, subject), { title: "", description: "" });
  assert.deepEqual(searchTexts({ title: title + " 2031", description: description + " " + description }, subject), { title: "", description: "" });
});

test("AI writes drafts that visitors do not see until staff approve them", async () => {
  await freshLimits();
  const match = { slugs: ["luton", "dunstable", "mission-ann-sewa-in-ghaziabad"] };
  const seoTitle = (place: string) => "Take Part in Our Community Work in " + place;
  for (const [path, body] of [["count", { match, only: "all" }], ["draft", { slug: "luton" }], ["run", { match, only: "all", expected: 3 }], ["approve", { slugs: ["luton"] }], ["discard", { slugs: ["luton"] }]] as const) {
    assert.equal((await aiCall(path, body, null)).status, 401, path);
    assert.equal((await aiCall(path, body, outsider)).status, 403, path);
    if (path !== "count") assert.equal((await aiCall(path, body, reader)).status, 403, path);
    assert.equal((await aiCall(path, { ...body, more: 1 })).status, 400, path);
  }
  assert.deepEqual(await data(await aiCall("count", { match, only: "empty" }, reader)), { count: 3, ready: false });
  assert.equal((await aiCall("draft", { slug: "luton" })).status, 503);
  assert.equal((await aiCall("run", { match, only: "empty", expected: 3 })).status, 503);
  config.OPENAI_API_KEY = "sk-" + "a".repeat(40);
  try {
    // One text for the editor: nothing is saved
    aiAnswer = (prompt) => aiText(placeIn(prompt), "clean rivers");
    const draft = await data(await aiCall("draft", { slug: "luton", notes: "" }));
    assert.match(draft.content, /^People in Luton[\s\S]+\n\n## What the programme does\n\n[\s\S]+\n\n- Read about[\s\S]+## Who can join\?/);
    assert.equal((await places().findOne({ _id: "luton" }))?.draft, undefined);
    assert.equal((await aiCall("draft", { slug: "nowhere" })).status, 422);
    aiAnswer = () => null;
    assert.match((await (await aiCall("draft", { slug: "luton" })).json()).message, /OpenAI did not answer/);
    aiAnswer = (prompt) => ({ ...aiText(placeIn(prompt), "seva"), intro: ["We gave 987654 kits here."] });
    assert.match((await (await aiCall("draft", { slug: "luton" })).json()).message, /broke the rules three times/);

    // Many at once
    assert.equal((await aiCall("run", { match, only: "empty", expected: 2 })).status, 409);
    aiAnswer = (prompt) => placeIn(prompt) === "Dunstable" ? { intro: "wrong" } : { title: seoTitle(placeIn(prompt)), ...aiText(placeIn(prompt), "clean " + placeIn(prompt).split("").join(" ")) };
    const started = await aiCall("run", { match, only: "empty", expected: 3 });
    assert.equal(started.status, 202);
    const { jobId } = await data(started);
    const { state, result } = await finished(jobId);
    assert.deepEqual([state, result.total, result.done, result.written], ["completed", 3, 3, 2]);
    assert.deepEqual(slugs(result.failed), ["dunstable"]);
    assert.ok(await audits().findOne({ action: "SEO_LOCATION_TEXTS_STARTED" }));
  } finally { config.OPENAI_API_KEY = undefined; aiAnswer = () => null; }

  assert.equal((await data(await visit("/public/locations/luton"))).content, "");
  assert.ok(!JSON.stringify(await data(await visit("/public/locations/luton"))).includes("clean L u t o n"));
  assert.equal(await inSitemap("luton"), false);
  assert.notEqual((await data(await visit("/public/locations/luton"))).title, seoTitle("Luton"));
  assert.equal((await data(await call("/seo-audit/places/luton"))).draftSeo.title, seoTitle("Luton"));
  const waiting = await data(await call("/seo-audit/places?status=draft"));
  assert.deepEqual([slugs(waiting.rows), waiting.counts.drafts], [["luton"], 1]);
  assert.deepEqual(slugs((await data(await call("/seo-audit/topic-pages?status=draft"))).rows), ["mission-ann-sewa-in-ghaziabad"]);

  assert.deepEqual(await data(await aiCall("discard", { slugs: ["mission-ann-sewa-in-ghaziabad"] })), { discarded: 1 });
  assert.deepEqual(await data(await aiCall("approve", { slugs: ["luton", "dunstable", "mission-ann-sewa-in-ghaziabad"] })), { approved: 1, failed: [] });
  assert.match((await data(await visit("/public/locations/luton"))).content, /^People in Luton/);
  assert.equal((await data(await visit("/public/locations/luton"))).title, seoTitle("Luton"));
  assert.equal((await places().findOne({ _id: "luton" }))?.draftSeo, undefined);
  assert.equal(await inSitemap("luton"), true);
  assert.equal((await places().findOne({ _id: "luton" }))?.draft, undefined);
  assert.deepEqual((await audits().findOne({ action: "SEO_LOCATION_TEXTS_APPROVED" }))?.after, { slugs: ["luton"] });
  assert.ok(await audits().findOne({ action: "SEO_LOCATION_TEXTS_DISCARDED" }));
  // The rule for repeated texts holds for drafts too
  const { content = "" } = await places().findOne({ _id: "luton" }) ?? {};
  await places().updateOne({ _id: "dunstable" }, { $set: { draft: content.replaceAll("Luton", "Dunstable") } });
  const { approved, failed } = await data(await aiCall("approve", { slugs: ["dunstable"] }));
  assert.equal(approved, 0);
  assert.match(failed[0].note, /already has this text/);
});

test("staff take pages off the website, one, many or all of a kind, and bring them back", async () => {
  await freshLimits();
  const page = (path: string, body?: unknown, auth: string | null = editor) => call("/seo-audit/location-pages" + path, auth, body ? "POST" : "GET", body);
  for (const [path, body] of [["", undefined], ["/count", { }], ["/remove", { match: {}, expected: 1 }], ["/restore", { slugs: ["luton"] }]] as const) {
    assert.equal((await page(path, body, null)).status, 401, path);
    assert.equal((await page(path, body, outsider)).status, 403, path);
    if (path === "/remove" || path === "/restore") assert.equal((await page(path, body, reader)).status, 403, path);
    if (body) assert.equal((await page(path, { ...body, more: 1 })).status, 400, path);
  }
  assert.equal((await page("/remove", { match: { levels: ["planet"] }, expected: 1 })).status, 400);
  assert.equal((await page("?inside=../x")).status, 400);
  const count = async (match: object) => {
    const response = await page("/count", match);
    assert.equal(response.status, 200, await response.clone().text());
    return (await data(response)).count as number;
  };
  const remove = async (match: object) => data(await page("/remove", { match, expected: await count(match) }));
  const saved = () => places().countDocuments({});
  const before = await saved();

  // Only the cities and areas stay: the country and the states go
  const { groups } = await data(await page(""));
  const large = groups.filter(({ level, kind }: { level: string; kind: string }) => ["country", "state"].includes(level) && kind === "home").reduce((sum: number, { count }: { count: number }) => sum + count, 0);
  assert.equal(await count({ levels: ["country", "state"], kinds: ["home"] }), large);
  assert.equal((await page("/remove", { match: { levels: ["country", "state"], kinds: ["home"] }, expected: large + 1 })).status, 409);
  const { removal, count: gone } = await remove({ levels: ["country", "state"], kinds: ["home"] });
  assert.equal(gone, large);
  assert.equal((await visit("/public/locations/uttar-pradesh")).status, 404);
  assert.equal(await inSitemap("uttar-pradesh"), false);
  assert.equal((await visit("/public/locations/ghaziabad")).status, 200);
  assert.equal(await saved(), before, "every removed page is kept");
  assert.ok((await places().findOne({ _id: "india" }))?.deletedAt);
  assert.ok((await audits().findOne({ action: "SEO_LOCATION_PAGES_REMOVED" }))?.after);
  // The way down from the country stays: the directory shows the places below at once
  const directory = await data(await visit("/public/locations"));
  assert.ok(slugs(directory.places).includes("ghaziabad"));
  assert.equal(directory.places.find(({ slug }: { slug: string }) => slug === "ghaziabad").parentName, "Uttar Pradesh");
  assert.deepEqual((await data(await visit("/public/locations/ghaziabad"))).crumbs.map(({ slug }: { slug: string | null }) => slug), [null, null]);
  assert.deepEqual(slugs((await data(await call("/seo-audit/places"))).rows), ["india", "united-kingdom"]);
  assert.equal((await edit("india")).status, 404, "a removed page is not edited");
  assert.ok(slugs((await data(await call("/seo-audit/places?status=removed"))).rows).includes("uttar-pradesh"));

  // Undo brings back exactly what one removal took
  assert.deepEqual(await data(await page("/restore", { removal })), { restored: gone });
  assert.equal((await page("/restore", { removal })).status, 404);
  assert.equal((await visit("/public/locations/uttar-pradesh")).status, 200);
  assert.ok(await audits().findOne({ action: "SEO_LOCATION_PAGES_RESTORED" }));

  // A page returns with its text and as visible as it was; a hidden one stays hidden
  assert.equal((await edit("dunstable", { published: false })).status, 200);
  await remove({ inside: ["bedfordshire"] });
  assert.equal(await count({ inside: ["bedfordshire"] }), 0);
  assert.equal(await inSitemap("luton"), false);
  assert.deepEqual(await data(await page("/restore", { slugs: ["luton", "dunstable"] })), { restored: 2 });
  assert.equal(await inSitemap("luton"), true);
  assert.equal((await visit("/public/locations/dunstable")).status, 404);
  assert.equal((await data(await call("/seo-audit/places/dunstable"))).made, true);

  // While a page is away another page can use its text. The page then comes back, but not to search engines
  const text = (await places().findOne({ _id: "luton" }))?.content ?? "";
  await remove({ slugs: ["luton"] });
  assert.equal((await edit("dunstable", { content: text.replaceAll("Luton", "Dunstable"), published: true })).status, 200);
  assert.deepEqual(await data(await page("/restore", { slugs: ["luton"] })), { restored: 1 });
  const luton = await data(await visit("/public/locations/luton"));
  assert.deepEqual([luton.content, luton.listed], [text, false]);

  // Making a removed page again brings the old one back instead of a second one
  const topic = "donate-ann-sewa-in-ghaziabad";
  await remove({ slugs: [topic] });
  assert.equal((await visit("/public/locations/" + topic)).status, 404);
  assert.ok(!slugs((await data(await call("/seo-audit/topic-pages?place=ghaziabad&limit=100"))).rows).includes(topic));
  assert.equal((await data(await topicCall({ topics: [DONATE] }))).created, 1);
  assert.equal((await visit("/public/locations/" + topic)).status, 200);

  // Everything that a list shows with its filters, however many pages it has
  const topicKinds = ["mission", "event", "donate", "blog", "page", "own"];
  for (const query of ["status=text", "status=listed", "search=ghaziabad", "status=text&search=ann", "group=donate"]) {
    const { status, search, group } = Object.fromEntries(new URLSearchParams(query)) as Record<string, string | undefined>;
    const { total } = await data(await call("/seo-audit/topic-pages?" + query));
    assert.equal(await count({ kinds: group ? [group] : topicKinds, ...(status && { status }), ...(search && { search }) }), total, query);
  }
  assert.equal(await count({ kinds: ["home"], search: "luton" }), (await data(await call("/seo-audit/places?search=luton"))).total);
  for (const wrong of [{ status: "removed" }, { search: "a" }, { search: { $ne: 1 } }]) assert.equal((await page("/count", wrong)).status, 400);
  const own = await count({ status: "listed" });
  const thin = await remove({ status: "text" });
  assert.ok(thin.count > 0 && own > 0);
  assert.equal(await count({ status: "listed" }), own, "pages with a text of their own stay");
  assert.deepEqual(await data(await page("/restore", { removal: thin.removal })), { restored: thin.count });

  // Everything at once
  const all = await remove({});
  assert.equal(await count({}), 0);
  const empty = await data(await visit("/public/locations"));
  assert.deepEqual([empty.places, empty.services, empty.total], [[], [], 0]);
  assert.equal((await (await visit("/public/sitemap-entries")).json()).entries.filter(({ path }: { path: string }) => /-in-|locations\//.test(path)).length, 0);
  assert.equal(await saved(), before);
  assert.deepEqual(await data(await page("/restore", { removal: all.removal })), { restored: all.count });
});

test("staff make pages for a whole state, a district or all its PIN codes in one run", async () => {
  await freshLimits();
  const areas = (path: string, body?: unknown, auth: string | null = editor) => call("/seo-audit/areas" + path, auth, body ? "POST" : "GET", body);
  const choice = { state: "Chandigarh", levels: ["state", "district"], areas: "main", home: true, topics: [], own: [] };
  for (const [path, body] of [["", undefined], ["/Uttar%20Pradesh", undefined], ["/Uttar%20Pradesh/Ghaziabad", undefined], ["/run", { ...choice, expected: 1 }]] as const) {
    assert.equal((await areas(path, body, null)).status, 401, path);
    assert.equal((await areas(path, body, outsider)).status, 403, path);
    assert.equal((await areas(path + "?more=1", body)).status, 400, path);
  }
  assert.equal((await areas("/run", { ...choice, expected: 1 }, reader)).status, 403);
  for (const wrong of [{ areas: "some" }, { levels: ["country"] }, { expected: 20_001 }, { pins: ["12345"] }, { more: 1 }]) assert.equal((await areas("/run", { ...choice, expected: 1, ...wrong })).status, 400, JSON.stringify(wrong));
  assert.equal((await areas("/Atlantis")).status, 404);
  assert.equal((await areas("/Uttar%20Pradesh/Mumbai")).status, 404);

  // What there is to choose
  const { states } = await data(await areas("", undefined, reader));
  assert.equal(states.length, 36);
  const { found } = await data(await areas("?search=Ghazibad"));
  assert.deepEqual([found[0].kind, found[0].name, found[0].state], ["district", "Ghaziabad", "Uttar Pradesh"], "one letter that is left out is no problem");
  assert.equal((await data(await areas("?search=gurgaon"))).found[0].name, "Gurugram", "older names are known");
  assert.deepEqual((await data(await areas("?search=201007"))).found, [{ kind: "district", name: "Ghaziabad", state: "Uttar Pradesh", district: "Ghaziabad", pins: ["201007"] }]);
  assert.deepEqual((await data(await areas("?search=noida"))).found[0], { kind: "town", name: "Noida", state: "Uttar Pradesh", district: "Gautam Buddha Nagar", pins: ["201301", "201302"] }, "an area with two PIN codes is found once");
  const pradesh = await data(await areas("/uttar%20pradesh"));
  const ghaziabad = pradesh.districts.find(({ name }: { name: string }) => name === "Ghaziabad");
  assert.deepEqual([pradesh.districts.length, pradesh.made, ghaziabad.made], [75, true, true]);
  assert.ok(ghaziabad.pages >= 4 && ghaziabad.towns === 1 && ghaziabad.pins > 20 && ghaziabad.main > 20 && ghaziabad.all > ghaziabad.main);
  const { pins } = await data(await areas("/Uttar%20Pradesh/Ghaziabad"));
  assert.deepEqual(pins.find(({ pin }: { pin: string }) => pin === "201007"), { pin: "201007", main: "Mohan Nagar", areas: [{ name: "Mohan Nagar", isTown: false, made: true }] });

  const run = async (body: Record<string, unknown>) => {
    const started = await areas("/run", { ...choice, ...body });
    assert.equal(started.status, 202, await started.clone().text());
    const { state, result, error } = await finished((await data(started)).jobId);
    assert.equal(state, "completed", error);
    return result;
  };
  const refused = await areas("/run", { ...choice, expected: 3 });
  assert.equal(refused.status, 409);
  const expected = Number(/makes (\d+) pages/.exec((await refused.json()).message)?.[1]);
  assert.ok(expected > 15);
  assert.equal((await areas("/run", { ...choice, home: false, expected: 1 })).status, 400, "there is nothing the pages are about");

  // A state that is its own district is one page, and a second run adds nothing
  const first = await run({ expected });
  assert.deepEqual([first.total, first.done, first.places, first.created, first.existing, first.missing], [expected, expected, expected, expected, 0, 0]);
  assert.equal(await places().countDocuments({ nameKey: "chandigarh" }), 1);
  const page = await data(await visit("/public/locations/sector-22-chandigarh"));
  assert.deepEqual([page.name, page.pincodes, page.crumbs.at(-1).name], ["Sector 22", ["160022"], "Chandigarh"]);
  const again = await run({ expected });
  assert.deepEqual([again.created, again.existing], [0, expected]);
  assert.deepEqual((await audits().findOne({ action: "SEO_AREA_PAGES_STARTED" }))?.after, { state: "Chandigarh", districts: 1, places: expected, pages: expected, home: true, topics: [] });

  // One PIN code of a district, with a mission: places that are there already are used, also one inside a town
  const one = { state: "Uttar Pradesh", districts: ["Ghaziabad"], pins: ["201007", "201204"], levels: ["district", "town"], areas: "all", topics: [MISSION] };
  const wanted = 1 + pins.filter(({ pin }: { pin: string }) => one.pins.includes(pin)).flatMap(({ areas }: { areas: object[] }) => areas).length;
  const saved = await places().countDocuments({ level: { $exists: true } });
  const known = await places().countDocuments({ nameKey: { $in: ["mohannagar", "modinagar", "ghaziabad"] }, level: { $exists: true } }) + await places().countDocuments({ _id: "niwari-modinagar" });
  const both = await run({ ...one, expected: wanted * 2 });
  assert.deepEqual([both.places, both.missing], [wanted, 0]);
  assert.equal(await places().countDocuments({ level: { $exists: true } }), saved + wanted - known);
  assert.equal(await places().countDocuments({ topic: MISSION, place: "niwari-modinagar" }), 1);
  assert.equal(await places().countDocuments({ nameKey: "niwari" }), 1);
  assert.equal((await areas("/run", { ...choice, ...one, districts: undefined, expected: 1 })).status, 400, "PIN codes belong to one district");
  assert.equal((await areas("/run", { ...choice, ...one, pins: ["110019"], expected: 1 })).status, 400);

  // Only pages about a mission: the places get no page of their own, and a removed page comes back
  const only = await run({ state: "Lakshadweep", levels: ["state"], areas: "none", home: false, topics: [MISSION], expected: 1 });
  assert.equal(only.created, 1);
  assert.equal((await visit("/public/locations/lakshadweep")).status, 404);
  assert.equal((await visit("/public/locations/ann-sewa-in-lakshadweep")).status, 200);
  assert.ok(slugs((await data(await call("/seo-audit/places?parent=india"))).rows).includes("lakshadweep"));
  const { count: gone } = await data(await call("/seo-audit/location-pages/remove", editor, "POST", { match: { slugs: ["sector-22-chandigarh"] }, expected: 1 }));
  assert.equal(gone, 1);
  assert.equal((await run({ expected })).created, 1);
  assert.equal((await visit("/public/locations/sector-22-chandigarh")).status, 200);
});

test("a PIN code finds the places that a whole district made", async () => {
  const { city, chain, localities } = await data(await call("/seo-audit/pincodes/201204"));
  assert.deepEqual(chain.map(({ slug }: { slug: string | null }) => slug), ["india", "uttar-pradesh", "ghaziabad", "modinagar"]);
  const delivered = localities.filter(({ suggested }: { suggested: boolean }) => suggested);
  assert.ok(delivered.length > 10 && delivered.every(({ slug }: { slug: string | null }) => slug), "each area is there once, in the district or in its town");
  const again = await make("201204", city, delivered.map(({ name }: { name: string }) => name));
  assert.equal(again.status, 200, await again.clone().text());
  assert.deepEqual((await data(again)).created, []);
});

test("the issues of a page that staff deleted leave the list at once", async () => {
  const page = (requestedPath: string) => ({ requestedPath, ok: true, httpStatus: 200, title: "", h1: [], images: [] }) as unknown as CrawlResult;
  await auditSnapshots().insertOne({ _id: new ObjectId(), origin: "https://site.example.test", reportRoute: "/", report: {}, crawls: [page("/about"), page("/luton")], linkChecks: null, createdAt: new Date(), deletedAt: null } as unknown as AuditSnapshotDoc);
  const routes = async () => new Set((await computePendingState()).pending.map(({ route }) => route));
  await places().updateOne({ _id: "luton" }, { $set: { deletedAt: null } });
  assert.deepEqual(await routes(), new Set(["/about", "/luton"]));
  await places().updateOne({ _id: "luton" }, { $set: { deletedAt: new Date() } });
  assert.deepEqual(await routes(), new Set(["/about"]));
});
