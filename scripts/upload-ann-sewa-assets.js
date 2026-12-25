import "dotenv/config";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { v2 as cloudinary } from "cloudinary";

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(scriptDir, "../../ngt_frontend/public/media/ann-sewa");
const extraAssets = [
  {
    absolutePath: path.resolve(scriptDir, "../../ngt_frontend/public/missions/ann-sewa/ann-sewa-logo.webp"),
    localPath: "/missions/ann-sewa/ann-sewa-logo.webp",
    publicId: "namo-gange/ann-sewa/missions/ann-sewa-logo",
  },
];
const mappingPath = path.resolve(scriptDir, "annSewaCloudinaryMap.json");
const allowedExtensions = new Set([".jpg", ".jpeg", ".png", ".webp", ".avif"]);

function filesUnder(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) return filesUnder(absolute);
    return allowedExtensions.has(path.extname(entry.name).toLowerCase()) ? [absolute] : [];
  });
}

function localPathFor(absolutePath) {
  return `/media/ann-sewa/${path.relative(publicDir, absolutePath).replaceAll(path.sep, "/")}`;
}

function publicIdFor(absolutePath) {
  const relative = path.relative(publicDir, absolutePath).replaceAll(path.sep, "/");
  return `namo-gange/ann-sewa/${relative.replace(/\.[^.]+$/, "")}`;
}

async function main() {
  if (!process.env.CLOUDINARY_NAME || !process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) {
    throw new Error("CLOUDINARY_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET are required");
  }
  if (!fs.existsSync(publicDir)) throw new Error(`Ann Sewa asset directory not found: ${publicDir}`);

  const assets = filesUnder(publicDir).sort();
  const mapping = {};
  console.log(`Uploading ${assets.length + extraAssets.length} Ann Sewa assets to Cloudinary...`);

  for (const absolutePath of assets) {
    const localPath = localPathFor(absolutePath);
    const result = await cloudinary.uploader.upload(absolutePath, {
      public_id: publicIdFor(absolutePath),
      overwrite: true,
      resource_type: "image",
      invalidate: true,
    });
    mapping[localPath] = result.secure_url;
    console.log(`${localPath} -> ${result.secure_url}`);
  }

  for (const asset of extraAssets) {
    if (!fs.existsSync(asset.absolutePath)) throw new Error(`Ann Sewa asset not found: ${asset.absolutePath}`);
    const result = await cloudinary.uploader.upload(asset.absolutePath, {
      public_id: asset.publicId,
      overwrite: true,
      resource_type: "image",
      invalidate: true,
    });
    mapping[asset.localPath] = result.secure_url;
    console.log(`${asset.localPath} -> ${result.secure_url}`);
  }

  fs.writeFileSync(mappingPath, `${JSON.stringify(mapping, null, 2)}\n`);
  console.log(`Mapping saved to ${mappingPath}`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
