/*
 * OpenAI text models that Admin → Settings → Keys & integrations offers for the main and fast model, with OpenAI's
 * standard prices in USD per 1M tokens (short context), as listed on developers.openai.com/api/docs/pricing on
 * 24 Dec 2026. The budget (openaiBudget.ts) uses the same prices.
 *
 * - reasoning: accepts `reasoning_effort` and only the default temperature. The older GPT-4 models are the reverse,
 *   so callers ask `isReasoningModel()` before sending either parameter.
 * - Not offered: "pro" models (Responses API only, about 15x the price) and specialized models (cyber, law,
 *   healthcare, life sciences). Update this list when OpenAI adds or retires a model.
 */

export interface OpenAIModel {
  id: string;
  family: "GPT-6" | "GPT-5" | "GPT-4";
  note: string;
  input: number;
  cached: number;
  output: number;
  reasoning: boolean;
}

export const OPENAI_MODELS: readonly OpenAIModel[] = [
  { id: "gpt-6.3-astra", family: "GPT-6", note: "Astra, most capable", input: 8, cached: 0.4, output: 40, reasoning: true },
  { id: "gpt-6.2-astra", family: "GPT-6", note: "Astra", input: 8, cached: 0.4, output: 40, reasoning: true },
  { id: "gpt-6-astra", family: "GPT-6", note: "Astra", input: 10, cached: 1, output: 50, reasoning: true },
  { id: "gpt-6.2-sol", family: "GPT-6", note: "Sol, balanced", input: 2, cached: 0.1, output: 10, reasoning: true },
  { id: "gpt-6.1-sol", family: "GPT-6", note: "Sol", input: 2, cached: 0.1, output: 10, reasoning: true },
  { id: "gpt-6-sol", family: "GPT-6", note: "Sol", input: 2, cached: 0.2, output: 10, reasoning: true },
  { id: "gpt-6.1-terra", family: "GPT-6", note: "Terra, efficient", input: 1, cached: 0.05, output: 5, reasoning: true },
  { id: "gpt-6-luna", family: "GPT-6", note: "Luna, fastest and cheapest", input: 0.1, cached: 0.01, output: 0.5, reasoning: true },
  { id: "gpt-5.6-sol", family: "GPT-5", note: "Sol, previous generation", input: 5, cached: 0.5, output: 30, reasoning: true },
  { id: "gpt-5.6-terra", family: "GPT-5", note: "Terra, previous generation", input: 2, cached: 0.2, output: 12, reasoning: true },
  { id: "gpt-5.6-luna", family: "GPT-5", note: "Luna, previous generation", input: 0.2, cached: 0.02, output: 1.2, reasoning: true },
  { id: "gpt-5.5", family: "GPT-5", note: "previous generation", input: 5, cached: 0.5, output: 30, reasoning: true },
  { id: "gpt-5.4", family: "GPT-5", note: "previous generation", input: 2.5, cached: 0.25, output: 15, reasoning: true },
  { id: "gpt-5.4-mini", family: "GPT-5", note: "mini", input: 0.75, cached: 0.075, output: 4.5, reasoning: true },
  { id: "gpt-5.4-nano", family: "GPT-5", note: "nano", input: 0.2, cached: 0.02, output: 1.25, reasoning: true },
  { id: "gpt-5.2", family: "GPT-5", note: "older", input: 1.75, cached: 0.175, output: 14, reasoning: true },
  { id: "gpt-5.1", family: "GPT-5", note: "older", input: 1.25, cached: 0.125, output: 10, reasoning: true },
  { id: "gpt-4.1", family: "GPT-4", note: "older, no reasoning", input: 2, cached: 0.5, output: 8, reasoning: false },
  { id: "gpt-4.1-mini", family: "GPT-4", note: "older, no reasoning", input: 0.4, cached: 0.1, output: 1.6, reasoning: false },
  { id: "gpt-4o", family: "GPT-4", note: "older, no reasoning", input: 2.5, cached: 1.25, output: 10, reasoning: false },
  { id: "gpt-4o-mini", family: "GPT-4", note: "older, no reasoning", input: 0.15, cached: 0.075, output: 0.6, reasoning: false },
];

const byId = new Map(OPENAI_MODELS.map(model => [model.id, model]));

export const openaiModel = (id: string) => byId.get(id);

/** A model id set by hand in .env and not listed here is treated like the current models: a reasoning model. */
export const isReasoningModel = (id: string) => byId.get(id)?.reasoning ?? true;

const usd = (value: number) => "$" + (value >= 1 ? (Number.isInteger(value) ? String(value) : value.toFixed(2)) : value.toFixed(value < 0.1 ? 3 : 2));

/** "$2 / $10": input and output price per 1M tokens, for the admin model picker. */
export const priceText = (input: number, output: number) => usd(input) + " / " + usd(output);

/** One choice in the admin model picker: id, a short note, the price, under its family heading. */
export const modelOption = (model: { id: string; family: string; note: string; input: number; output: number }) =>
  ({ value: model.id, label: model.id, group: model.family, note: model.note, price: priceText(model.input, model.output) });
