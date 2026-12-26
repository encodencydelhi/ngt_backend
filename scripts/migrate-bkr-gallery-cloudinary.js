/**
 * Migrates committed local-Cloudinary Bachchon Ki Rangshala gallery images
 * (from dq8fqakjf) into the target/live Cloudinary account configured in env.
 *
 * Usage:
 *   node scripts/migrate-bkr-gallery-cloudinary.js --plan     (offline check)
 *   node scripts/migrate-bkr-gallery-cloudinary.js            (dry run against target Cloudinary)
 *   node scripts/migrate-bkr-gallery-cloudinary.js --apply    (upload to target Cloudinary)
 */
import "dotenv/config";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { v2 as cloudinary } from "cloudinary";
import { isMissingAsset } from "./cmsImageMigration.js";

export const BKR_GALLERY_SOURCE_ASSETS = [
  {
    key: "gallery-art",
    publicId: "namo-gange/bachchon-ki-rangshala/reference/gallery-art",
    sourceUrl: "https://res.cloudinary.com/dq8fqakjf/image/upload/v1798274807/namo-gange/bachchon-ki-rangshala/reference/gallery-art.webp",
  },
  {
    key: "gallery-artists",
    publicId: "namo-gange/bachchon-ki-rangshala/reference/gallery-artists",
    sourceUrl: "https://res.cloudinary.com/dq8fqakjf/image/upload/v1798274808/namo-gange/bachchon-ki-rangshala/reference/gallery-artists.webp",
  },
  {
    key: "gallery-learning",
    publicId: "namo-gange/bachchon-ki-rangshala/reference/gallery-learning",
    sourceUrl: "https://res.cloudinary.com/dq8fqakjf/image/upload/v1798274809/namo-gange/bachchon-ki-rangshala/reference/gallery-learning.webp",
  },
  {
    key: "event-tgmy-card",
    publicId: "namo-gange/grand-master-of-yoga/cards/event-tgmy-card",
    sourceUrl: "https://res.cloudinary.com/dq8fqakjf/image/upload/v1798278586/namo-gange/grand-master-of-yoga/cards/event-tgmy-card.webp",
  },
  {
    key: "blog-wellness-pillar",
    publicId: "namo-gange/grand-master-of-yoga/cards/blog-wellness-pillar",
    sourceUrl: "https://res.cloudinary.com/dq8fqakjf/image/upload/v1798278587/namo-gange/grand-master-of-yoga/cards/blog-wellness-pillar.webp",
  },
  {
    key: "blog-mindful-routines",
    publicId: "namo-gange/grand-master-of-yoga/cards/blog-mindful-routines",
    sourceUrl: "https://res.cloudinary.com/dq8fqakjf/image/upload/v1798278587/namo-gange/grand-master-of-yoga/cards/blog-mindful-routines.webp",
  },
  {
    key: "volunteer-health-camps",
    publicId: "namo-gange/ayush-mitra/cards/volunteer-health-camps",
    sourceUrl: "https://res.cloudinary.com/dq8fqakjf/image/upload/v1798278590/namo-gange/ayush-mitra/cards/volunteer-health-camps.webp",
  },
  {
    key: "blog-wellness-education",
    publicId: "namo-gange/ayush-mitra/cards/blog-wellness-education",
    sourceUrl: "https://res.cloudinary.com/dq8fqakjf/image/upload/v1798278593/namo-gange/ayush-mitra/cards/blog-wellness-education.webp",
  },
  {
    key: "volunteer-school-activities",
    publicId: "namo-gange/bachchon-ki-rangshala/cards/volunteer-school-activities",
    sourceUrl: "https://res.cloudinary.com/dq8fqakjf/image/upload/v1798278594/namo-gange/bachchon-ki-rangshala/cards/volunteer-school-activities.webp",
  },
  {
    key: "blog-kala-pillar",
    publicId: "namo-gange/bachchon-ki-rangshala/cards/blog-kala-pillar",
    sourceUrl: "https://res.cloudinary.com/dq8fqakjf/image/upload/v1798278597/namo-gange/bachchon-ki-rangshala/cards/blog-kala-pillar.webp",
  },
  {
    key: "blog-living-traditions",
    publicId: "namo-gange/bachchon-ki-rangshala/cards/blog-living-traditions",
    sourceUrl: "https://res.cloudinary.com/dq8fqakjf/image/upload/v1798278600/namo-gange/bachchon-ki-rangshala/cards/blog-living-traditions.webp",
  },
  {
    key: "blog-block-printing",
    publicId: "namo-gange/bachchon-ki-rangshala/cards/blog-block-printing",
    sourceUrl: "https://res.cloudinary.com/dq8fqakjf/image/upload/v1798278604/namo-gange/bachchon-ki-rangshala/cards/blog-block-printing.webp",
  },
  {
    key: "campus-prog-yoga",
    publicId: "namo-gange/grand-master-of-yoga/cards/campus-prog-yoga",
    sourceUrl: "https://res.cloudinary.com/dq8fqakjf/image/upload/v1798278901/namo-gange/grand-master-of-yoga/cards/campus-prog-yoga.webp",
  },
  {
    key: "campus-area-health",
    publicId: "namo-gange/ayush-mitra/cards/campus-area-health",
    sourceUrl: "https://res.cloudinary.com/dq8fqakjf/image/upload/v1798278904/namo-gange/ayush-mitra/cards/campus-area-health.webp",
  },
  {
    key: "campus-prog-arts",
    publicId: "namo-gange/bachchon-ki-rangshala/cards/campus-prog-arts",
    sourceUrl: "https://res.cloudinary.com/dq8fqakjf/image/upload/v1798278905/namo-gange/bachchon-ki-rangshala/cards/campus-prog-arts.webp",
  },
  {
    key: "campus-area-kala",
    publicId: "namo-gange/bachchon-ki-rangshala/cards/campus-area-kala",
    sourceUrl: "https://res.cloudinary.com/dq8fqakjf/image/upload/v1798278907/namo-gange/bachchon-ki-rangshala/cards/campus-area-kala.webp",
  },
  {
    key: "home-area-03-wellness",
    publicId: "namo-gange/grand-master-of-yoga/cards/home-area-03-wellness",
    sourceUrl: "https://res.cloudinary.com/dq8fqakjf/image/upload/v1798279309/namo-gange/grand-master-of-yoga/cards/home-area-03-wellness.webp",
  },
  {
    key: "home-area-05-kala",
    publicId: "namo-gange/bachchon-ki-rangshala/cards/home-area-05-kala",
    sourceUrl: "https://res.cloudinary.com/dq8fqakjf/image/upload/v1798279321/namo-gange/bachchon-ki-rangshala/cards/home-area-05-kala.webp",
  },
  {
    key: "home-featured-rangshala",
    publicId: "namo-gange/bachchon-ki-rangshala/cards/home-featured-rangshala",
    sourceUrl: "https://res.cloudinary.com/dq8fqakjf/image/upload/v1798279398/namo-gange/bachchon-ki-rangshala/cards/home-featured-rangshala.webp",
  },
  {
    key: "home-cause-health",
    publicId: "namo-gange/ayush-mitra/cards/home-cause-health",
    sourceUrl: "https://res.cloudinary.com/dq8fqakjf/image/upload/v1798279513/namo-gange/ayush-mitra/cards/home-cause-health.webp",
  },
];

