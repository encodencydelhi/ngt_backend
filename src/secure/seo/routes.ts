// Admin API of the live SEO audit: /api/v1/seo-audit/* (same contract as the Moksha Sewa audit the admin was built on).
// Reading needs seo.read; running audits and writing fixes need seo.update; the schedule needs seo.manage.
import { type Request, type Response, Router } from "express";
import { z } from "zod";
import type { createAuth } from "../auth.ts";
import type { Config } from "../env.ts";
import { HttpError, parse } from "../http.ts";
import { audit } from "../store.ts";
import { objectId } from "../validation.ts";
import { linkStatusesFromList } from "./audit/linkCheck.service.ts";
import { buildPageDetail, buildPageRows } from "./audit/pageRows.service.ts";
import { runPageSpeed } from "./audit/psi.service.ts";
import { buildSeoCheckupReport } from "./audit/reportBuilder.service.ts";
import { getSiteHost, getSiteId, getSiteName, getSiteOrigin, isAuditedOrigin } from "./audit/seoSite.ts";
import { runSiteChecks } from "./audit/siteChecks.service.ts";
import type { SeoCheckupReportData } from "./audit/types.ts";
import { type Actor, autoFixPage, createRedirect, FixError, ISSUE_TYPES, listFixLogs, rollbackFix } from "./fixes.ts";
import { activeJob, autoPilotOverview, cancelRunning, decideProposal, forceUnlock, jobStatus, runAuditNow, ScheduleError, scheduleStatus, triggerAudit, triggerAutoFixAll, updateSchedule } from "./jobs.ts";
import { computePendingState } from "./pending.ts";
import { type AuditSnapshotDoc, auditSnapshots, fixLogs, latestSnapshot, liveSnapshot, seoRedirects } from "./store.ts";

export type Auth = ReturnType<typeof createAuth>;

export function actorOf(res: Response): Actor {
  const staff = res.locals.actor as { _id: Actor["id"]; first_name?: string; last_name?: string } | undefined;
  const name = [staff?.first_name, staff?.last_name].filter(Boolean).join(" ").trim();
  return { name: name || "Staff member", id: staff?._id ?? null };
}

/** FixError / ScheduleError carry safe messages written in this module */
export function rethrow(error: unknown): never {
  if (error instanceof FixError) throw new HttpError(error.status, error.message);
  if (error instanceof ScheduleError) throw new HttpError(400, error.message);
  throw error;
}

