/**
 * Creates the Donation & Fund Utilisation Policy page record when this server has none.
 *
 * The site already serves the approved text without a record, and the first save in the admin panel
 * creates one, so running this is optional. An existing record is never changed: edit it in the admin.
 *
 * Usage:
 *   node scripts/seed-donation-fund-utilisation-policy.js            (dry run)
 *   node scripts/seed-donation-fund-utilisation-policy.js --apply
 */
import "dotenv/config";
import mongoose from "mongoose";
import SitePage from "../src/models/site_pages/sitePageModel.js";
import { DONATION_POLICY_DEFAULT, DONATION_POLICY_KEY } from "../src/models/site_pages/sitePageDefaultsLegal.js";

async function main() {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== "--apply")) {
    throw new Error("Usage: node scripts/seed-donation-fund-utilisation-policy.js [--apply]");
  }
  const mongoUrl = process.env.MONGO_URL || process.env.MONGO_URI;
  if (!mongoUrl) throw new Error("Missing MONGO_URL (or MONGO_URI) in environment.");
  await mongoose.connect(mongoUrl, { serverSelectionTimeoutMS: 10_000 });

  const filter = { key: DONATION_POLICY_KEY };
  if (await SitePage.exists(filter)) {
    console.log("The policy page already exists and was left as it is.");
    return;
  }
  if (!args.includes("--apply")) {
    console.log("DRY RUN complete. The policy page would be created. Run with --apply to create it.");
    return;
  }
  const { title, path, sections, seo, definition } = DONATION_POLICY_DEFAULT;
  await SitePage.updateOne(filter, {
    $setOnInsert: {
      ...filter, title, path, sections, seo, definition, defaults: sections, updatedBy: null,
      publish: { status: "Published", visibility: "Public", publishedAt: new Date().toISOString() },
    },
  }, { upsert: true });
  console.log("Created the policy page.");
}

main()
  .catch((error) => {
    console.error("Seed failed:", error.message || error);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
