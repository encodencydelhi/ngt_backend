// Internal-link suggestions, the 404 log and white-hat outreach (ported from the Moksha Sewa audit).
import { ObjectId } from "mongodb";
import { z } from "zod";
import { readLimited, safeFetch } from "../media/ssrf.ts";
import { aiAvailable, aiProviderName, asData, generateAiJson } from "./ai.ts";
import type { CrawlResult } from "./audit/crawler.service.ts";
import { cleanExcerpt, type LinkDoc, suggestLinks, tokenize } from "./audit/internalLinkingCore.ts";
import { AUTO_MIN_CONFIDENCE, bestMatch, cleanReferrer, MAX_REFERRERS, MAX_TRACKED, normalizeMissingPath, originAnswersMissing } from "./audit/notFoundCore.ts";
import { getBrandTerms, getSiteHost, getSiteName, getSiteOrigin } from "./audit/seoSite.ts";
import { type Actor, createRedirect, FixError } from "./fixes.ts";
import { auditSnapshots, type InternalLinkDoc, internalLinks, type OutreachDraftDoc, liveSnapshot, notFoundHits, outreachDrafts, seoRedirects, seoSettings } from "./store.ts";

async function latestCrawls(): Promise<CrawlResult[]> {
  const snap = await auditSnapshots().findOne(liveSnapshot, { sort: { createdAt: -1 }, projection: { crawls: 1 } });
  return snap?.crawls ?? [];
}

// ---------- internal links ----------

async function buildCorpus(): Promise<LinkDoc[]> {
  const docs = new Map<string, LinkDoc>();
  for (const c of await latestCrawls()) {
    if (!c.ok || (c.httpStatus ?? 200) >= 400 || c.indexable === false) continue;
    const path = (c.requestedPath || "/").replace(/\/+$/, "") || "/";
    const doc: LinkDoc = docs.get(path) ?? { path, title: "", text: "", excerpt: "", linksTo: new Set() };
    docs.set(path, doc);
    doc.title = c.title || doc.title;
    if (c.metaDescription && !doc.excerpt) doc.excerpt = c.metaDescription;
    doc.body = `${doc.body ?? ""} ${c.linkableText || ""}`.trim();
    doc.text += ` ${c.title || ""} ${c.metaDescription || ""} ${(c.h1 || []).join(" ")} ${(c.h2 || []).join(" ")} ${(c.h3 || []).join(" ")} ${c.bodyText || ""}`;
    for (const target of c.internalLinkTargets || []) {
      try {
        doc.linksTo.add(new URL(target, "https://x.invalid").pathname.replace(/\/+$/, "") || "/");
      } catch {
        // not a usable address
      }
    }
  }
  for (const doc of docs.values()) if (!doc.excerpt) doc.excerpt = cleanExcerpt(doc.text, 280);
  return Array.from(docs.values()).filter((d) => tokenize(d.text).length >= 8);
}

const linkView = (d: InternalLinkDoc) => ({ _id: d._id.toHexString(), fromPath: d.fromPath, toPath: d.toPath, anchorText: d.anchorText, anchorPlaced: d.anchorPlaced, anchorContext: d.anchorContext, similarity: d.similarity, sharedTerms: d.sharedTerms, fromTitle: d.fromTitle, toTitle: d.toTitle, fromExcerpt: d.fromExcerpt, toExcerpt: d.toExcerpt, contextSnippets: d.contextSnippets, status: d.status });

export async function generateInternalLinks() {
  const docs = await buildCorpus();
  if (docs.length < 2) return { pagesAnalysed: docs.length, created: 0, message: "Run an audit first: at least two pages with text are needed." };
  const suggestions = suggestLinks(docs);
  let created = 0;
  const now = new Date();
  for (const s of suggestions.slice(0, 1000)) {
    const res = await internalLinks().updateOne(
      { fromPath: s.fromPath, toPath: s.toPath },
      {
        $set: { similarity: s.similarity, sharedTerms: s.sharedTerms, fromTitle: s.fromTitle, toTitle: s.toTitle, fromExcerpt: s.fromExcerpt, toExcerpt: s.toExcerpt, contextSnippets: s.contextSnippets.map((c) => ({ term: c.term, fromSentence: c.fromSentence ?? "", toSentence: c.toSentence ?? "" })), updatedAt: now },
        $setOnInsert: { anchorText: s.anchorText, anchorPlaced: s.anchorPlaced, anchorContext: s.anchorContext, status: "suggested", createdAt: now },
      },
      { upsert: true },
    );
    if (res.upsertedCount) created += 1;
    else await internalLinks().updateOne({ fromPath: s.fromPath, toPath: s.toPath, status: "suggested" }, { $set: { anchorText: s.anchorText, anchorPlaced: s.anchorPlaced, anchorContext: s.anchorContext } });
  }
  return { pagesAnalysed: docs.length, created, message: suggestions.length ? null : "No pairs of pages are similar enough to suggest a link." };
}