const sitePath = z.string().trim().min(1).max(512).regex(/^\/(?!\/)[^\s\u0000-\u001f]*$/, "must be a path starting with /").refine((v) => !v.includes(".."));
const anyUrlOrPath = z.string().trim().min(1).max(2048).refine((v) => !/[\s\u0000-\u001f]/.test(v));
const httpsUrl = z.string().trim().max(2048).regex(/^https:\/\//i);
const statusCode = z.union([z.literal(301), z.literal(302), z.literal(307), z.literal(308)]);

const runBody = z.strictObject({ route: sitePath.optional(), pageSpeed: z.boolean().optional(), llm: z.boolean().optional(), force: z.boolean().optional(), origin: z.string().max(300).optional() });
const reportQuery = z.strictObject({ route: z.string().trim().max(512).optional() });
const pageSpeedQuery = z.strictObject({ url: z.string().trim().max(2048), strategy: z.enum(["mobile", "desktop"]).default("mobile"), refresh: z.enum(["0", "1"]).optional() });
const fixOptions = z.strictObject({
  metaTitle: z.string().trim().max(120).optional(),
  metaDescription: z.string().trim().max(400).optional(),
  h1Heading: z.string().trim().max(200).optional(),
  h1ExtraTag: z.enum(["h2", "h3", "h4", "p", "div"]).optional(),
  canonicalUrl: httpsUrl.optional(),
  fromUrl: anyUrlOrPath.optional(),
  toUrl: anyUrlOrPath.optional(),
  statusCode: statusCode.optional(),
  imageSrc: z.string().trim().max(2048).optional(),
  altText: z.string().trim().max(300).optional(),
  alt: z.string().trim().max(300).optional(),
  ogImage: httpsUrl.optional(),
  schemaMarkup: z.string().max(40_000).optional(),
});
const autoFixBody = z
  .strictObject({ pageUrl: z.string().trim().max(2048).default(""), route: z.string().trim().max(512).default(""), issueType: z.enum(ISSUE_TYPES).default("all"), options: fixOptions.default({}), dryRun: z.boolean().optional() })
  .refine((v) => v.route || v.pageUrl, { message: "route or pageUrl is required", path: ["route"] });
const autoFixAllBody = z.strictObject({ maxPages: z.number().int().min(1).max(100).optional() });
const rollbackBody = z.strictObject({ fixLogId: objectId, force: z.boolean().default(false) });
const fixLogQuery = z.strictObject({ page: z.coerce.number().int().min(1).max(10_000).default(1), limit: z.coerce.number().int().min(1).max(100).default(30), route: z.string().trim().max(200).optional(), issueType: z.string().trim().max(40).optional(), reverted: z.enum(["true", "false"]).optional() });
const redirectBody = z.strictObject({ fromUrl: anyUrlOrPath, toUrl: anyUrlOrPath, statusCode: statusCode.default(301) });
const scheduleBody = z.strictObject({
  frequency: z.enum(["daily", "weekly", "every_x_days", "once", "on_demand"]),
  intervalDays: z.coerce.number().int().min(1).max(365).default(7),
  autoPilotEnabled: z.boolean().default(false),
  webhookUrl: z.union([httpsUrl, z.literal("")]).default(""),
  runAt: z.union([z.iso.datetime({ offset: true }), z.literal("")]).optional(),
});
const decideBody = z
  .strictObject({ proposalId: objectId, approveIds: z.array(objectId).max(500).default([]), rejectIds: z.array(objectId).max(500).default([]) })
  .refine((b) => b.approveIds.length + b.rejectIds.length > 0, { message: "Select at least one change.", path: ["approveIds"] });
const jobParams = z.strictObject({ jobId: z.string().regex(/^(local|run)-[0-9a-f-]{36}$/) });
const pageParams = z.strictObject({ id: z.string().trim().min(1).max(300) });
const emptyBody = z.strictObject({});

const routeIdToPath = (route: string) => {
  const cleaned = route.replace(/^\/+|\/+$/g, "");
  return !cleaned || /^(home|index)$/i.test(cleaned) ? "/" : `/${cleaned}`;
};
function pathFromUrl(loc: string, origin: string): string | null {
  try {
    const url = new URL(loc);
    if (url.hostname.replace(/^www\./, "") !== new URL(origin).hostname.replace(/^www\./, "")) return null;
    return url.pathname.replace(/\/$/, "") || "/";
  } catch {
    return null;
  }
}

/** Which report check a fix of each kind settles (shown as "fixed after the audit" until the next audit) */
export const TESTS_OF_FIX: Record<string, string[]> = { title: ["meta-title"], description: ["meta-description"], og: ["social-meta"], h1: ["heading-tags"], image_alt: ["image-alt"], schema: ["structured-data"], canonical: ["canonical"] };
async function markFixedAfterAudit(report: SeoCheckupReportData, auditedAt: Date) {
  if (!report.issues?.length) return;
  const logs = await fixLogs().find({ status: "applied", reverted: false, createdAt: { $gt: auditedAt } }, { projection: { route: 1, issueType: 1, createdAt: 1, fixedBy: 1 } }).limit(2000).toArray();
  if (!logs.length) return;
  for (const issue of report.issues) {
    if (!issue.testId) continue;
    const hit = logs.find((l) => (l.route || "/") === (issue.route || "/") && (TESTS_OF_FIX[l.issueType] ?? []).includes(issue.testId as string));
    if (hit) issue.fixedAfterAudit = { at: hit.createdAt.toISOString(), by: hit.fixedBy };
  }
}

let routeCache: { at: number; payload: unknown } | null = null;

export function createSeoAudit(_config: Config, auth: Auth) {
  const router = Router();
  const read = auth.requirePermission("seo.read");
  const write = auth.requirePermission("seo.update");
  const manage = auth.requirePermission("seo.manage");

  router.post("/seo-audit/run", ...write, async (req: Request, res: Response) => {
    const body = parse(runBody, req.body ?? {});
    if (body.origin && !isAuditedOrigin(body.origin)) throw new HttpError(400, `Only ${getSiteOrigin()} can be audited.`);
    const actor = actorOf(res);
    const result = await runAuditNow({ route: body.route, pageSpeed: body.pageSpeed, llm: body.llm, trigger: "manual", createdBy: actor.name }, Boolean(body.force));
    if (!result) throw new HttpError(409, "An audit is already running. Wait for it to finish, then run again.");
    await audit(req, "SEO_AUDIT_RUN", "seo_audit", result.report.generatedAt, undefined, { routes: result.routes, seoScore: result.report.seoScore });
    res.json({ success: true, message: `Live audit completed in ${Math.round(result.durationMs / 1000)}s across ${result.routes} routes.`, data: result.report });
  });

  router.post("/seo-audit/unlock", ...write, async (req, res) => {
    parse(emptyBody, req.body ?? {});
    await forceUnlock();
    await audit(req, "SEO_AUDIT_UNLOCKED", "seo_audit", "lock");
    res.json({ success: true, message: "Audit lock cleared." });
  });

  router.post("/seo-audit/cancel", ...write, async (req, res) => {
    parse(emptyBody, req.body ?? {});
    const result = await cancelRunning();
    if (result === "stopping") await audit(req, "SEO_AUDIT_CANCELLED", "seo_audit", "job");
    res.json({ success: true, data: { result } });
  });

  router.get("/seo-audit/report", ...read, async (req, res) => {
    const { route } = parse(reportQuery, req.query);
    const snapshot = await latestSnapshot();
    if (!snapshot?.report) throw new HttpError(404, "No live audit has been run yet. Run an audit first.");
    let report = snapshot.report;
    const wanted = route ? routeIdToPath(route) : null;
    if (wanted && report.routeSummaries?.some((s) => s.path === wanted) && snapshot.crawls?.length && snapshot.siteChecks) {
      report = buildSeoCheckupReport({
        origin: report.site?.origin || getSiteOrigin(),
        reportRoute: wanted,
        crawls: snapshot.crawls,
        siteChecks: snapshot.siteChecks,
        pageSpeed: snapshot.pageSpeed,
        pageSpeedDesktop: snapshot.pageSpeedDesktop,
        gsc: snapshot.gsc ?? { available: false, message: "Search Console is not connected.", siteUrl: null, rangeStart: null, rangeEnd: null, totals: null, pages: [], fetchedAt: null },
        llm: snapshot.llm ?? [],
        linkStatuses: linkStatusesFromList(snapshot.linkChecks),
      });
    } else {
      report.pageSpeed ??= snapshot.pageSpeed;
      report.pageSpeedDesktop ??= snapshot.pageSpeedDesktop;
    }
    await markFixedAfterAudit(report, snapshot.createdAt);
    res.json({ success: true, data: report, meta: { generatedAt: report.generatedAt, durationMs: snapshot.durationMs, routesCrawled: snapshot.crawls?.length ?? 0, auditedAt: snapshot.createdAt } });
  });

  router.get("/seo-audit/routes", ...read, async (_req, res) => {
    if (routeCache && Date.now() - routeCache.at < 5 * 60_000) {
      res.json(routeCache.payload);
      return;
    }
    const origin = getSiteOrigin();
    const checks = await runSiteChecks(origin);
    const unique = new Map<string, { path: string; lastmod: string | null; priority: string | null; changefreq: string | null }>();
    for (const entry of checks.sitemap.entries) {
      const path = pathFromUrl(entry.loc, origin);
      if (path) unique.set(path, { path, lastmod: entry.lastmod, priority: entry.priority, changefreq: entry.changefreq });
    }
    const payload = { success: true, data: { origin, sitemapUrl: checks.sitemap.url, robotsAvailable: checks.robotsTxt.available, routes: Array.from(unique.values()).slice(0, 2000) } };
    routeCache = { at: Date.now(), payload };
    res.json(payload);
  });

  router.get("/seo-audit/pages", ...read, async (_req, res) => {
    const snapshot = await latestSnapshot();
    if (!snapshot?.report) {
      res.json({ pages: [], message: "No live audit data yet: run an audit first.", meta: { page: 1, limit: 0, total: 0, totalPages: 0 } });
      return;
    }
    const pages = buildPageRows(snapshot);
    res.json({ pages, message: null, meta: { page: 1, limit: pages.length, total: pages.length, totalPages: 1 } });
  });

  router.get("/seo-audit/pages/:id", ...read, async (req, res) => {
    const { id } = parse(pageParams, req.params);
    const snapshot = await latestSnapshot();
    if (!snapshot?.report) throw new HttpError(404, "No live audit data yet: run an audit first.");
    const detail = await buildPageDetail(snapshot, id.toLowerCase());
    if (!detail) throw new HttpError(404, "This route was not part of the latest audit.");
    res.json({ success: true, data: detail });
  });

  router.get("/seo-audit/pagespeed", ...read, async (req, res) => {
    const query = parse(pageSpeedQuery, req.query);
    if (!/^https?:\/\//i.test(query.url) || !isAuditedOrigin(query.url)) throw new HttpError(400, `Enter a valid URL on ${getSiteHost()}`);
    res.json({ success: true, data: await runPageSpeed(query.url, query.strategy, query.refresh === "1") });
  });

  router.get("/seo-audit/overview", ...read, async (_req, res) => {
    const snapshot = await latestSnapshot();
    if (!snapshot?.report) {
      res.json({ success: true, hasData: false, message: "No live audit has been run yet. Run an audit to crawl the live site.", data: null });
      return;
    }
    const recent = await auditSnapshots()
      .find({ ...liveSnapshot, origin: snapshot.origin, createdAt: { $lte: snapshot.createdAt } },
        { projection: { _id: 0, "report.generatedAt": 1, "report.seoScore": 1 } })
      .sort({ createdAt: -1 }).limit(10).toArray();
    const scoreTrend = recent.reverse().flatMap(({ report }) =>
      report?.generatedAt && Number.isFinite(report.seoScore) ? [{ capturedAt: report.generatedAt, score: report.seoScore }] : []);
    res.json({ success: true, hasData: true, data: { ...overviewOf(snapshot), scoreTrend } });
  });

  router.get("/seo-audit/pending", ...read, async (_req, res) => {
    res.json({ success: true, data: await computePendingState() });
  });

  router.post("/seo-audit/auto-fix", ...write, async (req, res) => {
    const body = parse(autoFixBody, req.body ?? {});
    const result = await autoFixPage(body.route || body.pageUrl, body.issueType, body.options, actorOf(res), { dryRun: body.dryRun }).catch(rethrow);
    if (!body.dryRun && (result.fixLog || result.fixLogs?.length)) {
      await audit(req, "SEO_FIX_APPLIED", "seo_page", body.route || body.pageUrl, undefined, { issueType: body.issueType, applied: result.appliedFixes ?? [body.issueType], fixLogIds: [result.fixLog?._id, ...(result.fixLogs ?? []).map((l) => l._id)].filter(Boolean) });
    }
    res.json(result);
  });

  router.post("/seo-audit/auto-fix-all", ...write, async (req, res) => {
    const body = parse(autoFixAllBody, req.body ?? {});
    const result = await triggerAutoFixAll(actorOf(res), body.maxPages ?? 100);
    if (!result.started) throw new HttpError(409, "Another audit or fix job is already running.");
    await audit(req, "SEO_FIX_ALL_STARTED", "seo_job", result.jobId, undefined, { maxPages: body.maxPages ?? 100 });
    res.status(202).json({ success: true, data: { jobId: result.jobId, method: "in_process_fallback" } });
  });

  router.post("/seo-audit/rollback", ...write, async (req, res) => {
    const body = parse(rollbackBody, req.body ?? {});
    const result = await rollbackFix(body.fixLogId, actorOf(res), body.force).catch((error: unknown) => {
      if (error instanceof FixError && error.stale) {
        res.status(409).json({ success: false, stale: true, message: error.message });
        return null;
      }
      return rethrow(error);
    });
    if (!result) return;
    await audit(req, "SEO_FIX_ROLLED_BACK", "seo_fix", body.fixLogId, undefined, { force: body.force, issueType: result.log.issueType, route: result.log.route });
    res.json(result);
  });

  router.get("/seo-audit/fix-logs", ...read, async (req, res) => {
    const q = parse(fixLogQuery, req.query);
    res.json({ success: true, data: await listFixLogs({ page: q.page, limit: q.limit, route: q.route, issueType: q.issueType, reverted: q.reverted === undefined ? undefined : q.reverted === "true" }) });
  });

  router.post("/seo-audit/redirect", ...write, async (req, res) => {
    const body = parse(redirectBody, req.body ?? {});
    const result = await createRedirect(body.fromUrl, body.toUrl, body.statusCode, actorOf(res)).catch(rethrow);
    const fromUrl = result.fixLog?.newValue && typeof result.fixLog.newValue === "object" ? String((result.fixLog.newValue as { fromUrl?: unknown }).fromUrl ?? "") : "";
    const redirect = fromUrl ? await seoRedirects().findOne({ fromUrl, deletedAt: null }) : null;
    await audit(req, "SEO_REDIRECT_SAVED", "seo_redirect", redirect?._id.toHexString() ?? fromUrl, undefined, { fromUrl, toUrl: redirect?.toUrl, statusCode: redirect?.statusCode });
    res.json({ success: true, data: redirect, fixLog: result.fixLog });
  });

  router.get("/seo-audit/redirects", ...read, async (_req, res) => {
    const rows = await seoRedirects().find({ deletedAt: null }).sort({ createdAt: -1 }).limit(1000).toArray();
    res.json({ success: true, data: rows.map((r) => ({ _id: r._id.toHexString(), fromUrl: r.fromUrl, toUrl: r.toUrl, statusCode: r.statusCode, isActive: r.isActive, hits: r.hits, lastUsedAt: r.lastUsedAt, createdAt: r.createdAt })) });
  });

  router.post("/seo-audit/trigger", ...write, async (req, res) => {
    parse(z.strictObject({ route: sitePath.optional() }), req.body ?? {});
    const result = await triggerAudit(actorOf(res).name);
    if (!result.started) {
      res.status(409).json({ success: false, message: "An audit or fix job is already running.", data: { alreadyRunning: true, jobId: result.activeJobId, kind: result.kind } });
      return;
    }
    await audit(req, "SEO_AUDIT_QUEUED", "seo_job", result.jobId);
    res.status(202).json({ success: true, data: { jobId: result.jobId, method: "in_process_fallback" } });
  });

  router.get("/seo-audit/active-job", ...read, async (_req, res) => {
    res.json({ success: true, data: await activeJob() });
  });

  router.get("/seo-audit/status/:jobId", ...read, async (req, res) => {
    const { jobId } = parse(jobParams, req.params);
    res.json({ success: true, data: await jobStatus(jobId) });
  });

  router.get("/seo-audit/schedule", ...read, async (_req, res) => {
    res.json({ success: true, data: await scheduleStatus() });
  });

  router.post("/seo-audit/schedule", ...manage, async (req, res) => {
    const body = parse(scheduleBody, req.body ?? {});
    const { before, after } = await updateSchedule({ ...body, runAt: body.runAt || undefined }, actorOf(res).name).catch(rethrow);
    const view = (s: typeof before) => (s ? { frequency: s.frequency, intervalDays: s.intervalDays, autoPilotEnabled: s.autoPilotEnabled, webhookConfigured: Boolean(s.webhookUrl), nextRunAt: s.nextRunAt ?? null } : undefined);
    await audit(req, "SEO_SCHEDULE_UPDATED", "seo_settings", "audit", view(before), view(after));
    res.json({ success: true, data: after });
  });

  router.get("/seo-audit/autopilot", ...read, async (_req, res) => {
    res.json({ success: true, data: await autoPilotOverview() });
  });

  router.post("/seo-audit/autopilot/decide", ...write, async (req, res) => {
    const body = parse(decideBody, req.body ?? {});
    const result = await decideProposal(body.proposalId, body.approveIds, body.rejectIds, actorOf(res)).catch(rethrow);
    await audit(req, "SEO_AUTOPILOT_DECIDED", "seo_autopilot", body.proposalId, undefined, { results: result.results.map((r) => ({ id: r.id, status: r.status })) });
    res.json({ success: true, data: result });
  });

  return router;
}

export function overviewOf(snapshot: AuditSnapshotDoc) {
  const report = snapshot.report;
  const groupScore = (name: string) => report.categories.find((c) => c.name === name)?.score ?? report.seoScore;
  const blend = (...names: string[]) => Math.round(names.reduce((acc, n) => acc + groupScore(n), 0) / names.length);
  const summaries = report.routeSummaries || [];
  const broken = linkStatusesFromList(snapshot.linkChecks);
  return {
    site: {
      id: getSiteId(),
      url: report.site.origin,
      label: getSiteName(),
      type: "production",
      lastCrawlAt: report.generatedAt,
      lastScore: report.seoScore,
      searchConsoleConnected: report.site.searchConsoleConfigured,
      llmKeysConfigured: report.site.llmKeysConfigured,
    },
    crawl: {
      status: "completed",
      trigger: snapshot.trigger,
      durationMs: snapshot.durationMs,
      completedAt: report.generatedAt,
      stats: { pages: report.site.routesCrawled, errors: report.failedCount, warnings: report.warningCount },
      robotsFound: Boolean(snapshot.siteChecks?.robotsTxt.available),
      sitemapFound: Boolean(snapshot.siteChecks?.sitemap.available),
      sitemapUrlCount: snapshot.siteChecks?.sitemap.entries.length ?? 0,
    },
    scores: {
      overall: report.seoScore,
      technical: blend("Server and Security", "Advanced SEO", "Mobile Usability"),
      onPage: groupScore("Common SEO Issues"),
      content: blend("AI Insights", "Content Opportunities", "Visual SEO Analysis"),
      performance: groupScore("Speed Optimizations"),
      visibility: report.aiScore,
    },
    counts: {
      urlsCrawled: report.site.routesCrawled,
      indexablePages: summaries.filter((s) => s.indexable).length,
      healthyPages: summaries.filter((s) => s.score >= 90).length,
      criticalIssues: summaries.filter((s) => s.score < 90).length,
      warnings: report.warningCount,
      notices: report.failedCount,
      brokenInternalLinks: broken ? Object.entries(broken).filter(([href, s]) => (s.status === null || s.status >= 400) && isAuditedOrigin(href)).length : 0,
    },
    performance: report.pageSpeed
      ? { score: report.pageSpeed.scores.performance, lcpMs: report.pageSpeed.metrics.lcpMs, clsScore: report.pageSpeed.metrics.cls, inpMs: null, fieldDataAvailable: report.pageSpeed.fieldData.available }
      : null,
    topIssues: report.issues.slice(0, 6).map((issue) => ({
      ruleId: issue.title.toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 40),
      severity: issue.priority === "HIGH" ? "critical" : issue.priority === "MEDIUM" ? "warning" : "notice",
      category: issue.group || "On-page",
      title: issue.title,
      affectedPages: 1,
    })),
    routeSummaries: summaries,
  };
}


