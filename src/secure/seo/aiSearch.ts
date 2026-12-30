// AI search: which AI assistants may read the website (robots.txt), and llms.txt, the short guide to the site for them.
// Staff choose both in SEO Audit → AI search. The website reads the public part and serves /robots.txt and /llms.txt.
// Without a text of their own the guide is written here from the public pages, so it follows every change in the CMS.
import { Router } from "express";
import { z } from "zod";
import { HttpError, parse } from "../http.ts";
import { ip, limit } from "../rate.ts";
import { audit, database, live } from "../store.ts";
import type { CrawlResult } from "./audit/crawler.service.ts";
import { getSiteDescription, getSiteName } from "./audit/seoSite.ts";
import { type CmsSource, listSeoPages } from "./generate.ts";
import { fromSitePage, readAllPageSeo } from "./pageSeo.ts";
import { actorOf, type Auth } from "./routes.ts";
import { latestSnapshot, siteSeoSettings } from "./store.ts";

/**
 * The names these companies' bots answer to in robots.txt. "answers": search and live answers, which can name and link
 * the site. "training": collects text that a model learns from. A bot that is not here follows the rule for everyone.
 */
export const AI_BOTS = [
  { id: "OAI-SearchBot", company: "OpenAI", product: "ChatGPT search", use: "answers" },
  { id: "ChatGPT-User", company: "OpenAI", product: "A page a ChatGPT user asks about", use: "answers" },
  { id: "GPTBot", company: "OpenAI", product: "GPT models", use: "training" },
  { id: "Claude-SearchBot", company: "Anthropic", product: "Claude search", use: "answers" },
  { id: "Claude-User", company: "Anthropic", product: "A page a Claude user asks about", use: "answers" },
  { id: "ClaudeBot", company: "Anthropic", product: "Claude models", use: "training" },
  { id: "Google-Extended", company: "Google", product: "Gemini models and answers", use: "training" },
  { id: "PerplexityBot", company: "Perplexity", product: "Perplexity search", use: "answers" },
  { id: "Perplexity-User", company: "Perplexity", product: "A page a Perplexity user asks about", use: "answers" },
  { id: "Applebot", company: "Apple", product: "Siri and Spotlight", use: "answers" },
  { id: "Applebot-Extended", company: "Apple", product: "Apple Intelligence models", use: "training" },
  { id: "Meta-ExternalFetcher", company: "Meta", product: "A page a Meta AI user asks about", use: "answers" },
  { id: "Meta-ExternalAgent", company: "Meta", product: "Meta AI models", use: "training" },
  { id: "Amazonbot", company: "Amazon", product: "Alexa answers", use: "answers" },
  { id: "DuckAssistBot", company: "DuckDuckGo", product: "DuckDuckGo AI answers", use: "answers" },
  { id: "MistralAI-User", company: "Mistral", product: "A page a Le Chat user asks about", use: "answers" },
  { id: "YouBot", company: "You.com", product: "You.com search", use: "answers" },
  { id: "cohere-ai", company: "Cohere", product: "Cohere answers", use: "answers" },
  { id: "CCBot", company: "Common Crawl", product: "Open data many models learn from", use: "training" },
  { id: "Bytespider", company: "ByteDance", product: "Doubao and other models", use: "training" },
] as const;
const BOT_IDS = AI_BOTS.map(({ id }) => id);
type BotId = (typeof AI_BOTS)[number]["id"];

const LINK = /\[([^\]\n]*)\]\(([^)\s]*)\)/g;
const guideText = z.string().max(60_000).transform((text) => text.replace(/\r\n?/g, "\n").trim()).superRefine((text, ctx) => {
  if (!text) return;
  const wrong = (message: string) => ctx.addIssue({ code: "custom", message });
  if (/[^\P{Cc}\n\t]/u.test(text)) wrong("has characters that are not text");
  if (!/^# \S/.test(text)) wrong('must start with a title line such as "# Namo Gange Trust"');
  const links = [...text.matchAll(LINK)].map(([, , address]) => address);
  if (!links.length) wrong("needs at least one link such as [About us](/about)");
  const bad = links.find((address) => !/^\/(?![/\\])/.test(address) && !(URL.canParse(address) && new URL(address).protocol === "https:"));
  if (bad !== undefined) wrong(`has a link that is not a page of this site or an https address: ${bad.slice(0, 80) || "(empty)"}`);
});
const settingsBody = z.strictObject({
  blockedBots: z.array(z.enum(BOT_IDS)).max(BOT_IDS.length).transform((ids) => [...new Set(ids)]),
  llmsTxt: guideText,
  revision: z.number().int().min(0).max(1_000_000),
});
const empty = z.strictObject({});

export interface AiSearchSettings {
  blockedBots: string[];
  llmsTxt: string;
  revision: number;
  updatedAt: Date;
  updatedBy: string;
}

async function readSettings() {
  const saved = (await siteSeoSettings().findOne({ _id: "site" }, { projection: { aiSearch: 1 } }))?.aiSearch;
  const blocked = new Set(saved?.blockedBots);
  return {
    blockedBots: BOT_IDS.filter((id) => blocked.has(id)),
    llmsTxt: saved?.llmsTxt ?? "",
    revision: saved?.revision ?? 0,
    updatedAt: saved?.updatedAt.toISOString() ?? null,
    updatedBy: saved?.updatedBy ?? null,
  };
}

// ---------- llms.txt ----------

const GROUPS: [string, RegExp][] = [
  ["Missions", /^\/activities\/missions\//],
  ["Events", /^\/event\//],
  ["Donate", /^\/donate(?:\/|$)/],
  ["Objectives and initiatives", /^\/(?:objectives|initiatives)\//],
  ["Photo albums", /^\/gallery\/photos\//],
  ["Policies", /(?:policy|^\/terms)$/],
];
const MAIN = "Main pages";
const LOCATIONS = "Work in your city";
const ORDER = [MAIN, "Missions", "Events", "Donate", "Objectives and initiatives", LOCATIONS, "Articles", "Photo albums", "Policies"];

const str = (value: unknown) => (typeof value === "string" ? value : "");
/** One line of plain text that cannot break a markdown link */
const plain = (value: unknown) => str(value).replace(/<[^>]*>/g, " ").replace(/[[\]]/g, "").replace(/\s+/g, " ").trim();
const nameOf = (metaTitle: string, title: string) => plain(metaTitle.replace(/\s*[|–—-]\s*Namo Gange(?: Trust)?\s*$/i, "")) || plain(title);
const line = (name: string, path: string, about: string) => `- [${name}](${path})${about ? `: ${about}` : ""}`;

/** The trust's contact details, as the website's own header and footer show them */
async function contactLine(source: CmsSource): Promise<string> {
  const saved = await database().collection<{ key: string; sections?: Record<string, unknown> }>("ngt_site_pages").findOne({ key: "siteLayout" }, { projection: { "sections.contact": 1 } });
  const contact = (saved?.sections?.contact ?? source.defaults.siteLayout?.sections?.contact ?? {}) as Record<string, unknown>;
  if (contact.isActive === false) return "";
  const parts = [["Phone", contact.phone], ["Email", contact.email], ["Address", contact.address]]
    .map(([label, value]) => [label, plain(value)]).filter(([, value]) => value).map(([label, value]) => `${label}: ${value}`);
  return parts.length ? `Contact: ${parts.join(" · ")}` : "";
}

/** The guide written from the public pages. Draft, private and "do not index" pages are left out. */
export async function automaticGuide(source: CmsSource): Promise<string> {
  const [pages, records, posts, contact] = await Promise.all([
    listSeoPages(source),
    readAllPageSeo(),
    database().collection<{ title?: string; slug?: string; excerpt?: string; seo?: Record<string, unknown> }>("blogs")
      .find({ ...live, $or: [{ status: { $in: ["Active", "active"] } }, { status: { $exists: false } }] }, { projection: { title: 1, slug: 1, excerpt: 1, seo: 1 } })
      .sort({ publishedAt: -1, createdAt: -1 }).limit(200).toArray(),
    contactLine(source),
  ]);
  const groups = new Map<string, string[]>();
  const add = (group: string, text: string) => groups.set(group, [...(groups.get(group) ?? []), text]);
  let summary = "";
  for (const page of pages) {
    const seo = records.get(page.path) ?? fromSitePage(page.seo);
    if (page.hidden || !seo.robotsIndex) continue;
    const about = plain(seo.metaDescription) || plain(page.seo.metaDescription);
    if (page.path === "/") summary = about;
    add(page.key.startsWith("location:") ? LOCATIONS : GROUPS.find(([, pattern]) => pattern.test(page.path))?.[0] ?? MAIN, line(page.path === "/" ? "Home" : nameOf(seo.metaTitle, page.title), page.path, about));
  }
  for (const post of posts) {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(str(post.slug)) || !plain(post.title) || post.seo?.robotsIndex === false) continue;
    add("Articles", line(plain(post.title), "/blog/" + post.slug, plain(post.seo?.metaDescription) || plain(post.excerpt).slice(0, 200)));
  }
  return [
    `# ${getSiteName()}`,
    `> ${summary || getSiteDescription()}`,
    ...(contact ? [contact] : []),
    ...ORDER.filter((group) => groups.has(group)).map((group) => `## ${group}\n\n${groups.get(group)?.join("\n")}`),
  ].join("\n\n") + "\n";
}

const GUIDE_AGE = 5 * 60_000;
let guide: { text: string; expires: number } | undefined;
let writing: Promise<string> | undefined;
/** The automatic guide reads every page, so visitors share one copy for five minutes. */
async function sharedGuide(source: CmsSource): Promise<string> {
  if (guide && Date.now() < guide.expires) return guide.text;
  writing ??= automaticGuide(source).finally(() => { writing = undefined; });
  const text = await writing;
  guide = { text, expires: Date.now() + GUIDE_AGE };
  return text;
}

// ---------- how ready the pages are ----------

/** What an answer engine needs from a page, measured by the last audit. */
const CHECKS: { id: string; label: string; help: string; pass(page: CrawlResult): boolean }[] = [
  { id: "schema", label: "Structured data", help: "Says what the page is about in a form machines read.", pass: (page) => page.jsonLdBlocks > 0 && page.jsonLdValid },
  { id: "description", label: "Description", help: "The summary shown with a search result or an answer.", pass: (page) => page.descriptionLength >= 50 },
  { id: "heading", label: "One main heading", help: "Tells which question the page answers.", pass: (page) => page.h1.length === 1 },
  { id: "text", label: "At least 300 words", help: "An answer needs text it can quote.", pass: (page) => page.wordCount >= 300 },
  { id: "share", label: "Share title and picture", help: "Used when an answer shows a preview card.", pass: (page) => Boolean(page.openGraph?.["og:title"] && page.openGraph?.["og:image"]) },
];

export async function aiReadiness() {
  const snapshot = await latestSnapshot();
  if (!snapshot?.crawls?.length) return null;
  const pages = snapshot.crawls.filter((page) => page.httpStatus === 200 && page.indexable);
  return {
    auditedAt: snapshot.createdAt.toISOString(),
    pages: pages.length,
    withQuestions: pages.filter((page) => page.jsonLdTypes.includes("FAQPage")).length,
    checks: CHECKS.map(({ id, label, help, pass }) => {
      const missing = pages.filter((page) => !pass(page)).map((page) => page.requestedPath);
      return { id, label, help, passed: pages.length - missing.length, missing: missing.slice(0, 100) };
    }),
  };
}

// ---------- routes ----------

export function createSeoAiSearch(auth: Auth, source: CmsSource) {
  const router = Router();

  router.get("/seo-settings/ai-search", ...auth.requirePermission("seo.read"), async (req, res) => {
    parse(empty, req.query);
    const [{ blockedBots, ...settings }, automatic, readiness] = await Promise.all([readSettings(), automaticGuide(source), aiReadiness()]);
    const blocked = new Set<BotId>(blockedBots);
    res.json({ success: true, data: { ...settings, automatic, readiness, bots: AI_BOTS.map((bot) => ({ ...bot, allowed: !blocked.has(bot.id) })) } });
  });

  router.put("/seo-settings/ai-search", ...auth.requirePermission("seo.manage"), async (req, res) => {
    parse(empty, req.query);
    const { revision, ...input } = parse(settingsBody, req.body ?? {});
    const before = await readSettings();
    const aiSearch = { ...input, revision: revision + 1, updatedAt: new Date(), updatedBy: actorOf(res).name ?? "" };
    const conflict = new HttpError(409, "Someone else saved these settings in the meantime. Reload the page and try again.");
    if (before.revision !== revision) throw conflict;
    if (revision === 0) {
      await siteSeoSettings().updateOne({ _id: "site" }, { $setOnInsert: { ga4MeasurementId: "", gtmContainerId: "", googleSearchConsoleVerification: "", socialLinks: { facebook: "", instagram: "", twitter: "", youtube: "", linkedin: "" }, updatedAt: new Date(), updatedBy: null } }, { upsert: true });
    }
    const unchanged = revision === 0 ? { aiSearch: { $exists: false } } : { "aiSearch.revision": revision };
    const { matchedCount } = await siteSeoSettings().updateOne({ _id: "site", ...unchanged }, { $set: { aiSearch } });
    if (!matchedCount) throw conflict;
    await audit(req, "SEO_AI_SEARCH_UPDATED", "seo_settings", "site",
      { blockedBots: before.blockedBots, ownLlmsTxt: Boolean(before.llmsTxt), revision },
      { blockedBots: input.blockedBots, ownLlmsTxt: Boolean(input.llmsTxt), revision: aiSearch.revision });
    res.json({ success: true, data: await readSettings() });
  });

  router.get("/public/ai-bots", async (req, res) => {
    await limit(req, "public_ai_bots", ip(req), 120, 60_000);
    parse(empty, req.query);
    const blocked = new Set<BotId>((await readSettings()).blockedBots);
    res.set("Cache-Control", "no-store").json({ success: true, data: { allowed: BOT_IDS.filter((id) => !blocked.has(id)), blocked: BOT_IDS.filter((id) => blocked.has(id)) } });
  });

  router.get("/public/llms-txt", async (req, res) => {
    await limit(req, "public_llms_txt", ip(req), 120, 60_000);
    parse(empty, req.query);
    const { llmsTxt } = await readSettings();
    res.set("Cache-Control", "no-store").json({ success: true, data: { text: llmsTxt || await sharedGuide(source) } });
  });

  return router;
}
