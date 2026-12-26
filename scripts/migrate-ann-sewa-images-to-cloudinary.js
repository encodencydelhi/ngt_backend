/** Server-side Ann Sewa seed. See scripts/ann-sewa-seed.md before --apply. */
import "dotenv/config";
import { createHash } from "node:crypto";
import { v2 as cloudinary } from "cloudinary";
import { SITE_PAGE_DEFAULTS } from "../src/models/site_pages/sitePageDefaults.js";
import { collectImages, isMissingAsset, runAsCommand, runPhotoSeeds } from "./cmsImageMigration.js";
import assetMap from "./annSewaCloudinaryMap.json" with { type: "json" };
import blogContent from "./blogStarterContent.json" with { type: "json" };

const folder = "namo-gange/ann-sewa/";
const sourceAssets = new Map(Object.values(assetMap).map(url => [url.split(folder)[1], url]));
const clone = value => structuredClone(value);

export function assetFor(value) {
  if (typeof value !== "string") return null;
  const match = value.match(/^https:\/\/res\.cloudinary\.com\/dq8fqakjf\/image\/upload\/(?:[^?#\s]+\/)?namo-gange\/ann-sewa\/([^?#\s]+)$/);
  if (!match) return null;
  const original = sourceAssets.get(match[1]);
  if (!original) throw new Error("An Ann Sewa seed image is missing from the uploaded asset manifest.");
  const digest = createHash("sha256").update(original).digest("hex");
  // The copy keeps the picture's name: the website uses it to avoid showing one picture twice.
  const name = match[1].split("/").pop().replace(/\.\w+$/, "");
  return { original, suffix: match[1], digest, publicId: `${folder}seed/${name}-${digest.slice(0, 12)}` };
}

export const imageValues = (value) => collectImages(value, assetFor);
export function seedTargets() {
  const pages = Object.entries(SITE_PAGE_DEFAULTS).filter(([, value]) => imageValues(value.sections).size)
    .map(([key, value]) => ({ collection: "ngt_site_pages", filter: { key }, label: key,
      template: { sections: value.sections, seo: value.seo },
      // Keep the source defaults: CMS read-time merging must not replace migrated URLs with the old cloud.
      create: { key, ...clone(value), defaults: clone(value.sections), publish: { status: "Published", visibility: "Public" } } }));
  const categories = blogContent.categories.filter(item => assetFor(item.image)).map(item => ({
    collection: "blog_categories", filter: { slug: item.slug }, label: `category:${item.slug}`,
    template: { image: item.image, seo: { ogImage: item.image } },
  }));
  const posts = blogContent.posts.filter(item => assetFor(item.image)).map(item => ({
    collection: "blogs", filter: { $or: [{ slug: item.slug }, { editorSlug: item.slug }] }, label: `blog:${item.slug}`,
    template: { image: item.image, bannerImage: item.image },
  }));
  return [...pages, ...categories, ...posts];
}

export const migration = {
  assetFor,
  migration: "ann-sewa-cloudinary",
  action: "ANN_SEWA_IMAGES_SEEDED",
  actorName: "Ann Sewa server seed",
};

export function destinationUrl(source, uploaded) {
  const sourcePrefix = source.split("/image/upload/")[1].split(folder)[0].replace(/v\d+\/$/, "");
  return uploaded.replace("/image/upload/", `/image/upload/${sourcePrefix}`);
}

export async function copyAssets(values, config, apply, provider = cloudinary) {
  provider.config({ cloud_name: config.CLOUDINARY_NAME, api_key: config.CLOUDINARY_API_KEY, api_secret: config.CLOUDINARY_API_SECRET, secure: true });
  const urls = new Map();
  const copied = new Map();
  for (const source of values) {
    const asset = assetFor(source);
    if (!copied.has(asset.original)) {
      const { publicId } = asset;
      let result;
      try { result = await provider.api.resource(publicId, { resource_type: "image", context: true, timeout: 60000 }); }
        catch (error) { if (!isMissingAsset(error)) throw new Error("Destination Cloudinary lookup failed. Check account credentials and network."); }
      if (!result && !apply) {
        copied.set(asset.original, `https://res.cloudinary.com/${config.CLOUDINARY_NAME}/image/upload/${publicId}.${asset.suffix.split(".").pop()}`);
      } else {
        if (!result) {
          // Only original, versioned, public image URLs from the committed upload manifest can reach the uploader.
          // No local/D: file or source-cloud asset is changed. IDs are deterministic and never overwritten.
          try {
            result = await provider.uploader.upload(asset.original, { public_id: publicId, resource_type: "image",
              overwrite: false, unique_filename: false, context: { ann_sewa_source: asset.digest }, timeout: 120000 });
          } catch { throw new Error("Image copy failed; database has not been changed. Check Cloudinary access and retry."); }
        }
        if (result.context?.custom?.ann_sewa_source !== asset.digest || result.resource_type !== "image" ||
            !result.secure_url?.startsWith(`https://res.cloudinary.com/${config.CLOUDINARY_NAME}/image/upload/`)) {
          throw new Error("Destination asset verification failed; database has not been changed.");
        }
        copied.set(asset.original, result.secure_url);
      }
    }
    urls.set(source, destinationUrl(source, copied.get(asset.original)));
  }
  return urls;
}

export const photoSeed = { name: "Ann Sewa photos", seedTargets, imageValues, copyImages: copyAssets, migration };

runAsCommand(import.meta.url, args => runPhotoSeeds(args, { command: "seed:ann-sewa", seeds: [photoSeed] }));
