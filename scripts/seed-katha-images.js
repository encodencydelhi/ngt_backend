import "dotenv/config";
import { createHash } from "node:crypto";
import mongoose from "mongoose";
import { parse } from "parse5";
import SitePage from "../src/models/site_pages/sitePageModel.js";
import {
  SHRIMAD_BHAGWAT_KATHA_PAGE_DEFAULT,
  SHRIMAD_BHAGWAT_KATHA_PAGE_KEY,
} from "../src/models/site_pages/sitePageDefaultsShrimadBhagwatKatha.js";
import imageDigests from "./katha-image-digests.json" with { type: "json" };

const productionSite = "https://web.namogange.org";
const productionCms = "https://api3.namogange.org/api/v1/site-pages/" + SHRIMAD_BHAGWAT_KATHA_PAGE_KEY;

const replacements = {
  hero: ["image", "imageAlt"],
  upcoming: ["spotlightImage", "spotlightAlt"],
  about: ["image", "imageAlt"],
  teachings: ["image", "imageAlt"],
  purpose: ["image", "imageAlt"],
  mission: ["image", "imageAlt"],
  highlights: ["image", "imageAlt"],
  programme: ["image", "imageAlt"],
  impact: ["image", "imageAlt"],
  healthSewa: ["image", "imageAlt", "imageText", "imageSource"],
  join: ["image", "imageAlt"],
  host: ["image", "imageAlt"],
  sewa: ["image", "imageAlt"],
  faq: ["image", "imageAlt"],
};

class SeedError extends Error {}

const defaults = SHRIMAD_BHAGWAT_KATHA_PAGE_DEFAULT.sections;
const imagePaths = [
  ...Object.entries(replacements).map(([section, [imageField]]) => defaults[section][imageField]),
  ...defaults.glimpses.items.map((item) => item.image),
].sort();

function imageChanges(sections) {
  const changes = {};
  for (const [key, fields] of Object.entries(replacements)) {
    for (const field of fields) {
      const value = defaults[key][field];
      if (sections[key]?.[field] !== value) changes[`sections.${key}.${field}`] = value;
    }
  }

  const photos = sections.glimpses?.items;
  if (!Array.isArray(photos)) throw new SeedError("The existing Katha record has no gallery.");
  const matched = new Set();
  for (const photo of defaults.glimpses.items) {
    const matches = photos
      .map((item, index) => ({ item, index }))
      .filter(({ item }) => item?.label === photo.label || item?.title === photo.title);
    const match = matches[0];
    if (matches.length !== 1 || matched.has(match.index)) {
      throw new SeedError(`Could not uniquely match the gallery card "${photo.label}".`);
    }
    matched.add(match.index);
    for (const field of ["image", "imageAlt"]) {
      if (match.item[field] !== photo[field]) {
        changes[`sections.glimpses.items.${match.index}.${field}`] = photo[field];
      }
    }
  }
  return changes;
}

async function fetchLive(url) {
  const response = await fetch(url, {
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  }).catch(() => {
    throw new SeedError(`Could not reach ${url}.`);
  });
  if (!response.ok) throw new SeedError(`HTTP ${response.status} from ${url}.`);
  return response;
}

async function liveRecord(page) {
  const { data } = await (await fetchLive(productionCms)).json();
  if (data?._id !== String(page._id) || data?.path !== page.path) {
    throw new SeedError("The configured MongoDB record does not match the public production CMS.");
  }
  if (data.publish?.status === "Draft" || data.publish?.visibility === "Private") {
    throw new SeedError("The production Katha page is not public.");
  }
  return data;
}

async function verifyLiveAssets() {
  if (imagePaths.length !== 18 || new Set(imagePaths).size !== 18 ||
      Object.keys(imageDigests).length !== 18 || imagePaths.some((path) => !Object.hasOwn(imageDigests, path))) {
    throw new SeedError("The seed must contain 18 unique images with matching checksums.");
  }
  for (let offset = 0; offset < imagePaths.length; offset += 4) {
    await Promise.all(imagePaths.slice(offset, offset + 4).map(async (path) => {
      const response = await fetchLive(productionSite + path);
      const bytes = Buffer.from(await response.arrayBuffer());
      if (!/^image\/webp(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "") ||
          bytes.length > 100_000 ||
          createHash("sha256").update(bytes).digest("hex") !== imageDigests[path]) {
        throw new SeedError(`The deployed WebP does not match the seed: ${path}.`);
      }
    }));
  }
}

