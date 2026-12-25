import { randomUUID } from "node:crypto";
import { log } from "./log.ts";
import { OPENAI_MODELS } from "./openaiModels.ts";
import { database } from "./store.ts";

interface BudgetRecord {
  _id: string;
  date: string;
  calls: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  reservedCostUsd?: number;
  reservedReservationIds?: string[];
  settledReservationIds?: string[];
  costUnitVersion?: 2;
}

interface MonthlyBudget {
  _id: string;
  month: string;
  purpose: string;
  estimatedCostUsd: number;
  reservedCostUsd: number;
  reservedReservationIds?: string[];
  settledReservationIds?: string[];
}
interface BudgetReservation {
  _id: string;
  date: string;
  month: string;
  purpose: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  reservedCostUsd: number;
  state: "reserving" | "reserved" | "settling" | "settled" | "released";
  expiresAt: Date;
  actualPromptTokens?: number;
  actualCompletionTokens?: number;
  actualCostUsd?: number;
  settlementKind?: "actual" | "estimated";
}

interface BudgetLimits {
  dailyCalls?: number;
  dailyTokens?: number;
  monthlyCalls?: number;
  monthlyTokens?: number;
  dailyCostUsd?: number;
  monthlyCostUsd?: number;
}

const budgetCollection = () => database().collection<BudgetRecord>("ngt_openai_budget");
const monthlyCollection = () => database().collection<MonthlyBudget>("ngt_openai_budget_months");
const reservationCollection = () => database().collection<BudgetReservation>("ngt_openai_budget_reservations");

// USD per token at OpenAI's standard rates (per-million price / 1,000,000), from the model list in openaiModels.ts.
// `cached` is the rate for prompt tokens OpenAI reports as served from its prompt cache.
const MODEL_PRICING: Record<string, { input: number; cached?: number; output: number }> = Object.fromEntries(
  OPENAI_MODELS.map(model => [model.id, { input: model.input / 1e6, cached: model.cached / 1e6, output: model.output / 1e6 }]),
);

function getPricing(model: string) {
  return MODEL_PRICING[model] ?? MODEL_PRICING["gpt-6.2-sol"];
}

function estimateCost(model: string, promptTokens: number, completionTokens: number, cachedTokens = 0): number {
  const pricing = getPricing(model);
  const cached = Math.min(Math.max(cachedTokens, 0), promptTokens);
  return (promptTokens - cached) * pricing.input + cached * (pricing.cached ?? pricing.input) + completionTokens * pricing.output;
}

async function ensureMonthlyBudget(month: string, purpose: string): Promise<MonthlyBudget> {
  const collection = monthlyCollection();
  const id = `${month}:${purpose}`;
  let saved = await collection.findOne({ _id: id });
  if (saved) return saved;
  const legacy = await budgetCollection().aggregate([
    { $match: { _id: { $regex: `^${month}-\\d{2}:${purpose.replace(/[.*+?^${}()|[\\]\\\\]/g, "\\\\$&")}$` } } },
    { $group: { _id: null, estimatedCostUsd: { $sum: correctedCost } } },
  ]).toArray();
  try {
    await collection.updateOne({ _id: id }, { $setOnInsert: { month, purpose, estimatedCostUsd: legacy[0]?.estimatedCostUsd ?? 0, reservedCostUsd: 0 } }, { upsert: true });
  } catch (error) {
    if (!(error && typeof error === "object" && "code" in error && error.code === 11000)) throw error;
  }
  saved = await collection.findOne({ _id: id });
  if (!saved) throw new Error("OpenAI monthly budget record unavailable");
  return saved;
}

export interface OpenAIBudgetReservation {
  id: string;
  date: string;
  month: string;
  purpose: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  estimatedCostUsd: number;
}

