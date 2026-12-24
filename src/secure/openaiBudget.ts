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
  costUnitVersion?: 2;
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
  const id = `${today}:${purpose}`;
  const totalTokens = promptTokens + completionTokens;
  const cost = estimateCost(model, promptTokens, completionTokens, cachedTokens);

  try {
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
  } catch (error) {
    log.warn({ event: "openai_budget_record_failed", purpose, error: error instanceof Error ? error.message : String(error) });
  }

  log.info({ event: "openai_usage", purpose, model, promptTokens, cachedTokens, completionTokens, totalTokens, estimatedCostUsd: cost });
}

export async function checkOpenAIBudget(purpose: string, limits: BudgetLimits = {}): Promise<{ allowed: boolean; reason?: string }> {
  const today = new Date().toISOString().split("T")[0];
  const month = today.slice(0, 7);

  const [todayRecord, monthRecord] = await Promise.all([
    budgetCollection().findOne({ _id: `${today}:${purpose}` }),
    budgetCollection().aggregate([
      { $match: { _id: { $regex: `^${month}-\\d{2}:${purpose.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$` } } },
      { $group: { _id: null, calls: { $sum: "$calls" }, totalTokens: { $sum: "$totalTokens" }, estimatedCostUsd: { $sum: correctedCost } } },
    ]).toArray(),
  ]);

  const todayCalls = todayRecord?.calls ?? 0;
  const todayTokens = (todayRecord?.totalTokens ?? 0);
  const todayCost = costInUsd(todayRecord);
  const monthCalls = monthRecord[0]?.calls ?? 0;
  const monthTokens = monthRecord[0]?.totalTokens ?? 0;
  const monthCost = monthRecord[0]?.estimatedCostUsd ?? 0;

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
