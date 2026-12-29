// Admin API of the SEO dashboard tools (/seo/*), the PageSpeed proxy (/pagespeed), the Advanced SEO settings
// (/seo-settings/*) and the website's public read of those settings (/public/seo-settings).
// Mounted before the gate, so these paths answer here before the legacy /seo/:id router sees them.
// Reading needs seo.read; changes need seo.update; archiving needs seo.archive; exports need seo.export; the sitewide
// tracking settings need seo.manage.
import { Router } from "express";
import type { ObjectId } from "mongodb";
import { z } from "zod";
import type { Config } from "../env.ts";
import { csvCell } from "../forms.ts";
import { HttpError, parse } from "../http.ts";
import { ip, limit } from "../rate.ts";
import { audit } from "../store.ts";
import { objectId, pagination } from "../validation.ts";
import { runPageSpeed } from "./audit/psi.service.ts";
import { parseCsv } from "./audit/semrushCsv.service.ts";
import { getSiteHost, getSiteId, isAuditedOrigin } from "./audit/seoSite.ts";
import { autoFixPage } from "./fixes.ts";
import { actorOf, type Auth, rethrow, TESTS_OF_FIX } from "./routes.ts";
import { acknowledgeAlert, allBacklinks, archiveBacklink, BACKLINK_STATUSES, BACKLINK_TYPES, type BacklinkInput, backlinkView, brokenLinksOf, createBacklinks, listAlerts, listBacklinks, pageRecommendation, planKeywords, searchInsights, siteRecommendation } from "./searchTools.ts";
import { fixLogs, latestSnapshot, seoRedirects, type SiteSeoSettingsDoc, siteSeoSettings } from "./store.ts";

/* ------------------------------------------------------------------ input contracts */

const httpUrl = z.string().trim().min(1).max(2048).regex(/^https?:\/\/[^\s]+$/i, "must be an http(s) address");
const backlinkBody = z.strictObject({
  targetUrl: httpUrl,
  sourceUrl: httpUrl,
  anchorText: z.string().trim().max(300).default(""),
  type: z.enum(BACKLINK_TYPES).default("dofollow"),
  daScore: z.coerce.number().int().min(0).max(100).default(0),
  status: z.enum(BACKLINK_STATUSES).default("active"),
  notes: z.string().trim().max(1000).default(""),
});
const MAX_IMPORT_ROWS = 300;
const importBody = z.union([
  z.strictObject({ items: z.array(z.record(z.string().max(60), z.union([z.string().max(2048), z.number()]))).min(1).max(MAX_IMPORT_ROWS) }),
  z.strictObject({ csv: z.string().min(1).max(90_000) }),
]);
const backlinkQuery = z.strictObject({ ...pagination, limit: z.coerce.number().int().min(1).max(200).default(20), search: z.string().trim().max(100).optional(), status: z.enum(BACKLINK_STATUSES).optional(), type: z.enum(BACKLINK_TYPES).optional() });
const brokenQuery = z.strictObject({ ...pagination, limit: z.coerce.number().int().min(1).max(500).default(500), internalOnly: z.enum(["true", "false"]).optional() });
const refreshQuery = z.strictObject({ refresh: z.enum(["0", "1", "true", "false"]).optional() });
const alertQuery = z.strictObject({ status: z.enum(["open", "acknowledged", "all"]).default("open") });
const idParams = z.strictObject({ id: objectId });
/** The page id ("home", "about-us", "activities/events"): it may span several path segments */
const pageIdParams = z.strictObject({ id: z.array(z.string().max(120)).min(1).max(8).transform((parts) => parts.join("/")).pipe(z.string().min(1).max(300).regex(/^[^\s\u0000-\u001f]+$/).refine((v) => !v.includes(".."))) });
const forceQuery = z.strictObject({ force: z.enum(["true", "false", "1", "0"]).optional() });
const siteRecommendationBody = z.strictObject({ force: z.boolean().optional() });
const pageRecommendationBody = z.strictObject({ provider: z.enum(["openai", "gemini"]).optional(), force: z.boolean().optional() });
const plannerBody = z.strictObject({ seedKeyword: z.string().trim().min(2).max(100), mode: z.enum(["ai", "google_ads"]).default("ai") });
const pageKeyText = z.string().trim().min(1).max(300).regex(/^[^\s\u0000-\u001f]+$/).refine((v) => !v.includes(".."));
const seoUpdateBody = z
  .strictObject({ page: pageKeyText, envType: z.enum(["live", "local"]).optional(), metaTitle: z.string().trim().min(1).max(120).optional(), metaDescription: z.string().trim().min(1).max(400).optional() })
  .refine((v) => v.metaTitle || v.metaDescription, { message: "metaTitle or metaDescription is required", path: ["metaTitle"] });