async function reserveDaily(reservation: BudgetReservation, limit: number): Promise<boolean> {
  const id = `${reservation.date}:${reservation.purpose}`;
  try {
    const result = await budgetCollection().updateOne({
      _id: id, reservedReservationIds: { $ne: reservation._id },
      $expr: { $lte: [{ $add: [correctedCost, { $ifNull: ["$reservedCostUsd", 0] }, reservation.reservedCostUsd] }, limit] },
    }, [{ $set: {
      date: reservation.date,
      estimatedCostUsd: correctedCost,
      reservedCostUsd: { $add: [{ $ifNull: ["$reservedCostUsd", 0] }, reservation.reservedCostUsd] },
      reservedReservationIds: { $concatArrays: [{ $ifNull: ["$reservedReservationIds", []] }, [reservation._id]] },
      calls: { $ifNull: ["$calls", 0] }, promptTokens: { $ifNull: ["$promptTokens", 0] },
      completionTokens: { $ifNull: ["$completionTokens", 0] }, totalTokens: { $ifNull: ["$totalTokens", 0] }, costUnitVersion: 2,
    } }]);
    return result.modifiedCount === 1;
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === 11000) return false;
    throw error;
  }
}

async function reserveMonthly(reservation: BudgetReservation, limit: number): Promise<boolean> {
  const id = `${reservation.month}:${reservation.purpose}`;
  try {
    const result = await monthlyCollection().updateOne({
      _id: id, reservedReservationIds: { $ne: reservation._id },
      $expr: { $lte: [{ $add: [{ $ifNull: ["$estimatedCostUsd", 0] }, { $ifNull: ["$reservedCostUsd", 0] }, reservation.reservedCostUsd] }, limit] },
    }, [{ $set: {
      month: reservation.month, purpose: reservation.purpose,
      estimatedCostUsd: { $ifNull: ["$estimatedCostUsd", 0] },
      reservedCostUsd: { $add: [{ $ifNull: ["$reservedCostUsd", 0] }, reservation.reservedCostUsd] },
      reservedReservationIds: { $concatArrays: [{ $ifNull: ["$reservedReservationIds", []] }, [reservation._id]] },
    } }]);
    return result.modifiedCount === 1;
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === 11000) return false;
    throw error;
  }
}

async function applyReservationCounter(reservation: BudgetReservation, kind: "daily" | "monthly", actualCostUsd: number,
  actualPromptTokens: number, actualCompletionTokens: number) {
  const daily = kind === "daily";
  const collection = daily ? budgetCollection() : monthlyCollection();
  const bucketId = daily ? `${reservation.date}:${reservation.purpose}` : `${reservation.month}:${reservation.purpose}`;
  const result = await collection.updateOne({ _id: bucketId, reservedReservationIds: reservation._id }, [
    { $set: {
      reservedReservationIds: { $filter: { input: { $ifNull: ["$reservedReservationIds", []] }, cond: { $ne: ["$$this", reservation._id] } } },
      settledReservationIds: { $setUnion: [{ $ifNull: ["$settledReservationIds", []] }, [reservation._id]] },
      reservedCostUsd: { $max: [0, { $subtract: [{ $ifNull: ["$reservedCostUsd", 0] }, reservation.reservedCostUsd] }] },
      estimatedCostUsd: { $add: [daily ? correctedCost : { $ifNull: ["$estimatedCostUsd", 0] }, actualCostUsd] },
      ...(daily ? {
        date: reservation.date,
        calls: { $add: [{ $ifNull: ["$calls", 0] }, 1] },
        promptTokens: { $add: [{ $ifNull: ["$promptTokens", 0] }, actualPromptTokens] },
        completionTokens: { $add: [{ $ifNull: ["$completionTokens", 0] }, actualCompletionTokens] },
        totalTokens: { $add: [{ $ifNull: ["$totalTokens", 0] }, actualPromptTokens + actualCompletionTokens] }, costUnitVersion: 2,
      } : { month: reservation.month, purpose: reservation.purpose }),
    } },
  ]);
  if (result.modifiedCount) return;
  const alreadySettled = await collection.findOne({ _id: bucketId, settledReservationIds: reservation._id }, { projection: { _id: 1 } });
  if (!alreadySettled) throw new Error("OpenAI reservation counter is missing");
}

