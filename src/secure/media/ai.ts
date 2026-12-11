import { env } from "./deps.ts";
import { logger } from "./deps.ts";
import type { IMediaFeedSettings } from "./model.ts";
import { DEFAULT_AI_INSTRUCTIONS, clip } from "./text.ts";

/**
 * Media Feed AI check: is a found post / article really about Namo Gange Trust (or its programmes), and is its tone
 * negative? The instructions are Admin → Media Feed → Settings → AI check (versioned); the admin's own show / hide
 * decisions go along as examples, so the check learns from them. The rules that decide what goes live stay in code
 * (mediaFeed.sync.ts): the AI only gives a verdict.
 */
export interface AiInput {
  id: string;
  title: string;
  source?: string;
  text?: string;
  url: string;
}

export interface AiVerdict {
  id: string;
  relevant: boolean;
  tone: "positive" | "neutral" | "negative";
  note: string;
}

const TONES = new Set(["positive", "neutral", "negative"]);

export const aiAvailable = () => Boolean(env.OPENAI_API_KEY);

export async function judge(items: AiInput[], settings: IMediaFeedSettings): Promise<Map<string, AiVerdict>> {
  const out = new Map<string, AiVerdict>();
  if (!items.length || !env.OPENAI_API_KEY || !settings.ai?.enabled) return out;

  const lessons = (settings.ai.lessons ?? []).slice(-30).map((l) => `- ${l.decision === "show" ? "KEEP" : "NOT ABOUT US / HIDE"}: "${clip(l.title, 140)}"${l.sourceName ? ` (${l.sourceName})` : ""}`);
  const system = [
    "You check items found online for a company's website media page.",
    (settings.ai.instructions || DEFAULT_AI_INSTRUCTIONS).trim(),
    lessons.length ? `The admin's earlier decisions (follow the same judgement):\n${lessons.join("\n")}` : "",
    'For EVERY item return: id, relevant (true only if it is about the company), tone ("positive" | "neutral" | "negative"), note (under 100 characters, why).',
    'Read Hindi, Hinglish and English. Return JSON: {"items":[{"id":"","relevant":true,"tone":"neutral","note":""}]}',
  ].filter(Boolean).join("\n\n");

  // the batches do not depend on each other: they are checked at the same time (3 at most)
  const starts = Array.from({ length: Math.ceil(items.length / 15) }, (_, n) => n * 15);
  const runBatch = async (i: number) => {
    const batch = items.slice(i, i + 15).map((it) => ({ id: it.id, title: clip(it.title, 300), source: it.source, url: it.url, text: clip(it.text, 1200) }));
    try {
      const res = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: env.OPENAI_MODEL,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: system },
            { role: "user", content: JSON.stringify({ items: batch }) },
          ],
        }),
        signal: AbortSignal.timeout(90_000),
      });
      if (!res.ok) throw new Error(`OpenAI answered ${res.status}`);
      const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
      const parsed = JSON.parse(body.choices?.[0]?.message?.content || "{}") as { items?: unknown[] };
      const known = new Set(batch.map((b) => b.id));
      for (const row of parsed.items ?? []) {
        const r = row as Record<string, unknown>;
        const id = typeof r.id === "string" ? r.id : "";
        if (!known.has(id) || out.has(id)) continue;
        const tone = String(r.tone ?? "neutral").toLowerCase();
        out.set(id, {
          id,
          relevant: r.relevant === true,
          tone: (TONES.has(tone) ? tone : "neutral") as AiVerdict["tone"],
          note: typeof r.note === "string" ? r.note.trim().slice(0, 160) : "",
        });
      }
    } catch (error) {
      // no verdict: the item waits for review instead of going live unchecked
      logger.warn(`[mediaFeed] AI check failed: ${(error as Error).message}`);
    }
  };
  for (let n = 0; n < starts.length; n += 3) await Promise.all(starts.slice(n, n + 3).map(runBatch));
  return out;
}
