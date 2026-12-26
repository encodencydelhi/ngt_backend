// Per-page insights for the admin's SEO audit, all from real data (ported from the Moksha Sewa audit): headings in page
// order, social share tags (saved and live, editable with Undo), the keywords of any address, and the AI picture check.
// What cannot be measured is reported as unavailable, never invented.
import { createHash } from "node:crypto";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { readLimited, safeFetch } from "../media/ssrf.ts";
import { aiAvailable, asData, generateAiJson, generateAiVisionJson } from "./ai.ts";
import { AI_LIKELY, readAiCheck, VISION_VERSION } from "./audit/aiImageEvidence.ts";
import { type CrawlResult, type HttpFetchResult, parseHtml } from "./audit/crawler.service.ts";
import { getCrawlerUserAgent, getSiteDescription, getSiteName, getSiteOrigin } from "./audit/seoSite.ts";
import { SITE_ICON, chosenShareImage } from "../sharedPages.ts";
import { type Actor, FixError, toAbsoluteUrl, toCleanPath } from "./fixes.ts";
import { allPageSeo, readPageSeo, writePageSeo } from "./pageSeo.ts";
import { aiImageChecks, auditSnapshots, fixLogs, keywordAnalyses, liveSnapshot } from "./store.ts";

const pathKey = (p: string) => (p.split(/[?#]/)[0].replace(/\/+$/, "") || "/").toLowerCase();

async function latestCrawls(): Promise<{ crawls: CrawlResult[]; auditedAt: string | null }> {
  const snap = await auditSnapshots().findOne(liveSnapshot, { sort: { createdAt: -1 }, projection: { crawls: 1, createdAt: 1 } });
  return { crawls: (snap?.crawls ?? []).filter((c) => c?.ok), auditedAt: snap?.createdAt.toISOString() ?? null };
}
async function crawlOf(route: string) {
  const { crawls, auditedAt } = await latestCrawls();
  const want = pathKey(route);
  return { crawl: crawls.find((c) => pathKey(c.requestedPath || "/") === want) ?? null, auditedAt };
}

// ---------- headings ----------

export function auditHeadings(route: string, title: string, sequence: Array<{ level: number; text: string }>, savedH1: string | null) {
  const adjusted = sequence.map((h) => ({ level: h.level, text: h.text.replace(/\s+/g, " ").trim(), issues: [] as string[] }));
  const counts = { h1: 0, h2: 0, h3: 0, h4: 0, h5: 0, h6: 0 };
  for (const h of adjusted) if (h.level >= 1 && h.level <= 6) counts[`h${h.level}` as keyof typeof counts] += 1;
  const problems: string[] = [];
  if (counts.h1 === 0) problems.push("The page has no H1 (main heading).");
  if (counts.h1 > 1) problems.push(`The page has ${counts.h1} H1 headings; a page needs exactly one.`);
  if (adjusted.length && adjusted[0].level !== 1 && counts.h1 > 0) problems.push(`The first heading is an H${adjusted[0].level}; the H1 should come first.`);
  let prev = 0;
  adjusted.forEach((h, i) => {
    if (h.level === 1 && counts.h1 > 1) h.issues.push("One of several H1s");
    if (i > 0 && h.level > prev + 1) h.issues.push(`Skips a level: comes after an H${prev}, so it should be an H${prev + 1}`);
    if (i === 0 && h.level > 2) h.issues.push(`The page starts at H${h.level}`);
    if (h.level === 1 && h.text.length > 70) h.issues.push(`Long H1 (${h.text.length} characters)`);
    prev = h.level;
  });
  const skipped = adjusted.filter((h) => h.issues.some((x) => x.startsWith("Skips a level"))).length;
  if (skipped) problems.push(`${skipped} heading${skipped === 1 ? " skips" : "s skip"} a level (the order should go H1 → H2 → H3 … without jumping).`);
  const seen = new Map<string, number>();
  for (const h of adjusted) seen.set(`${h.level}|${h.text.toLowerCase()}`, (seen.get(`${h.level}|${h.text.toLowerCase()}`) ?? 0) + 1);
  const repeated = [...seen.values()].filter((n) => n > 1).length;
  for (const h of adjusted) {
    const n = seen.get(`${h.level}|${h.text.toLowerCase()}`) ?? 0;
    if (n > 1) h.issues.push(`The same H${h.level} text appears ${n} times`);
  }
  if (repeated) problems.push(`${repeated} heading text${repeated === 1 ? " is" : "s are"} repeated at the same level.`);
  const live = adjusted.find((h) => h.level === 1)?.text ?? null;
  return { route, title, counts, total: adjusted.length, headings: adjusted, problems, ok: problems.length === 0, h1Override: savedH1, awaitingDeploy: Boolean(savedH1 && savedH1 !== live) };
}

export async function headingsReport() {
  const { crawls, auditedAt } = await latestCrawls();
  const saved = await allPageSeo();
  const h1Of = new Map<string, string>();
  for (const [path, seo] of saved) if (seo.h1Heading.trim()) h1Of.set(pathKey(path), seo.h1Heading.trim());
  const pages = crawls.filter((c) => (c.httpStatus ?? 200) < 400).map((c) => auditHeadings(c.requestedPath || "/", c.title || "", c.headingSequence ?? [], h1Of.get(pathKey(c.requestedPath || "/")) ?? null));
  return { auditedAt, pages };
}

// ---------- social share tags ----------

export const SOCIAL_FIELDS = ["ogTitle", "ogDescription", "ogImage", "ogImageAlt", "twitterCard", "twitterTitle", "twitterDescription", "twitterImage"] as const;
export type SocialField = (typeof SOCIAL_FIELDS)[number];
/** The NGT website builds X / Twitter cards and the image alt from the Open Graph values: only these three are saved */
const EDITABLE: readonly SocialField[] = ["ogTitle", "ogDescription", "ogImage"];
export const SOCIAL_LIMITS = { ogTitle: 60, ogDescription: 160, twitterTitle: 70, twitterDescription: 200, ogImageAlt: 125 } as const;

export async function getSocial(route: string) {
  const path = toCleanPath(route);
  const { crawl, auditedAt } = await crawlOf(path);
  const stored = await readPageSeo(path);
  const saved: Record<SocialField, string> = { ogTitle: stored.seo.ogTitle, ogDescription: stored.seo.ogDescription, ogImage: chosenShareImage(stored.seo.ogImage), ogImageAlt: "", twitterCard: "", twitterTitle: "", twitterDescription: "", twitterImage: "" };
  const live: Record<SocialField, string | null> = {
    ogTitle: crawl?.openGraph?.["og:title"] ?? null,
    ogDescription: crawl?.openGraph?.["og:description"] ?? null,
    ogImage: crawl?.openGraph?.["og:image"] ?? null,
    ogImageAlt: crawl?.openGraph?.["og:image:alt"] ?? null,
    twitterCard: crawl?.twitter?.["twitter:card"] ?? null,
    twitterTitle: crawl?.twitter?.["twitter:title"] ?? null,
    twitterDescription: crawl?.twitter?.["twitter:description"] ?? null,
    twitterImage: crawl?.twitter?.["twitter:image"] ?? null,
  };
  // the same order the website's lib/seoMetadata.ts uses
  const metaTitle = stored.seo.metaTitle.trim() || crawl?.title || "";
  const metaDescription = stored.seo.metaDescription.trim() || crawl?.metaDescription || "";
  const ogTitle = saved.ogTitle.trim() || metaTitle;
  const ogDescription = saved.ogDescription.trim() || metaDescription;
  const ogImage = (saved.ogImage === SITE_ICON ? toAbsoluteUrl(SITE_ICON) : saved.ogImage.trim()) || live.ogImage || "";
  const effective: Record<SocialField, string> = { ogTitle, ogDescription, ogImage, ogImageAlt: ogTitle, twitterCard: ogImage ? "summary_large_image" : "summary", twitterTitle: ogTitle, twitterDescription: ogDescription, twitterImage: ogImage };
  const checks = [
    { ok: Boolean(ogTitle), text: ogTitle ? `Share title: ${ogTitle.length} characters${ogTitle.length > SOCIAL_LIMITS.ogTitle ? ` (over ${SOCIAL_LIMITS.ogTitle}, it may be cut off)` : ""}` : "No share title" },
    { ok: Boolean(ogDescription) && ogDescription.length <= SOCIAL_LIMITS.ogDescription, text: ogDescription ? `Share description: ${ogDescription.length} characters` : "No share description" },
    { ok: /^https:\/\//i.test(ogImage), text: ogImage ? (/^https:\/\//i.test(ogImage) ? "Share picture set (https)" : "The share picture must be a full https:// address") : "No share picture: links shared on WhatsApp / Facebook / X show no image" },
    { ok: ogTitle.length <= SOCIAL_LIMITS.ogTitle, text: `Share title fits (${SOCIAL_LIMITS.ogTitle} characters or fewer)` },
  ];
  return { route: path, pageUrl: toAbsoluteUrl(path), editable: true, note: "The NGT website builds the X / Twitter card and the picture description from the share title, description and picture.", saved, live, effective, checks, limits: SOCIAL_LIMITS, auditedAt };
}

export async function saveSocial(route: string, input: Partial<Record<SocialField, string>>, actor: Actor) {
  const path = toCleanPath(route);
  const next: Partial<Record<"ogTitle" | "ogDescription" | "ogImage", string>> = {};
  for (const field of SOCIAL_FIELDS) {
    const raw = input[field];
    if (raw === undefined) continue;
    const value = raw.replace(/\s+/g, " ").trim();
    if (!EDITABLE.includes(field)) {
      if (value) throw new FixError(400, `${field} is not stored separately on the NGT website; it follows the share title, description and picture.`);
      continue;
    }
    if (/<[a-z!/][^>]*>/i.test(value)) throw new FixError(400, `${field} must be plain text, not HTML.`);
    if (field === "ogImage" && value && value !== SITE_ICON && !/^https:\/\/[^\s]+$/i.test(value)) throw new FixError(400, "ogImage must be a full https:// address.");
    if (value.length > (field === "ogImage" ? 1000 : field === "ogDescription" ? 300 : 200)) throw new FixError(400, `${field} is too long.`);
    next[field as "ogTitle" | "ogDescription" | "ogImage"] = value;
  }
  if (!Object.keys(next).length) throw new FixError(400, "Nothing to save.");
  const current = (await readPageSeo(path)).seo;
  const before: Record<string, string> = {};
  const after: Record<string, string> = {};
  for (const [field, value] of Object.entries(next) as Array<["ogTitle" | "ogDescription" | "ogImage", string]>) {
    if (current[field] === value) continue;
    before[field] = current[field];
    after[field] = value;
  }
  if (!Object.keys(after).length) return { changed: false, logId: null };
  const now = new Date();
  const log = await fixLogs().insertOne({ _id: new ObjectId(), pageUrl: toAbsoluteUrl(path), route: path, issueType: "og", previousValue: before, newValue: after, fixedBy: actor.name, fixedById: actor.id, status: "failed", errorReason: "not completed", snapshot: { before, after }, reverted: false, createdAt: now, updatedAt: now });
  try {
    await writePageSeo(path, after, actor.name);
    await fixLogs().updateOne({ _id: log.insertedId }, { $set: { status: "applied", updatedAt: new Date() }, $unset: { errorReason: "" } });
  } catch (error) {
    await fixLogs().updateOne({ _id: log.insertedId }, { $set: { errorReason: "The change could not be saved." } });
    throw error;
  }
  return { changed: true, logId: log.insertedId.toHexString() };
}

// ---------- fetching pages and pictures ----------

async function fetchFollow(url: string, timeoutMs: number): Promise<{ res: Response; finalUrl: string; redirects: Array<{ url: string; status: number }> }> {
  let current = url;
  const redirects: Array<{ url: string; status: number }> = [];
  for (let hop = 0; hop < 5; hop++) {
    const res = await safeFetch(current, { headers: { "User-Agent": getCrawlerUserAgent(), Accept: "*/*" }, timeoutMs });
    const location = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && location) {
      redirects.push({ url: current, status: res.status });
      current = new URL(location, current).toString();
      continue;
    }
    return { res, finalUrl: current, redirects };
  }
  throw new FixError(422, "Too many redirects.");
}

async function readBytes(res: Response, max: number): Promise<Buffer> {
  const reader = res.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Buffer[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    total += value.length;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      throw new FixError(422, `The file is larger than ${Math.round(max / 1024 / 1024)} MB.`);
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

// ---------- keywords of an address ----------

const STOPWORDS = new Set(
  "a about above after again all also am an and any are as at be because been before being below between both but by can could did do does doing down during each few for from further had has have having he her here hers him his how i if in into is it its itself just me more most my no nor not now of off on once only or other our ours out over own same she should so some such than that the their theirs them then there these they this those through to too under until up very was we were what when where which while who whom why will with would you your yours us get got may might must shall upon via per etc ki ka ke se hai hain aur ko mein par bhi ek yeh woh jo kya".split(" "),
);
const WEB_NOISE = new Set("click read more learn view home menu close open submit call email phone next previous back skip cookie cookies privacy terms copyright rights reserved".split(" "));

export interface KeywordRow {
  keyword: string;
  words: number;
  count: number;
  density: number;
  inTitle: boolean;
  inDescription: boolean;
  inH1: boolean;
  inH2: boolean;
  inUrl: boolean;
}

export function keywordsOf(crawl: Pick<CrawlResult, "title" | "metaDescription" | "h1" | "h2" | "h3" | "bodyText" | "url">, limit = 30): { totalWords: number; keywords: KeywordRow[] } {
  const norm = (s: string) => s.toLowerCase().replace(/[’']/g, "");
  const tokensOf = (s: string) => norm(s).split(/[^a-z0-9ऀ-ॿ]+/).filter(Boolean);
  const body = tokensOf(crawl.bodyText || "");
  const totalWords = body.length;
  const keep = (w: string) => w.length > 2 && !STOPWORDS.has(w) && !WEB_NOISE.has(w) && !/^\d+$/.test(w);
  const counts = new Map<string, number>();
  for (let i = 0; i < body.length; i++) {
    for (let n = 1; n <= 3 && i + n <= body.length; n++) {
      const gram = body.slice(i, i + n);
      if (!keep(gram[0]) || !keep(gram[n - 1]) || gram.some((w) => /^\d+$/.test(w))) continue;
      const k = gram.join(" ");
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
  }
  const title = norm(crawl.title || "");
  const desc = norm(crawl.metaDescription || "");
  const h1 = norm((crawl.h1 || []).join(" | "));
  const h2 = norm([...(crawl.h2 || []), ...(crawl.h3 || [])].join(" | "));
  let urlText = "";
  try {
    urlText = norm(decodeURIComponent(new URL(crawl.url).pathname)).replace(/[-_/]+/g, " ");
  } catch {
    // no address
  }
  const has = (hay: string, k: string) => new RegExp(`(^|[^a-z0-9\\u0900-\\u097f])${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z0-9\\u0900-\\u097f])`).test(hay);
  const rows: Array<KeywordRow & { score: number }> = [];
  for (const [k, count] of counts) {
    const words = k.split(" ").length;
    const row = { keyword: k, words, count, density: totalWords ? Math.round(((count * words) / totalWords) * 10000) / 100 : 0, inTitle: has(title, k), inDescription: has(desc, k), inH1: has(h1, k), inH2: has(h2, k), inUrl: has(urlText, k) };
    if (count < 2 && !row.inTitle && !row.inH1) continue;
    rows.push({ ...row, score: count * (1 + (words - 1) * 0.6) + (row.inTitle ? 6 : 0) + (row.inH1 ? 5 : 0) + (row.inDescription ? 3 : 0) + (row.inH2 ? 2 : 0) + (row.inUrl ? 2 : 0) });
  }
  rows.sort((a, b) => b.score - a.score);
  const picked: KeywordRow[] = [];
  for (const { score: _score, ...row } of rows) {
    if (picked.length >= limit) break;
    if (picked.some((p) => p.words > row.words && p.keyword.includes(row.keyword) && p.count >= row.count)) continue;
    picked.push(row);
  }
  return { totalWords, keywords: picked };
}

const KEYWORD_ANALYSIS_VERSION = 1;
const INTENTS = ["Informational", "Commercial", "Transactional", "Navigational"] as const;
const aiKeywordReply = z.object({
  primaryRecommendation: z.string().max(120).optional().nullable(),
  lsiKeywords: z.array(z.string().max(80)).max(20).optional(),
  keywordVariations: z.array(z.object({ keyword: z.unknown(), searchVolume: z.unknown(), difficulty: z.unknown(), cpc: z.unknown(), intent: z.unknown(), competition: z.unknown() }).passthrough()).max(60).optional(),
});
type Variation = { keyword: string; searchVolume: number; difficulty: number; cpc: number; intent: string; competition: string; onPage: boolean; usedOnPage: number };

function cleanVariation(k: Record<string, unknown>, bodyLower: string): Variation | null {
  if (typeof k.keyword !== "string") return null;
  const keyword = k.keyword.replace(/\s+/g, " ").trim().toLowerCase();
  if (keyword.length < 3 || keyword.length > 80 || keyword.split(" ").length > 8) return null;
  const num = (v: unknown) => (typeof v === "number" || (typeof v === "string" && v.trim() !== "") ? Number(v) : Number.NaN);
  const volume = num(k.searchVolume);
  const difficulty = num(k.difficulty);
  const cpc = num(k.cpc);
  if (![volume, difficulty, cpc].every(Number.isFinite) || volume <= 0) return null;
  const intent = INTENTS.find((i) => i.toLowerCase() === String(k.intent ?? "").toLowerCase());
  const competition = String(k.competition ?? "").toUpperCase();
  if (!intent || !["LOW", "MEDIUM", "HIGH"].includes(competition)) return null;
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const usedOnPage = (bodyLower.match(new RegExp(`(^|[^a-z0-9])${escaped}($|[^a-z0-9])`, "g")) || []).length;
  return { keyword, searchVolume: Math.round(volume), difficulty: Math.max(0, Math.min(100, Math.round(difficulty))), cpc: Math.round(cpc * 10) / 10, intent, competition, onPage: keyword.split(" ").every((w) => bodyLower.includes(w)), usedOnPage };
}

async function analyseKeywords(finalUrl: string, crawl: CrawlResult, measured: KeywordRow[], refresh: boolean) {
  const empty = { available: false, cached: false, analysedAt: null as string | null, message: null as string | null, primaryRecommendation: null as string | null, lsiKeywords: [] as string[], variations: [] as Variation[] };
  const text = [crawl.title, crawl.metaDescription, ...(crawl.h1 || []), ...(crawl.h2 || []), crawl.bodyText].join("\n").slice(0, 30_000);
  const contentHash = createHash("sha256").update(text).digest("hex");
  if (!refresh) {
    const saved = await keywordAnalyses().findOne({ url: finalUrl, contentHash, version: KEYWORD_ANALYSIS_VERSION });
    if (saved) {
      const bodyLower = (crawl.bodyText || "").toLowerCase();
      const variations = saved.variations.map((v) => cleanVariation(v, bodyLower)).filter((v): v is Variation => Boolean(v));
      return { available: true, cached: true, analysedAt: saved.analysedAt.toISOString(), message: null, primaryRecommendation: saved.primaryRecommendation, lsiKeywords: saved.lsiKeywords, variations };
    }
  }
  if (!aiAvailable()) return { ...empty, message: "No AI key is configured (OPENAI_API_KEY or GEMINI_API_KEY), so the keyword analysis cannot run. The words measured from the page are shown below." };
  const bodyLower = (crawl.bodyText || "").toLowerCase();
  const used = measured.slice(0, 25).map((k) => `${k.keyword} (${k.count}x)`).join(", ");
  let primary: string | null = null;
  let lsi: string[] = [];
  const rows = new Map<string, Variation>();
  for (let attempt = 0; attempt < 2 && rows.size < 20; attempt++) {
    const already = [...rows.keys()];
    const prompt = `You are an SEO keyword analyst for ${getSiteName()} (${getSiteDescription()}).
List the search keywords a visitor in India would type to find this page.
URL: ${finalUrl}
Title: ${crawl.title || ""}
Meta description: ${crawl.metaDescription || ""}
H1: ${(crawl.h1 || []).join(" | ")}
H2: ${(crawl.h2 || []).slice(0, 10).join(" | ")}
Phrases the page already uses (measured): ${used || "(few)"}
${asData("page_text", (crawl.bodyText || "").slice(0, 3500))}
${already.length ? `Already listed, do NOT repeat: ${already.join(", ")}\n` : ""}Return ${already.length ? "12 to 15 more keywords" : "25 keywords"} of 2 to 6 words in the language mix people really type (English or Hinglish). No keyword that is only the brand name.
For each: keyword; searchVolume (estimated monthly searches in India, whole number); difficulty (0-100); cpc (estimated INR); intent ("Informational" | "Commercial" | "Transactional" | "Navigational"); competition ("LOW" | "MEDIUM" | "HIGH").
Also primaryRecommendation (the best target keyword for THIS page) and lsiKeywords (5 to 8 related terms). Leave out any keyword you cannot estimate.
Return JSON: {"primaryRecommendation": string, "lsiKeywords": string[], "keywordVariations": [{"keyword": string, "searchVolume": number, "difficulty": number, "cpc": number, "intent": string, "competition": string}]}`;
    const out = await generateAiJson(prompt, aiKeywordReply, 45_000);
    if (!out) continue;
    if (!primary && out.primaryRecommendation?.trim()) primary = out.primaryRecommendation.trim().toLowerCase();
    if (!lsi.length && out.lsiKeywords) lsi = out.lsiKeywords.map((x) => x.trim().toLowerCase()).filter(Boolean).slice(0, 10);
    for (const raw of out.keywordVariations ?? []) {
      const v = cleanVariation(raw, bodyLower);
      if (v && !rows.has(v.keyword)) rows.set(v.keyword, v);
    }
  }
  const variations = [...rows.values()].slice(0, 30);
  if (!variations.length) return { ...empty, message: "The AI model did not return a usable keyword analysis this time. Nothing is shown instead of made-up numbers; press Analyse again." };
  const analysedAt = new Date();
  await keywordAnalyses().updateOne(
    { url: finalUrl, contentHash, version: KEYWORD_ANALYSIS_VERSION },
    { $set: { primaryRecommendation: primary, lsiKeywords: lsi, variations: variations.map(({ onPage: _o, usedOnPage: _u, ...v }) => v), model: null, analysedAt } },
    { upsert: true },
  );
  return { available: true, cached: false, analysedAt: analysedAt.toISOString(), message: variations.length < 20 ? `The AI model returned only ${variations.length} usable keywords for this page.` : null, primaryRecommendation: primary, lsiKeywords: lsi, variations };
}

export async function keywordsForUrl(raw: string, refresh: boolean) {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new FixError(400, `Enter a full web address, for example ${getSiteOrigin()}/about`);
  }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) throw new FixError(400, "Only plain http:// and https:// addresses can be read.");
  const fetched = await fetchFollow(url.toString(), 20_000).catch((error: unknown) => {
    throw error instanceof FixError ? error : new FixError(422, "The page could not be read (no answer, or a private address).");
  });
  const { res, finalUrl, redirects } = fetched;
  if (res.status >= 400) throw new FixError(422, `The page answered ${res.status}, so there is nothing to read.`);
  const type = res.headers.get("content-type") || "";
  if (!/html/i.test(type)) throw new FixError(422, "The address is not a web page.");
  const body = await readLimited(res, 5 * 1024 * 1024);
  const result: HttpFetchResult = { requestedUrl: url.toString(), finalUrl, status: res.status, headers: {}, body, transferredBytes: body.length, uncompressedBytes: body.length, encoding: "identity", ttfbMs: 0, totalMs: 0, redirects, httpVersion: "1.1" };
  const crawl = parseHtml(new URL(finalUrl).pathname || "/", result);
  const { totalWords, keywords } = keywordsOf(crawl);
  const analysis = await analyseKeywords(finalUrl, crawl, keywords, refresh);
  return {
    url: finalUrl,
    title: crawl.title || "",
    metaDescription: crawl.metaDescription || "",
    h1: crawl.h1,
    wordCount: totalWords,
    keywords,
    primaryRecommendation: analysis.primaryRecommendation,
    lsiKeywords: analysis.lsiKeywords,
    keywordVariations: analysis.variations,
    ai: { available: analysis.available, cached: analysis.cached, analysedAt: analysis.analysedAt, message: analysis.message },
    searchVolume: {
      available: analysis.available,
      estimated: analysis.available,
      note: analysis.available ? "Volume, difficulty and CPC are an AI model's estimates for this page's topic, not measured search data. The 'Used on the page' columns are measured from the page's own text." : analysis.message || "No AI analysis is available for this page.",
    },
  };
}

// ---------- AI pictures ----------

export function metadataSignalsOf(buf: Buffer): { signals: string[]; provenAi: boolean } {
  const head = buf.subarray(0, 512 * 1024).toString("latin1");
  const signals: string[] = [];
  let provenAi = false;
  if (/compositeWithTrainedAlgorithmicMedia/i.test(head)) {
    signals.push("IPTC/C2PA: partly made by AI (compositeWithTrainedAlgorithmicMedia)");
    provenAi = true;
  } else if (/trainedAlgorithmicMedia/i.test(head)) {
    signals.push("IPTC/C2PA: made by AI (trainedAlgorithmicMedia)");
    provenAi = true;
  }
  const generators: Array<[RegExp, string]> = [
    [/\bMidjourney\b/i, "Midjourney"],
    [/\bDALL[·\-\s]?E\b/i, "DALL·E"],
    [/\bStable[\s_-]?Diffusion\b/i, "Stable Diffusion"],
    [/\bAdobe Firefly\b/i, "Adobe Firefly"],
    [/\bLeonardo\.Ai\b/i, "Leonardo.Ai"],
    [/\bIdeogram\b/i, "Ideogram"],
    [/\bImagen\b/, "Google Imagen"],
  ];
  for (const [re, name] of generators) {
    if (re.test(head)) {
      signals.push(`Names an AI image generator in its metadata: ${name}`);
      provenAi = true;
    }
  }
  if (/c2pa/i.test(head) && /jumb/i.test(head)) signals.push("Carries Content Credentials (C2PA)");
  return { signals, provenAi };
}

const VISION_PROMPT = `You look at one picture from a charity website. Estimate how likely it is that it was GENERATED by an AI image model (Midjourney, DALL-E, Stable Diffusion, Firefly and similar).
Rules:
- Being "not a camera photo" does NOT make a picture AI-made. A banner, layout, logo, icon, chart, screenshot or illustration made in a design tool is a designed graphic: give it a LOW number unless it shows the typical signs of an AI generator.
- Typical signs of AI generation: garbled text, wrong hands or fingers, impossible or merged objects, over-smooth glossy surfaces, inconsistent lighting, nonsensical repeated patterns, a dreamlike look.
- Name what you actually see; do not guess about how it was made.
Answer with JSON: {"likelihood": number 0-100, "kind": "photo" | "illustration" | "icon" | "logo" | "graphic" | "screenshot", "reasons": [up to 3 short reasons]}.`;
const visionReply = z.object({ likelihood: z.coerce.number().min(0).max(100), kind: z.string().max(20), reasons: z.array(z.string().max(300)).max(5).default([]) });
const MIN_JUDGED_BYTES = 10 * 1024;

type AiImageRow = { src: string; alt: string; status: "checked" | "skipped" | "failed"; reason?: string; bytes?: number; metadataSignals: string[]; provenAi: boolean; likelihood: number | null; kind: string | null; reasons: string[]; model: string | null; cached: boolean };

export async function checkPageImages(route: string, opts: { limit?: number; force?: boolean }) {
  const path = toCleanPath(route);
  const { crawl, auditedAt } = await crawlOf(path);
  if (!crawl) throw new FixError(404, "This page is not in the latest audit. Run an audit first.");
  const limit = Math.max(1, Math.min(40, opts.limit ?? 20));
  const seen = new Set<string>();
  const candidates: Array<{ src: string; alt: string }> = [];
  let skippedDecorative = 0;
  let skippedVector = 0;
  for (const img of crawl.images || []) {
    if (!img.src || img.src.startsWith("data:")) continue;
    let abs: string;
    try {
      abs = new URL(img.src, crawl.url).toString();
      const u = new URL(abs);
      const original = u.searchParams.get("url");
      if (u.pathname.startsWith("/_next/image") && original) abs = new URL(original, abs).toString();
    } catch {
      continue;
    }
    if (seen.has(abs)) continue;
    seen.add(abs);
    if (img.isDecorative) skippedDecorative += 1;
    else if (/\.svg(\?|$)/i.test(abs)) skippedVector += 1;
    else candidates.push({ src: abs, alt: img.alt || "" });
  }
  const done = opts.force || !candidates.length ? [] : await aiImageChecks().find({ src: { $in: candidates.map((c) => c.src) }, visionVersion: { $gte: VISION_VERSION } }).limit(500).toArray();
  const doneBySrc = new Map(done.filter((d) => d.visionLikelihood !== null || d.visionKind === "icon").map((d) => [d.src, d]));
  const todo = candidates.filter((c) => !doneBySrc.has(c.src));
  const batch = [...todo.slice(0, limit), ...candidates.filter((c) => doneBySrc.has(c.src))];
  const rows: AiImageRow[] = [];
  for (const { src, alt } of batch) {
    const base: AiImageRow = { src, alt, status: "checked", metadataSignals: [], provenAi: false, likelihood: null, kind: null, reasons: [], model: null, cached: false };
    const known = doneBySrc.get(src);
    if (known) {
      const r = readAiCheck(known);
      rows.push(known.visionLikelihood === null ? { ...base, status: "skipped", bytes: known.bytes, kind: "icon", reason: "Icon-sized (under 10 KB): not sent to the AI model.", cached: true } : { ...base, bytes: known.bytes, metadataSignals: known.metadataSignals, provenAi: r.provenAi, likelihood: r.likelihood, kind: r.kind, reasons: r.reasons, model: known.visionModel, cached: true });
      continue;
    }
    try {
      const { res } = await fetchFollow(src, 20_000);
      const contentType = res.headers.get("content-type") || "";
      if (res.status >= 400) {
        rows.push({ ...base, status: "failed", reason: `The picture answered ${res.status}.` });
        continue;
      }
      if (!/^image\//i.test(contentType)) {
        rows.push({ ...base, status: "skipped", reason: "Not a picture." });
        continue;
      }
      const buf = await readBytes(res, 10 * 1024 * 1024);
      const key = createHash("sha256").update(buf).digest("hex");
      const meta = metadataSignalsOf(buf);
      if (buf.length < MIN_JUDGED_BYTES) {
        await aiImageChecks().updateOne({ key }, { $set: { src, bytes: buf.length, contentType, metadataSignals: [], provenAi: false, visionVersion: VISION_VERSION, visionLikelihood: null, visionKind: "icon", visionReasons: [], visionModel: null, visionError: null, checkedAt: new Date() } }, { upsert: true });
        rows.push({ ...base, status: "skipped", bytes: buf.length, kind: "icon", reason: "Icon-sized (under 10 KB): not sent to the AI model." });
        continue;
      }
      const mime = contentType.split(";")[0].trim().toLowerCase();
      const vision = /^image\/(png|jpe?g|webp|gif)$/.test(mime) ? await generateAiVisionJson(VISION_PROMPT, buf, mime, visionReply) : null;
      const error = vision ? null : /^image\/(png|jpe?g|webp|gif)$/.test(mime) ? (aiAvailable() ? "The AI model did not answer." : "No AI key is configured, so only the file's metadata was checked.") : "The AI model cannot read this picture format.";
      const likelihood = vision ? Math.round(vision.value.likelihood) : null;
      const reasons = vision?.value.reasons.map((r) => r.slice(0, 160)).slice(0, 3) ?? [];
      await aiImageChecks().updateOne({ key }, { $set: { src, bytes: buf.length, contentType, metadataSignals: meta.signals, provenAi: meta.provenAi, visionVersion: vision ? VISION_VERSION : 0, visionLikelihood: likelihood, visionKind: vision?.value.kind ?? null, visionReasons: reasons, visionModel: vision?.model ?? null, visionError: error, checkedAt: new Date() } }, { upsert: true });
      rows.push({ ...base, bytes: buf.length, metadataSignals: meta.signals, provenAi: meta.provenAi, likelihood, kind: vision?.value.kind ?? null, reasons, model: vision?.model ?? null, ...(error ? { reason: error } : {}) });
    } catch (error) {
      rows.push({ ...base, status: "failed", reason: error instanceof FixError ? error.message : "The picture could not be read." });
    }
  }
  const checked = rows.filter((r) => r.status === "checked");
  const outOfScope = (r: AiImageRow) => !r.provenAi && r.kind !== null && ["icon", "logo", "screenshot"].includes(r.kind);
  const judged = checked.filter((r) => !outOfScope(r) && (r.provenAi || r.likelihood !== null));
  const proven = checked.filter((r) => r.provenAi).length;
  const likely = judged.filter((r) => !r.provenAi && (r.likelihood ?? 0) >= AI_LIKELY).length;
  const withLikelihood = judged.filter((r) => r.likelihood !== null);
  return {
    route: path,
    auditedAt,
    totalPictures: candidates.length + skippedDecorative + skippedVector,
    skippedDecorative,
    skippedVector,
    notCheckedThisRun: Math.max(0, todo.length - Math.min(limit, todo.length)),
    iconsAndLogos: checked.filter(outOfScope).length,
    checked: checked.length,
    judged: judged.length,
    provenAi: proven,
    likelyAi: likely,
    percentAi: judged.length ? Math.round(((proven + likely) / judged.length) * 100) : null,
    averageLikelihood: withLikelihood.length ? Math.round(withLikelihood.reduce((s, r) => s + (r.likelihood ?? 0), 0) / withLikelihood.length) : null,
    threshold: AI_LIKELY,
    rows,
  };
}