async function settleReservation(reservation: BudgetReservation, actualPromptTokens: number, actualCompletionTokens: number, kind: "actual" | "estimated") {
  if (reservation.state === "settled" || reservation.state === "released") return;
  if (reservation.state === "reserved") {
    const cost = estimateCost(reservation.model, actualPromptTokens, actualCompletionTokens);
    await reservationCollection().updateOne({ _id: reservation._id, state: "reserved" }, { $set: {
      state: "settling", actualPromptTokens, actualCompletionTokens, actualCostUsd: cost, settlementKind: kind,
    } });
  }
  const current = await reservationCollection().findOne({ _id: reservation._id });
  if (!current || current.state === "settled" || current.state === "released") return;
  if (current.state !== "settling" || current.actualCostUsd === undefined) throw new Error("OpenAI reservation cannot be settled");
  await applyReservationCounter(current, "daily", current.actualCostUsd, current.actualPromptTokens ?? 0, current.actualCompletionTokens ?? 0);
  await applyReservationCounter(current, "monthly", current.actualCostUsd, current.actualPromptTokens ?? 0, current.actualCompletionTokens ?? 0);
  await reservationCollection().updateOne({ _id: current._id, state: "settling" }, { $set: { state: "settled" } });
  log.info({ event: "openai_usage", purpose: current.purpose, model: current.model, promptTokens: current.actualPromptTokens,
    completionTokens: current.actualCompletionTokens, estimatedCostUsd: current.actualCostUsd, accounting: current.settlementKind });
}

async function releaseReservation(reservation: BudgetReservation) {
  const current = await reservationCollection().findOne({ _id: reservation._id });
  if (!current || current.state === "released" || current.state === "settled") return;
  await applyReservationCounter(current, "daily", 0, 0, 0).catch(error => {
    if (current.state === "reserving") return;
    throw error;
  });
  await applyReservationCounter(current, "monthly", 0, 0, 0).catch(error => {
    if (current.state === "reserving") return;
    throw error;
  });
  await reservationCollection().updateOne({ _id: current._id, state: { $in: ["reserving", "reserved"] } }, { $set: { state: "released" } });
}

async function settleExpiredReservations(purpose: string, now: Date) {
  const expired = await reservationCollection().find({ purpose, state: { $in: ["reserving", "reserved", "settling"] }, expiresAt: { $lte: now } }).limit(100).toArray();
  for (const item of expired) {
    if (item.state === "reserved") await settleReservation(item, item.promptTokens, item.completionTokens, "estimated");
    else await releaseReservation(item);
  }
}

export async function reserveOpenAIBudget(model: string, promptTokens: number, completionTokens: number, purpose: string,
  limits: Pick<BudgetLimits, "dailyCostUsd" | "monthlyCostUsd">): Promise<OpenAIBudgetReservation | null> {
  if (!limits.dailyCostUsd || !limits.monthlyCostUsd || promptTokens < 0 || completionTokens < 0) throw new Error("OpenAI budget reservation requires positive cost limits and token estimates");
  const now = new Date();
  await settleExpiredReservations(purpose, now);
  const date = now.toISOString().slice(0, 10), month = date.slice(0, 7);
  await ensureMonthlyBudget(month, purpose);
  await budgetCollection().updateOne({ _id: `${date}:${purpose}` }, { $setOnInsert: {
    date, calls: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0, estimatedCostUsd: 0, costUnitVersion: 2,
  } }, { upsert: true });
  const id = randomUUID();
  const reservation: BudgetReservation = { _id: id, date, month, purpose, model, promptTokens, completionTokens,
    reservedCostUsd: estimateCost(model, promptTokens, completionTokens), state: "reserving", expiresAt: new Date(now.getTime() + 5 * 60_000) };
  await reservationCollection().insertOne(reservation);
  try {
    if (!await reserveMonthly(reservation, limits.monthlyCostUsd)) {
      await reservationCollection().updateOne({ _id: id, state: "reserving" }, { $set: { state: "released" } });
      return null;
    }
    if (!await reserveDaily(reservation, limits.dailyCostUsd)) {
      await releaseReservation(reservation);
      return null;
    }
    const ready = await reservationCollection().updateOne({ _id: id, state: "reserving" }, { $set: { state: "reserved" } });
    if (!ready.modifiedCount) {
      await releaseReservation(reservation);
      return null;
    }
    return { id, date, month, purpose, model, promptTokens, completionTokens, estimatedCostUsd: reservation.reservedCostUsd };
  } catch (error) {
    await releaseReservation(reservation).catch(() => undefined);
    throw error;
  }
}

export async function reconcileOpenAIBudget(reservation: OpenAIBudgetReservation, promptTokens: number, completionTokens: number): Promise<void> {
  const saved = await reservationCollection().findOne({ _id: reservation.id });
  if (saved) await settleReservation(saved, promptTokens, completionTokens, "actual");
}

export async function abandonOpenAIBudget(reservation: OpenAIBudgetReservation): Promise<void> {
  const saved = await reservationCollection().findOne({ _id: reservation.id });
  if (saved) await settleReservation(saved, saved.promptTokens, saved.completionTokens, "estimated");
}

export async function releaseOpenAIBudget(reservation: OpenAIBudgetReservation): Promise<void> {
  const saved = await reservationCollection().findOne({ _id: reservation.id });
  if (saved) await releaseReservation(saved);
}

// Earlier records divided per-token USD prices by 1000 a second time.
// Preserve their counters and normalize legacy costs when reading or incrementing them.
const costInUsd = (record: BudgetRecord | null) => record
  ? record.estimatedCostUsd * (record.costUnitVersion === 2 ? 1 : 1000) : 0;
const correctedCost = { $cond: [
  { $eq: ["$costUnitVersion", 2] },
  { $ifNull: ["$estimatedCostUsd", 0] },
  { $multiply: [{ $ifNull: ["$estimatedCostUsd", 0] }, 1000] },
] };
export async function recordOpenAIUsage(
  model: string,
  promptTokens: number,
  completionTokens: number,
  purpose: string,
  cachedTokens = 0
): Promise<void> {
  const today = new Date().toISOString().split("T")[0];
  const month = today.slice(0, 7);
  const id = `${today}:${purpose}`;
  const totalTokens = promptTokens + completionTokens;
  const cost = estimateCost(model, promptTokens, completionTokens, cachedTokens);

  try {
    // Initialize from existing daily history before appending this call, so older records stay in the monthly ceiling.
    await ensureMonthlyBudget(month, purpose);
    await budgetCollection().updateOne(
      { _id: id },
      [{ $set: {
        date: today,
        calls: { $add: [{ $ifNull: ["$calls", 0] }, 1] },
        promptTokens: { $add: [{ $ifNull: ["$promptTokens", 0] }, promptTokens] },
        completionTokens: { $add: [{ $ifNull: ["$completionTokens", 0] }, completionTokens] },
        totalTokens: { $add: [{ $ifNull: ["$totalTokens", 0] }, totalTokens] },
        estimatedCostUsd: { $add: [correctedCost, cost] },
        costUnitVersion: 2,
      } }],
      { upsert: true }
    );
    await monthlyCollection().updateOne({ _id: `${month}:${purpose}` }, { $inc: { estimatedCostUsd: cost } });
  } catch (error) {
    log.warn({ event: "openai_budget_record_failed", purpose, error: error instanceof Error ? error.message : String(error) });
  }

  log.info({ event: "openai_usage", purpose, model, promptTokens, cachedTokens, completionTokens, totalTokens, estimatedCostUsd: cost });
}

