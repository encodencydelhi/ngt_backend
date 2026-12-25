import { ObjectId } from "mongodb";
import { log } from "./log.ts";
import { auditSystem, database } from "./store.ts";

/** Only expired records that have never obtained a gateway order, subscription or payment can be archived. */
export async function purgeExpiredDonations(cutoff: Date, apply: boolean) {
  const db = database();
  const donations = db.collection("ngt_donations");
  const filter = { status: "EXPIRED", createdAt: { $lt: cutoff }, deletedAt: null,
    orderId: null, subscriptionId: null, offline: { $ne: true }, provisioning: { $nin: ["starting", "reconciling"] } };
  const candidates = donations.aggregate<{ _id: ObjectId }>([
    { $match: filter },
    { $lookup: { from: "ngt_donation_payments", localField: "_id", foreignField: "donationId", as: "payment",
      pipeline: [{ $limit: 1 }, { $project: { _id: 1 } }] } },
    { $match: { "payment.0": { $exists: false } } },
    { $project: { _id: 1 } },
  ]);
  let eligible = 0, archived = 0;
  for await (const candidate of candidates) {
    eligible++;
    if (!apply) continue;
    // Gateway-linked records remain protected even when a late capture is still in flight.
    const now = new Date();
    const result = await donations.updateOne({ ...filter, _id: candidate._id }, { $set: { deletedAt: now, updatedAt: now } });
    if (result.modifiedCount) {
      archived++;
      await auditSystem({ systemActor: "System (Retention)" }, "DONATION_RETENTION_ARCHIVED", "donation", candidate._id.toHexString());
    }
  }
  return { eligible, archived };
}

/** Scheduled retention purge, disabled and dry-run by default. */
export function startRetentionPurgeJob() {
  if (process.env.RETENTION_PURGE_ENABLED !== "true" || process.env.NODE_ENV === "test") return () => {};
  const apply = process.env.RETENTION_PURGE_APPLY === "true";
  const retentionDays = Math.max(90, Number(process.env.RETENTION_PURGE_DAYS || 730));
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60_000);
      const result = await purgeExpiredDonations(cutoff, apply);
      const archivedIntake = await database().collection("ngt_public_intake").countDocuments({ deletedAt: { $type: "date", $lt: cutoff } });
      log.info({ event: apply ? "retention_purge_applied" : "retention_purge_dry_run", retentionDays,
        expiredDonations: result.eligible, softDeletedExpiredDonations: result.archived, archivedIntake });
    } catch {
      log.warn({ event: "retention_purge_error" });
    } finally {
      running = false;
    }
  };
  const timer = setInterval(run, 24 * 60 * 60_000);
  timer.unref();
  return () => clearInterval(timer);
}