export async function listInternalLinks(status?: "suggested" | "applied" | "dismissed") {
  const rows = await internalLinks().find(status ? { status } : {}).sort({ similarity: -1 }).limit(500).toArray();
  return rows.map(linkView);
}

export async function setInternalLinkStatus(id: string, status: "suggested" | "applied" | "dismissed", actor: Actor) {
  const update = status === "applied" ? { $set: { status, appliedBy: actor.name, appliedAt: new Date(), updatedAt: new Date() } } : { $set: { status, updatedAt: new Date() } };
  const before = await internalLinks().findOneAndUpdate({ _id: new ObjectId(id) }, update);
  if (!before) return null;
  const after = await internalLinks().findOne({ _id: before._id });
  return { before: before.status, after: after ? linkView(after) : null };
}

// ---------- 404 log ----------

async function livePagePaths(): Promise<string[]> {
  return Array.from(new Set((await latestCrawls()).filter((c) => c.ok && (c.httpStatus ?? 200) < 400).map((c) => (c.requestedPath || "/").replace(/\/+$/, "").toLowerCase() || "/")));
}

/** A public 404 report from the website: stored only when the site itself answers 404 for the path */
export async function recordNotFound(rawPath: string, rawReferrer: string) {
  const path = normalizeMissingPath(rawPath);
  if (!path) return false;
  if ((await livePagePaths()).includes(path)) return false;
  if (!(await originAnswersMissing(path))) return false;
  const existing = await notFoundHits().findOne({ path }, { projection: { _id: 1, referrers: 1 } });
  if (!existing && (await notFoundHits().estimatedDocumentCount()) >= MAX_TRACKED) return false;
  const now = new Date();
  await notFoundHits().updateOne({ path }, { $inc: { hits: 1 }, $set: { lastSeenAt: now }, $setOnInsert: { firstSeenAt: now, status: "open", referrers: [] } }, { upsert: true });
  const referrer = cleanReferrer(rawReferrer);
  if (referrer) {
    const known = existing?.referrers?.some((r) => r.referrer === referrer);
    if (known) await notFoundHits().updateOne({ path, "referrers.referrer": referrer }, { $inc: { "referrers.$.count": 1 }, $set: { "referrers.$.lastSeenAt": now } });
    else if ((existing?.referrers?.length ?? 0) < MAX_REFERRERS) await notFoundHits().updateOne({ path }, { $push: { referrers: { referrer, count: 1, lastSeenAt: now } } });
  }
  return true;
}

export async function listNotFound(status?: "open" | "redirected" | "ignored") {
  const rows = await notFoundHits().find(status ? { status } : {}).sort({ hits: -1 }).limit(300).toArray();
  const live = await livePagePaths();
  return rows.map((r) => ({ _id: r._id.toHexString(), path: r.path, hits: r.hits, referrers: r.referrers.map((x) => ({ referrer: x.referrer, count: x.count })), status: r.status, resolvedTo: r.resolvedTo, suggestion: r.status === "open" ? bestMatch(r.path, live) : null, firstSeenAt: r.firstSeenAt, lastSeenAt: r.lastSeenAt }));
}

export async function autoRedirectNotFound(actor: Actor) {
  const open = await notFoundHits().find({ status: "open" }).sort({ hits: -1 }).limit(200).toArray();
  const live = await livePagePaths();
  let created = 0;
  const unmatched: string[] = [];
  for (const hit of open) {
    const match = bestMatch(hit.path, live);
    if (!match || match.confidence < AUTO_MIN_CONFIDENCE || (await seoRedirects().findOne({ fromUrl: hit.path, deletedAt: null }))) {
      unmatched.push(hit.path);
      continue;
    }
    try {
      await createRedirect(hit.path, match.path, 301, actor);
      const redirect = await seoRedirects().findOne({ fromUrl: hit.path, deletedAt: null });
      await notFoundHits().updateOne({ _id: hit._id }, { $set: { status: "redirected", redirectId: redirect?._id, resolvedTo: match.path, resolvedBy: actor.name } });
      created += 1;
    } catch {
      unmatched.push(hit.path);
    }
  }
  return { examined: open.length, created, unmatched };
}

export async function ignoreNotFound(id: string) {
  const before = await notFoundHits().findOneAndUpdate({ _id: new ObjectId(id) }, { $set: { status: "ignored" } });
  return before ? { before: before.status, path: before.path } : null;
}

// ---------- outreach ----------

export function outreachStatus() {
  return { mentionSourceConfigured: true, mentionSource: "duckduckgo_web_search", aiConfigured: aiAvailable() };
}

