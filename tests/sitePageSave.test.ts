import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import jwt from "jsonwebtoken";
import { ObjectId } from "mongodb";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import { newTotp, packSecret, randomToken } from "../src/secure/crypto.ts";
import { loadConfig } from "../src/secure/env.ts";
import { formIndexes } from "../src/secure/forms.ts";
import { database, secureIndexes, sessions, staff } from "../src/secure/store.ts";
// @ts-expect-error The site page controller is JavaScript.
import { sectionSchema } from "../src/controllers/site_pages/sitePageController.js";
// @ts-expect-error The site page defaults are JavaScript.
import { PUBLISH_PROTECTED_SITE_PAGE_KEYS, SITE_PAGE_DEFAULTS } from "../src/models/site_pages/sitePageDefaults.js";
// @ts-expect-error The Express entry point is JavaScript.
import { createApp } from "../server.js";

type Fields = Record<string, unknown>;
type List = { key?: string; plain?: "text" | "number"; max: number; fields: { key: string }[] };
type Section = { key: string; fields: { key: string }[]; items: List | null; extraLists?: List[] };
type Page = { sections: Record<string, Fields>; seo: Fields; definition: { sections: Section[] } };
const defaults = SITE_PAGE_DEFAULTS as Record<string, Page>;

const origin = "http://localhost:3003";
const config = loadConfig({
  WEBSITE_URL: "https://site.example.test",
  NODE_ENV: "test",
  HOST: "127.0.0.1",
  PORT: "8000",
  MONGO_URL: "mongodb://localhost/unused",
  ADMIN_ORIGIN: origin,
  CORS_ORIGINS: origin,
  COOKIE_NAME: "ngt-site-page-save-test",
  COOKIE_SECURE: "false",
  COOKIE_SAME_SITE: "strict",
  ACCESS_TOKEN_KEY: randomBytes(32).toString("hex"),
  DATA_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
});
let memory: MongoMemoryServer;
let server: ReturnType<ReturnType<typeof createApp>["listen"]>;
let api: string;
let token: string;

async function editorToken() {
  const staffId = new ObjectId();
  const sid = new ObjectId();
  const createdAt = new Date();
  const expiresAt = new Date(createdAt.getTime() + 120_000);
  await staff().insertOne({
    _id: staffId, first_name: "Test", last_name: "Account", username: "page-editor", email: "page-editor@example.test",
    mobile: "+910000000001", password: "unused", status: "Active", superAdmin: true,
    encryptedTotp: packSecret(newTotp(), config.DATA_ENCRYPTION_KEY, staffId.toHexString()), createdAt,
  });
  await sessions().insertOne({
    _id: sid, staffId, credentialVersion: 0, createdAt,
    digest: randomToken(), expiresAt, idleUntil: expiresAt, freshUntil: expiresAt,
  });
  return jwt.sign({ sid: sid.toHexString() }, Buffer.from(config.ACCESS_TOKEN_KEY, "hex"), {
    subject: staffId.toHexString(), algorithm: "HS256", issuer: "ngt-staff", audience: "ngt-admin", expiresIn: 120,
  });
}

before(async () => {
  memory = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  await mongoose.connect(memory.getUri("ngt_site_page_save_test"));
  await Promise.all([secureIndexes(), formIndexes()]);
  token = await editorToken();
  server = await new Promise((resolve) => {
    const running = createApp(config).listen(0, "127.0.0.1", () => resolve(running));
  });
  api = "http://127.0.0.1:" + server.address().port + "/api/v1/site-pages/";
});

after(async () => {
  server?.close();
  await mongoose.disconnect();
  await memory?.stop();
});

const pages = () => database().collection("ngt_site_pages");
const read = async (key: string) => {
  const response = await fetch(api + key, { headers: { origin } });
  assert.equal(response.status, 200);
  return (await response.json()).data as Page;
};
const put = (path: string, body: unknown) => fetch(api + path, {
  method: "PUT", body: JSON.stringify(body),
  headers: { origin, authorization: `Bearer ${token}`, "content-type": "application/json" },
});

