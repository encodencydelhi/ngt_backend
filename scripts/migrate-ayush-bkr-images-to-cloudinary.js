/**
 * Server-side Ayush Mitra & Bachchon Ki Rangshala image migration (Approach 2).
 * Reads local-Cloudinary asset URLs from scripts/ayushBkrCloudinaryMap.json,
 * copies them to the target environment's Cloudinary account, and atomically
 * updates ngt_site_pages in MongoDB with full backups.
 *
 * Usage:
 *   npm run seed:ayush-bkr -- --plan     (offline check)
 *   npm run seed:ayush-bkr               (dry run against DB & Cloudinary)
 *   npm run seed:ayush-bkr -- --apply    (upload + transactional DB update)
 */
import "dotenv/config";
import { v2 as cloudinary } from "cloudinary";
import { SITE_PAGE_DEFAULTS } from "../src/models/site_pages/sitePageDefaults.js";
import { collectImages, isMissingAsset, runAsCommand, runPhotoSeeds } from "./cmsImageMigration.js";
import assetMap from "./ayushBkrCloudinaryMap.json" with { type: "json" };

const clone = (value) => structuredClone(value);

export function assetFor(value) {
  if (typeof value !== "string" || !value.startsWith("/")) return null;
  const clean = value.split("?")[0].split("#")[0].replace(/^\/+/, "");
  if (!clean) return null;
  const entry = assetMap[`/${clean}`];
  if (!entry) return null;
  return { rel: value, clean, sourceUrl: entry.url, digest: entry.digest, publicId: entry.publicId };
}

export const imageValues = (value) => collectImages(value, assetFor);
export function seedTargets() {
  return Object.entries(SITE_PAGE_DEFAULTS)
    .filter(([, value]) => imageValues(value.sections).size)
    .map(([key, value]) => ({
      collection: "ngt_site_pages",
      filter: { key },
      label: key,
      template: { sections: value.sections, seo: value.seo },
      create: {
        key,
        ...clone(value),
        defaults: clone(value.sections),
        publish: { status: "Published", visibility: "Public" },
      },
    }));
}

export const migration = {
  assetFor,
  migration: "ayush-bkr-cloudinary",
  action: "AYUSH_BKR_IMAGES_SEEDED",
  actorName: "Ayush & BKR server seed",
};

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
    const id = asset.publicId;
    let result;
    try {
      result = await provider.api.resource(id, { resource_type: "image", context: true, timeout: 60000 });
    } catch (error) {
      if (!isMissingAsset(error)) throw new Error("Destination Cloudinary lookup failed. Check account credentials and network.");
    }
    if (!result && !apply) {
      urls.set(source, `https://res.cloudinary.com/${config.CLOUDINARY_NAME}/image/upload/${id}.webp`);
      continue;
    }
    if (!result) {
      try {
        result = await provider.uploader.upload(asset.sourceUrl, {
          public_id: id,
          resource_type: "image",
          overwrite: false,
          unique_filename: false,
          context: { ayush_bkr_source: asset.digest },
          timeout: 120000,
        });
      } catch {
        throw new Error(`Image upload failed for ${asset.clean}; database has not been changed.`);
      }
    }
    if (
      result.context?.custom?.ayush_bkr_source !== asset.digest ||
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
  name: "Ayush Mitra, Rangshala and Grand Master of Yoga photos",
  seedTargets,
  imageValues,
  copyImages: uploadAssets,
  migration,
};

runAsCommand(import.meta.url, (args) => runPhotoSeeds(args, { command: "seed:ayush-bkr", seeds: [photoSeed] }));
