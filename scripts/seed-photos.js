/**
 * The one photo seed for a new server: Ann Sewa, Ayush Mitra, Bachchon Ki Rangshala and Grand Master of Yoga.
 * It never replaces a photo chosen in the admin panel and can be run again safely. See ann-sewa-seed.md.
 *
 * Usage:
 *   npm run seed:photos               (dry run: only shows what would change)
 *   npm run seed:photos -- --apply    (checks everything first, then copies the photos and updates the pages)
 */
import "dotenv/config";
import { runAsCommand, runPhotoSeeds } from "./cmsImageMigration.js";
import { photoSeed as annSewa } from "./migrate-ann-sewa-images-to-cloudinary.js";
import { photoSeed as ayushBkr } from "./migrate-ayush-bkr-images-to-cloudinary.js";

export const seedPhotos = (args, options = {}) =>
  runPhotoSeeds(args, { ...options, command: "seed:photos", seeds: [annSewa, ayushBkr] });

runAsCommand(import.meta.url, seedPhotos);
