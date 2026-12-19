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
  const apply = process.argv.includes("--apply");
  if (!email && !phone) {
    console.error("Usage: node --experimental-strip-types scripts/anonymize-personal-data.ts [--email <email>] [--phone <phone>] [--apply]");
    process.exitCode = 1;
    return;
  }
  const uri = process.env.MONGO_URI || process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGO_URI is required");
  await mongoose.connect(uri);
  try {
    const db = database();
    const intakeFilter = { $or: [...(email ? [{ email }, { "data.email": email }] : []), ...(phone ? [{ mobile: phone }, { "data.mobile": phone }] : [])] };
    const candidateFilter = { $or: [...(email ? [{ email }] : []), ...(phone ? [{ phone }] : [])] };
    const donationFilter = { $or: [...(email ? [{ email }] : []), ...(phone ? [{ phone }] : [])] };

    const [intakeCount, candidateCount, donationCount] = await Promise.all([
      db.collection("ngt_public_intake").countDocuments(intakeFilter),
      db.collection("ngt_career_candidates").countDocuments(candidateFilter),
      db.collection("ngt_donations").countDocuments(donationFilter),
    ]);

    if (!apply) {
      console.log(JSON.stringify({
        mode: "DRY_RUN",
        note: "Pass --apply to execute anonymization. Financial records (ngt_donations) and ngt_audit_events are preserved.",
        wouldAnonymize: { ngt_public_intake: intakeCount, ngt_career_candidates: candidateCount },
        preservedFinancialRecords: { ngt_donations: donationCount },
      }, null, 2));
      return;
    }

    const now = new Date();
    const [intakeRes, candidateRes] = await Promise.all([
      db.collection("ngt_public_intake").updateMany(intakeFilter, {
        $set: { name: "Anonymized", email: "anonymized@redacted.invalid", mobile: "0000000000", anonymizedAt: now, updatedAt: now },
        $unset: { "data.email": "", "data.mobile": "", "data.fullAddress": "", "data.address": "" },
      }),
      db.collection("ngt_career_candidates").updateMany(candidateFilter, {
        $set: { name: "Anonymized", email: "anonymized@redacted.invalid", phone: "0000000000", anonymizedAt: now, updatedAt: now },
      }),
    ]);

    console.log(JSON.stringify({
      mode: "APPLIED",
      anonymized: { ngt_public_intake: intakeRes.modifiedCount, ngt_career_candidates: candidateRes.modifiedCount },
      preservedFinancialRecords: { ngt_donations: donationCount },
    }, null, 2));
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