function renderedImagePaths(html) {
  const images = [];
  function visit(node, inMain = false, inHero = false) {
    const attributes = Object.fromEntries((node.attrs ?? []).map(({ name, value }) => [name, value]));
    const main = inMain || node.tagName === "main";
    const hero = inHero || (node.tagName === "section" && attributes.id === "hero");
    if (main && node.tagName === "img" && attributes.src) {
      const src = new URL(attributes.src, productionSite);
      if (src.origin === productionSite) images.push({ path: src.pathname, hero });
    }
    for (const child of node.childNodes ?? []) visit(child, main, hero);
  }
  visit(parse(html));
  return images;
}

async function verifyLivePage(page) {
  const { sections } = await liveRecord(page);
  if (Object.keys(imageChanges(sections ?? {})).length !== 0) {
    throw new SeedError("The production CMS does not yet return all 18 updates.");
  }
  const html = await (await fetchLive(productionSite + page.path)).text();
  const images = renderedImagePaths(html);
  if (images.find((image) => image.hero)?.path !== SHRIMAD_BHAGWAT_KATHA_PAGE_DEFAULT.sections.hero.image ||
      imagePaths.some((path) => !images.some((image) => image.path === path))) {
    throw new SeedError("The production page does not yet render all 18 images with image 01 as the desktop banner.");
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (new Set(args).size !== args.length || args.some((arg) => arg !== "--apply" && arg !== "--production")) {
    throw new SeedError("Usage: node scripts/seed-katha-images.js [--production] [--apply]");
  }
  const production = args.includes("--production");
  const apply = args.includes("--apply");
  const mongoUrl = process.env.MONGO_URL || process.env.MONGO_URI;
  if (!mongoUrl) throw new SeedError("Missing MONGO_URL or MONGO_URI.");

  await mongoose.connect(mongoUrl, { serverSelectionTimeoutMS: 10_000 });
  const filter = {
    key: SHRIMAD_BHAGWAT_KATHA_PAGE_KEY,
    path: SHRIMAD_BHAGWAT_KATHA_PAGE_DEFAULT.path,
  };
  const page = await SitePage.findOne(filter).select("path sections updatedAt").lean();
  if (!page) throw new SeedError("The Katha page record was not found in the configured database.");

  if (production) {
    await liveRecord(page);
    await verifyLiveAssets();
    console.log("Production CMS target and all 18 deployed WebP files verified.");
  }

  const changes = imageChanges(page.sections ?? {});
  const fields = Object.keys(changes).length;
  if (fields === 0) {
    if (production) await verifyLivePage(page);
    console.log("All 18 Katha images and their descriptions are already current.");
    return;
  }
  if (!apply) {
    console.log(`Dry run: ${fields} fields would change for the 18 Katha image placements.`);
    return;
  }

  const result = await SitePage.updateOne(
    { ...filter, _id: page._id, updatedAt: page.updatedAt },
    { $set: changes },
  );
  if (result.matchedCount !== 1) throw new SeedError("The page changed during the seed. Review and retry.");

  const saved = await SitePage.findOne({ ...filter, _id: page._id }).select("sections").lean();
  if (!saved || Object.keys(imageChanges(saved.sections ?? {})).length !== 0) {
    throw new SeedError("The saved page does not match the Katha image seed.");
  }
  console.log(`Seeded all 18 Katha image placements and verified ${fields} updated fields.`);
  if (production) {
    await verifyLivePage(page);
    console.log("The live page renders all 18 images with image 01 as the desktop banner.");
  }
}

try {
  await main();
} catch (error) {
  console.error(error instanceof SeedError ? error.message : `Katha image seed failed (${error.name}).`);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