const fixesQuery = z.strictObject({ pageKey: pageKeyText, _t: z.string().max(20).optional() });
const fixBody = z.strictObject({ pageKey: pageKeyText, route: z.string().trim().max(300).optional(), testId: z.string().trim().min(1).max(60), group: z.string().trim().max(100).optional(), before: z.string().max(2000).optional(), fixedBy: z.string().trim().max(120).optional() });
const pagePathQuery = z.strictObject({ path: z.string().max(500).regex(/^\/[\p{L}\p{N}/_-]*$/u) });
const pageSpeedQuery = z.strictObject({ url: z.string().trim().min(1).max(2048), strategy: z.enum(["mobile", "desktop"]).default("mobile"), refresh: z.enum(["0", "1"]).optional() });

/* ------------------------------------------------------------------ Advanced SEO settings */

const SOCIAL_KEYS = ["facebook", "instagram", "twitter", "youtube", "linkedin"] as const;
const SOCIAL_HOSTS: Record<(typeof SOCIAL_KEYS)[number], RegExp> = {
  facebook: /^(?:[a-z0-9-]+\.)?facebook\.com$/i,
  instagram: /^(?:www\.)?instagram\.com$/i,
  twitter: /^(?:www\.)?(?:twitter|x)\.com$/i,
  youtube: /^(?:(?:www|m)\.)?youtube\.com$|^youtu\.be$/i,
  linkedin: /^(?:[a-z]{2,3}\.|www\.)?linkedin\.com$/i,
};
const socialLink = (key: (typeof SOCIAL_KEYS)[number]) =>
  z
    .string()
    .trim()
    .max(500)
    .refine((value) => {
      if (!value) return true;
      try {
        const url = new URL(value);
        return url.protocol === "https:" && !url.username && !url.password && !url.port && SOCIAL_HOSTS[key].test(url.hostname);
      } catch {
        return false;
      }
    }, `must be an https ${key} address`)
    .default("");
const socialLinksBody = z.strictObject({ facebook: socialLink("facebook"), instagram: socialLink("instagram"), twitter: socialLink("twitter"), youtube: socialLink("youtube"), linkedin: socialLink("linkedin") });
const ga4Id = z.string().trim().toUpperCase().regex(/^(?:G-[A-Z0-9]{6,14})?$/, "must look like G-XXXXXXXXXX");
const gtmId = z.string().trim().toUpperCase().regex(/^(?:GTM-[A-Z0-9]{4,12})?$/, "must look like GTM-XXXXXXX");
/** The token alone, or the whole meta tag Search Console shows (its content value is kept) */
const verificationToken = z
  .string()
  .trim()
  .max(500)
  .transform((value) => /content\s*=\s*["']([^"']+)["']/i.exec(value)?.[1]?.trim() ?? value)
  .pipe(z.string().regex(/^(?:[A-Za-z0-9_-]{20,100})?$/, "must be the Search Console verification token (the content value of its meta tag)"));
const noScripts = z
  .string()
  .max(20_000)
  .optional()
  .refine((value) => !value?.trim(), "Custom header and footer scripts are not supported: they would run on every page and bypass the cookie consent. Enter the GA4 and GTM IDs instead.");
const scriptsBody = z.strictObject({
  headerScripts: noScripts,
  footerScripts: noScripts,
  ga4MeasurementId: ga4Id.default(""),
  gtmContainerId: gtmId.default(""),
  googleSearchConsoleVerification: verificationToken.default(""),
  socialLinks: socialLinksBody.optional(),
});

