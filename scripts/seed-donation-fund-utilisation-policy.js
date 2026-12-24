import "dotenv/config";
import mongoose from "mongoose";
import SitePage from "../src/models/site_pages/sitePageModel.js";
import {
  DONATION_FUND_UTILISATION_POLICY_PAGE_DEFAULT,
  DONATION_FUND_UTILISATION_POLICY_PAGE_KEY,
} from "../src/models/site_pages/sitePageDefaultsDonationFundUtilisationPolicy.js";

const forceOverwrite = process.argv.includes("--force");

async function main() {
  const mongoUrl = process.env.MONGO_URL || process.env.MONGO_URI;
  if (!mongoUrl) {
    throw new Error("Missing MONGO_URL (or MONGO_URI) in environment.");
  }

  await mongoose.connect(mongoUrl, { serverSelectionTimeoutMS: 10_000 });

  const { title, path, sections, seo, definition } =
    DONATION_FUND_UTILISATION_POLICY_PAGE_DEFAULT;
  const now = new Date().toISOString();

  const docData = {
    key: DONATION_FUND_UTILISATION_POLICY_PAGE_KEY,
    title,
    sections,
    seo,
    publish: {
      status: "Published",
      visibility: "Public",
      publishedAt: now,
    },
    updatedBy: null,
  };

  const result = await SitePage.findOneAndUpdate(
    { key: DONATION_FUND_UTILISATION_POLICY_PAGE_KEY },
    forceOverwrite
      ? { $set: { ...docData, path, defaults: sections, definition } }
      : {
          $setOnInsert: docData,
          $set: {
            definition,
            defaults: sections,
            path,
          },
        },
    { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
  ).lean();

  console.log(
    forceOverwrite
      ? `Seeded (overwritten) "${result.key}" in ngt_site_pages (id: ${result._id}).`
      : `Seeded/ensured "${result.key}" in ngt_site_pages (id: ${result._id}, sections: ${Object.keys(result.sections || {}).length}).`
  );
}

main()
  .catch((error) => {
    console.error("Seed failed:", error.message || error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });
