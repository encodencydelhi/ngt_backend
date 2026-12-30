// 1-click SEO fixes, rollback and the fix history (ported from the Moksha Sewa audit). A fix writes the page's SEO
// record (see pageSeo.ts) and logs before/after values so it can be undone. Nothing is invented: when no AI provider
// gives a usable title or description, that field is skipped and reported, never filled from a template.
import { ObjectId } from "mongodb";
import { aiAvailable, generateAiText } from "./ai.ts";
import { getSiteDescription, getSiteHost, getSiteName, getSiteOrigin, isLocalSite } from "./audit/seoSite.ts";
import type { CrawlResult } from "./audit/crawler.service.ts";
import { RECOMMENDED_DESC, RECOMMENDED_TITLE } from "./audit/pageFindings.service.ts";
import { isValidFromPath, isValidToTarget, normalizeFromPath, resolveChain, type RedirectRule } from "./audit/redirectsExport.ts";
import { normalizeSchemaMarkup, schemaProblem } from "./audit/schemaMarkup.ts";
import { isGenericAlt } from "./audit/altText.ts";
import { type PageSeo, isPageSeoField, readPageSeo, seoPathOf, StalePageSeoError, writePageSeo } from "./pageSeo.ts";
import { locationState } from "./locations.ts";
import { publicPages } from "./publicPages.ts";
import { auditSnapshots, type FixLogDoc, fixLogs, imageAlts, liveSnapshot, notFoundHits, seoRedirects } from "./store.ts";

export const TITLE_MIN = RECOMMENDED_TITLE.min;
export const TITLE_MAX = RECOMMENDED_TITLE.max;
export const DESC_MIN = RECOMMENDED_DESC.min;
export const DESC_MAX = RECOMMENDED_DESC.max;
export const MAX_AUTOFIX_PAGES = 100;

export class FixError extends Error {
  status: number;
  stale: boolean;
  constructor(status: number, message: string, stale = false) {
    super(message);
    this.status = status;
    this.stale = stale;
  }
}

export const ISSUE_TYPES = ["title", "description", "canonical", "og", "schema", "robots", "h1", "redirect", "image_alt", "all"] as const;
export type IssueType = (typeof ISSUE_TYPES)[number];

export interface AutoFixOptions {
  metaTitle?: string;
  metaDescription?: string;
  h1Heading?: string;
  h1ExtraTag?: "h2" | "h3" | "h4" | "p" | "div";
  canonicalUrl?: string;
  fromUrl?: string;
  toUrl?: string;
  statusCode?: 301 | 302 | 307 | 308;
  imageSrc?: string;
  altText?: string;
  alt?: string;
  ogImage?: string;
  schemaMarkup?: string;
}

export interface Actor {
  name: string;
  id: ObjectId | null;
}
export const AUTO_PILOT: Actor = { name: "AI Auto-Pilot", id: null };

export interface FixResult {
  success: boolean;
  message: string;
  fixLog?: FixLogView;
  fixLogs?: FixLogView[];
  appliedFixes?: string[];
  skipped?: Record<string, string>;
  dryRun?: boolean;
  preview?: Array<{ type: string; before: unknown; after: unknown }>;
}

export const escapeHtml = (v: string) => v.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escapeRegex = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** "/About-Us/" or a full URL of the site -> "/About-Us" (case kept) */
export function toCleanPath(raw: string): string {
  let value = (raw || "").trim();
  if (/^https?:\/\//i.test(value)) {
    try {
      value = new URL(value).pathname;
    } catch {
      value = "/";
    }
  }
  return seoPathOf(value.replace(/\.\.+/g, ""));
}
export const toAbsoluteUrl = (raw: string) => {
  const path = toCleanPath(raw);
  return `${getSiteOrigin()}${path === "/" ? "" : path}`;
};
const routeKey = (path: string) => path.toLowerCase().replace(/\/+$/, "") || "/";

function readableName(path: string): string {
  if (path === "/") return "Home";
  const last = path.split("/").filter(Boolean).pop() || path;
  return last.replace(/[-_]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Redirect targets: a path of this site or an https URL on this host (never an open redirect) */
export function isSafeRedirectTarget(target: string): boolean {
  const trimmed = target.trim();
  if (/^(javascript|data|vbscript):/i.test(trimmed) || !isValidToTarget(trimmed)) return false;
  if (trimmed.startsWith("/")) return true;
  try {
    const url = new URL(trimmed);
    const bare = (h: string) => h.toLowerCase().replace(/^www\./, "");
    return url.protocol === "https:" && bare(url.hostname) === bare(getSiteHost());
  } catch {
    return false;
  }
}

export type CrawlFacts = Pick<CrawlResult, "requestedPath" | "httpStatus" | "ok" | "title" | "metaDescription" | "canonical" | "canonicalStatus" | "openGraph" | "jsonLdBlocks" | "h1">;

export async function loadCrawls(): Promise<CrawlFacts[]> {
  const snap = await auditSnapshots().findOne(liveSnapshot, {
    sort: { createdAt: -1 },
    projection: { "crawls.requestedPath": 1, "crawls.httpStatus": 1, "crawls.ok": 1, "crawls.title": 1, "crawls.metaDescription": 1, "crawls.canonical": 1, "crawls.canonicalStatus": 1, "crawls.openGraph": 1, "crawls.jsonLdBlocks": 1, "crawls.h1": 1 },
  });
  return Array.isArray(snap?.crawls) ? snap.crawls : [];
}

/** Accept fixed public routes before the first audit. Verify other paths against crawl or saved data. */
async function assertKnownRoute(path: string, crawls: CrawlFacts[]) {
  if (publicPages.has(path)) return;
  const location = await locationState(path);
  if (location === "published") return;
  if (location === "hidden") throw new FixError(400, "Publish the location page before editing its SEO.");
  if (!/^\/[\p{L}\p{N}/_-]{1,200}$/u.test(path) || path.includes("//")) throw new FixError(400, "Invalid route.");
  if (crawls.some((c) => routeKey(toCleanPath(c.requestedPath || "/")) === routeKey(path))) return;
  const stored = await readPageSeo(path);
  if (stored.source !== "none") return;
  throw new FixError(400, `Unknown route "${path}": it is not a page of this site. Run an audit first.`);
}

const lenOk = (v: string | null | undefined, min: number, max: number) => {
  const n = (v || "").trim().length;
  return n >= min && n <= max;
};

export function altFromFilename(src: string): string | null {
  let name = "";
  try {
    name = decodeURIComponent(new URL(src, "https://x.invalid").pathname.split("/").pop() || "");
  } catch {
    name = src.split("/").pop() || "";
  }
  name = name.replace(/\.[a-f0-9]{6,12}(?=\.)/gi, "").replace(/\.w\d+/gi, "");
  const words = name
    .replace(/\.[a-z0-9]{2,5}$/i, "")
    .split(/[-_.\s]+/)
    .filter((w) => /^[a-z0-9]{2,}$/i.test(w) && !/^(img|image|photo|pic|picture|bg|background|thumb|thumbnail|copy|final|new|untitled|webp|jpeg|jpg|png|small|large|medium|w\d+|v\d+|\d{6,})$/i.test(w));
  if (words.length === 0) return null;
  const text = words.join(" ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export interface FixLogView {
  _id: string;
  pageUrl: string;
  route: string;
  issueType: string;
  previousValue: unknown;
  newValue: unknown;
  fixedBy: "AUTO_PILOT_AI" | "ADMIN";
  fixedByUser: string;
  status: "SUCCESS" | "FAILED" | "REVERTED";
  storedStatus: string;
  errorReason?: string;
  reverted: boolean;
  revertedAt?: string;
  createdAt: string;
}
export function toLogView(log: FixLogDoc): FixLogView {
  return {
    _id: log._id.toHexString(),
    pageUrl: log.pageUrl,
    route: log.route,
    issueType: log.issueType,
    previousValue: log.previousValue,
    newValue: log.newValue,
    fixedBy: log.fixedBy === AUTO_PILOT.name ? "AUTO_PILOT_AI" : "ADMIN",
    fixedByUser: log.fixedBy,
    status: log.reverted ? "REVERTED" : log.status === "applied" ? "SUCCESS" : "FAILED",
    storedStatus: log.status,
    ...(log.errorReason ? { errorReason: log.errorReason } : {}),
    reverted: log.reverted,
    ...(log.revertedAt ? { revertedAt: log.revertedAt.toISOString() } : {}),
    createdAt: log.createdAt.toISOString(),
  };
}

export async function newLog(entry: Omit<FixLogDoc, "_id" | "createdAt" | "updatedAt" | "reverted" | "fixedBy" | "fixedById">, actor: Actor): Promise<FixLogDoc> {
  const now = new Date();
  const doc: FixLogDoc = { _id: new ObjectId(), ...entry, fixedBy: actor.name, fixedById: actor.id, reverted: false, createdAt: now, updatedAt: now };
  await fixLogs().insertOne(doc);
  return doc;
}
export async function settleLog(id: ObjectId, error?: unknown): Promise<FixLogDoc | null> {
  const update = error
    ? { $set: { status: "failed" as const, errorReason: error instanceof FixError ? error.message : "The change could not be saved.", updatedAt: new Date() } }
    : { $set: { status: "applied" as const, updatedAt: new Date() }, $unset: { errorReason: "" as const } };
  return fixLogs().findOneAndUpdate({ _id: id }, update, { returnDocument: "after" });
}

export const pick = (src: PageSeo, keys: string[]): Partial<PageSeo> => Object.fromEntries(keys.filter(isPageSeoField).map((k) => [k, src[k]]));

/** Active redirects as rules (for loop and chain checks) */
async function activeRules(except: string): Promise<RedirectRule[]> {
  const rows = await seoRedirects().find({ isActive: true, deletedAt: null }, { projection: { fromUrl: 1, toUrl: 1, statusCode: 1 } }).limit(5000).toArray();
  return rows.filter((r) => normalizeFromPath(r.fromUrl) !== except).map((r) => ({ from: r.fromUrl, to: r.toUrl, status: r.statusCode }));
}

export async function createRedirect(fromRaw: string, toRaw: string, statusCode: 301 | 302 | 307 | 308, actor: Actor): Promise<FixResult> {
  let fromUrl = fromRaw.trim();
  if (/^https?:\/\//i.test(fromUrl)) {
    try {
      fromUrl = new URL(fromUrl).pathname;
    } catch {
      throw new FixError(400, "Invalid source URL (fromUrl).");
    }
  }
  fromUrl = normalizeFromPath(fromUrl);
  const toUrlRaw = toRaw.trim();
  if (!isValidFromPath(fromUrl)) throw new FixError(400, "Invalid source URL: it must be a plain path (no wildcards, query, spaces or backslashes).");
  if (!isSafeRedirectTarget(toUrlRaw)) throw new FixError(400, `Invalid redirect destination: use a path on this site or an https URL on ${getSiteHost()}.`);
  const chain = resolveChain(fromUrl, toUrlRaw, await activeRules(fromUrl));
  if (chain.loop) throw new FixError(400, "Invalid redirect: it would create a redirect loop.");
  const toUrl = chain.final;
  if (normalizeFromPath(toUrl) === fromUrl) throw new FixError(400, "A redirect cannot point to itself.");

  const existing = await seoRedirects().findOne({ fromUrl });
  const previousValue = existing && !existing.deletedAt ? { toUrl: existing.toUrl, statusCode: existing.statusCode, isActive: existing.isActive } : null;
  const log = await newLog({ pageUrl: fromUrl, route: fromUrl, issueType: "redirect", previousValue, newValue: { fromUrl, toUrl, statusCode }, status: "failed", errorReason: "not completed", snapshot: { before: previousValue ?? {}, after: { fromUrl, toUrl, statusCode } } }, actor);
  const now = new Date();
  try {
    await seoRedirects().updateOne(
      { fromUrl },
      { $set: { toUrl, statusCode, isActive: true, deletedAt: null, updatedAt: now }, $setOnInsert: { fromUrl, hits: 0, createdBy: actor.name, createdAt: now } },
      { upsert: true },
    );
  } catch (error) {
    await settleLog(log._id, error);
    throw error;
  }
  const saved = await settleLog(log._id);
  return { success: true, message: `Created ${statusCode} redirect from ${fromUrl} to ${toUrl}`, fixLog: saved ? toLogView(saved) : undefined };
}

async function fixImageAlt(path: string, options: AutoFixOptions, crawls: CrawlFacts[], actor: Actor, dryRun: boolean): Promise<FixResult> {
  const imageSrc = options.imageSrc?.trim();
  if (!imageSrc || imageSrc.length > 2048 || !/^(https?:\/\/|\/)[^\s\u0000-\u001f]*$/.test(imageSrc)) throw new FixError(400, "imageSrc must be an image URL or a path starting with /.");
  await assertKnownRoute(path, crawls);
  const typed = (options.altText || options.alt)?.trim();
  let altText = typed || altFromFilename(imageSrc);
  if (!typed && altText && isGenericAlt(altText)) altText = null;
  if (!altText && aiAvailable()) {
    const ai = await generateAiText(`Write a concise, literal alt text (max 12 words) for an image on the page "${readableName(path)}" of ${getSiteName()}. The image file is named "${imageSrc.split("/").pop()?.slice(0, 120)}". Do not guess details you cannot know from the file name. Never answer with only "icon", "image", "logo" or "photo". Output ONLY the alt text.`, 40);
    if (ai && ai.length >= 4 && ai.length <= 125 && !isGenericAlt(ai)) altText = ai;
  }
  if (!altText) return { success: false, message: "No meaningful alt text could be derived for this image: type one yourself.", skipped: { image_alt: aiAvailable() ? "no_usable_text" : "ai_unavailable" } };
  altText = altText.slice(0, 125);
  const before = await imageAlts().findOne({ _id: imageSrc });
  const previousAlt = before?.alt ?? null;
  if (dryRun) return { success: true, dryRun: true, message: "Dry run preview", preview: [{ type: "image_alt", before: previousAlt || "(none)", after: altText }] };
  const log = await newLog({ pageUrl: toAbsoluteUrl(path), route: path, issueType: "image_alt", previousValue: { imageSrc, alt: previousAlt }, newValue: { imageSrc, alt: altText }, status: "failed", errorReason: "not completed", snapshot: { before: { imageSrc, alt: previousAlt }, after: { imageSrc, alt: altText } } }, actor);
  try {
    await imageAlts().updateOne({ _id: imageSrc }, { $set: { alt: altText, route: path, updatedAt: new Date(), updatedBy: actor.name } }, { upsert: true });
  } catch (error) {
    await settleLog(log._id, error);
    throw error;
  }
  const saved = await settleLog(log._id);
  return { success: true, message: `Saved alt text for image "${imageSrc.slice(-40)}"`, fixLog: saved ? toLogView(saved) : undefined };
}

function schemaFor(path: string, absoluteUrl: string, description: string): string {
  const origin = getSiteOrigin();
  const brand = getSiteName();
  const name = readableName(path);
  const graph =
    path === "/"
      ? [
          { "@type": "NGO", "@id": `${origin}/#organization`, name: brand, url: origin, logo: `${origin}/logo.png`, description: getSiteDescription() },
          { "@type": "WebSite", "@id": `${origin}/#website`, url: origin, name: brand, publisher: { "@id": `${origin}/#organization` } },
        ]
      : [
          {
            "@type": "WebPage",
            "@id": `${absoluteUrl}#webpage`,
            url: absoluteUrl,
            name: `${name} | ${brand}`,
            description,
            isPartOf: { "@id": `${origin}/#website` },
            publisher: { "@id": `${origin}/#organization` },
          },
          {
            "@type": "BreadcrumbList",
            itemListElement: [
              { "@type": "ListItem", position: 1, name: "Home", item: origin },
              { "@type": "ListItem", position: 2, name, item: absoluteUrl },
            ],
          },
        ];
  return `<script type="application/ld+json">\n${JSON.stringify({ "@context": "https://schema.org", "@graph": graph }, null, 2).replace(/</g, "\\u003c")}\n</script>`;
}

export async function autoFixPage(route: string, issueType: IssueType | "metadata", options: AutoFixOptions, actor: Actor, ctx: { crawls?: CrawlFacts[]; dryRun?: boolean } = {}): Promise<FixResult> {
  if (issueType === "redirect") {
    if (!options.toUrl?.trim()) throw new FixError(400, "Destination (toUrl) is required for a redirect.");
    if (ctx.dryRun) return { success: true, dryRun: true, message: "Dry run preview", preview: [{ type: "redirect", before: null, after: { fromUrl: options.fromUrl || route, toUrl: options.toUrl } }] };
    return createRedirect(options.fromUrl || route, options.toUrl, options.statusCode ?? 301, actor);
  }
  const path = toCleanPath(route);
  const absoluteUrl = toAbsoluteUrl(path);
  const pageName = readableName(path);
  const brand = getSiteName();
  const crawls = ctx.crawls ?? (await loadCrawls());
  if (issueType === "image_alt") return fixImageAlt(path, options, crawls, actor, Boolean(ctx.dryRun));

  await assertKnownRoute(path, crawls);
  const auto = issueType === "all";
  const crawl = crawls.find((c) => routeKey(toCleanPath(c.requestedPath || "/")) === routeKey(path));
  if (auto && (!crawl || !crawl.ok || (crawl.httpStatus ?? 200) >= 400)) return { success: true, message: `No healthy crawl data for ${path}: nothing changed`, appliedFixes: [], skipped: { page: "no_crawl" } };

  const stored = await readPageSeo(path);
  const cur: PageSeo = { ...stored.seo };
  // a page without saved SEO keeps what the live page shows today
  if (stored.source === "none" && crawl) {
    cur.metaTitle = (crawl.title ?? "").trim().slice(0, TITLE_MAX);
    cur.metaDescription = (crawl.metaDescription ?? "").trim().slice(0, DESC_MAX);
  }
  const skipped: Record<string, string> = {};
  const alreadySaved: string[] = [];
  const changes: Array<{ type: string; before: Partial<PageSeo>; after: Partial<PageSeo>; prev: unknown; next: unknown }> = [];
  const apply = (type: string, patch: Partial<PageSeo>, prev: unknown, next: unknown) => {
    const before = pick(cur, Object.keys(patch));
    Object.assign(cur, patch);
    changes.push({ type, before, after: { ...patch }, prev, next });
  };

  // TITLE
  if ((issueType === "metadata" && options.metaTitle) || issueType === "title" || (auto && !lenOk(crawl?.title, TITLE_MIN, TITLE_MAX) && !lenOk(cur.metaTitle, TITLE_MIN, TITLE_MAX))) {
    let title = options.metaTitle?.trim();
    if (title && title.length > TITLE_MAX) throw new FixError(400, `The title must be at most ${TITLE_MAX} characters.`);
    if (!title) {
      const ai = aiAvailable() ? await generateAiText(`Write an optimized SEO title tag for the page "${pageName}" of ${brand} (${getSiteDescription()}). Strictly ${TITLE_MIN + 5} to ${TITLE_MAX - 5} characters including the brand name. Output ONLY the title text.`, 40) : null;
      if (ai && lenOk(ai, TITLE_MIN, TITLE_MAX)) title = ai;
      else {
        const existing = (crawl?.title ?? cur.metaTitle).trim();
        if (existing.length > TITLE_MAX) {
          const cut = existing.slice(0, TITLE_MAX - 1).replace(/[,;:|\s-]+[^\s]*$/, "").trim();
          if (lenOk(cut, TITLE_MIN, TITLE_MAX)) title = cut;
        }
        if (!title) skipped.title = ai ? "ai_out_of_range" : "ai_unavailable";
      }
    }
    if (title && title === cur.metaTitle.trim()) alreadySaved.push(`title “${title}”`);
    else if (title) {
      const patch: Partial<PageSeo> = { metaTitle: title };
      if (!cur.ogTitle.trim() || cur.ogTitle.trim() === cur.metaTitle.trim()) patch.ogTitle = title;
      apply("title", patch, cur.metaTitle, title);
    }
  }

  // DESCRIPTION
  if ((issueType === "metadata" && options.metaDescription) || issueType === "description" || (auto && !lenOk(crawl?.metaDescription, DESC_MIN, DESC_MAX) && !lenOk(cur.metaDescription, DESC_MIN, DESC_MAX))) {
    let desc = options.metaDescription?.trim();
    if (desc && desc.length > DESC_MAX) throw new FixError(400, `The description must be at most ${DESC_MAX} characters.`);
    if (!desc) {
      const existing = (cur.metaDescription.trim() || crawl?.metaDescription?.trim() || "").replace(/\s+/g, " ");
      const noNewNumbers = (out: string) => (out.match(/\d+/g) || []).every((n) => existing.includes(n));
      if (existing.length > DESC_MAX) {
        const room = existing.slice(0, DESC_MAX - 1);
        const ends: number[] = [];
        for (const m of room.matchAll(/[.!?।](?=\s)/g)) ends.push((m.index ?? 0) + 1);
        for (const m of room.matchAll(/(?:,|;|:|\s[—–-])(?=\s)/g)) ends.push(m.index ?? 0);
        for (const at of ends.sort((x, y) => y - x)) {
          const cut = room.slice(0, at).replace(/[\s,;:—–-]+$/, "").trim();
          const done = /[.!?।]$/.test(cut) ? cut : `${cut}.`;
          if (lenOk(done, DESC_MIN, DESC_MAX)) {
            desc = done;
            break;
          }
        }
      }
      if (!desc) {
        const prompt = existing
          ? `Rewrite this meta description for the page "${pageName}" of ${brand} so it is between ${DESC_MIN + 5} and ${DESC_MAX - 5} characters. Keep the same meaning and as much of its wording as possible. Add NO new facts, numbers, names or promises. Output ONLY the description.\n\n<<<description\n${existing}\n>>>`
          : `Write an SEO meta description for the page "${pageName}" of ${brand} (${getSiteDescription()}). Strictly ${DESC_MIN + 5} to ${DESC_MAX - 5} characters, with a clear call to action. Output ONLY the description.`;
        let ai: string | null = null;
        let note = "";
        for (let attempt = 0; attempt < 3 && aiAvailable(); attempt++) {
          const out = (await generateAiText(prompt + note, 120))?.replace(/\s+/g, " ").trim() ?? null;
          if (!out) break;
          ai = out;
          if (lenOk(out, DESC_MIN, DESC_MAX) && (!existing || noNewNumbers(out))) {
            desc = out;
            break;
          }
          note = `\n\nYour previous answer had ${out.length} characters. It MUST be between ${DESC_MIN + 5} and ${DESC_MAX - 5} characters${existing ? " and add no new numbers" : ""}. Try again.`;
        }
        if (!desc) skipped.description = ai ? "ai_out_of_range" : "ai_unavailable";
      }
    }
    if (desc && desc === cur.metaDescription.trim()) alreadySaved.push("description");
    else if (desc) {
      const patch: Partial<PageSeo> = { metaDescription: desc };
      if (!cur.ogDescription.trim() || cur.ogDescription.trim() === cur.metaDescription.trim()) patch.ogDescription = desc;
      apply("description", patch, cur.metaDescription, desc);
    }
  }

  // CANONICAL
  if (issueType === "canonical" || (auto && (crawl?.canonicalStatus !== "self" || !cur.canonicalUrl.trim()))) {
    const url = options.canonicalUrl?.trim() || absoluteUrl;
    if (isLocalSite()) {
      if (!URL.canParse(url) || new URL(url).origin !== getSiteOrigin() || /[\\\s#]/.test(url) || new URL(url).username || new URL(url).password) {
        throw new FixError(400, "Use the configured local website origin for the canonical URL.");
      }
    } else if (!isSafeRedirectTarget(url) || !url.startsWith("https://")) {
      throw new FixError(400, "Use an HTTPS canonical URL on " + getSiteHost() + ".");
    }
    if (url === cur.canonicalUrl.trim()) alreadySaved.push("canonical");
    else apply("canonical", { canonicalUrl: url, canonicalTag: `<link rel="canonical" href="${escapeHtml(url)}" />` }, cur.canonicalUrl, url);
  }

  // OPEN GRAPH: only empty fields are filled
  const ogIncomplete = !(crawl?.openGraph?.["og:title"] && crawl?.openGraph?.["og:description"] && crawl?.openGraph?.["og:image"]);
  if (issueType === "og" || (auto && ogIncomplete)) {
    const patch: Partial<PageSeo> = {};
    const title = cur.ogTitle.trim() || cur.metaTitle.trim() || (crawl?.title ?? "").trim();
    const desc = cur.ogDescription.trim() || cur.metaDescription.trim() || (crawl?.metaDescription ?? "").trim();
    // The image the website shows now is not copied: with none saved, it follows the page's hero
    const image = cur.ogImage.trim() || options.ogImage?.trim();
    if (options.ogImage && !/^https:\/\//i.test(options.ogImage)) throw new FixError(400, "The share image must be an https URL.");
    if (!cur.ogTitle.trim() && title) patch.ogTitle = title;
    if (!cur.ogDescription.trim() && desc) patch.ogDescription = desc;
    if (!cur.ogImage.trim() && image) patch.ogImage = image;
    if (Object.keys(patch).length === 0) skipped.og = "no_source_value";
    else apply("og", patch, { ogTitle: cur.ogTitle, ogDescription: cur.ogDescription, ogImage: cur.ogImage }, { ogTitle: patch.ogTitle ?? cur.ogTitle, ogDescription: patch.ogDescription ?? cur.ogDescription, ogImage: patch.ogImage ?? cur.ogImage });
  }

  // SCHEMA
  if (issueType === "schema" || (auto && (crawl?.jsonLdBlocks ?? 0) === 0 && !cur.schemaMarkup.trim())) {
    const typed = options.schemaMarkup?.trim();
    let schema: string;
    if (typed) {
      const problem = schemaProblem(typed);
      if (problem) throw new FixError(400, problem);
      schema = `<script type="application/ld+json">\n${(normalizeSchemaMarkup(typed) ?? "").replace(/</g, "\\u003c")}\n</script>`;
    } else schema = schemaFor(path, absoluteUrl, cur.metaDescription || crawl?.metaDescription || getSiteDescription());
    apply("schema", { schemaMarkup: schema }, cur.schemaMarkup, schema);
  }

  // ROBOTS: explicit only (forcing index could undo a deliberate noindex)
  if (issueType === "robots") apply("robots", { robotsIndex: true, robotsFollow: true }, { robotsIndex: cur.robotsIndex, robotsFollow: cur.robotsFollow }, { robotsIndex: true, robotsFollow: true });

  // H1 (the page's own H1 text, which the website shows from the SEO record)
  const h1Multiple = (crawl?.h1?.length ?? 0) > 1;
  if (issueType === "h1" || (auto && h1Multiple && !cur.h1Heading.trim())) {
    const heading = (options.h1Heading?.trim() || crawl?.h1?.[0]?.trim() || pageName).slice(0, 200);
    if (!heading) skipped.h1 = "h1_text_required";
    else if (heading === cur.h1Heading.trim()) alreadySaved.push("H1");
    else apply("h1", { h1Heading: heading }, cur.h1Heading, heading);
  }

  if (changes.length === 0) {
    if (alreadySaved.length && !Object.keys(skipped).length) return { success: true, message: `Already saved: the ${alreadySaved.join(" and the ")} of ${path} ${alreadySaved.length > 1 ? "are" : "is"} already set. The website shows it once its page cache refreshes.`, appliedFixes: [], skipped };
    const explicitFailed = !auto && Object.keys(skipped).length > 0;
    return {
      success: !explicitFailed,
      message: explicitFailed
        ? skipped.title === "ai_unavailable" || skipped.description === "ai_unavailable"
          ? "No AI provider answered, so nothing was written. Type the text yourself."
          : `Nothing was written: ${Object.entries(skipped).map(([k, v]) => `${k} (${v})`).join(", ")}`
        : `Nothing needed fixing on ${path}`,
      appliedFixes: [],
      skipped,
    };
  }
  if (ctx.dryRun) return { success: true, dryRun: true, message: `Preview for ${path}: nothing was saved yet.`, preview: changes.map((c) => ({ type: c.type, before: c.prev, after: c.next })), appliedFixes: [], skipped };

  const logs: FixLogDoc[] = [];
  for (const change of changes) logs.push(await newLog({ pageUrl: absoluteUrl, route: path, issueType: change.type, previousValue: change.prev as FixLogDoc["previousValue"], newValue: change.next as FixLogDoc["newValue"], status: "failed", errorReason: "not completed", snapshot: { before: change.before, after: change.after } }, actor));
  const merged: Partial<PageSeo> = {};
  for (const change of changes) Object.assign(merged, change.after);
  // a page without saved SEO gets a record seeded with what the live page shows (title and description)
  const seed: Partial<PageSeo> = stored.source === "none" ? { metaTitle: cur.metaTitle, metaDescription: cur.metaDescription } : {};
  const settled: FixLogDoc[] = [];
  try {
    await writePageSeo(path, { ...seed, ...merged }, actor.name);
    for (const log of logs) {
      const done = await settleLog(log._id);
      if (done) settled.push(done);
    }
  } catch (error) {
    for (const log of logs) await settleLog(log._id, error);
    throw error;
  }
  return { success: true, message: `Applied ${changes.length} fix(es) on ${path}`, fixLogs: settled.map(toLogView), appliedFixes: changes.map((c) => c.type), skipped };
}

export async function autoFixAllPages(actor: Actor, maxPages: number, onProgress?: (done: number, total: number) => Promise<void>) {
  const cap = Math.max(1, Math.min(MAX_AUTOFIX_PAGES, Math.floor(maxPages) || MAX_AUTOFIX_PAGES));
  const crawls = await loadCrawls();
  const paths = Array.from(new Set(crawls.filter((c) => c.ok && (c.httpStatus ?? 200) < 400 && c.requestedPath).map((c) => toCleanPath(c.requestedPath))));
  const routes = paths.slice(0, cap);
  const logs: FixLogView[] = [];
  let fixedCount = 0;
  let failedCount = 0;
  let skippedCount = 0;
  for (const [index, route] of routes.entries()) {
    try {
      const result = await autoFixPage(route, "all", {}, actor, { crawls });
      if (result.fixLogs?.length) {
        logs.push(...result.fixLogs);
        fixedCount++;
      } else if (result.skipped && Object.keys(result.skipped).length) skippedCount++;
    } catch (error) {
      failedCount++;
      await newLog({ pageUrl: toAbsoluteUrl(route), route, issueType: "all", previousValue: null, newValue: null, status: "failed", errorReason: error instanceof FixError ? error.message : "The fix failed." }, actor);
    }
    await onProgress?.(index + 1, routes.length);
  }
  return { success: true, totalPages: routes.length, fixedCount, failedCount, skippedCount, truncated: paths.length > routes.length, logs: logs.slice(0, 300) };
}

/** Undo a fix: old values go back only while the fields still hold what the fix wrote (409 otherwise, unless force). */
export async function rollbackFix(id: string, actor: Actor, force: boolean) {
  const log = await fixLogs().findOne({ _id: new ObjectId(id) });
  if (!log) throw new FixError(404, "Fix log not found.");
  if (log.reverted || log.status !== "applied") throw new FixError(409, log.reverted ? "This fix has already been reverted." : "Only an applied fix can be rolled back.");
  const snap = log.snapshot;
  if (!snap) throw new FixError(409, `Fixes of type "${log.issueType}" cannot be rolled back automatically.`);
  const claimed = await fixLogs().findOneAndUpdate({ _id: log._id, reverted: false, status: "applied" }, { $set: { reverted: true, revertedAt: new Date(), revertedBy: actor.name, status: "reverted", updatedAt: new Date() } }, { returnDocument: "after" });
  if (!claimed) throw new FixError(409, "This fix has already been reverted.");
  const release = () => fixLogs().updateOne({ _id: log._id }, { $set: { reverted: false, status: "applied" }, $unset: { revertedAt: "", revertedBy: "" } });
  const stale = (what: string) => new FixError(409, `Cannot roll back: ${what} was changed after this fix. Roll back with force to overwrite the newer value.`, true);
  try {
    if (log.issueType === "redirect") {
      const fromUrl = String(snap.after.fromUrl || log.route);
      const current = await seoRedirects().findOne({ fromUrl, deletedAt: null });
      if (!current) throw new FixError(404, `The redirect from ${fromUrl} no longer exists.`);
      if (!force && current.toUrl !== snap.after.toUrl) throw stale("the redirect");
      const prev = snap.before as { toUrl?: string; statusCode?: 301 | 302 | 307 | 308; isActive?: boolean };
      if (prev.toUrl) await seoRedirects().updateOne({ _id: current._id }, { $set: { toUrl: prev.toUrl, statusCode: prev.statusCode ?? 301, isActive: prev.isActive ?? true, updatedAt: new Date() } });
      else await seoRedirects().updateOne({ _id: current._id }, { $set: { isActive: false, deletedAt: new Date(), updatedAt: new Date() } });
      await notFoundHits().updateOne({ path: fromUrl, status: "redirected" }, { $set: { status: "open" }, $unset: { redirectId: "", resolvedTo: "", resolvedBy: "" } });
    } else if (log.issueType === "image_alt") {
      const src = String(snap.after.imageSrc);
      const current = await imageAlts().findOne({ _id: src });
      if (!force && current?.alt !== snap.after.alt) throw stale("the image alt text");
      const prevAlt = typeof snap.before.alt === "string" ? snap.before.alt : null;
      await imageAlts().updateOne({ _id: src }, { $set: { alt: prevAlt ?? "", updatedAt: new Date(), updatedBy: actor.name } }, { upsert: true });
    } else {
      const before: Partial<PageSeo> = {};
      const after: Partial<PageSeo> = {};
      for (const [k, v] of Object.entries(snap.before)) if (isPageSeoField(k)) Object.assign(before, { [k]: v });
      for (const [k, v] of Object.entries(snap.after)) if (isPageSeoField(k)) Object.assign(after, { [k]: v });
      if (!Object.keys(before).length) throw new FixError(409, `Fixes of type "${log.issueType}" cannot be rolled back automatically.`);
      try {
        await writePageSeo(log.route, before, actor.name, force ? undefined : after);
      } catch (error) {
        if (error instanceof StalePageSeoError) throw stale(log.issueType);
        throw error;
      }
    }
  } catch (error) {
    await release();
    throw error;
  }
  return { success: true, message: `Rolled back fix "${log.issueType}" for ${log.route}`, log: toLogView(claimed) };
}

export async function listFixLogs(params: { page: number; limit: number; route?: string; issueType?: string; reverted?: boolean }) {
  const filter: Record<string, unknown> = {};
  if (params.route) filter.route = { $regex: escapeRegex(params.route.slice(0, 200)), $options: "i" };
  if (params.issueType) filter.issueType = params.issueType;
  if (params.reverted !== undefined) filter.reverted = params.reverted;
  const [logs, total] = await Promise.all([
    fixLogs().find(filter).sort({ createdAt: -1 }).skip((params.page - 1) * params.limit).limit(params.limit).toArray(),
    fixLogs().countDocuments(filter),
  ]);
  return { logs: logs.map(toLogView), pagination: { page: params.page, limit: params.limit, total, totalPages: Math.ceil(total / params.limit) } };
}