const EMPTY_SOCIAL: SiteSeoSettingsDoc["socialLinks"] = { facebook: "", instagram: "", twitter: "", youtube: "", linkedin: "" };
async function readSiteSettings() {
  const doc = await siteSeoSettings().findOne({ _id: "site" });
  return {
    ga4MeasurementId: doc?.ga4MeasurementId ?? "",
    gtmContainerId: doc?.gtmContainerId ?? "",
    googleSearchConsoleVerification: doc?.googleSearchConsoleVerification ?? "",
    socialLinks: { ...EMPTY_SOCIAL, ...(doc?.socialLinks ?? {}) },
    updatedAt: doc?.updatedAt?.toISOString() ?? null,
  };
}
const adminSettingsView = async () => ({ ...(await readSiteSettings()), headerScripts: "", footerScripts: "", seoFiles: [], rootFiles: { sitemap: { source: "auto" as const, urlCount: 0 }, robots: { source: "auto" as const } } });

/* ------------------------------------------------------------------ helpers */

const isTrue = (value: string | boolean | undefined) => value === true || value === "true" || value === "1";
const pageKeyToRoute = (key: string) => {
  const cleaned = key.trim().replace(/^\/+|\/+$/g, "");
  return !cleaned || cleaned.toLowerCase() === "home" || cleaned.toLowerCase() === "index" ? "/" : `/${cleaned}`;
};
const FIX_OF_TEST = new Map<string, "title" | "description" | "og" | "h1" | "image_alt" | "schema" | "canonical">();
for (const [issueType, tests] of Object.entries(TESTS_OF_FIX)) {
  for (const test of tests) FIX_OF_TEST.set(test, issueType as "title" | "description" | "og" | "h1" | "image_alt" | "schema" | "canonical");
}