/** A record as older code left it: values an editor never touched, some of them out of date */
async function storeOldPage(key: string, change: (sections: Record<string, Fields>) => void) {
  const { sections, seo, definition } = structuredClone(defaults[key]!);
  change(sections);
  await pages().deleteOne({ key });
  await pages().insertOne({ key, title: "Stored title", path: "/stored", sections, defaults: {}, seo, publish: { status: "Published" }, definition });
}

test("saving one section, SEO or publish settings leaves the rest of the stored page alone", async () => {
  const key = "icoa";
  const oldText = "Indian traditional system of medicine";
  await storeOldPage(key, (sections) => {
    (sections.systems!.items as Fields[])[0]!.text = oldText;
    delete sections.hero!.lead;
  });
  const stored = await pages().findOne({ key });

  await read(key);
  assert.deepEqual(await pages().findOne({ key }), stored, "a visit must not write");

  const heading = { ...defaults[key]!.sections.about, isActive: false };
  const saved = await put(`${key}/section/about`, heading);
  assert.equal(saved.status, 200, await saved.text());
  let now = await pages().findOne({ key });
  assert.equal(now?.sections.about.isActive, false);
  assert.deepEqual({ ...now?.sections, about: null }, { ...stored?.sections, about: null });
  assert.deepEqual([now?.seo, now?.publish], [stored?.seo, stored?.publish]);

  assert.equal((await put(`${key}/publish`, { status: "Published", visibility: "Public" })).status, 200);
  assert.equal((await put(`${key}/seo`, { metaTitle: "New meta title" })).status, 200);
  const sections = now?.sections;
  now = await pages().findOne({ key });
  assert.deepEqual(now?.sections, sections);
  assert.deepEqual(now?.seo, { ...stored?.seo, metaTitle: "New meta title" });
});

test("a value the editor saved stays, even when it equals an older website default", async () => {
  const key = "icoa";
  const chosen = "Indian traditional system of medicine";
  await storeOldPage(key, () => {});
  const section = structuredClone(defaults[key]!.sections.systems!);
  (section.items as Fields[])[0]!.text = chosen;
  assert.equal((await put(`${key}/section/systems`, section)).status, 200);
  assert.equal(((await read(key)).sections.systems!.items as Fields[])[0]!.text, chosen);
  // Saving another section later must not bring the default back either
  assert.equal((await put(`${key}/section/about`, defaults[key]!.sections.about)).status, 200);
  const page = await read(key);
  assert.equal((page.sections.systems!.items as Fields[])[0]!.text, chosen);
  assert.equal("saved" in page || "defaults" in page, false);
});

test("the yoga page shows its original photos instead of seeded ones, and a photo staff upload stays", async () => {
  const key = "grandMasterOfYoga", cloud = "https://res.cloudinary.com/dq8fqakjf/image/upload/";
  const seeded = cloud + "v1798440468/namo-gange/grand-master-of-yoga/event/grand-master-of-yoga/";
  const uploaded = cloud + "v1798460000/namo-gange/content/staff-photo.webp";
  await storeOldPage(key, (sections) => {
    sections.upcoming!.spotlightImage = seeded + "spotlight-1e5d36bdfd3e.webp";
    sections.why!.image = cloud + "v1798454503/namo-gange/grand-master-of-yoga/event/grand-master-of-yoga/gain-wide.webp";
    sections.adultTrack!.image = "/event/grand-master-of-yoga/adult-track.webp";
    sections.faq!.image = uploaded;
  });
  const { sections } = await read(key);
  assert.match(String(sections.upcoming!.spotlightImage), /\/site_pages\/defaults\/.*\/spotlight\.png$/);
  assert.match(String(sections.why!.image), /\/site_pages\/defaults\/.*\/gain\.png$/);
  assert.match(String(sections.adultTrack!.image), /\/site_pages\/defaults\/.*\/adult-track\.png$/);
  assert.equal(sections.faq!.image, uploaded);
});

