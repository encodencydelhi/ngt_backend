import dotenv from "dotenv";
dotenv.config();

import { v2 as cloudinary } from "cloudinary";
import fs from "fs";
import path from "path";
import sharp from "sharp";

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

const PUBLIC_DIR = path.resolve("C:/Users/sompa/Desktop/new_namo_gange/ngt_frontend/public");
const CLOUDINARY_FOLDER = "site_pages/defaults";

const IMAGE_PATHS = [
  // From sitePageDefaults.js
  "/home/tanya-video-card.png",
  "/home/guruji-video-card.jpg",
  "/missions/ann-sewa-hero.webp",
  "/missions/events.webp",
  "/missions/meri-beti.webp",
  "/missions/ayush-mitra.webp",
  "/missions/swachh-bharat.webp",
  "/missions/ngt-farms.webp",
  "/missions/rangshala.webp",
  "/missions/folk-art.webp",
  "/missions/ann-sewa.webp",
  "/missions/moksha-sewa.webp",
  "/missions/acharyaji-online.webp",
  "/missions/icayush.webp",
  "/missions/arogya-mantra.webp",
  "/missions/yogshala-clinic.webp",
  "/missions/vaidhyashala-clinic.webp",
  "/missions/yogshala-jobs.webp",
  "/missions/assistance.webp",
  "/missions/volunteer.webp",
  "/missions/donate.webp",
  "/missions/csr.webp",
  "/missions/faq.webp",
  "/OurInitiatives/ourIni10.png",
  "/OurInitiatives/ourIni11.png",
  "/OurInitiatives/ourIni12.png",
  "/OurInitiatives/ourIni13.png",
  "/OurInitiatives/ourIni14.png",
  "/OurInitiatives/ourIni15.png",
  "/OurInitiatives/ourIni16.png",
  "/OurInitiatives/ourIni17.png",
  "/donate/icons/basket-terracotta.png",
  "/donate/icons/heart-terracotta.png",
  "/donate/icons/book-terracotta.png",
  "/donate/icons/diya-terracotta.png",
  "/donate/faq-banner.png",
  "/donate/other-ways-banner.png",
  "/donate/icons/partner-terracotta.png",
  "/media-press/media-desk.webp",
  "/media-press/faq-media-preview.webp",
  "/career/no-open-roles.png",
  "/career/community-engagement.png",
  "/career/life-together.png",
  "/career/life-listening.png",
  "/career/life-action.png",
  "/career/life-culture.png",

  // From sitePageDefaultsExtra.js
  "/student-campus-engagement/hero-planting.webp",
  "/student-campus-engagement/intro-ann-sewa.webp",
  "/student-campus-engagement/who-can-participate.webp",
  "/student-campus-engagement/prog-workshops.webp",
  "/student-campus-engagement/prog-awareness.webp",
  "/student-campus-engagement/prog-sewa.webp",
  "/student-campus-engagement/prog-yoga.webp",
  "/student-campus-engagement/prog-environment.webp",
  "/student-campus-engagement/prog-arts.webp",
  "/student-campus-engagement/area-humanitarian.webp",
  "/student-campus-engagement/area-women.webp",
  "/student-campus-engagement/area-health.webp",
  "/student-campus-engagement/area-nature.webp",
  "/student-campus-engagement/area-kala.webp",
  "/student-campus-engagement/lead-students.webp",
  "/student-campus-engagement/lead-faculty.webp",
  "/student-campus-engagement/lead-teams.webp",
  "/student-campus-engagement/join-institutions.webp",
  "/student-campus-engagement/join-students.webp",
  "/student-campus-engagement/faq-student.webp",
  "/student-campus-engagement/cta-campus-banner.webp",
  "/event/all-events/events-hero.webp",
  "/event/all-events/organic-expo-highlight.webp",
  "/event/all-events/arogya-sangoshthi.webp",
  "/event/all-events/grand-master-of-yoga.webp",
  "/event/all-events/arogya-film-festival.webp",
  "/event/all-events/shrimad-bhagwat-katha.webp",
  "/event/all-events/agritech-innovate-india.webp",
  "/event/all-events/bharat-organic-expo-2026.webp",
  "/event/all-events/indo-himalayan-expo.webp",
  "/event/all-events/the-yogshala-expo.webp",
  "/event/all-events/international-health-wellness-expo.webp",
  "/event/all-events/punjab-health-wellness-expo.webp",
  "/event/all-events/bharat-development-welfare-schemes-expo.webp",
  "/event/all-events/global-healthcare-excellence-awards.webp",
  "/event/all-events/explore-events.webp",
  "/event/arogya-sangoshthi/seminar-panel.webp",
  "/event/arogya-sangoshthi/conference-logo.webp",
  "/event/arogya-sangoshthi/conference-audience.webp",
  "/event/arogya-sangoshthi/guests-on-stage.webp",
  "/event/arogya-sangoshthi/ceremonial-lamp-lighting.webp",
  "/event/arogya-sangoshthi/seminar-presentation.webp",
  "/event/arogya-sangoshthi/conference-delegates.webp",
  "/event/arogya-sangoshthi/publication-showcase.webp",
  "/event/arogya-sangoshthi/recognition-presentation.webp",
  "/event/arogya-sangoshthi/certificate-presentation.webp",
];

