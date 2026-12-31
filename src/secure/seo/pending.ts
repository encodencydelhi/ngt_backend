// Pending vs resolved SEO issues and the live health score (ported from the Moksha Sewa audit). Each issue of the
// latest crawl is compared with what is saved NOW (SEO records, image alt texts, redirects): a compliant saved value
// that the live page does not show yet is "resolved, waiting for the website"; a rolled-back fix brings it back.
import { isGenericAlt } from "./audit/altText.ts";
import { extractCanonicalUrl, validateCanonical } from "./audit/canonicalUtil.ts";
import type { CrawlResult } from "./audit/crawler.service.ts";
import { isBrokenLink, linkStatusesFromList } from "./audit/linkCheck.service.ts";
import { normalizeFromPath } from "./audit/redirectsExport.ts";
import { getSiteOrigin } from "./audit/seoSite.ts";
import { DESC_MAX, DESC_MIN, TITLE_MAX, TITLE_MIN, toCleanPath } from "./fixes.ts";
import { locationSlug } from "./locationPath.ts";
import { allPageSeo, type PageSeo } from "./pageSeo.ts";
import { places } from "./places.ts";
import { auditSnapshots, fixLogs, imageAlts, liveSnapshot, seoRedirects } from "./store.ts";

export type PendingIssueType = "title" | "description" | "canonical" | "h1" | "og" | "schema" | "image_alt" | "redirect" | "robots";
export interface PendingIssue {
  id: string;
  route: string;
  pageUrl: string;
  issueType: PendingIssueType;
  severity: "critical" | "warning" | "notice";
  title: string;
  detail: string;
  currentValue: string | null;
  imageSrc?: string;
  actions: Array<"auto_fix" | "redirect" | "override_h1">;
  awaitingDeploy?: boolean;
}
export interface PendingState {
  hasAudit: boolean;
  snapshotAt: string | null;
  reportScore: number | null;
  healthScoreAtAudit: number | null;
  healthScore: number | null;
  pending: PendingIssue[];
  resolved: PendingIssue[];
  counts: { pending: number; resolved: number; critical: number; warning: number; notice: number };
  truncated: boolean;
}

const WEIGHT: Record<PendingIssueType, number> = { title: 1, description: 1, canonical: 1, h1: 1, og: 0.5, schema: 0.5, image_alt: 0.25, redirect: 1, robots: 1 };
const SEVERITY: Record<PendingIssueType, PendingIssue["severity"]> = { title: "critical", description: "critical", canonical: "critical", h1: "critical", redirect: "critical", robots: "critical", og: "warning", schema: "warning", image_alt: "warning" };
const MAX_LISTED = 500;
const sameText = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim().toLowerCase();
const routeKey = (path: string) => path.toLowerCase().replace(/\/+$/, "") || "/";

export const scoreFrom = (pendingWeight: number, possibleWeight: number): number | null => (possibleWeight <= 0 ? null : Math.max(0, Math.min(100, Math.round(100 * (1 - pendingWeight / possibleWeight)))));

function pathOfUrl(href: string): string | null {
  try {
    return new URL(href, getSiteOrigin()).pathname.replace(/\/+$/, "") || "/";
  } catch {
    return null;
  }
}

/** Which of these addresses are location pages that staff removed */
async function removedPages(paths: string[]): Promise<Set<string>> {
  const bySlug = new Map(paths.flatMap((path) => { const at = locationSlug(path); return at ? [[at.slug, path] as const] : []; }));
  const removed = await places().find({ _id: { $in: [...bySlug.keys()] }, deletedAt: { $ne: null } }, { projection: { _id: 1 } }).toArray();
  return new Set(removed.flatMap(({ _id }) => bySlug.get(_id) ?? []));
}

export async function computePendingState(): Promise<PendingState> {
  const snap = await auditSnapshots().findOne(liveSnapshot, {
    sort: { createdAt: -1 },
    projection: { createdAt: 1, "report.seoScore": 1, linkChecks: 1, "crawls.requestedPath": 1, "crawls.httpStatus": 1, "crawls.ok": 1, "crawls.title": 1, "crawls.metaDescription": 1, "crawls.canonical": 1, "crawls.canonicalCount": 1, "crawls.h1": 1, "crawls.openGraph": 1, "crawls.jsonLdBlocks": 1, "crawls.images": 1, "crawls.indexable": 1, "crawls.robotsMeta": 1, "crawls.nofollowMeta": 1 },
  });
  if (!snap) return { hasAudit: false, snapshotAt: null, reportScore: null, healthScoreAtAudit: null, healthScore: null, pending: [], resolved: [], counts: { pending: 0, resolved: 0, critical: 0, warning: 0, notice: 0 }, truncated: false };
  const crawls: CrawlResult[] = Array.isArray(snap.crawls) ? snap.crawls : [];
  const [recentFixes, everFixed, seoByPath, alts, redirects] = await Promise.all([
    fixLogs().find({ status: "applied", reverted: false, createdAt: { $gte: snap.createdAt } }, { projection: { route: 1, issueType: 1, newValue: 1 } }).limit(5000).toArray(),
    fixLogs().find({ status: "applied", reverted: false }, { projection: { route: 1, issueType: 1 } }).limit(5000).toArray(),
    allPageSeo(),
    imageAlts().find({}).limit(5000).toArray(),
    seoRedirects().find({ isActive: true, deletedAt: null }, { projection: { fromUrl: 1 } }).limit(5000).toArray(),
  ]);
  // Pages that staff removed after the audit have nothing left to fix
  const gone = await removedPages(crawls.map((crawl) => toCleanPath(crawl.requestedPath || "/")));
  const seoOf = new Map<string, PageSeo>();
  for (const [path, seo] of seoByPath) seoOf.set(routeKey(path), seo);
  const fixed = new Set<string>();
  for (const log of recentFixes) {
    const value = log.newValue && typeof log.newValue === "object" ? log.newValue : {};
    if (log.issueType === "image_alt" && typeof value.imageSrc === "string") fixed.add(`image_alt::${value.imageSrc}`);
    else if (log.issueType === "redirect") fixed.add(`redirect::${normalizeFromPath(String(value.fromUrl || log.route || ""))}`);
    else fixed.add(`${log.issueType}::${routeKey(log.route || "/")}`);
  }
  const ever = new Set(everFixed.map((l) => `${l.issueType}::${routeKey(l.route || "/")}`));
  const altOf = new Map(alts.map((a) => [a._id, a.alt]));
  const redirectFrom = new Set(redirects.map((r) => normalizeFromPath(r.fromUrl)));

  const origin = getSiteOrigin();
  const pending: PendingIssue[] = [];
  const resolved: PendingIssue[] = [];
  const seen = new Set<string>();
  let possible = 0;
  let pendingW = 0;
  let resolvedW = 0;
  const push = (issue: Omit<PendingIssue, "id" | "severity" | "pageUrl">, isResolved: boolean) => {
    const id = `${issue.issueType}:${issue.route}:${issue.imageSrc ?? ""}`;
    if (seen.has(id)) return;
    seen.add(id);
    const full: PendingIssue = { ...issue, id, severity: SEVERITY[issue.issueType], pageUrl: `${origin}${issue.route === "/" ? "" : issue.route}` };
    if (isResolved) {
      resolved.push({ ...full, awaitingDeploy: true });
      resolvedW += WEIGHT[issue.issueType];
    } else {
      pending.push(full);
      pendingW += WEIGHT[issue.issueType];
    }
  };

  for (const c of crawls) {
    const route = toCleanPath(c.requestedPath || "/");
    if (gone.has(route)) continue;
    const db = seoOf.get(routeKey(route));
    if (c.httpStatus === 404 || c.httpStatus === 410 || (c.httpStatus ?? 0) >= 500) {
      possible += WEIGHT.redirect;
      push({ route, issueType: "redirect", title: `Broken page (HTTP ${c.httpStatus})`, detail: `${route} does not load. Redirect it to the closest live page.`, currentValue: String(c.httpStatus), actions: ["redirect"] }, fixed.has(`redirect::${normalizeFromPath(route)}`) && redirectFrom.has(normalizeFromPath(route)));
      continue;
    }
    if (!c.ok) continue;
    possible += WEIGHT.title + WEIGHT.description + WEIGHT.canonical + WEIGHT.h1 + WEIGHT.og + WEIGHT.schema + WEIGHT.robots;

    // Title
    const dbTitle = db?.metaTitle.trim() || null;
    const title = dbTitle ?? (c.title?.trim() || null);
    if (!title) push({ route, issueType: "title", title: "Missing title tag", detail: `Add a title tag between ${TITLE_MIN} and ${TITLE_MAX} characters.`, currentValue: null, actions: ["auto_fix"] }, false);
    else if (title.length < TITLE_MIN) push({ route, issueType: "title", title: `Title too short (${title.length} characters)`, detail: `Target is ${TITLE_MIN}-${TITLE_MAX} characters.`, currentValue: title, actions: ["auto_fix"] }, false);
    else if (title.length > TITLE_MAX) push({ route, issueType: "title", title: `Title too long (${title.length} characters)`, detail: `Title exceeds ${TITLE_MAX} characters and will be truncated by search engines.`, currentValue: title, actions: ["auto_fix"] }, false);
    else if (dbTitle && sameText(dbTitle) !== sameText(c.title)) push({ route, issueType: "title", title: "Title updated in admin", detail: `Compliant title (${title.length} chars) saved. Waiting for the website to show it.`, currentValue: title, actions: ["auto_fix"] }, true);

    // Description
    const dbDesc = db?.metaDescription.trim() || null;
    const desc = dbDesc ?? (c.metaDescription?.trim() || null);
    if (!desc) push({ route, issueType: "description", title: "Missing meta description", detail: `Add a meta description between ${DESC_MIN} and ${DESC_MAX} characters.`, currentValue: null, actions: ["auto_fix"] }, false);
    else if (desc.length < DESC_MIN) push({ route, issueType: "description", title: `Meta description too short (${desc.length} characters)`, detail: `Target is ${DESC_MIN}-${DESC_MAX} characters.`, currentValue: desc, actions: ["auto_fix"] }, false);
    else if (desc.length > DESC_MAX) push({ route, issueType: "description", title: `Meta description too long (${desc.length} characters)`, detail: `Description exceeds ${DESC_MAX} characters and will be cut off in search snippets.`, currentValue: desc, actions: ["auto_fix"] }, false);
    else if (dbDesc && sameText(dbDesc) !== sameText(c.metaDescription)) push({ route, issueType: "description", title: "Meta description updated in admin", detail: `Compliant description (${desc.length} chars) saved. Waiting for the website to show it.`, currentValue: desc, actions: ["auto_fix"] }, true);

    // Canonical
    // Saved SEO names the main domain; on any other address the website serves it as its own page (lib/seoMetadata.ts)
    const dbCanonical = extractCanonicalUrl(db?.canonicalUrl, db?.canonicalTag)?.replace(/^https:\/\/(?:www\.)?namogange\.org(?=\/|$)/i, origin) ?? null;
    const liveCanonical = c.canonical?.trim() || null;
    if (dbCanonical) {
      const v = validateCanonical(dbCanonical, route, origin);
      if (!v.ok) push({ route, issueType: "canonical", title: v.title, detail: v.detail, currentValue: dbCanonical, actions: ["auto_fix"] }, false);
      else if (!liveCanonical || !validateCanonical(liveCanonical, route, origin).ok) push({ route, issueType: "canonical", title: "Missing canonical link", detail: `Self-referencing canonical (${v.expectedUrl}) saved in admin.`, currentValue: dbCanonical, actions: ["auto_fix"] }, true);
    } else if (!liveCanonical) push({ route, issueType: "canonical", title: "Missing canonical link", detail: "Add a self-referencing canonical URL.", currentValue: null, actions: ["auto_fix"] }, false);
    else {
      const v = validateCanonical(liveCanonical, route, origin);
      if (!v.ok) push({ route, issueType: "canonical", title: v.title, detail: v.detail, currentValue: liveCanonical, actions: ["auto_fix"] }, false);
    }
    if ((c.canonicalCount ?? 0) > 1) push({ route, issueType: "canonical", title: "Multiple canonical tags", detail: `${c.canonicalCount} canonical tags found. Only one canonical link is allowed.`, currentValue: liveCanonical, actions: ["auto_fix"] }, false);

    // H1
    const h1Count = c.h1?.length ?? 0;
    const dbH1 = db?.h1Heading.trim() || null;
    if (h1Count === 0 && !dbH1) push({ route, issueType: "h1", title: "Missing H1 heading", detail: "A page needs exactly one H1 heading.", currentValue: null, actions: ["override_h1"] }, false);
    else if (h1Count > 1) push({ route, issueType: "h1", title: `${h1Count} H1 headings on the page`, detail: "A page needs exactly one H1. Change the extra H1 headings to H2 in the page code or CMS.", currentValue: c.h1?.[0] ?? null, actions: ["override_h1"] }, false);
    else if (dbH1 && sameText(dbH1) !== sameText(c.h1?.[0])) push({ route, issueType: "h1", title: "H1 heading saved in admin", detail: `H1 ("${dbH1}") saved. Waiting for the website to show it.`, currentValue: dbH1, actions: ["override_h1"] }, true);

    // Open Graph
    const og = c.openGraph || {};
    const ogTitle = db?.ogTitle.trim() || og["og:title"]?.trim() || dbTitle || c.title?.trim() || "";
    const ogDesc = db?.ogDescription.trim() || og["og:description"]?.trim() || dbDesc || c.metaDescription?.trim() || "";
    const ogImage = db?.ogImage.trim() || og["og:image"]?.trim() || "";
    if (!ogImage) push({ route, issueType: "og", title: "Missing Open Graph image", detail: "Add a share image in the page SEO so social cards show a picture.", currentValue: null, actions: ["auto_fix"] }, false);
    if (!ogTitle) push({ route, issueType: "og", title: "Missing Open Graph title", detail: "Add og:title for social sharing previews.", currentValue: null, actions: ["auto_fix"] }, false);
    if (!ogDesc) push({ route, issueType: "og", title: "Missing Open Graph description", detail: "Add og:description for social sharing previews.", currentValue: null, actions: ["auto_fix"] }, false);
    if (ogImage && ogTitle && ogDesc && (!og["og:title"] || !og["og:description"] || !og["og:image"])) push({ route, issueType: "og", title: "Open Graph tags saved in admin", detail: "Complete share tags saved. Waiting for the website to show them.", currentValue: ogTitle, actions: ["auto_fix"] }, true);

    // Schema
    const dbSchema = db?.schemaMarkup.trim() || null;
    if (dbSchema) {
      const cleaned = dbSchema.replace(/<script[^>]*>/gi, "").replace(/<\/script>/gi, "").trim();
      try {
        const parsed: unknown = JSON.parse(cleaned);
        const target = (Array.isArray(parsed) ? parsed[0] : parsed) as Record<string, unknown> | null;
        if (!target || typeof target !== "object") push({ route, issueType: "schema", title: "Invalid JSON-LD schema", detail: "Schema markup must be a JSON object or array.", currentValue: dbSchema.slice(0, 100), actions: ["auto_fix"] }, false);
        else if (!target["@context"] && !target["@type"]) push({ route, issueType: "schema", title: "Incomplete Schema.org markup", detail: "Schema markup must define '@context' and '@type'.", currentValue: dbSchema.slice(0, 100), actions: ["auto_fix"] }, false);
        else if ((c.jsonLdBlocks ?? 0) === 0) push({ route, issueType: "schema", title: "Structured data saved in admin", detail: "Valid schema saved. Waiting for the website to show it.", currentValue: typeof target["@type"] === "string" ? target["@type"] : null, actions: ["auto_fix"] }, true);
      } catch {
        push({ route, issueType: "schema", title: "Invalid JSON-LD schema syntax", detail: "The saved schema markup is not valid JSON.", currentValue: dbSchema.slice(0, 100), actions: ["auto_fix"] }, false);
      }
    } else if ((c.jsonLdBlocks ?? 0) === 0) push({ route, issueType: "schema", title: "No structured data (JSON-LD)", detail: "Add Organization / WebPage JSON-LD for this page.", currentValue: null, actions: ["auto_fix"] }, false);

    // Robots: the live page decides, unless an index fix was logged
    const robotsKey = `robots::${routeKey(route)}`;
    const adminFixedIndex = db?.robotsIndex === true && (fixed.has(robotsKey) || ever.has(robotsKey));
    if (!c.indexable && adminFixedIndex) push({ route, issueType: "robots", title: "Indexing enabled in admin", detail: "Indexing is switched on. Waiting for the website to show it.", currentValue: "index", actions: ["auto_fix"] }, true);
    if (db?.robotsIndex === false || (!c.indexable && !adminFixedIndex)) push({ route, issueType: "robots", title: "Page marked as noindex", detail: "This page will not appear in Google. Enable indexing unless it is intentional.", currentValue: db?.robotsIndex === false ? "robotsIndex: false" : c.robotsMeta || "noindex", actions: ["auto_fix"] }, false);
    if (db?.robotsFollow === false || (c.nofollowMeta && db?.robotsFollow !== true)) push({ route, issueType: "robots", title: "Page marked as nofollow", detail: "Links on this page pass no authority to the pages they point to.", currentValue: "nofollow", actions: ["auto_fix"] }, false);

    // Images
    for (const img of c.images ?? []) {
      if (!img.src || img.isDecorative) continue;
      // An empty alt on an icon tells screen readers to skip it: correct, not an issue
      if (img.alt === "" && Number(img.width) > 0 && Number(img.width) <= 48) continue;
      possible += WEIGHT.image_alt;
      const saved = altOf.get(img.src)?.trim();
      const alt = saved !== undefined && saved !== "" ? saved : (img.alt || "").trim();
      const name = img.src.split("/").pop() || img.src;
      if (!alt || isGenericAlt(alt)) push({ route, issueType: "image_alt", title: alt ? `Generic image alt ("${alt}")` : "Image without alt text", detail: `Image "${name}". Write a descriptive alt text.`, currentValue: alt || null, imageSrc: img.src, actions: ["auto_fix"] }, false);
      else if (saved && sameText(saved) !== sameText(img.alt)) push({ route, issueType: "image_alt", title: "Image alt text saved", detail: `Image "${name}". Alt text saved in admin.`, currentValue: saved, imageSrc: img.src, actions: ["auto_fix"] }, true);
    }
  }

  // Dead internal links (a redirect is the fix)
  const statuses = linkStatusesFromList(snap.linkChecks);
  if (statuses) {
    const known = new Set(crawls.map((c) => pathOfUrl(c.requestedPath || "/")));
    const host = new URL(origin).hostname.replace(/^www\./, "");
    for (const [href, st] of Object.entries(statuses)) {
      if (!isBrokenLink(st)) continue;
      let url: URL;
      try {
        url = new URL(href);
      } catch {
        continue;
      }
      if (url.hostname.replace(/^www\./, "") !== host) continue;
      const route = url.pathname.replace(/\/+$/, "") || "/";
      if (known.has(route) || /\.[a-z0-9]{2,5}$/i.test(route) || route.startsWith("/cdn-cgi/")) continue;
      possible += WEIGHT.redirect;
      push({ route, issueType: "redirect", title: `Broken internal link (${st.status ?? st.error ?? "no response"})`, detail: `${route} is linked from the site but does not load.`, currentValue: String(st.status ?? ""), actions: ["redirect"] }, fixed.has(`redirect::${normalizeFromPath(route)}`) && redirectFrom.has(normalizeFromPath(route)));
    }
  }

  const counts = { critical: 0, warning: 0, notice: 0 };
  for (const p of pending) counts[p.severity] += 1;
  const order = { critical: 0, warning: 1, notice: 2 };
  pending.sort((a, b) => order[a.severity] - order[b.severity]);
  return {
    hasAudit: true,
    snapshotAt: snap.createdAt.toISOString(),
    reportScore: typeof snap.report?.seoScore === "number" ? snap.report.seoScore : null,
    healthScoreAtAudit: scoreFrom(pendingW + resolvedW, possible),
    healthScore: scoreFrom(pendingW + resolvedW, possible),
    pending: pending.slice(0, MAX_LISTED),
    resolved: resolved.slice(0, MAX_LISTED),
    counts: { pending: pending.length, resolved: resolved.length, ...counts },
    truncated: pending.length > MAX_LISTED || resolved.length > MAX_LISTED,
  };
}