test("lists of plain values are saved as they are and checked", async () => {
  await storeOldPage("aviralGanga", () => {});
  // The admin sends every plain field as text
  const donate = { ...defaults.aviralGanga!.sections.donate!, defaultAmount: "1000" };
  assert.equal((await put("aviralGanga/section/donate", { ...donate, presets: [700, 1500] })).status, 200);
  assert.deepEqual((await read("aviralGanga")).sections.donate!.presets, [700, 1500]);
  for (const presets of [[0], [-5], [1.5], ["500"], [null]]) {
    assert.equal((await put("aviralGanga/section/donate", { ...donate, presets })).status, 400, JSON.stringify(presets));
  }
  await storeOldPage("indoHimalayanExpo", () => {});
  const gallery = defaults.indoHimalayanExpo!.sections.gallery!;
  assert.equal((await put("indoHimalayanExpo/section/gallery", { ...gallery, photos: ["/event/one.webp"] })).status, 200);
  assert.equal((await put("indoHimalayanExpo/section/gallery", { ...gallery, photos: ["https://bad.example/one.webp"] })).status, 400);
});

test("no list starts out longer than its own limit, which would close adding in the admin", () => {
  const over = Object.entries(defaults).flatMap(([key, page]) => page.definition.sections.flatMap((def) =>
    [...(def.items ? [{ ...def.items, key: "items" }] : []), ...(def.extraLists ?? [])].flatMap((list) => {
      const values = page.sections[def.key]?.[list.key!];
      return Array.isArray(values) && values.length > list.max ? [`${key}.${def.key}.${list.key}: ${values.length} of ${list.max}`] : [];
    })));
  assert.deepEqual(over, []);
  const menu = defaults.siteLayout!.definition.sections.find(({ key }) => key === "navigation")!;
  assert.ok((defaults.siteLayout!.sections.navigation!.items as unknown[]).length < menu.items!.max, "the header menu has room for more links");
});

const awards = "Global Healthcare Excellence Awards";

test("home impact banners migrate on read and retain uploaded images and descriptions after saving", async () => {
  const path = "home/section/impactAccountability";
  const cards = defaults.home!.sections.impactAccountability!.items as Fields[];
  await storeOldPage("home", (sections) => {
    for (const item of sections.impactAccountability!.items as Fields[]) {
      delete item.image;
      delete item.imageAlt;
    }
  });
  const before = await pages().findOne({ key: "home" });
  const section = (await read("home")).sections.impactAccountability!;
  assert.deepEqual(section.items, cards);
  assert.deepEqual(await pages().findOne({ key: "home" }), before);
  const items = cards.map((card, i) => ({
    ...card,
    image: `https://res.cloudinary.com/demo/image/upload/v1/namo-gange/content/banner-${i}.webp`,
    imageAlt: `Card ${i + 1} photo`,
    imageCredit: i === 1 ? "Recreated Artwork" : "",
  }));
  assert.equal((await put(path, { ...section, items })).status, 200);
  for (const invalid of [{ image: "//invalid.test/file" }, { image: null }, { imageAlt: "x".repeat(201) }, { imageCredit: "Other" }]) {
    assert.equal((await put(path, { ...section, items: [{ ...items[0], ...invalid }] })).status, 400);
  }
  assert.deepEqual((await read("home")).sections.impactAccountability!.items, items);
  const cleared = [{ ...items[0], image: "", imageAlt: "" }, ...items.slice(1)];
  assert.equal((await put(path, { ...section, items: cleared })).status, 200);
  assert.deepEqual((await read("home")).sections.impactAccountability!.items, cleared);
});

