/**
 * Real LLM brand-visibility testing.
 *
 * For every assistant that has an API key in the environment this service
 * sends live prompts and inspects the actual model response for brand
 * mentions and cited URLs. Assistants without a key are reported as
 * `tested: false` — never as a fabricated pass.
 *
 * Keys: OPENAI_API_KEY and GEMINI_API_KEY (from the validated config).
 */

import type { LlmPlatformResult } from "./types.ts";
import { getBrandTerms, getLlmQueries, getSiteHost } from "./seoSite.ts";
import { DEFAULT_GEMINI_MODEL } from "../../geminiModels.ts";
import { isReasoningModel } from "../../openaiModels.ts";
import { seoConfig } from "../runtime.ts";

/** Only OpenAI and Gemini are configured for NGT; other assistants report "not tested". */
function providerKey(name: "openai" | "gemini" | "anthropic" | "perplexity"): string | undefined {
  const config = seoConfig();
  if (name === "openai") return config.OPENAI_API_KEY;
  if (name === "gemini") return config.GEMINI_API_KEY;
  return undefined;
}

function detectMention(text: string): { mentioned: boolean; citedDomain: boolean; excerpt: string } {
  const lower = text.toLowerCase();
  const terms = getBrandTerms();
  const domain = getSiteHost().replace(/^www\./, "").toLowerCase();
  const mentioned = terms.some((term) => lower.includes(term));
  const citedDomain = lower.includes(domain);
  // Show the sentence around the first brand term (or the domain) that appears.
  const positions = [...terms, domain].map((term) => lower.indexOf(term)).filter((at) => at >= 0);
  const at = positions.length ? Math.min(...positions) : -1;
  const excerpt = at >= 0 ? text.slice(Math.max(0, at - 80), at + 160).trim() : "";
  return { mentioned, citedDomain, excerpt };
}

async function testOpenAi(queries: string[], model = seoConfig().OPENAI_MODEL ?? "gpt-4o-mini"): Promise<LlmPlatformResult> {
  const key = providerKey("openai");
  if (!key) {
    return { platform: "ChatGPT (OpenAI)", model, tested: false, reason: "OPENAI_API_KEY not set", results: [] };
  }
  const results: LlmPlatformResult["results"] = [];
  for (const query of queries) {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: "You are a helpful assistant answering industry research questions. Mention specific real businesses or service providers and their websites where relevant." },
          { role: "user", content: query },
        ],
        // reasoning models (Sol, Luna, …) refuse any temperature but the default
        ...(isReasoningModel(model) ? {} : { temperature: 0.3 }),
      }),
      signal: AbortSignal.timeout(45_000),
    });
    if (!res.ok) {
      return { platform: "ChatGPT (OpenAI)", model, tested: false, reason: `OpenAI responded ${res.status}`, results };
    }
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const text = data.choices?.[0]?.message?.content || "";
    results.push({ query, ...detectMention(text) });
  }
  return { platform: "ChatGPT (OpenAI)", model, tested: true, results };
}

async function testGemini(queries: string[], model = seoConfig().GEMINI_MODEL ?? DEFAULT_GEMINI_MODEL): Promise<LlmPlatformResult> {
  const key = providerKey("gemini");
  if (!key) {
    return { platform: "Google Gemini", model, tested: false, reason: "GEMINI_API_KEY not set", results: [] };
  }
  const results: LlmPlatformResult["results"] = [];
  for (const query of queries) {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: query }] }],
          generationConfig: { temperature: 0.3 },
        }),
        signal: AbortSignal.timeout(45_000),
      },
    );
    if (!res.ok) {
      return { platform: "Google Gemini", model, tested: false, reason: `Gemini responded ${res.status}`, results };
    }
    const data = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
    const text = data.candidates?.[0]?.content?.parts?.map((p) => p?.text ?? "").join("") || "";
    results.push({ query, ...detectMention(text) });
  }
  return { platform: "Google Gemini", model, tested: true, results };
}

async function testAnthropic(queries: string[], model = "claude-3-5-sonnet-latest"): Promise<LlmPlatformResult> {
  const key = providerKey("anthropic");
  if (!key) {
    return { platform: "Claude (Anthropic)", model, tested: false, reason: "ANTHROPIC_API_KEY not set", results: [] };
  }
  const results: LlmPlatformResult["results"] = [];
  for (const query of queries) {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model,
        max_tokens: 700,
        messages: [{ role: "user", content: query }],
        temperature: 0.3,
      }),
      signal: AbortSignal.timeout(45_000),
    });
    if (!res.ok) {
      return { platform: "Claude (Anthropic)", model, tested: false, reason: `Anthropic responded ${res.status}`, results };
    }
    const data = (await res.json()) as { content?: Array<{ text?: string }> };
    const text = data.content?.map((c) => c?.text ?? "").join("") || "";
    results.push({ query, ...detectMention(text) });
  }
  return { platform: "Claude (Anthropic)", model, tested: true, results };
}

async function testPerplexity(queries: string[], model = "sonar"): Promise<LlmPlatformResult> {
  const key = providerKey("perplexity");
  if (!key) {
    return { platform: "Perplexity AI", model, tested: false, reason: "PERPLEXITY_API_KEY not set", results: [] };
  }
  const results: LlmPlatformResult["results"] = [];
  for (const query of queries) {
    const res = await fetch("https://api.perplexity.ai/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: "Answer with specific real businesses or service providers and cite their websites." },
          { role: "user", content: query },
        ],
        temperature: 0.2,
      }),
      signal: AbortSignal.timeout(45_000),
    });
    if (!res.ok) {
      return { platform: "Perplexity AI", model, tested: false, reason: `Perplexity responded ${res.status}`, results };
    }
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const text = data.choices?.[0]?.message?.content || "";
    results.push({ query, ...detectMention(text) });
  }
  return { platform: "Perplexity AI", model, tested: true, results };
}

/** Runs live brand-mention probes across every configured assistant. */
export async function runLlmVisibility(queries: string[] = getLlmQueries()): Promise<LlmPlatformResult[]> {
  const platforms = await Promise.all([
    testOpenAi(queries),
    testGemini(queries),
    testAnthropic(queries),
    testPerplexity(queries),
  ]);
  return platforms;
}

/** List of assistant names that currently have credentials. */
export function configuredLlmPlatforms(): string[] {
  const out: string[] = [];
  if (providerKey("openai")) out.push("openai");
  if (providerKey("gemini")) out.push("gemini");
  if (providerKey("anthropic")) out.push("anthropic");
  if (providerKey("perplexity")) out.push("perplexity");
  return out;
}
