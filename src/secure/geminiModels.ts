/*
 * Gemini text models that Admin → Settings → Keys & integrations offers for the SEO audit's second AI provider, with
 * Google's paid-tier prices in USD per 1M tokens (prompts up to 200k), as listed on aistudio.google.com/docs/pricing
 * on 24 Dec 2026. Not offered: deprecated or shut-down models (gemini-2.5-pro and gemini-2.5-flash now reroute to
 * newer models), and image, audio, live and embedding models. Update this list when Google adds or retires a model.
 */

export interface GeminiModel {
  id: string;
  family: "Gemini 4" | "Gemini 3" | "Gemini 2.5";
  note: string;
  input: number;
  output: number;
}

// gemini-2.5-flash, the earlier default, now reroutes here
export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

export const GEMINI_MODELS: readonly GeminiModel[] = [
  { id: "gemini-4-carbon", family: "Gemini 4", note: "Carbon, most capable", input: 4, output: 20 },
  { id: "gemini-4-neon", family: "Gemini 4", note: "Neon", input: 3, output: 15 },
  { id: "gemini-4-hydrogen", family: "Gemini 4", note: "Hydrogen", input: 1.5, output: 7.5 },
  { id: "gemini-helium", family: "Gemini 4", note: "Helium", input: 1.5, output: 7.5 },
  { id: "gemini-3.1-pro-preview", family: "Gemini 3", note: "Pro, preview", input: 2, output: 12 },
  { id: "gemini-3.8-flash", family: "Gemini 3", note: "Flash, newest; price doubles on 1 Jan 2027", input: 0.75, output: 3.75 },
  { id: "gemini-3.6-flash", family: "Gemini 3", note: "Flash; price doubles on 1 Jan 2027", input: 0.75, output: 3.75 },
  { id: "gemini-3-flash-preview", family: "Gemini 3", note: "Flash, preview", input: 0.5, output: 3 },
  { id: "gemini-3.5-flash-lite", family: "Gemini 3", note: "Flash-Lite, fast and low cost", input: 0.3, output: 2.5 },
  { id: "gemini-3.1-flash-lite", family: "Gemini 3", note: "Flash-Lite", input: 0.25, output: 1.5 },
  { id: "gemini-2.5-flash-lite", family: "Gemini 2.5", note: "Flash-Lite, cheapest", input: 0.1, output: 0.4 },
];

const byId = new Map(GEMINI_MODELS.map(model => [model.id, model]));
export const geminiModel = (id: string) => byId.get(id);
