import "dotenv/config";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import mongoose from "mongoose";
import { parse } from "parse5";
import SitePage from "../src/models/site_pages/sitePageModel.js";
import {
  YOGSHALA_CLINIC_PAGE_DEFAULT,
  YOGSHALA_CLINIC_PAGE_KEY,
} from "../src/models/site_pages/sitePageDefaultsYogshalaClinic.js";
import imageDigests from "./yogshala-clinic-image-digests.json" with { type: "json" };

const siteOrigin = "https://web.namogange.org";
const cmsUrl = "https://api3.namogange.org/api/v1/site-pages/" + YOGSHALA_CLINIC_PAGE_KEY;
const imageDirectory = "/missions/the-yogshala-clinic/optimized/";
const mobileBanner = imageDirectory + "01-hero-mobile.webp";
const { sections, path } = YOGSHALA_CLINIC_PAGE_DEFAULT;
const template = { ...sections, hero: { ...sections.hero, mobileImage: mobileBanner } };
const filter = { key: YOGSHALA_CLINIC_PAGE_KEY, path };
const imageFields = ["image", "logo", "mobileImage"];
const legacyImage = /^https:\/\/res\.cloudinary\.com\/dq8fqakjf\/image\/upload\/(?:v\d+\/)?ngt\/missions\/the-yogshala-clinic\/([\w-]+)\.webp$/;

class SeedError extends Error {}

function imageEntries(row) {
  return imageFields.flatMap((field) => {
    const value = row[field];
    return typeof value === "string" && value.startsWith(imageDirectory) ? [[field, value]] : [];
  });
}

const imagePaths = [...new Set(Object.values(template).flatMap((section) =>
  [...imageEntries(section), ...(section.items ?? []).flatMap(imageEntries)].map(([, src]) => src)))];

function sameCard(current, expected) {
  const slug = expected.image.slice(imageDirectory.length).replace(/^\d+-/, "").replace(/\.webp$/, "");
  return current?.title === expected.title || current?.image === expected.image ||
    (typeof current?.image === "string" && legacyImage.exec(current.image)?.[1] === slug);
}

function addFields(changes, current, expected, prefix) {
  for (const [key, src] of imageEntries(expected)) {
    if (current[key] !== src) changes[`${prefix}.${key}`] = src;
    const altKey = `${key}Alt`;
    if (typeof expected[altKey] === "string" && current[altKey] !== expected[altKey]) {
      changes[`${prefix}.${altKey}`] = expected[altKey];
    }
  }
}

export function planClinicImageChanges(currentSections) {
  const changes = {};
  for (const [sectionKey, expected] of Object.entries(template)) {
    const imageCards = (expected.items ?? []).filter((card) => imageEntries(card).length);
    if (!imageEntries(expected).length && !imageCards.length) continue;
    const current = currentSections?.[sectionKey];
    if (!current || typeof current !== "object") throw new SeedError(`Missing CMS section "${sectionKey}".`);
    const prefix = `sections.${sectionKey}`;
    addFields(changes, current, expected, prefix);
    if (!imageCards.length) continue;
    if (!Array.isArray(current.items)) throw new SeedError(`Missing CMS cards in "${sectionKey}".`);
    const used = new Set();
    for (const card of imageCards) {
      const matches = current.items.flatMap((item, index) => sameCard(item, card) ? [index] : []);
      const [index] = matches;
      if (matches.length !== 1 || used.has(index)) {
        throw new SeedError(`Could not uniquely match "${card.title}" in "${sectionKey}".`);
      }
      used.add(index);
      addFields(changes, current.items[index], card, `${prefix}.items.${index}`);
    }
  }
  return changes;
}

function validateManifest() {
  if (imagePaths.length !== 35 || Object.keys(imageDigests).length !== imagePaths.length ||
      imagePaths.some((src) => !/^[a-f0-9]{64}$/.test(imageDigests[src] ?? ""))) {
    throw new SeedError("The Clinic seed requires checksums for all 35 WebP files.");
  }
}

async function fetchLive(url) {
  const response = await fetch(url, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15_000) })
    .catch(() => { throw new SeedError(`Could not reach ${url}.`); });
  if (!response.ok) throw new SeedError(`HTTP ${response.status} from ${url}.`);
  return response;
}

function isPublic(page) {
  return page?.publish?.status !== "Draft" && page?.publish?.visibility !== "Private";
}

