import "dotenv/config";
import mongoose from "mongoose";
import DiscoveryEngine from "../src/services/discoveryEngine.js";
import SearchQuery from "../src/models/searchQuery.js";
import MediaFeed from "../src/models/mediaFeed/mediaFeedModel.js";

await mongoose.connect(process.env.MONGO_URL);

const brandQueries = [
  { query: "Namo Gange Trust", brands: ["namo gange", "health & wellness", "yogshala"] },
  { query: "Moksha Sewa", brands: ["moksha sewa", "namo gange"] },
  { query: "Moksha Voyage", brands: ["moksha voyage", "namo gange"] },
];

for (const bq of brandQueries) {
  await SearchQuery.findOneAndUpdate(
    { query: bq.query },
    {
      $set: {
        query: bq.query,
        brands: bq.brands,
        sources: ["gdelt", "youtube", "rss", "linkedin"],
        enabled: true,
        frequency: "daily",
        language: "en",
      },
    },
    { upsert: true, new: true }
  );
}
console.log("SearchQueries seeded:", await SearchQuery.countDocuments({ enabled: true }));

const beforeTotal = await MediaFeed.countDocuments({ platform: "linkedin" });
const beforeAuto = await MediaFeed.countDocuments({ platform: "linkedin", origin: "auto" });
console.log(`LinkedIn before: total=${beforeTotal} auto=${beforeAuto}`);

const result = await DiscoveryEngine.runHistorical({ maxResultsPerProvider: 20 });
console.log("RUNHISTORICAL:", JSON.stringify(result, null, 2));

const afterTotal = await MediaFeed.countDocuments({ platform: "linkedin" });
const autos = await MediaFeed.find({ platform: "linkedin", origin: "auto" })
  .select("key title url status brandMatches publishedAt verificationStatus")
  .lean();
console.log(`LinkedIn after: total=${afterTotal} auto=${autos.length} (new=${autos.length - beforeAuto})`);
for (const a of autos) {
  console.log(JSON.stringify({
    key: a.key, status: a.status, verificationStatus: a.verificationStatus,
    brandMatches: a.brandMatches, title: (a.title || "").slice(0, 90), url: a.url,
  }));
}

await mongoose.disconnect();
process.exit(0);