export async function checkOpenAIBudget(purpose: string, limits: BudgetLimits = {}): Promise<{ allowed: boolean; reason?: string }> {
  const today = new Date().toISOString().split("T")[0];
  const month = today.slice(0, 7);

  const [todayRecord, monthRecord, monthly] = await Promise.all([
    budgetCollection().findOne({ _id: `${today}:${purpose}` }),
    budgetCollection().aggregate([
      { $match: { _id: { $regex: `^${month}-\\d{2}:${purpose.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$` } } },
      { $group: { _id: null, calls: { $sum: "$calls" }, totalTokens: { $sum: "$totalTokens" }, estimatedCostUsd: { $sum: correctedCost } } },
    ]).toArray(),
    ensureMonthlyBudget(month, purpose),
  ]);

  const todayCalls = todayRecord?.calls ?? 0;
  const todayTokens = (todayRecord?.totalTokens ?? 0);
  const todayCost = costInUsd(todayRecord) + (todayRecord?.reservedCostUsd ?? 0);
  const monthCalls = monthRecord[0]?.calls ?? 0;
  const monthTokens = monthRecord[0]?.totalTokens ?? 0;
  const monthCost = monthly.estimatedCostUsd + monthly.reservedCostUsd;

  if (limits.dailyCalls && todayCalls >= limits.dailyCalls) {
    return { allowed: false, reason: `Daily call limit exceeded (${todayCalls}/${limits.dailyCalls})` };
  }
  if (limits.dailyTokens && todayTokens >= limits.dailyTokens) {
    return { allowed: false, reason: `Daily token limit exceeded (${todayTokens}/${limits.dailyTokens})` };
  }
  if (limits.dailyCostUsd && todayCost >= limits.dailyCostUsd) {
    return { allowed: false, reason: `Daily cost limit exceeded ($${todayCost.toFixed(4)}/$${limits.dailyCostUsd})` };
  }
  if (limits.monthlyCalls && monthCalls >= limits.monthlyCalls) {
    return { allowed: false, reason: `Monthly call limit exceeded (${monthCalls}/${limits.monthlyCalls})` };
  }
  if (limits.monthlyTokens && monthTokens >= limits.monthlyTokens) {
    return { allowed: false, reason: `Monthly token limit exceeded (${monthTokens}/${limits.monthlyTokens})` };
  }
  if (limits.monthlyCostUsd && monthCost >= limits.monthlyCostUsd) {
    return { allowed: false, reason: `Monthly cost limit exceeded ($${monthCost.toFixed(4)}/$${limits.monthlyCostUsd})` };
  }

  return { allowed: true };
}

export async function getOpenAIUsageStats(purpose?: string, days = 30): Promise<BudgetRecord[]> {
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().split("T")[0];
  const match: Record<string, unknown> = { date: { $gte: cutoff } };
  if (purpose) match._id = { $regex: `:${purpose}$` };

  return (await budgetCollection()
    .find(match)
    .sort({ date: -1 })
    .toArray()).map(row => ({ ...row, estimatedCostUsd: costInUsd(row), costUnitVersion: 2 }));
}

export async function getOpenAIBudgetSummary(): Promise<{
  today: { calls: number; tokens: number; cost: number };
  month: { calls: number; tokens: number; cost: number };
}> {
  const today = new Date().toISOString().split("T")[0];
  const monthStart = today.slice(0, 7) + "-";

  const [todayStats, monthStats] = await Promise.all([
    budgetCollection()
      .find({ _id: { $regex: `^${today}:` } })
      .toArray(),
    budgetCollection()
      .find({ _id: { $regex: `^${monthStart}` } })
      .toArray(),
  ]);

  const sum = (records: BudgetRecord[]) => records.reduce(
    (acc, r) => ({
      calls: acc.calls + r.calls,
      tokens: acc.tokens + r.totalTokens,
      cost: acc.cost + costInUsd(r),
    }),
    { calls: 0, tokens: 0, cost: 0 }
  );

  return {
    today: sum(todayStats),
    month: sum(monthStats),
  };
}
