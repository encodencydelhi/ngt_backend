// AI content and picture authenticity checks, and the "humanize" rewrite (ported from the Moksha Sewa audit).
// Scores marked "heuristic" are measured from a fixed phrase list; "ai_model" scores are an AI model's estimate.
// Nothing here writes to the website: suggestions are applied through the normal, logged fix endpoint.
import { z } from "zod";
import { aiAvailable, asData, generateAiJson } from "./ai.ts";
import { readAiCheck } from "./audit/aiImageEvidence.ts";
import { isGenericAlt } from "./audit/altText.ts";
import { type CrawlResult, crawlRoute } from "./audit/crawler.service.ts";
import { getSiteDescription, getSiteName, getSiteOrigin, isAuditedOrigin } from "./audit/seoSite.ts";
import { FixError, toCleanPath } from "./fixes.ts";
import { aiImageChecks, auditSnapshots, imageAlts, liveSnapshot } from "./store.ts";

const ROBOTIC_CLICHES = ["in today's digital age", "delve into", "furthermore", "moreover", "a testament to", "in conclusion", "navigating the complexities", "beacon of hope", "tapestry of", "embark on a journey", "game-changer", "vital role", "plethora of", "it is worth noting", "seamlessly"];

export function clicheAiScore(text: string): { score: number; found: string[] } {
  const lower = text.toLowerCase();
  const found = ROBOTIC_CLICHES.filter((c) => lower.includes(c));
  const words = Math.max(1, lower.split(/\s+/).filter(Boolean).length);
  const hits = ROBOTIC_CLICHES.reduce((n, c) => n + (lower.split(c).length - 1), 0);
  return { score: Math.min(95, Math.round((hits / (words / 100)) * 30)), found };
}

const cleanText = (v: string | null | undefined, max: number) => {
  const t = (v ?? "").replace(/<[^>]*>/g, " ").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return t ? t.slice(0, max) : undefined;
};

async function imageLookup(srcs: string[]) {
  const [checks, alts] = await Promise.all([
    srcs.length ? aiImageChecks().find({ src: { $in: srcs } }).limit(2000).toArray() : Promise.resolve([]),
    srcs.length ? imageAlts().find({ _id: { $in: srcs } }).limit(2000).toArray() : Promise.resolve([]),
  ]);
  return { check: new Map(checks.map((c) => [c.src, readAiCheck(c)])), alt: new Map(alts.filter((a) => a.alt.trim()).map((a) => [a._id, a.alt])) };
}

function imagesOf(crawl: CrawlResult, lookup: Awaited<ReturnType<typeof imageLookup>>) {
  return (crawl.images ?? [])
    .filter((img) => img.src && !img.src.startsWith("data:"))
    .map((img) => {
      const src = img.src ?? "";
      let abs = src;
      try {
        abs = new URL(src, crawl.url).toString();
      } catch {
        // keep the raw value
      }
      const alt = (img.alt ?? "").trim();
      const check = lookup.check.get(abs);
      const savedAlt = lookup.alt.has(src) || lookup.alt.has(abs);
      const decorative = Boolean(img.isDecorative);
      const status = decorative ? "decorative" : !alt ? "missing_alt" : isGenericAlt(alt) ? "generic_alt" : "ok";
      const aiSuspect = Boolean(check?.provenAi || check?.likely);
      return {
        src: abs,
        alt,
        hasAlt: Boolean(alt),
        isAiSuspect: aiSuspect,
        isDecorative: decorative,
        savedAlt,
        status: aiSuspect ? "ai_suspect" : status,
        liveStatus: status,
        aiJudged: Boolean(check?.judged),
        ...(aiSuspect ? { reason: check?.provenAi ? "The file says it was made by AI." : `An AI model estimates ${check?.likelihood}% that it is AI-made.`, recommendation: "Use a real photo of the Trust's work where possible." } : {}),
        ...(status === "missing_alt" ? { recommendation: "Add a short, literal description as alt text." } : status === "generic_alt" ? { recommendation: "Replace the generic alt text with what the picture shows." } : {}),
      };
    });
}

const eeatReply = z.object({
  aiScore: z.coerce.number().min(0).max(100),
  originalityScore: z.coerce.number().min(0).max(100).optional(),
  verdict: z.string().max(300).optional(),
  eeatReasons: z.array(z.string().max(400)).max(10).optional(),
  flaggedPhrases: z.array(z.string().max(400)).max(20).optional(),
  humanizationGuide: z.array(z.string().max(400)).max(10).optional(),
});