test("home activities upgrade the previous expo and keep uploaded banners on the public page", async () => {
  const path = "home/section/activitiesEvents";
  await storeOldPage("home", (sections) => {
    const section = sections.activitiesEvents!;
    section.highlightTitleLine2 = "2026";
    section.highlightSecondaryCtaHref = "/event/bharat-organic-expo-2026";
    section.description = "Custom description";
    delete section.highlightImage;
    for (const item of section.items as Fields[]) delete item.image;
  });
  const section = (await read("home")).sections.activitiesEvents!;
  assert.equal(section.highlightTitleLine2, "2027");
  assert.equal(section.highlightSecondaryCtaHref, "/event/bharat-organic-expo-2027?register=1");
  assert.equal(section.description, "Custom description");
  assert.equal(section.highlightImage, "/home/activities-organic-expo.webp");
  const base = "https://res.cloudinary.com/demo/image/upload/v1/namo-gange/content/";
  const items = (section.items as Fields[]).map((item, index) => ({
    ...item, image: base + index + ".webp", imageAlt: "Recent activity " + index,
  }));
  const changed = { ...section, items, highlightImage: base + "event.webp", highlightImageAlt: "Exhibition hall" };
  assert.equal((await put(path, changed)).status, 200);
  assert.equal((await put(path, { ...changed, highlightImage: "https://invalid.test/banner" })).status, 400);
  assert.deepEqual((await read("home")).sections.activitiesEvents, changed);
});

test("new featured missions join the saved home cards and can be removed by an editor", async () => {
  const key = "home";
  const section = "featuredMissions";
  const current = defaults[key]!.sections[section]!;
  const cards = current.items as Fields[];
  const addedLinks = ["/activities/missions/ayush-mitra", "/activities/missions/ngt-farms"];
  const additions = cards.filter(({ href }) => addedLinks.includes(String(href)));
  assert.deepEqual(additions.map(({ href }) => href), addedLinks);
  const previous = cards.filter(({ href }) => !addedLinks.includes(String(href)));
  const edited = [{ ...previous[0], description: "Local description set by the editor." }, ...previous.slice(1)];

  await storeOldPage(key, (sections) => { sections[section]!.items = edited; });
  const stored = await pages().findOne({ key });
  const published = (await read(key)).sections[section]!;
  assert.deepEqual(published.items, [...edited, ...additions]);
  assert.deepEqual(await pages().findOne({ key }), stored, "reading the home page leaves storage alone");

  const remaining = [...edited, additions[0]];
  assert.equal((await put(`${key}/section/${section}`, { ...published, items: remaining })).status, 200);
  assert.deepEqual((await read(key)).sections[section]!.items, remaining);
});

test("new featured missions leave a staff-created card for the same mission in place", async () => {
  const key = "home";
  const section = "featuredMissions";
  const current = defaults[key]!.sections[section]!;
  const cards = current.items as Fields[];
  const ayush = cards.find(({ title }) => title === "Ayush Mitra")!;
  const farms = cards.find(({ title }) => title === "NGT Farms")!;
  const previous = cards.filter((card) => card !== ayush && card !== farms);
  const localAyush = { ...ayush, title: "Local AYUSH activities", href: `${ayush.href}/` };
  const edited = [localAyush, ...previous];
  await storeOldPage(key, (sections) => { sections[section]!.items = edited; });
  await pages().updateOne({ key }, { $set: { [`defaults.${section}`]: { ...current, items: previous } } });
  assert.deepEqual((await read(key)).sections[section]!.items, [...edited, farms]);
});