/** A spreadsheet row with the headings the Moksha import accepted */
function backlinkFromRow(row: Record<string, string | number>): BacklinkInput | null {
  const pick = (...names: string[]) => {
    for (const name of names) {
      const value = row[name];
      if (value !== undefined && String(value).trim()) return String(value).trim();
    }
    return "";
  };
  const rawType = pick("type", "Type", "Link Type").toLowerCase();
  const rawStatus = pick("status", "Status").toLowerCase();
  const candidate = {
    targetUrl: pick("targetUrl", "Target URL", "Target", "TargetUrl"),
    sourceUrl: pick("sourceUrl", "Source URL", "Backlink URL", "Source Backlink URL", "Source", "SourceUrl"),
    anchorText: pick("anchorText", "Anchor Text", "Anchor").slice(0, 300),
    type: rawType.includes("no") ? "nofollow" : "dofollow",
    daScore: Math.min(100, Math.max(0, Math.round(Number(pick("daScore", "DA Score", "DA", "Score")) || 0))),
    status: (BACKLINK_STATUSES as readonly string[]).includes(rawStatus) ? rawStatus : "active",
    notes: pick("notes", "Notes").slice(0, 1000),
  };
  const parsed = backlinkBody.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

function rowsFromCsv(csv: string): Array<Record<string, string>> {
  const [header, ...lines] = parseCsv(csv.replace(/^\uFEFF/, ""));
  if (!header) return [];
  return lines.slice(0, MAX_IMPORT_ROWS).map((cells) => Object.fromEntries(header.map((name, index) => [name.trim(), cells[index] ?? ""])));
}

/* ------------------------------------------------------------------ router */

export function createSeoTools(_config: Config, auth: Auth) {
  const router = Router();
  const read = auth.requirePermission("seo.read");
  const write = auth.requirePermission("seo.update");
  const archive = auth.requirePermission("seo.archive");
  const exportData = auth.requirePermission("seo.export");
  const manage = auth.requirePermission("seo.manage");
  /** AI calls cost money: a few per staff member per 10 minutes */
  const aiLimit = (req: Parameters<typeof ip>[0], identity: string) => limit(req, "seo_ai_tools", identity, 30, 10 * 60_000, "Too many AI requests. Try again in a few minutes.");
  const staffKey = (actor: ObjectId | null, fallback: string) => actor?.toHexString() ?? fallback;

  // ---- broken links, insights, alerts

  router.get("/seo/broken-links", ...read, async (req, res) => {
    const query = parse(brokenQuery, req.query);
    const snapshot = await latestSnapshot();
    const all = snapshot ? brokenLinksOf(snapshot).filter((link) => query.internalOnly !== "true" || link.isInternal) : [];
    const links = all.slice((query.page - 1) * query.limit, query.page * query.limit);
    const meta = { total: all.length, page: query.page, limit: query.limit, totalPages: Math.ceil(all.length / query.limit) };
    res.json({ success: true, data: { links, meta, auditedAt: snapshot?.createdAt.toISOString() ?? null } });
  });

  router.get("/seo/insights", ...read, async (req, res) => {
    const query = parse(refreshQuery, req.query);
    res.json({ success: true, data: await searchInsights(isTrue(query.refresh)) });
  });

  router.get("/seo/alerts", ...read, async (req, res) => {
    const query = parse(alertQuery, req.query);
    res.json({ success: true, data: await listAlerts(query.status) });
  });

  router.post("/seo/alerts/:id/acknowledge", ...write, async (req, res) => {
    const { id } = parse(idParams, req.params);
    parse(z.strictObject({}), req.body ?? {});
    const actor = actorOf(res);
    const after = await acknowledgeAlert(id, actor.name);
    if (!after) throw new HttpError(404, "Alert not found or already acknowledged");
    await audit(req, "SEO_ALERT_ACKNOWLEDGED", "seo_alert", id, { acknowledgedAt: null }, { acknowledgedAt: after.acknowledgedAt });
    res.json({ success: true, data: { id, acknowledgedAt: after.acknowledgedAt?.toISOString() ?? null } });
  });

  // ---- AI recommendations and keyword planner

  router.post("/seo/recommendations/site", ...write, async (req, res) => {
    const query = parse(forceQuery, req.query);
    const body = parse(siteRecommendationBody, req.body ?? {});
    await aiLimit(req, staffKey(actorOf(res).id, ip(req)));
    res.json({ success: true, data: await siteRecommendation(Boolean(body.force) || isTrue(query.force)) });
  });

  router.post("/seo/recommendations/pages/*id", ...write, async (req, res) => {
    const { id } = parse(pageIdParams, req.params);
    const query = parse(forceQuery, req.query);
    const body = parse(pageRecommendationBody, req.body ?? {});
    await aiLimit(req, staffKey(actorOf(res).id, ip(req)));
    res.json({ success: true, data: await pageRecommendation(id, Boolean(body.force) || isTrue(query.force)) });
  });

  router.post("/seo/keyword-planner", ...write, async (req, res) => {
    const body = parse(plannerBody, req.body ?? {});
    await aiLimit(req, staffKey(actorOf(res).id, ip(req)));
    res.json({ success: true, data: await planKeywords(body.seedKeyword, body.mode) });
  });

  // ---- page SEO writes from the audit screens (rollbackable through the fix log)

  router.post("/seo/update", ...write, async (req, res) => {
    const body = parse(seoUpdateBody, req.body ?? {});
    const route = pageKeyToRoute(body.page);
    const actor = actorOf(res);
    // Both fields are validated before the single page write. Keep separate undo logs.
    const results = [await autoFixPage(route, "metadata", { metaTitle: body.metaTitle, metaDescription: body.metaDescription }, actor).catch(rethrow)];
    const logIds = results.flatMap((r) => [r.fixLog?._id, ...(r.fixLogs ?? []).map((l) => l._id)]).filter(Boolean);
    if (logIds.length) await audit(req, "SEO_PAGE_UPDATED", "seo_page", route, undefined, { fields: [body.metaTitle ? "metaTitle" : null, body.metaDescription ? "metaDescription" : null].filter(Boolean), fixLogIds: logIds });
    res.json({ success: results.every((r) => r.success), data: { route, results } });
  });

  router.get("/seo/fixes", ...read, async (req, res) => {
    const query = parse(fixesQuery, req.query);
    const route = pageKeyToRoute(query.pageKey);
    const logs = await fixLogs().find({ route, status: "applied", reverted: false }).sort({ createdAt: -1 }).limit(100).toArray();
    const data = logs.flatMap((log) =>
      (TESTS_OF_FIX[log.issueType] ?? []).map((testId) => ({
        _id: log._id.toHexString(),
        pageKey: query.pageKey,
        route,
        testId,
        before: typeof log.previousValue === "string" ? log.previousValue : undefined,
        fixedBy: log.fixedBy,
        fixedAt: log.createdAt.toISOString(),
      })),
    );
    res.json({ success: true, data });
  });

  router.post("/seo/fixes", ...write, async (req, res) => {
    const body = parse(fixBody, req.body ?? {});
    const issueType = FIX_OF_TEST.get(body.testId);
    if (!issueType) throw new HttpError(400, "This check cannot be fixed automatically");
    const route = body.route ? pageKeyToRoute(body.route) : pageKeyToRoute(body.pageKey);
    const actor = actorOf(res);
    const result = await autoFixPage(route, issueType, {}, actor).catch(rethrow);
    const log = result.fixLog ?? result.fixLogs?.[0];
    if (!result.success || !log) throw new HttpError(422, result.message || "Nothing could be fixed for this check");
    await audit(req, "SEO_FIX_APPLIED", "seo_page", route, undefined, { issueType, testId: body.testId, fixLogIds: [log._id] });
    res.json({ success: true, data: { _id: log._id, pageKey: body.pageKey, route, testId: body.testId, group: body.group, fixedBy: actor.name, fixedAt: new Date().toISOString() } });
  });

  // ---- backlinks

  router.get("/seo/backlinks", ...read, async (req, res) => {
    const query = parse(backlinkQuery, req.query);
    res.json({ success: true, data: await listBacklinks(query) });
  });

  router.post("/seo/backlinks/create", ...write, async (req, res) => {
    const body = parse(backlinkBody, req.body ?? {});
    const actor = actorOf(res);
    const [doc] = await createBacklinks([body], actor.name);
    await audit(req, "SEO_BACKLINK_CREATED", "seo_backlink", doc._id.toHexString(), undefined, { targetUrl: doc.targetUrl, sourceUrl: doc.sourceUrl, type: doc.type, status: doc.status });
    res.status(201).json({ success: true, data: backlinkView(doc) });
  });

  /** JSON rows (items) or the text of a CSV file (csv), at most 300 rows a request */
  router.post("/seo/backlinks/upload-excel", ...write, async (req, res) => {
    if (!req.is("application/json")) throw new HttpError(415, "Send the rows as JSON (items) or the CSV text (csv). Excel files are not accepted: save the sheet as CSV.");
    const body = parse(importBody, req.body ?? {});
    const rows = "csv" in body ? rowsFromCsv(body.csv) : body.items;
    const valid = rows.map(backlinkFromRow).filter((row): row is BacklinkInput => row !== null);
    if (!valid.length) throw new HttpError(400, "No valid rows found. Each row needs a Target URL and a Source URL (http or https).");
    const docs = await createBacklinks(valid, actorOf(res).name);
    await audit(req, "SEO_BACKLINKS_IMPORTED", "seo_backlink", "import", undefined, { count: docs.length, skipped: rows.length - docs.length });
    res.json({ success: true, message: `Saved ${docs.length} backlinks.`, data: { count: docs.length, skipped: rows.length - docs.length } });
  });

  router.get("/seo/backlinks/export", ...exportData, async (req, res) => {
    const docs = await allBacklinks();
    const header = ["S.No", "Target URL", "Source Backlink URL", "Anchor Text", "Link Type", "DA Score", "Status", "Notes", "Created Date"];
    const lines = [header.map(csvCell).join(",")];
    docs.forEach((doc, index) => lines.push([index + 1, doc.targetUrl, doc.sourceUrl, doc.anchorText || "N/A", doc.type, doc.daScore, doc.status, doc.notes, doc.createdAt.toISOString().slice(0, 10)].map(csvCell).join(",")));
    await audit(req, "SEO_BACKLINKS_EXPORTED", "seo_backlink", "export", undefined, { count: docs.length });
    res.attachment(`${getSiteId()}-backlinks-${new Date().toISOString().slice(0, 10)}.csv`);
    res.type("text/csv").send(`\uFEFF${lines.join("\r\n")}`);
  });

  router.delete("/seo/backlinks/:id", ...archive, async (req, res) => {
    const { id } = parse(idParams, req.params);
    const actor = actorOf(res);
    const before = await archiveBacklink(id, actor.id);
    if (!before) throw new HttpError(404, "Backlink not found");
    await audit(req, "SEO_BACKLINK_ARCHIVED", "seo_backlink", id, { targetUrl: before.targetUrl, sourceUrl: before.sourceUrl, status: before.status });
    res.json({ success: true, message: "Backlink archived.", data: { id } });
  });

  // ---- PageSpeed (the admin reads this answer as it is, without the success wrapper)

  router.get("/pagespeed", ...read, async (req, res) => {
    const query = parse(pageSpeedQuery, req.query);
    if (!/^https?:\/\//i.test(query.url) || !isAuditedOrigin(query.url)) throw new HttpError(400, `Enter a valid URL on ${getSiteHost()}`);
    const run = runPageSpeed(query.url, query.strategy, query.refresh === "1");
    if (req.get("Prefer") !== "respond-async") {
      res.json(await run);
      return;
    }
    // Return before the admin transport timeout. The same URL and device rejoin this run.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 15_000); });
    const result = await Promise.race([run, deadline]).finally(() => clearTimeout(timer));
    res.set("Cache-Control", "no-store");
    if (result) res.json(result);
    else res.status(202).set("Retry-After", "1").json({ pending: true });
  });

  // ---- Advanced SEO settings

  router.get("/seo-settings/advanced", ...read, async (_req, res) => {
    res.json({ success: true, data: await adminSettingsView() });
  });

  router.put("/seo-settings/scripts", ...manage, async (req, res) => {
    const body = parse(scriptsBody, req.body ?? {});
    const before = await readSiteSettings();
    const now = new Date();
    const fields = { ga4MeasurementId: body.ga4MeasurementId, gtmContainerId: body.gtmContainerId, googleSearchConsoleVerification: body.googleSearchConsoleVerification, socialLinks: body.socialLinks ?? before.socialLinks, updatedAt: now, updatedBy: actorOf(res).name };
    await siteSeoSettings().updateOne({ _id: "site" }, { $set: fields }, { upsert: true });
    const after = await readSiteSettings();
    await audit(req, "SEO_SITE_SETTINGS_UPDATED", "seo_settings", "site", { ...before, updatedAt: undefined }, { ...after, updatedAt: undefined });
    res.json({ success: true, data: await adminSettingsView() });
  });

  router.put("/seo-settings/social-links", ...manage, async (req, res) => {
    const body = parse(socialLinksBody, req.body ?? {});
    const before = await readSiteSettings();
    await siteSeoSettings().updateOne(
      { _id: "site" },
      { $set: { socialLinks: body, updatedAt: new Date(), updatedBy: actorOf(res).name }, $setOnInsert: { ga4MeasurementId: "", gtmContainerId: "", googleSearchConsoleVerification: "" } },
      { upsert: true },
    );
    await audit(req, "SEO_SOCIAL_LINKS_UPDATED", "seo_settings", "site", { socialLinks: before.socialLinks }, { socialLinks: body });
    res.json({ success: true, data: body });
  });

  router.post("/seo-settings/upload-file", ...manage, () => {
    throw new HttpError(400, "Root file uploads are not supported. Verify Search Console with the meta tag token above; sitemap.xml and robots.txt are generated by the website.");
  });

  router.delete("/seo-settings/file/:fileId", ...manage, () => {
    throw new HttpError(404, "File not found");
  });

  // ---- the website's public reads

  /**
   * A page's SEO by its address: GET /seo/by-path?path=/event/x. The older /seo/page/%2Fevent%2Fx cannot be used behind
   * Apache, which answers 404 itself for a %2F in the path. The same handler, rules and gate answer both.
   */
  router.get("/seo/by-path", (req, _res, next) => {
    req.url = "/seo/page/" + encodeURIComponent(parse(pagePathQuery, req.query).path);
    next();
  });

  // Tracking IDs and social links only

  router.get("/public/seo-settings", async (req, res) => {
    await limit(req, "public_seo_settings", ip(req), 120, 60_000);
    const settings = await readSiteSettings();
    res.set("Cache-Control", "public, max-age=300");
    res.json({ success: true, data: { ga4MeasurementId: settings.ga4MeasurementId, gtmContainerId: settings.gtmContainerId, googleSearchConsoleVerification: settings.googleSearchConsoleVerification, socialLinks: settings.socialLinks } });
  });

  /** Active redirects made in the SEO tools, applied by the website's proxy (at most 1000 rules) */
  router.get("/public/seo-redirects", async (req, res) => {
    await limit(req, "public_seo_redirects", ip(req), 120, 60_000);
    const rows = await seoRedirects().find({ isActive: true, deletedAt: null }, { projection: { fromUrl: 1, toUrl: 1, statusCode: 1 } }).sort({ createdAt: -1 }).limit(1000).toArray();
    res.set("Cache-Control", "public, max-age=300");
    res.json({ success: true, data: rows.map((row) => ({ from: row.fromUrl, to: row.toUrl, status: row.statusCode })) });
  });

  return router;
}