export async function scanPageLive(target: string) {
  let path = target.trim() || "/";
  if (/^https?:\/\//i.test(path)) {
    if (!isAuditedOrigin(path)) throw new FixError(400, `Only pages of ${getSiteOrigin()} can be scanned.`);
    path = new URL(path).pathname;
  }
  path = toCleanPath(path);
  const crawl = await crawlRoute(getSiteOrigin(), path);
  if (!crawl.ok) throw new FixError(422, `The page answered ${crawl.httpStatus ?? "nothing"}, so there is nothing to scan.`);
  const text = (crawl.bodyText ?? "").replace(/\s+/g, " ").trim();
  const lookup = await imageLookup((crawl.images ?? []).map((i) => i.src ?? "").filter(Boolean));
  const images = imagesOf(crawl, lookup);
  const heuristic = clicheAiScore(text);
  let aiScore = heuristic.score;
  let originalityScore = 100 - heuristic.score;
  let verdict = heuristic.found.length ? "Robotic phrasing detected" : "No robotic phrasing detected";
  let eeatReasons = heuristic.found.length ? [`Found ${heuristic.found.length} robotic transition phrase(s) that weaken the human voice.`] : [];
  let flaggedPhrases = [...heuristic.found];
  let humanizationGuide = heuristic.found.map((c) => `Rewrite the phrase "${c}" in plain, specific language.`);
  let scoreSource: "ai_model" | "heuristic" = "heuristic";
  const sample = text.slice(0, 3500);
  if (aiAvailable() && sample.length > 80) {
    const out = await generateAiJson(
      `You are a Google EEAT auditor reviewing a page of ${getSiteName()} (${getSiteDescription()}).
${asData("page_text", sample)}
Return JSON: {"aiScore": 0-100 (probability the copy is template AI text without first-hand experience), "originalityScore": 0-100, "verdict": short verdict, "eeatReasons": 3 specific reasons on Experience, Expertise, Authoritativeness and Trustworthiness for a charitable trust, "flaggedPhrases": up to 5 robotic phrases quoted from the text, "humanizationGuide": 2-3 actionable recommendations}`,
      eeatReply,
    );
    if (out) {
      scoreSource = "ai_model";
      aiScore = Math.round(out.aiScore);
      originalityScore = Math.round(out.originalityScore ?? 100 - aiScore);
      verdict = cleanText(out.verdict, 200) ?? verdict;
      if (out.eeatReasons?.length) eeatReasons = out.eeatReasons.map((x) => cleanText(x, 300) ?? "").filter(Boolean).slice(0, 6);
      if (out.flaggedPhrases?.length) flaggedPhrases = Array.from(new Set([...flaggedPhrases, ...out.flaggedPhrases.map((x) => cleanText(x, 300) ?? "").filter(Boolean)])).slice(0, 10);
      if (out.humanizationGuide?.length) humanizationGuide = out.humanizationGuide.map((x) => cleanText(x, 300) ?? "").filter(Boolean).slice(0, 6);
    }
  }
  return {
    pageUrl: crawl.url,
    route: path,
    title: crawl.title ?? "",
    metaDescription: crawl.metaDescription ?? "",
    wordCount: text.split(/\s+/).filter(Boolean).length,
    h1: crawl.h1,
    h2: crawl.h2,
    images: images.slice(0, 100),
    imageTotals: {
      total: images.length,
      missingAlt: images.filter((i) => i.liveStatus === "missing_alt").length,
      genericAlt: images.filter((i) => i.liveStatus === "generic_alt").length,
      aiSuspect: images.filter((i) => i.isAiSuspect).length,
      aiChecked: images.filter((i) => i.aiJudged).length,
      savedAltWaiting: images.filter((i) => i.savedAlt && i.liveStatus !== "ok").length,
      decorative: images.filter((i) => i.isDecorative).length,
    },
    aiScore,
    originalityScore,
    isAiDetected: aiScore > 50,
    verdict,
    eeatReasons,
    flaggedPhrases,
    humanizationGuide,
    sampleText: sample,
    analyzedAt: new Date().toISOString(),
    scoreSource,
  };
}

