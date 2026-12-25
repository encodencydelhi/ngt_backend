import { database } from "./store.ts";
import { log } from "./log.ts";

interface CallCount { _id: string; calls: number; }
const counts = () => database().collection<CallCount>("ngt_provider_call_budget");

/** Atomically reserves one provider attempt against shared day and month ceilings. Failed calls count too. */
export async function reserveProviderCall(provider: string, purpose: string, dailyLimit: number, monthlyLimit: number): Promise<boolean> {
  const day = new Date().toISOString().slice(0, 10);
  const month = day.slice(0, 7);
  const monthId = `${provider}:${purpose}:${month}`;
  const dayId = `${provider}:${purpose}:${day}`;
  let monthReserved = false;
  try {
    const monthly = await counts().updateOne({ _id: monthId, calls: { $lt: monthlyLimit } }, { $inc: { calls: 1 } }, { upsert: true });
    if (!monthly.modifiedCount && !monthly.upsertedCount) {
      log.warn({ event: "provider_call_budget_exhausted", provider, purpose, period: "month" });
      return false;
    }
    monthReserved = true;
    const daily = await counts().updateOne({ _id: dayId, calls: { $lt: dailyLimit } }, { $inc: { calls: 1 } }, { upsert: true });
    if (daily.modifiedCount || daily.upsertedCount) {
      const [dayCount, monthCount] = await Promise.all([counts().findOne({ _id: dayId }), counts().findOne({ _id: monthId })]);
      log.info({ event: "provider_call_reserved", provider, purpose, dayCalls: dayCount?.calls, monthCalls: monthCount?.calls });
      return true;
    }
    await counts().updateOne({ _id: monthId }, { $inc: { calls: -1 } });
    log.warn({ event: "provider_call_budget_exhausted", provider, purpose, period: "day" });
    return false;
  } catch (error) {
    // Duplicate key means a capped document exists; other database failures fail closed as well.
    if (monthReserved) await counts().updateOne({ _id: monthId }, { $inc: { calls: -1 } }).catch(() => undefined);
    if (error && typeof error === "object" && "code" in error && error.code === 11000) return false;
    throw error;
  }
}
