import { log } from "./log.ts";
import { database } from "./store.ts";

/**
 * Scheduled retention purge job.
 * DISABLED by default unless RETENTION_PURGE_ENABLED=true.
 * Defaults to dry-run logging unless RETENTION_PURGE_APPLY=true.
 * Never touches ngt_audit_events or paid/financial donation records.
 */
export function startRetentionPurgeJob() {
  if (process.env.RETENTION_PURGE_ENABLED !== "true" || process.env.NODE_ENV === "test") {
    return () => {};
  }
  const apply = process.env.RETENTION_PURGE_APPLY === "true";
  const retentionDays = Math.max(90, Number(process.env.RETENTION_PURGE_DAYS || 730));
  let running = false;

  const run = async () => {
    if (running) return;
    running = true;
    try {
      const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60_000);
      const db = database();
      const expiredDonationsFilter = { status: "EXPIRED", createdAt: { $lt: cutoff }, deletedAt: null };
      const archivedIntakeFilter = { deletedAt: { $type: "date", $lt: cutoff } };

      const [expiredDonations, archivedIntake] = await Promise.all([
        db.collection("ngt_donations").countDocuments(expiredDonationsFilter),
        db.collection("ngt_public_intake").countDocuments(archivedIntakeFilter),
      ]);

      if (!apply) {
        log.info({ event: "retention_purge_dry_run", retentionDays, expiredDonations, archivedIntake });
        return;
      }

      const res = await db.collection("ngt_donations").updateMany(expiredDonationsFilter, {
        $set: { deletedAt: new Date(), updatedAt: new Date() },
      });
      log.info({ event: "retention_purge_applied", retentionDays, softDeletedExpiredDonations: res.modifiedCount, archivedIntake });
    } catch (err) {
      log.warn({ event: "retention_purge_error", err: err instanceof Error ? err.message : String(err) });
    } finally {
      running = false;
    }
  };

  const timer = setInterval(run, 24 * 60 * 60_000);
  timer.unref();
  return () => clearInterval(timer);
}