/** Every page of the latest audit, scored from its stored text (no new requests, no AI calls) */
export async function scanEntireSite() {
  const snap = await auditSnapshots().findOne(liveSnapshot, { sort: { createdAt: -1 }, projection: { crawls: 1 } });
  if (!snap) throw new FixError(404, "No live audit has been run yet. Run an audit first.");
  const crawls = snap.crawls.filter((c) => c.ok && (c.httpStatus ?? 200) < 400);
  const srcs = crawls.flatMap((c) => (c.images ?? []).map((i) => {
    try {
      return new URL(i.src ?? "", c.url).toString();
    } catch {
      return "";
    }
  })).filter(Boolean);
  const lookup = await imageLookup(Array.from(new Set(srcs)).slice(0, 2000));
  const pages = crawls.map((c) => {
    const { score } = clicheAiScore(c.bodyText ?? "");
    const images = imagesOf(c, lookup);
    return {
      route: toCleanPath(c.requestedPath || "/"),
      title: c.title ?? "",
      wordCount: c.wordCount,
      aiScore: score,
      originalityScore: 100 - score,
      isAiDetected: score > 50,
      imagesCount: images.length,
      genericAltCount: images.filter((i) => i.liveStatus === "generic_alt").length,
      aiCheckedCount: images.filter((i) => i.aiJudged).length,
      savedAltWaiting: images.filter((i) => i.savedAlt && i.liveStatus !== "ok").length,
      missingAltCount: images.filter((i) => i.liveStatus === "missing_alt").length,
      aiSuspectCount: images.filter((i) => i.isAiSuspect).length,
      verdict: score > 50 ? "Robotic phrasing detected" : "No robotic phrasing detected",
    };
  });
  const avg = (values: number[]) => (values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : 0);
  return {
    totalPages: pages.length,
    siteAiAverage: avg(pages.map((p) => p.aiScore)),
    siteOriginalityAverage: avg(pages.map((p) => p.originalityScore)),
    totalImages: pages.reduce((n, p) => n + p.imagesCount, 0),
    missingAltImages: pages.reduce((n, p) => n + p.missingAltCount, 0),
    aiSuspectImages: pages.reduce((n, p) => n + p.aiSuspectCount, 0),
    pages,
    skippedRoutes: snap.crawls.filter((c) => !c.ok).map((c) => c.requestedPath).slice(0, 100),
  };
}

const humanizeReply = z.object({
  humanizedText: z.string().min(1).max(30_000),
  improvementsMade: z.array(z.string().max(400)).max(12).optional(),
  suggestedH1: z.string().max(300).optional(),
  suggestedMetaTitle: z.string().max(300).optional(),
  suggestedMetaDescription: z.string().max(500).optional(),
});

export async function humanizeContent(params: { text: string; instructions?: string; targetKeyword?: string }) {
  if (!aiAvailable()) throw new FixError(503, "No AI key (GEMINI_API_KEY or OPENAI_API_KEY) is configured on the backend.");
  const out = await generateAiJson(
    `You are a copywriter for ${getSiteName()} (${getSiteDescription()}).
Rewrite the text below into warm, respectful, human and specific prose with strong EEAT.
- Remove robotic filler ("delve into", "a testament to", "vital role", "seamlessly", "furthermore").
- Keep every fact, number and name; add none. Use the keyword "${(params.targetKeyword || getSiteName()).replace(/["<>]/g, "")}" naturally.
- Keep the same length, number of lines and paragraph structure (it must fit the same place on the page).
- suggestedH1: one line of 4 to 7 words. suggestedMetaTitle: 45 to 60 characters ending with " | ${getSiteName()}". suggestedMetaDescription: 130 to 155 characters.
${params.instructions ? `Staff instructions: ${params.instructions.slice(0, 500).replace(/<<<|>>>/g, " ")}\n` : ""}${asData("text", params.text.slice(0, 4500))}
Return JSON: {"humanizedText": string, "improvementsMade": string[], "suggestedH1": string, "suggestedMetaTitle": string, "suggestedMetaDescription": string}`,
    humanizeReply,
    40_000,
  );
  if (!out) throw new FixError(502, "The AI provider could not rewrite the text. Please try again.");
  const humanizedText = out.humanizedText.replace(/\r\n/g, "\n").replace(/<[^>]*>/g, " ").replace(/[\u0000-\u0008\u000b-\u001f\u007f]+/g, " ").trim().slice(0, 20_000);
  if (!humanizedText) throw new FixError(502, "The AI provider returned an empty rewrite. Please try again.");
  const after = clicheAiScore(humanizedText);
  return {
    originalText: params.text,
    humanizedText,
    originalityScore: 100 - after.score,
    aiScore: after.score,
    scoreSource: "phrase_list" as const,
    roboticPhrasesRemaining: after.found.length,
    improvementsMade: (out.improvementsMade ?? []).map((x) => cleanText(x, 200)).filter((x): x is string => Boolean(x)).slice(0, 8),
    suggestedH1: cleanText(out.suggestedH1, 120),
    suggestedMetaTitle: cleanText(out.suggestedMetaTitle, 65),
    suggestedMetaDescription: cleanText(out.suggestedMetaDescription, 155),
    savedToDb: false,
  };
}