const out = (message) => process.stdout.write(message + "\n");

export async function migrateAssets(config, apply, provider = cloudinary) {
  provider.config({
    cloud_name: config.CLOUDINARY_NAME,
    api_key: config.CLOUDINARY_API_KEY,
    api_secret: config.CLOUDINARY_API_SECRET,
    secure: true,
  });

  const results = [];
  for (const asset of BKR_GALLERY_SOURCE_ASSETS) {
    // These are the originals: copying a photo over itself in its own account would only replace it.
    if (asset.sourceUrl.startsWith(`https://res.cloudinary.com/${config.CLOUDINARY_NAME}/`)) {
      results.push({ key: asset.key, action: "original", url: asset.sourceUrl });
      continue;
    }
    const digest = createHash("sha256").update(asset.sourceUrl).digest("hex");
    let existing = null;
    try {
      existing = await provider.api.resource(asset.publicId, { resource_type: "image", context: true, timeout: 60000 });
    } catch (error) {
      if (!isMissingAsset(error)) {
        throw new Error(`Destination Cloudinary lookup failed for ${asset.publicId}. Check credentials and network.`);
      }
    }

    if (!existing && !apply) {
      results.push({
        key: asset.key,
        action: "would-upload",
        url: `https://res.cloudinary.com/${config.CLOUDINARY_NAME}/image/upload/${asset.publicId}.webp`,
      });
      continue;
    }

    if (!existing || existing.context?.custom?.bkr_gallery_source !== digest) {
      if (!apply) {
        results.push({
          key: asset.key,
          action: "would-update",
          url: existing?.secure_url ?? `https://res.cloudinary.com/${config.CLOUDINARY_NAME}/image/upload/${asset.publicId}.webp`,
        });
        continue;
      }
      const uploaded = await provider.uploader.upload(asset.sourceUrl, {
        public_id: asset.publicId,
        resource_type: "image",
        overwrite: true,
        invalidate: true,
        context: { bkr_gallery_source: digest },
        timeout: 120000,
      });
      if (!uploaded.secure_url?.startsWith(`https://res.cloudinary.com/${config.CLOUDINARY_NAME}/image/upload/`)) {
        throw new Error(`Destination asset verification failed for ${asset.publicId}.`);
      }
      results.push({ key: asset.key, action: existing ? "updated" : "uploaded", url: uploaded.secure_url });
      continue;
    }

    results.push({ key: asset.key, action: "unchanged", url: existing.secure_url });
  }
  return results;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.some((arg) => !["--apply", "--plan"].includes(arg)) || (args.includes("--apply") && args.includes("--plan"))) {
    throw new Error("Usage: node scripts/migrate-bkr-gallery-cloudinary.js [--plan | --apply]");
  }

  if (args.includes("--plan")) {
    out(`Offline plan: ${BKR_GALLERY_SOURCE_ASSETS.length} BKR gallery images.`);
    BKR_GALLERY_SOURCE_ASSETS.forEach((asset) => out(`- ${asset.key}: ${asset.sourceUrl} -> ${asset.publicId}`));
    return;
  }

  for (const key of ["CLOUDINARY_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"]) {
    if (!process.env[key]?.trim()) throw new Error(`Configure ${key} in the server environment.`);
  }
  if (!/^[a-z0-9_-]+$/.test(process.env.CLOUDINARY_NAME)) {
    throw new Error("Invalid CLOUDINARY_NAME.");
  }

  const apply = args.includes("--apply");
  out(`Target Cloudinary: ${process.env.CLOUDINARY_NAME} (${apply ? "APPLY" : "DRY RUN"})`);
  const results = await migrateAssets(process.env, apply);
  results.forEach((r) => out(`${r.action}: ${r.key} -> ${r.url}`));
  if (!apply) out("DRY RUN complete. Run with --apply to upload to target Cloudinary.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    process.stderr.write((error?.message || "Migration failed.") + "\n");
    process.exitCode = 1;
  });
}