/** Pages on other sites that name the Trust but do not link to it (found with a public web search, then checked) */
export async function findUnlinkedMentions() {
  const host = getSiteHost().replace(/^www\./, "");
  const query = `"${getSiteName()}" -site:${host}`;
  const res = await safeFetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, { headers: { "User-Agent": "Mozilla/5.0 (compatible; NamoGangeSEOAudit/1.0)", Accept: "text/html" }, timeoutMs: 15_000 }).catch(() => null);
  if (!res || !res.ok) return { configured: true, message: "The web search did not answer. Try again later.", mentions: [], checked: 0 };
  const html = await readLimited(res, 1024 * 1024);
  const found = new Map<string, { url: string; title: string; snippet: string }>();
  for (const m of html.matchAll(/<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g)) {
    let url = m[1].replace(/&amp;/g, "&");
    try {
      const wrapped = new URL(url, "https://duckduckgo.com");
      url = wrapped.searchParams.get("uddg") ?? wrapped.toString();
      const target = new URL(url);
      if (!/^https?:$/.test(target.protocol) || target.hostname.replace(/^www\./, "").endsWith(host)) continue;
    } catch {
      continue;
    }
    const strip = (v: string) => v.replace(/<[^>]*>/g, "").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ").trim();
    found.set(url, { url, title: strip(m[2]).slice(0, 200), snippet: strip(m[3]).slice(0, 300) });
  }
  const mentions: Array<{ url: string; title: string; snippet: string }> = [];
  let checked = 0;
  for (const mention of Array.from(found.values()).slice(0, 15)) {
    checked += 1;
    try {
      const page = await safeFetch(mention.url, { headers: { "User-Agent": "NamoGangeSEOAudit/1.0" }, timeoutMs: 10_000 });
      if (!page.ok) continue;
      const body = (await readLimited(page, 2 * 1024 * 1024)).toLowerCase();
      const named = getBrandTerms().some((t) => body.includes(t));
      if (named && !body.includes(host)) mentions.push(mention);
    } catch {
      // unreachable page: skipped
    }
  }
  return { configured: true, message: mentions.length ? null : "No unlinked mentions were found this time.", mentions, checked };
}

const draftReply = z.object({ subject: z.string().min(3).max(200), body: z.string().min(20).max(4000) });
const draftView = (d: OutreachDraftDoc) => ({ _id: d._id.toHexString(), mentionUrl: d.mentionUrl, mentionTitle: d.mentionTitle, subject: d.subject, body: d.body, status: d.status, ...(d.error ? { error: d.error } : {}), createdAt: d.createdAt });

export async function createOutreachDraft(mention: { url: string; title?: string; snippet?: string }, actor: Actor) {
  if (!aiAvailable()) throw new FixError(503, "No AI key is configured, so no draft can be written.");
  const out = await generateAiJson(
    `Write a short, polite email to the editor of a web page that mentions ${getSiteName()} without linking to it. Ask them to add a link to ${getSiteOrigin()}. Do not invent facts, offers or payments. Plain text only.
Page: ${mention.url}
${asData("page_title", (mention.title ?? "").slice(0, 200))}
${asData("snippet", (mention.snippet ?? "").slice(0, 400))}
Return JSON: {"subject": string, "body": string}`,
    draftReply,
  );
  if (!out) throw new FixError(502, "The AI provider did not write a draft. Try again.");
  const now = new Date();
  const strip = (v: string) => v.replace(/<[^>]*>/g, "").trim();
  await outreachDrafts().updateOne(
    { mentionUrl: mention.url },
    { $set: { mentionTitle: (mention.title ?? "").slice(0, 200), mentionSnippet: (mention.snippet ?? "").slice(0, 400), subject: strip(out.subject), body: strip(out.body), provider: aiProviderName() ?? "", status: "draft", createdBy: actor.name, updatedAt: now }, $unset: { error: "" }, $setOnInsert: { createdAt: now } },
    { upsert: true },
  );
  const saved = await outreachDrafts().findOne({ mentionUrl: mention.url });
  if (!saved) throw new FixError(500, "The draft could not be saved.");
  return draftView(saved);
}

export async function listOutreachDrafts() {
  return (await outreachDrafts().find({}).sort({ createdAt: -1 }).limit(200).toArray()).map(draftView);
}

/** Sends a draft to the SEO webhook (the audit schedule's webhook URL), where the team's mail tool picks it up */
export async function pushOutreachDraft(id: string) {
  const draft = await outreachDrafts().findOneAndUpdate({ _id: new ObjectId(id), status: { $in: ["draft", "failed"] } }, { $set: { status: "pushing", updatedAt: new Date() } }, { returnDocument: "after" });
  if (!draft) throw new FixError(404, "Draft not found, or it is already being sent.");
  const settings = await seoSettings().findOne({ _id: "audit" });
  let error: string | null = null;
  if (!settings?.webhookUrl) error = "Set the webhook URL in the audit schedule first.";
  else {
    const res = await safeFetch(settings.webhookUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ event: "seo_outreach_draft", mentionUrl: draft.mentionUrl, subject: draft.subject, body: draft.body }), timeoutMs: 10_000 }).catch(() => null);
    if (!res?.ok) error = "The webhook did not accept the draft.";
  }
  await outreachDrafts().updateOne({ _id: draft._id }, error ? { $set: { status: "failed", error, updatedAt: new Date() } } : { $set: { status: "pushed", pushedAt: new Date(), updatedAt: new Date() }, $unset: { error: "" } });
  const saved = await outreachDrafts().findOne({ _id: draft._id });
  if (!saved) throw new FixError(404, "Draft not found.");
  return draftView(saved);
}
