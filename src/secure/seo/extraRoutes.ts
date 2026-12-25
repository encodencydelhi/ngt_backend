// Admin API of the SEO audit tools beyond the audit itself: headings, share tags, keywords, AI content and pictures,
// internal links, the 404 log, outreach, the fix task list, the Semrush comparison and the export.
// Reading needs seo.read; changes need seo.update; the export needs seo.export (rate limited by auth).
import { Router } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import type { Config } from "../env.ts";
import { csvCell } from "../forms.ts";
import { HttpError, parse } from "../http.ts";
import { ip, limit } from "../rate.ts";
import { audit } from "../store.ts";
import { objectId } from "../validation.ts";
import { buildAuditTasks, type TaskStateRecord } from "./audit/auditTasks.service.ts";
import { linkStatusesFromList } from "./audit/linkCheck.service.ts";
import { buildPageRows } from "./audit/pageRows.service.ts";
import { toCaddy, toNetlifyRedirects, toNetlifyToml } from "./audit/redirectsExport.ts";
import { type AuditInput, buildFixTasks, buildSemrushComparison } from "./audit/semrushCompare.service.ts";
import { detectSemrushFile, parseIssuesCsv, parsePagesCsv, SemrushCsvError } from "./audit/semrushCsv.service.ts";
import { getSiteId, getSiteOrigin } from "./audit/seoSite.ts";
import { SITE_AUDIT_CHECKS } from "./audit/siteAuditCatalog.ts";
import { humanizeContent, scanEntireSite, scanPageLive } from "./content.ts";
import { autoRedirectNotFound, createOutreachDraft, findUnlinkedMentions, generateInternalLinks, ignoreNotFound, listInternalLinks, listNotFound, listOutreachDrafts, outreachStatus, pushOutreachDraft, recordNotFound, setInternalLinkStatus } from "./extras.ts";
import { checkPageImages, getSocial, headingsReport, keywordsForUrl, saveSocial } from "./insights.ts";
import { listFixLogs } from "./fixes.ts";
import { actorOf, type Auth, rethrow } from "./routes.ts";
import { latestSnapshot, type SemrushImportDoc, semrushImports, seoRedirects, taskStates } from "./store.ts";

const route = z.string().trim().min(1).max(300).regex(/^\/[^\s\u0000-\u001f]*$/).refine((v) => !v.includes(".."));
const idParams = z.strictObject({ id: objectId });
const statusOf = <T extends string>(values: readonly [T, ...T[]]) => z.strictObject({ status: z.enum(values).optional() });
const socialText = (max: number) => z.string().max(max).optional();
const socialBody = z.strictObject({ route, ogTitle: socialText(200), ogDescription: socialText(300), ogImage: socialText(1000), ogImageAlt: socialText(200), twitterCard: socialText(40), twitterTitle: socialText(200), twitterDescription: socialText(300), twitterImage: socialText(1000) });
const taskBody = z.strictObject({ status: z.enum(["open", "in_progress", "done"]), note: z.string().trim().max(500).optional() });
const semrushBody = z.strictObject({ issuesCsv: z.string().min(1).max(90_000), issuesFileName: z.string().trim().max(200).optional(), pagesCsv: z.string().max(90_000).optional(), pagesFileName: z.string().trim().max(200).optional() });

async function latestAudit(): Promise<AuditInput | null> {
  const snapshot = await latestSnapshot();
  if (!snapshot) return null;
  return { origin: snapshot.report?.site?.origin || snapshot.origin || getSiteOrigin(), crawls: snapshot.crawls ?? [], siteChecks: snapshot.siteChecks, linkStatuses: linkStatusesFromList(snapshot.linkChecks), runAt: snapshot.report?.generatedAt ?? snapshot.createdAt.toISOString() };
}

async function semrushPayload(doc: SemrushImportDoc) {
  const comparison = buildSemrushComparison({ id: doc._id.toHexString(), createdAt: doc.createdAt, issuesFileName: doc.issuesFileName, pagesFileName: doc.pagesFileName, issues: doc.issues, pages: doc.pagesFileName ? doc.pages : null }, await latestAudit());
  return { comparison, tasks: buildFixTasks(comparison, doc.taskStates ?? {}) };
}

