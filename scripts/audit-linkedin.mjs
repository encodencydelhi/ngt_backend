import "dotenv/config";
import mongoose from "mongoose";

await mongoose.connect(process.env.MONGO_URL);
const db = mongoose.connection.db;
const cols = await db.listCollections().toArray();
console.log("Collections matching media:", cols.map(c=>c.name).filter(n=>/media/i.test(n)));

const col = db.collection("mediafeeds");
const docs = await col.find({
  $or: [
    { platform: "linkedin" },
    { url: { $regex: "linkedin\.com", $options: "i" } },
    { mediaUrl: { $regex: "linkedin\.com", $options: "i" } },
    { key: { $regex: "linkedin", $options: "i" } },
  ]
}).toArray();

console.log(`\nTOTAL LinkedIn docs: ${docs.length}`);
for (const d of docs) {
  console.log(JSON.stringify({
    _id: String(d._id),
    key: d.key,
    title: d.title,
    url: d.url,
    mediaUrl: d.mediaUrl || "",
    status: d.status,
    platform: d.platform,
    brandMatches: d.brandMatches,
    origin: d.origin,
  }, null, 2));
}

const total = await col.countDocuments();
console.log(`\nTotal mediafeeds docs: ${total}`);
const byPlatform = await col.aggregate([{ $group: { _id: "$platform", c: { $sum: 1 } } }]).toArray();
console.log("By platform:", JSON.stringify(byPlatform));

await mongoose.disconnect();
process.exit(0);