test("a link new in the defaults joins an edited header once, and the editor's own changes stay", async () => {
  const navigation = defaults.siteLayout!.sections.navigation!;
  const links = navigation.items as Fields[];
  const previous = links.filter(({ dropdownMenu, label }) => label !== awards && (dropdownMenu !== "MISSIONS" || label === "Aviral Ganga"));
  const own = { label: "Donate", href: "/donate", dropdownMenu: "GET INVOLVED" };
  const store = async (items: Fields[]) => {
    await storeOldPage("siteLayout", (sections) => { sections.navigation!.items = items; });
    await pages().updateOne({ key: "siteLayout" }, { $set: { "defaults.navigation": { ...navigation, items: previous } } });
    return (await read("siteLayout")).sections.navigation!.items as Fields[];
  };
  // The film festival was removed and Donate added before the missions and the awards joined the defaults
  const kept = links.filter(({ label }) => label !== "Arogya Film Festival");
  assert.deepEqual(await store([...previous.filter(({ label }) => label !== "Arogya Film Festival"), own]), [...kept, own]);

  const items = [...kept.filter(({ label }) => label !== awards), own];
  assert.equal((await put("siteLayout/section/navigation", { ...navigation, items })).status, 200);
  assert.deepEqual((await read("siteLayout")).sections.navigation!.items, items);

  // A renamed or removed menu is not brought back
  const renamed = await store(previous.map((link) => link.dropdownMenu === "EVENTS" ? { ...link, dropdownMenu: "PROGRAMMES" } : link));
  assert.equal(renamed.some(({ label, dropdownMenu }) => label === awards || dropdownMenu === "EVENTS"), false);
});

test("the header menu lists every mission, and a mission removed in the admin stays removed", async () => {
  const links = defaults.siteLayout!.sections.navigation!.items as Fields[];
  const missions = links.filter(({ dropdownMenu }) => dropdownMenu === "MISSIONS");
  assert.equal(missions.length, 16);
  assert.equal(new Set(missions.map(({ href }) => href)).size, 16);

  // The list shipped before held Aviral Ganga only; a stored copy nobody edited gets the full menu
  const old = links.filter(({ dropdownMenu, label }) => label !== awards && (dropdownMenu !== "MISSIONS" || label === "Aviral Ganga"));
  await storeOldPage("siteLayout", (sections) => { sections.navigation!.items = old; });
  assert.deepEqual((await read("siteLayout")).sections.navigation!.items, links);

  const items = links.filter(({ label }) => label !== "NGT Farms");
  assert.equal((await put("siteLayout/section/navigation", { ...defaults.siteLayout!.sections.navigation, items })).status, 200);
  assert.deepEqual((await read("siteLayout")).sections.navigation!.items, items);
});

test("every section of every page can be saved unchanged from the admin without losing a list value", () => {
  const text = (value: unknown) => typeof value === "string" ? value.trim() : String(value ?? "");
  // Record ids the admin sends back without showing them
  const hiddenIds = new Set(["contactUs", "volunteer"]);
  const problems: string[] = [];
  for (const [key, page] of Object.entries(defaults)) {
    for (const def of page.definition.sections) {
      const content = page.sections[def.key] ?? {};
      const body: Fields = { isActive: content.isActive !== false };
      for (const { key: field } of def.fields) if (content[field] === null || typeof content[field] !== "object") body[field] = text(content[field]);
      for (const list of [...(def.items ? [{ ...def.items, key: "items" }] : []), ...(def.extraLists ?? [])]) {
        const listKey = list.key!;
        const values = Array.isArray(content[listKey]) ? content[listKey] as Fields[] : [];
        body[listKey] = list.plain ? values : values.map((item) => Object.fromEntries(list.fields.map(({ key: field }) =>
          [field, Array.isArray(item[field]) || typeof item[field] === "boolean" ? item[field] : field === "panelItems" ? item[field] ?? [] : text(item[field])])));
        if (list.plain) continue;
        const shown = new Set(list.fields.map(({ key: field }) => field));
        for (const field of new Set(values.flatMap((item) => Object.keys(item)))) {
          if (!shown.has(field) && !(field === "id" && hiddenIds.has(key))) problems.push(`${key}.${def.key}.${listKey}.${field} would be lost`);
        }
      }
      const result = sectionSchema(def, PUBLISH_PROTECTED_SITE_PAGE_KEYS.has(key)).safeParse(body);
      if (!result.success) problems.push(`${key}.${def.key} is refused: ${result.error.issues[0]?.path.join(".")} ${result.error.issues[0]?.message}`);
    }
  }
  assert.deepEqual(problems, []);
});