async function ensureFileExists(localPath) {
  const fullPath = path.join(PUBLIC_DIR, localPath.replace(/^\//, ""));
  if (!fs.existsSync(fullPath)) {
    throw new Error(`File not found: ${fullPath}`);
  }
  return fullPath;
}

async function prepareImage(localPath) {
  const fullPath = await ensureFileExists(localPath);
  const stats = fs.statSync(fullPath);
  const sizeMB = stats.size / (1024 * 1024);

  if (sizeMB >= 10) {
    console.log(`Resizing ${localPath} (${sizeMB.toFixed(2)} MB)...`);
    const tempPath = path.join(path.dirname(fullPath), `temp_${path.basename(fullPath)}`);
    await sharp(fullPath)
      .resize({ width: 1920, withoutEnlargement: true })
      .jpeg({ quality: 80, mozjpeg: true })
      .toFile(tempPath);
    const newStats = fs.statSync(tempPath);
    console.log(`Resized to ${(newStats.size / (1024 * 1024)).toFixed(2)} MB`);
    return tempPath;
  }
  return fullPath;
}

async function uploadImage(localPath) {
  const fullPath = await prepareImage(localPath);
  const publicId = CLOUDINARY_FOLDER + "/" + localPath.replace(/^\//, "").replace(/\.[^.]+$/, "").replace(/\\/g, "/");

  try {
    const result = await cloudinary.uploader.upload(fullPath, {
      public_id: publicId,
      folder: CLOUDINARY_FOLDER,
      overwrite: true,
      resource_type: "image",
    });
    console.log(`✓ ${localPath} -> ${result.secure_url}`);
    return { localPath, cloudinaryUrl: result.secure_url };
  } catch (error) {
    console.error(`✗ Failed ${localPath}:`, error.message);
    throw error;
  }
}

async function main() {
  console.log(`Uploading ${IMAGE_PATHS.length} images to Cloudinary folder "${CLOUDINARY_FOLDER}"...\n`);

  const mapping = {};
  let success = 0;
  let failed = 0;

  for (const localPath of IMAGE_PATHS) {
    try {
      const result = await uploadImage(localPath);
      mapping[localPath] = result.cloudinaryUrl;
      success++;
    } catch (error) {
      failed++;
    }
  }

  const mappingPath = path.resolve("C:/Users/sompa/Desktop/new_namo_gange/cloudinary-mapping.json");
  fs.writeFileSync(mappingPath, JSON.stringify(mapping, null, 2));
  console.log(`\nMapping saved to ${mappingPath}`);
  console.log(`Success: ${success}, Failed: ${failed}`);
}

main().catch(console.error);