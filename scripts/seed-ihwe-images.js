import "dotenv/config";
import { pathToFileURL } from "node:url";
import mongoose from "mongoose";
import imageDefaults from "../src/models/site_pages/ihweImageDefaults.json" with { type: "json" };
import { HEALTH_WELLNESS_EXPO_PAGE_DEFAULT as pageDefault, HEALTH_WELLNESS_EXPO_PAGE_KEY as key } from "../src/models/site_pages/sitePageDefaultsHealthWellnessExpo.js";
import SitePage from "../src/models/site_pages/sitePageModel.js";

const { path } = pageDefault;
const filter = { key, path };
const assetPrefix = `${path}/`;
const oldDefaultImage = /^https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/(?:[^/]+\/)*site_pages\/defaults\/event\/international-health-wellness-expo\//;
const assetPaths = [
  ...new Set(Object.values(imageDefaults).flatMap(({ items = [], ...fields }) => [fields, ...items].flatMap(images => Object.values(images).filter(value => value.startsWith(assetPrefix))))),
];

class SeedError extends Error {}

function addImageFields(changes, current, images, prefix) {
  for (const [field, target] of Object.entries(images)) {
    if (!target.startsWith(assetPrefix)) continue;
    const source = current[field];
    if (source != null && (typeof source !== "string" || (source.trim() && !source.startsWith(assetPrefix) && !oldDefaultImage.test(source)))) continue;
    if (source !== target) changes[`${prefix}.${field}`] = target;
    const alt = `${field}Alt`;
    if (current[alt] !== images[alt]) changes[`${prefix}.${alt}`] = images[alt];
  }
}

function planIhweImageChanges(sections = {}) {
  if (sections === null) return { changes: { sections: pageDefault.sections }, skippedCards: 0 };
  if (typeof sections !== "object" || Array.isArray(sections)) throw new SeedError("Invalid IHWE sections in the CMS record.");
  const changes = {};
  let skippedCards = 0;
  for (const [key, { items = [], ...images }] of Object.entries(imageDefaults)) {
    const current = sections[key];
    const prefix = `sections.${key}`;
    const defaults = pageDefault.sections[key].items;
    if (current == null) {
      changes[prefix] = items.length ? { ...images, items: defaults } : images;
      continue;
    }
    if (typeof current !== "object" || Array.isArray(current)) throw new SeedError(`Invalid IHWE section "${key}".`);
    addImageFields(changes, current, images, prefix);
    if (!items.length) continue;
    if (current.items == null) {
      changes[`${prefix}.items`] = defaults;
      continue;
    }
    for (const [index, image] of items.entries()) {
      const title = defaults[index].title;
      const matches = Array.isArray(current.items) ? current.items.flatMap((card, position) => (card?.title === title ? [position] : [])) : [];
      if (matches.length !== 1) {
        skippedCards++;
        continue;
      }
      const [position] = matches;
      addImageFields(changes, current.items[position], image, `${prefix}.items.${position}`);
    }
  }
  return { changes, skippedCards };
}

function httpsAddress(name) {
  const url = URL.parse(process.env[name]?.trim() ?? "");
  if (!url || url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
    throw new SeedError(`Set ${name} to its production HTTPS URL.`);
  }
  return url.href.replace(/\/+$/, "");
}

async function fetchLive(url, method = "GET") {
  const response = await fetch(url, { method, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15_000) }).catch(() => {
    throw new SeedError(`Could not reach ${url}.`);
  });
  if (!response.ok) throw new SeedError(`HTTP ${response.status} from ${url}.`);
  return response;
}

async function livePage(expectedId) {
  const url = `${httpsAddress("PUBLIC_API_URL")}/site-pages/${key}`;
  const { data } = await (await fetchLive(url)).json();
  if (
    data?.key !== key ||
    data.path !== path ||
    data.publish?.status === "Draft" ||
    data.publish?.visibility === "Private" ||
    (expectedId ? data._id !== String(expectedId) : data.updatedAt != null || data.createdAt != null)
  ) {
    throw new SeedError("The configured MongoDB target does not match the public IHWE CMS page.");
  }
  const sectors = data.definition?.sections?.find(section => section.key === "sectors");
  if (!sectors?.items?.fields?.some(field => field.key === "imageAlt")) {
    throw new SeedError("Deploy the backend with the IHWE image fields before running the production seed.");
  }
  return data;
}

async function verifyLiveAssets() {
  const origin = httpsAddress("WEBSITE_URL");
  for (let offset = 0; offset < assetPaths.length; offset += 4) {
    await Promise.all(
      assetPaths.slice(offset, offset + 4).map(async assetPath => {
        const response = await fetchLive(origin + assetPath, "HEAD");
        if (!/^image\/webp(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "")) {
          throw new SeedError(`Deploy the frontend WebP at ${assetPath} before applying the seed.`);
        }
      }),
    );
  }
}

const info = message => process.stdout.write(`${message}\n`);

async function main(args) {
  if (new Set(args).size !== args.length || args.some(arg => arg !== "--production" && arg !== "--apply")) {
    throw new SeedError("Usage: node scripts/seed-ihwe-images.js [--production] [--apply]");
  }
  const mongoUrl = process.env.MONGO_URL || process.env.MONGO_URI;
  if (!mongoUrl) throw new SeedError("Set MONGO_URL or MONGO_URI on the backend server.");
  const production = args.includes("--production");
  await mongoose.connect(mongoUrl, { serverSelectionTimeoutMS: 10_000 });
  const page = await SitePage.findOne({ key }).select("path sections updatedAt").lean();
  if (page && page.path !== path) throw new SeedError("Unexpected path on the stored IHWE CMS page.");
  if (production) {
    await livePage(page?._id);
    await verifyLiveAssets();
    info(`Verified the production CMS target and ${assetPaths.length} deployed WebPs.`);
  }

  const { changes, skippedCards } = planIhweImageChanges(page?.sections);
  const fields = Object.keys(changes).length;
  if (skippedCards) info(`Skipped ${skippedCards} card slots without a unique matching title.`);
  if (page && !fields) {
    info("The stored IHWE images are already current.");
    return;
  }
  if (!args.includes("--apply")) {
    info(page ? `Dry run: ${fields} IHWE image or alt-text paths would change.` : "Dry run: the IHWE CMS record would be created with the current defaults.");
    return;
  }

  let id = page?._id;
  if (page) {
    const result = await SitePage.updateOne({ ...filter, _id: id, updatedAt: page.updatedAt ?? { $exists: false } }, { $set: changes });
    if (result.matchedCount !== 1) throw new SeedError("The IHWE page changed during the seed. Review it and retry.");
  } else {
    const inserted = await SitePage.create({ ...pageDefault, key, defaults: pageDefault.sections });
    id = inserted._id;
  }
  const saved = await SitePage.findOne({ ...filter, _id: id })
    .select("sections")
    .lean();
  if (!saved || Object.keys(planIhweImageChanges(saved.sections).changes).length) {
    throw new SeedError("The saved IHWE CMS images could not be verified.");
  }
  info(page ? `Saved and verified ${fields} IHWE image or alt-text paths.` : "Created and verified the IHWE CMS record.");
  if (production) {
    const live = await livePage(id);
    if (Object.keys(planIhweImageChanges(live.sections).changes).length) {
      throw new SeedError("The saved images are not visible in the production CMS API yet.");
    }
    info("Verified the updated IHWE data through the production CMS API.");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    const message = error instanceof SeedError ? error.message : "IHWE image seed failed. Check the backend database connection and configuration.";
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}
