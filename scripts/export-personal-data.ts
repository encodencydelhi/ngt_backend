import "dotenv/config";
import mongoose from "mongoose";
import { database } from "../src/secure/store.ts";

function arg(name: string): string | undefined {
  const idx = process.argv.indexOf(`--${name}`);
  return idx >= 0 ? process.argv[idx + 1] : undefined;
}

async function main() {
  const email = arg("email")?.trim().toLowerCase();
  const phone = arg("phone")?.trim();
  if (!email && !phone) {
    console.error("Usage: node --experimental-strip-types scripts/export-personal-data.ts [--email <email>] [--phone <phone>]");
    process.exitCode = 1;
    return;
  }
  const uri = process.env.MONGO_URI || process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGO_URI is required");
  await mongoose.connect(uri);
  try {
    const db = database();
    const or: Record<string, unknown>[] = [];
    if (email) or.push({ email }, { "data.email": email });
    if (phone) or.push({ phone }, { mobile: phone }, { "data.mobile": phone });

    const [intake, donations, candidates] = await Promise.all([
      db.collection("ngt_public_intake").find({ $or: or }).toArray(),
      db.collection("ngt_donations").find({ $or: [...(email ? [{ email }] : []), ...(phone ? [{ phone }] : [])] }).toArray(),
      db.collection("ngt_career_candidates").find({ $or: [...(email ? [{ email }] : []), ...(phone ? [{ phone }] : [])] }).toArray(),
    ]);
    console.log(JSON.stringify({ exportedAt: new Date().toISOString(), query: { email, phone }, intake, donations, candidates }, null, 2));
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