async function liveRecord(page) {
  const { data } = await (await fetchLive(cmsUrl)).json();
  if (data?._id !== String(page._id) || data?.key !== filter.key || data?.path !== filter.path || !isPublic(data)) {
    throw new SeedError("The configured MongoDB record does not match the public production Clinic page.");
  }
  if (!data.definition?.sections?.find((section) => section.key === "hero")?.fields?.some((field) => field.key === "mobileImage")) {
    throw new SeedError("Deploy the Clinic backend with the Mobile Image field before applying the seed.");
  }
  return data;
}

async function verifyLiveAssets() {
  for (let offset = 0; offset < imagePaths.length; offset += 4) {
    await Promise.all(imagePaths.slice(offset, offset + 4).map(async (src) => {
      const response = await fetchLive(siteOrigin + src);
      const bytes = Buffer.from(await response.arrayBuffer());
      if (!/^image\/webp(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "") ||
          bytes.length >= 100_000 || createHash("sha256").update(bytes).digest("hex") !== imageDigests[src]) {
        throw new SeedError(`The deployed WebP differs from the seed at ${src}.`);
      }
    }));
  }
}

function heroNodes(node, inHero = false) {
  const attrs = Object.fromEntries((node.attrs ?? []).map(({ name, value }) => [name, value]));
  const hero = inHero || (node.tagName === "section" && attrs.id === "hero");
  const own = hero && (node.tagName === "img" || node.tagName === "source") ? [attrs] : [];
  return [...own, ...(node.childNodes ?? []).flatMap((child) => heroNodes(child, hero))];
}

async function verifyLivePage(page) {
  const { sections: liveSections } = await liveRecord(page);
  if (Object.keys(planClinicImageChanges(liveSections)).length) {
    throw new SeedError("The public CMS has not returned the updated Clinic images yet.");
  }
  if (liveSections.hero.isActive !== false) {
    const nodes = heroNodes(parse(await (await fetchLive(siteOrigin + path)).text()));
    if (!nodes.some((attrs) => attrs.src === sections.hero.image) ||
        !nodes.some((attrs) => attrs.srcset === mobileBanner && attrs.media)) {
      throw new SeedError("The live Clinic page has not rendered both banner variants yet.");
    }
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (new Set(args).size !== args.length || args.some((arg) => arg !== "--production" && arg !== "--apply")) {
    throw new SeedError("Usage: node scripts/seed-yogshala-clinic-images.js [--production] [--apply]");
  }
  validateManifest();
  const production = args.includes("--production");
  const mongoUrl = process.env.MONGO_URL || process.env.MONGO_URI;
  if (!mongoUrl) throw new SeedError("Missing MONGO_URL or MONGO_URI.");

  await mongoose.connect(mongoUrl, { serverSelectionTimeoutMS: 10_000 });
  const page = await SitePage.findOne(filter).select("sections publish updatedAt").lean();
  if (!page) throw new SeedError("The Clinic page was not found in the configured database.");
  if (production) {
    await liveRecord(page);
    await verifyLiveAssets();
    console.log("Production CMS target and all 35 deployed WebPs verified.");
  }

  const changes = planClinicImageChanges(page.sections);
  const fields = Object.keys(changes).length;
  if (fields === 0) {
    if (production) await verifyLivePage(page);
    console.log("Clinic images and banner variants are already current.");
  } else if (!args.includes("--apply")) {
    console.log(`Dry run: ${fields} Clinic image or alt fields would change.`);
  } else {
    const record = { ...filter, _id: page._id };
    const updated = await SitePage.updateOne(
      { ...record, updatedAt: page.updatedAt ?? { $exists: false } },
      { $set: changes },
    );
    if (updated.matchedCount !== 1) throw new SeedError("The Clinic page changed. Review the latest page and retry.");
    const saved = await SitePage.findOne(record).select("sections").lean();
    if (!saved || Object.keys(planClinicImageChanges(saved.sections)).length) {
      throw new SeedError("The updated Clinic page could not be verified.");
    }
    console.log(`Saved and verified ${fields} Clinic image or alt fields.`);
    if (production) {
      await verifyLivePage(page);
      console.log("Production CMS and the laptop and mobile banners verified.");
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main();
  } catch (error) {
    console.error(error instanceof SeedError ? error.message : `Clinic image seed failed (${error.name}).`);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}
