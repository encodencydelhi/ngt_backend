/**
 * Copy AcharyaJiOnline page images from the local Cloudinary account (plus the
 * two hero files that are still local paths) to the destination Cloudinary
 * account and update only the acharyajiOnline CMS page.
 *
 * Usage:
 *   npm run seed:acharyaji-online -- --plan
 *   npm run seed:acharyaji-online
 *   npm run seed:acharyaji-online -- --apply
 *
 * The destination is always taken from the environment used to run this
 * command. On live, run it with the live backend's MONGO_URL and CLOUDINARY_*
 * values. The command is idempotent and creates a Mongo backup before writes.
 */
import "dotenv/config";
import { v2 as cloudinary } from "cloudinary";
import { SITE_PAGE_DEFAULTS } from "../src/models/site_pages/sitePageDefaults.js";
import { collectImages, isMissingAsset, runAsCommand, runPhotoSeeds } from "./cmsImageMigration.js";
import assetMap from "./ayushBkrCloudinaryMap.json" with { type: "json" };

const PAGE_KEY = "acharyajiOnline";
const PAGE_PREFIX = "/missions/acharyaji-online/";
const SOURCE_CLOUDINARY_PREFIX = "https://res.cloudinary.com/dq8fqakjf/image/upload/";

const clone = (value) => structuredClone(value);

const byPublicId = new Map(
  Object.entries(assetMap)
    .filter(([key]) => key.startsWith(PAGE_PREFIX))
    .map(([key, entry]) => [entry.publicId, { rel: key, entry }]),
);

function cleanPath(value) {
  if (typeof value !== "string") return "";
  return value.split("?")[0].split("#")[0];
}

export function assetFor(value) {
  const clean = cleanPath(value);
  if (clean.startsWith(PAGE_PREFIX)) {
    const entry = assetMap[clean];
    if (!entry) return null;
    return { rel: value, clean, sourceUrl: entry.url, digest: entry.digest, publicId: entry.publicId };
  }
  if (clean.startsWith(SOURCE_CLOUDINARY_PREFIX)) {
    const rest = clean.slice(SOURCE_CLOUDINARY_PREFIX.length).replace(/^v\d+\//, "").replace(/\.\w+$/, "");
    const found = byPublicId.get(rest);
    if (!found) return null;
    return { rel: value, clean: found.rel, sourceUrl: found.entry.url, digest: found.entry.digest, publicId: found.entry.publicId };
  }
  return null;
}

export const imageValues = (value) => collectImages(value, assetFor);

export function seedTargets() {
  const page = SITE_PAGE_DEFAULTS[PAGE_KEY];
  if (!page) throw new Error(`Missing backend defaults for ${PAGE_KEY}.`);
  return [{
    collection: "ngt_site_pages",
    filter: { key: PAGE_KEY },
    label: PAGE_KEY,
    template: { sections: page.sections, seo: page.seo },
    create: {
      key: PAGE_KEY,
      ...clone(page),
      defaults: clone(page.sections),
      publish: { status: "Published", visibility: "Public" },
    },
  }];
}

export const migration = {
  assetFor,
  migration: "acharyaji-online-cloudinary",
  action: "ACHARYAJI_ONLINE_IMAGES_MIGRATED",
  actorName: "AcharyaJiOnline Cloudinary migration",
};

function destinationUrl(config, publicId, extension) {
  return `https://res.cloudinary.com/${config.CLOUDINARY_NAME}/image/upload/${publicId}.${extension}`;
}

function sourceContextMatches(result, digest) {
  const custom = result?.context?.custom || {};
  return custom.acharyaji_online_source === digest || custom.ayush_bkr_source === digest;
}

function hasMigrationSourceContext(result) {
  const custom = result?.context?.custom || {};
  return Object.hasOwn(custom, "acharyaji_online_source") || Object.hasOwn(custom, "ayush_bkr_source");
}

export async function uploadAssets(values, config, apply, provider = cloudinary) {
  provider.config({
    cloud_name: config.CLOUDINARY_NAME,
    api_key: config.CLOUDINARY_API_KEY,
    api_secret: config.CLOUDINARY_API_SECRET,
    secure: true,
  });
  const urls = new Map();
  for (const source of values) {
    const asset = assetFor(source);
    if (!asset) throw new Error(`Unrecognised AcharyaJiOnline image: ${source}`);
    const extension = asset.clean.split(".").pop() || "webp";
    let result;
    try {
      result = await provider.api.resource(asset.publicId, { resource_type: "image", context: true, timeout: 60000 });
    } catch (error) {
      if (!isMissingAsset(error)) throw new Error("Destination Cloudinary lookup failed. Check account credentials and network.");
    }
    if (!result && !apply) {
      urls.set(source, destinationUrl(config, asset.publicId, extension));
      continue;
    }
    if (!result) {
      try {
        result = await provider.uploader.upload(asset.sourceUrl, {
          public_id: asset.publicId,
          resource_type: "image",
          overwrite: false,
          unique_filename: false,
          context: { acharyaji_online_source: asset.digest },
          timeout: 120000,
        });
      } catch {
        throw new Error(`Image upload failed for ${asset.clean}; database has not been changed.`);
      }
    }
    if (
      (hasMigrationSourceContext(result) && !sourceContextMatches(result, asset.digest)) ||
      result.public_id !== asset.publicId ||
      result.resource_type !== "image" ||
      !result.secure_url?.startsWith(`https://res.cloudinary.com/${config.CLOUDINARY_NAME}/image/upload/`)
    ) {
      throw new Error(`Destination asset verification failed for ${asset.clean}; database has not been changed.`);
    }
    urls.set(source, result.secure_url);
  }
  return urls;
}

export const photoSeed = {
  name: "AcharyaJiOnline photos",
  seedTargets,
  imageValues,
  copyImages: uploadAssets,
  migration,
};

runAsCommand(import.meta.url, (args) => runPhotoSeeds(args, { command: "seed:acharyaji-online", seeds: [photoSeed] }));