async function taskPayload() {
  const latest = await latestAudit();
  if (!latest) return null;
  const states = new Map<number, TaskStateRecord>();
  for (const s of await taskStates().find({}).limit(1000).toArray()) states.set(Number(s._id), { status: s.status, note: s.note, updatedAt: s.updatedAt });
  const upload = await semrushImports().findOne({ deletedAt: null }, { sort: { createdAt: -1 } });
  const uploaded = upload ? (await semrushPayload(upload)).comparison.checks : null;
  return buildAuditTasks({ ctx: { origin: latest.origin, crawls: latest.crawls, siteChecks: latest.siteChecks, linkStatuses: latest.linkStatuses }, runAt: latest.runAt, states, uploaded, uploadedName: upload?.issuesFileName ?? null });
}

export function createSeoAuditExtras(_config: Config, auth: Auth) {
  const router = Router();
  const read = auth.requirePermission("seo.read");
  const write = auth.requirePermission("seo.update");
  const exportData = auth.requirePermission("seo.export");
  const aiLimit = (req: Parameters<typeof ip>[0], staffId: string) => limit(req, "seo_ai_tools", staffId + ":" + ip(req), 30, 10 * 60_000,
    "Too many AI requests. Try again in a few minutes.");

  // The website reports a page that answered 404 (stored only when the site itself answers 404 for it)
  router.post("/seo/404-report", async (req, res) => {
    await limit(req, "seo-404-report", ip(req), 30, 60_000);
    const body = parse(z.strictObject({ path: z.string().trim().min(1).max(512), referrer: z.string().trim().max(512).default("") }), req.body ?? {});
    await recordNotFound(body.path, body.referrer);
    res.status(202).json({ success: true });
  });

  router.get("/seo-audit/headings", ...read, async (_req, res) => {
    res.json({ success: true, data: await headingsReport() });
  });

  router.get("/seo-audit/social", ...read, async (req, res) => {
    const q = parse(z.strictObject({ route }), req.query);
    res.json({ success: true, data: await getSocial(q.route) });
  });

  router.put("/seo-audit/social", ...write, async (req, res) => {
    const { route: path, ...fields } = parse(socialBody, req.body ?? {});
    const out = await saveSocial(path, fields, actorOf(res)).catch(rethrow);
    if (out.changed) await audit(req, "SEO_SOCIAL_SAVED", "seo_page", path, undefined, { logId: out.logId, fields: Object.keys(fields) });
    res.json({ success: true, data: { ...out, social: await getSocial(path) } });
  });

  router.post("/seo-audit/keywords-from-url", ...read, async (req, res) => {
    const body = parse(z.strictObject({ url: z.string().trim().min(4).max(2000), refresh: z.boolean().optional() }), req.body ?? {});
    await aiLimit(req, actorOf(res).id?.toHexString() ?? ip(req));
    res.json({ success: true, data: await keywordsForUrl(body.url, body.refresh === true).catch(rethrow) });
  });

  router.post("/seo-audit/ai-images", ...write, async (req, res) => {
    const body = parse(z.strictObject({ route, limit: z.number().int().min(1).max(40).optional(), force: z.boolean().optional() }), req.body ?? {});
    await aiLimit(req, actorOf(res).id?.toHexString() ?? ip(req));
    res.json({ success: true, data: await checkPageImages(body.route, body).catch(rethrow) });
  });

  // Page text lives in the website code and Pages & CMS editors, not in editable blocks here (same as Moksha Sewa)
  const noBlocks = () => {
    throw new HttpError(404, "This page has no editable text blocks here. Edit its text in Pages & CMS, or use Humanize content to rewrite a passage.");
  };
  router.get("/seo-audit/content-blocks", ...read, (req) => {
    parse(z.strictObject({ route }), req.query);
    noBlocks();
  });
  router.post("/seo-audit/content-blocks/humanize", ...write, (req) => {
    parse(z.strictObject({ route, blockId: z.string().trim().min(3).max(300) }), req.body ?? {});
    noBlocks();
  });
  router.post("/seo-audit/content-blocks/apply", ...write, (req) => {
    parse(z.strictObject({ route, blockId: z.string().trim().min(3).max(300), original: z.string().max(20_000), text: z.string().min(5).max(20_000), edited: z.boolean().optional() }), req.body ?? {});
    noBlocks();
  });

  const analyzeBody = z.strictObject({ url: z.string().trim().max(2048).optional(), route: z.string().trim().max(512).optional() });
  for (const path of ["/seo-audit/content-analyze-live", "/seo-audit/content-analyze"]) {
    router.post(path, ...read, async (req, res) => {
      const body = parse(analyzeBody, req.body ?? {});
      res.json({ success: true, data: await scanPageLive(body.url || body.route || "/").catch(rethrow) });
    });
  }

  router.get("/seo-audit/site-content-scan", ...read, async (_req, res) => {
    res.json({ success: true, data: await scanEntireSite().catch(rethrow) });
  });

  router.post("/seo-audit/humanize-content", ...write, async (req, res) => {
    const body = parse(z.strictObject({ text: z.string().min(20).max(20_000), instructions: z.string().max(500).optional(), targetKeyword: z.string().trim().max(120).optional(), route: z.string().trim().max(512).optional(), saveToDb: z.boolean().default(false) }), req.body ?? {});
    res.json({ success: true, data: await humanizeContent(body).catch(rethrow) });
  });

  router.get("/seo-audit/internal-links", ...read, async (req, res) => {
    const q = parse(statusOf(["suggested", "applied", "dismissed"]), req.query);
    res.json({ success: true, data: await listInternalLinks(q.status) });
  });
  router.post("/seo-audit/internal-links/generate", ...write, async (req, res) => {
    parse(z.strictObject({}), req.body ?? {});
    const result = await generateInternalLinks();
    await audit(req, "SEO_INTERNAL_LINKS_GENERATED", "seo_internal_links", "all", undefined, { pages: result.pagesAnalysed, created: result.created });
    res.json({ success: true, data: result });
  });
  router.post("/seo-audit/internal-links/:id/status", ...write, async (req, res) => {
    const { id } = parse(idParams, req.params);
    const { status } = parse(z.strictObject({ status: z.enum(["applied", "suggested", "dismissed"]) }), req.body ?? {});
    const result = await setInternalLinkStatus(id, status, actorOf(res));
    if (!result) throw new HttpError(404, "Suggestion not found");
    await audit(req, "SEO_INTERNAL_LINK_STATUS", "seo_internal_link", id, { status: result.before }, { status });
    res.json({ success: true, data: result.after });
  });

  router.get("/seo-audit/404-log", ...read, async (req, res) => {
    const q = parse(statusOf(["open", "redirected", "ignored"]), req.query);
    res.json({ success: true, data: await listNotFound(q.status) });
  });
  router.post("/seo-audit/404-log/auto-redirect", ...write, async (req, res) => {
    parse(z.strictObject({}), req.body ?? {});
    const result = await autoRedirectNotFound(actorOf(res));
    await audit(req, "SEO_404_AUTO_REDIRECT", "seo_redirect", "404-log", undefined, { examined: result.examined, created: result.created });
    res.json({ success: true, data: result });
  });
  router.post("/seo-audit/404-log/:id/ignore", ...write, async (req, res) => {
    const { id } = parse(idParams, req.params);
    const result = await ignoreNotFound(id);
    if (!result) throw new HttpError(404, "Entry not found");
    await audit(req, "SEO_404_IGNORED", "seo_404", id, { status: result.before }, { status: "ignored" });
    res.json({ success: true, data: { _id: id, status: "ignored" } });
  });

  router.get("/seo-audit/outreach/status", ...read, (_req, res) => {
    res.json({ success: true, data: outreachStatus() });
  });
  router.post("/seo-audit/outreach/mentions", ...write, async (req, res) => {
    parse(z.strictObject({}), req.body ?? {});
    res.json({ success: true, data: await findUnlinkedMentions() });
  });
  router.post("/seo-audit/outreach/draft", ...write, async (req, res) => {
    const body = parse(z.strictObject({ url: z.string().trim().max(2048).regex(/^https?:\/\//i), title: z.string().max(300).optional(), snippet: z.string().max(600).optional() }), req.body ?? {});
    const draft = await createOutreachDraft(body, actorOf(res)).catch(rethrow);
    await audit(req, "SEO_OUTREACH_DRAFTED", "seo_outreach", draft._id);
    res.json({ success: true, data: draft });
  });
  router.get("/seo-audit/outreach/drafts", ...read, async (_req, res) => {
    res.json({ success: true, data: await listOutreachDrafts() });
  });
  router.post("/seo-audit/outreach/drafts/:id/push", ...write, async (req, res) => {
    const { id } = parse(idParams, req.params);
    const draft = await pushOutreachDraft(id).catch(rethrow);
    await audit(req, "SEO_OUTREACH_PUSHED", "seo_outreach", id, undefined, { status: draft.status });
    res.status(draft.status === "pushed" ? 200 : 502).json({ success: draft.status === "pushed", data: draft, message: draft.error });
  });

  router.get("/seo-audit/tasks", ...read, async (_req, res) => {
    const data = await taskPayload();
    res.json(data ? { success: true, data } : { success: true, message: "No audit has been run yet. Run an audit first.", data: null });
  });
  router.patch("/seo-audit/tasks/:checkId", ...write, async (req, res) => {
    const { checkId } = parse(z.strictObject({ checkId: z.coerce.number().int().min(1).max(10_000) }), req.params);
    const body = parse(taskBody, req.body ?? {});
    if (!SITE_AUDIT_CHECKS.some((c) => c.id === checkId)) throw new HttpError(400, "Unknown check id.");
    const before = await taskStates().findOneAndUpdate({ _id: String(checkId) }, { $set: { status: body.status, note: body.note || null, updatedAt: new Date(), updatedBy: actorOf(res).name } }, { upsert: true });
    await audit(req, "SEO_TASK_UPDATED", "seo_task", String(checkId), before ? { status: before.status } : undefined, { status: body.status });
    res.json({ success: true, data: await taskPayload() });
  });

  router.post("/seo-audit/semrush", ...write, async (req, res) => {
    const body = parse(semrushBody, req.body ?? {});
    try {
      if (detectSemrushFile(body.issuesCsv) !== "issues") throw new HttpError(400, "The issues file is not a site audit issues export. Its first columns must be: Issue Id, Issue Type, Issue, Failed checks, Total checks.");
      if (body.pagesCsv?.trim() && detectSemrushFile(body.pagesCsv) !== "pages") throw new HttpError(400, "The page list file is not a site audit page export. Its first column must be 'Page URL'.");
      const issues = parseIssuesCsv(body.issuesCsv);
      const pages = body.pagesCsv?.trim() ? parsePagesCsv(body.pagesCsv) : null;
      const doc: SemrushImportDoc = { _id: new ObjectId(), issuesFileName: body.issuesFileName || null, pagesFileName: pages ? body.pagesFileName || "mega export" : null, issues, pages, taskStates: {}, uploadedBy: actorOf(res).name, createdAt: new Date(), deletedAt: null };
      await semrushImports().updateMany({ deletedAt: null }, { $set: { deletedAt: new Date() } });
      await semrushImports().insertOne(doc);
      await audit(req, "SEO_SEMRUSH_IMPORTED", "seo_semrush", doc._id.toHexString(), undefined, { checks: issues.length, pages: pages?.length ?? 0 });
      res.status(201).json({ success: true, message: `Report imported: ${issues.length} checks${pages ? ` and ${pages.length} pages` : ""}.`, data: await semrushPayload(doc) });
    } catch (error) {
      if (error instanceof SemrushCsvError) throw new HttpError(400, error.message);
      throw error;
    }
  });
  router.get("/seo-audit/semrush", ...read, async (_req, res) => {
    const doc = await semrushImports().findOne({ deletedAt: null }, { sort: { createdAt: -1 } });
    res.json(doc ? { success: true, data: await semrushPayload(doc) } : { success: true, message: "No report has been uploaded yet.", data: null });
  });
  router.patch("/seo-audit/semrush/tasks/:issueId", ...write, async (req, res) => {
    const { issueId } = parse(z.strictObject({ issueId: z.coerce.number().int().min(1).max(100_000) }), req.params);
    const body = parse(taskBody, req.body ?? {});
    const doc = await semrushImports().findOne({ deletedAt: null }, { sort: { createdAt: -1 } });
    if (!doc) throw new HttpError(404, "Upload a report first.");
    if (!doc.issues.some((i) => i.id === issueId)) throw new HttpError(404, "This check is not in the latest uploaded report.");
    const state = { status: body.status, note: body.note || null, updatedAt: new Date().toISOString() };
    await semrushImports().updateOne({ _id: doc._id, deletedAt: null }, { $set: { [`taskStates.${issueId}`]: state } });
    await audit(req, "SEO_SEMRUSH_TASK_UPDATED", "seo_semrush", doc._id.toHexString(), undefined, { issueId, status: body.status });
    const fresh = await semrushImports().findOne({ _id: doc._id, deletedAt: null });
    if (!fresh) throw new HttpError(404, "The report was replaced. Reload the page.");
    res.json({ success: true, data: await semrushPayload(fresh) });
  });

  router.get("/seo-audit/redirects/netlify", ...read, async (req, res) => {
    const { format } = parse(z.strictObject({ format: z.enum(["netlify", "toml", "caddy"]).optional() }), req.query);
    const rows = await seoRedirects().find({ isActive: true, deletedAt: null }).limit(5000).toArray();
    const rules = rows.map((r) => ({ from: r.fromUrl, to: r.toUrl, status: r.statusCode }));
    res.type("text/plain").send(format === "toml" ? toNetlifyToml(rules) : format === "caddy" ? toCaddy(rules) : toNetlifyRedirects(rules));
  });

  // The audit as a spreadsheet file (CSV opens in Excel): one row per page, then the fix history
  router.get("/seo-audit/export-excel", ...exportData, async (req, res) => {
    const snapshot = await latestSnapshot();
    if (!snapshot?.report) throw new HttpError(404, "No live audit has been run yet. Run an audit first.");
    const rows = buildPageRows(snapshot);
    const header = ["Route", "URL", "HTTP status", "Score", "Title", "Title length", "Meta description length", "H1 count", "Words", "Indexable", "Canonical", "Broken links", "Images without alt"];
    const lines = [header.map(csvCell).join(",")];
    for (const row of rows) {
      lines.push([row.path, row.url, row.httpStatus, row.score, row.title, row.titleLength, row.metaDescriptionLength, row.headingCounts.h1, row.wordCount, row.indexable, row.canonical, row.brokenLinks, row.imagesMissingAlt].map(csvCell).join(","));
    }
    const fixes = await listFixLogs({ page: 1, limit: 100 });
    lines.push("", ["Fix date", "Route", "Fix type", "Status", "By"].map(csvCell).join(","));
    for (const log of fixes.logs) lines.push([log.createdAt, log.route, log.issueType, log.status, log.fixedByUser].map(csvCell).join(","));
    await audit(req, "SEO_AUDIT_EXPORTED", "seo_audit", snapshot._id.toHexString(), undefined, { rows: rows.length });
    res.attachment(`${getSiteId()}-seo-audit-${new Date().toISOString().slice(0, 10)}.csv`);
    res.type("text/csv").send(`\uFEFF${lines.join("\r\n")}`);
  });

  return router;
}
