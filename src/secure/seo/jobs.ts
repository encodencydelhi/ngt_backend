// The live SEO audit and its background jobs (ported from the Moksha Sewa audit queue, without Redis): one job at a
// time across processes through a leased lock document, progress stored in Mongo so any process can answer "status",
// the audit schedule checked every minute, and Auto-Pilot suggestions prepared for an admin's approval.
import { crawlsThatFit } from "./audit/auditSample.ts";
import { asOwnPage, ownAddress } from "./audit/localSite.ts";
import { auditPageRoutes } from "./audit/sitemapRoutes.ts";
import { randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import { log } from "../log.ts";
import { assertPublicHttpUrl, safeFetch } from "../media/ssrf.ts";
import { database } from "../store.ts";
import { type CrawlResult, crawlRoutes } from "./audit/crawler.service.ts";
import { fetchSearchAnalytics } from "./audit/gsc.service.ts";
import { checkLinks, linkStatusesToList } from "./audit/linkCheck.service.ts";
import { runLlmVisibility } from "./audit/llm.service.ts";
import { runPageSpeed } from "./audit/psi.service.ts";
import { buildSeoCheckupReport } from "./audit/reportBuilder.service.ts";
import { getSiteName, getSiteOrigin, isLocalSite } from "./audit/seoSite.ts";
import { checkExternalRobots, runSiteChecks, type SiteChecks } from "./audit/siteChecks.service.ts";
import type { SeoCheckupReportData } from "./audit/types.ts";
import { type Actor, AUTO_PILOT, autoFixAllPages, autoFixPage, type AutoFixOptions, FixError, loadCrawls, MAX_AUTOFIX_PAGES, toCleanPath } from "./fixes.ts";
import { type AuditJobDoc, auditJobs, auditSnapshots, type AutoPilotItemDoc, type AutoPilotProposalDoc, autoPilotProposals, liveSnapshot, type ProposalItemStatus, type SeoSettingsDoc, seoSettings } from "./store.ts";
import { recordAuditAlerts } from "./searchTools.ts";
import { type AreaPlan, makeAreaPages } from "./areaPages.ts";
import { type CmsSource, type GenerateMode, generateAllPages } from "./generate.ts";
import { auditedLocations } from "./locations.ts";
import { type TextProgress, writeTexts } from "./textWriter.ts";
import type { Subject } from "./topicPages.ts";
import type { Topics } from "./topics.ts";

// Keep off-sitemap discovery bounded independently of the sitemap inventory.
const DISCOVERY_BUDGET = 60;
const KEEP_SNAPSHOTS = 10;
const LEASE_MS = 3 * 60_000;

type JobKind = AuditJobDoc["kind"];
interface LockDoc {
  _id: "audit";
  jobId: string | null;
  kind: JobKind | null;
  leaseUntil: Date;
}
const locks = () => database().collection<LockDoc>("ngt_seo_locks");
const cancelled = new Set<string>();

class JobCancelled extends Error {}

// ---------- the audit itself ----------

export function discoverLinkedPaths(origin: string, crawls: CrawlResult[], known: Set<string>): string[] {
  const bare = (h: string) => h.toLowerCase().replace(/^www\./, "");
  const host = bare(new URL(origin).hostname);
  const found = new Set<string>();
  for (const crawl of crawls) {
    for (const link of crawl.links ?? []) {
      if (!link.isInternal) continue;
      try {
        const url = new URL(link.href, crawl.url);
        if (bare(url.hostname) !== host) continue;
        const path = url.pathname.replace(/\/+$/, "") || "/";
        if (/\.[a-z0-9]{2,5}$/i.test(path) || known.has(path)) continue;
        found.add(path);
      } catch {
        // not a usable address
      }
    }
  }
  return Array.from(found);
}

function emptySiteChecks(origin: string): SiteChecks {
  const error = "Site checks could not run";
  return {
    fetchedAt: new Date().toISOString(),
    origin,
    robotsTxt: { available: false, url: null, rules: [], sitemaps: [], error },
    sitemap: { available: false, url: null, entries: [], error },
    tls: { available: false, subject: null, issuer: null, validFrom: null, validTo: null, daysRemaining: null, serialNumber: null, sigalg: null, san: null, fingerprint256: null, trusted: false, error },
    http2: { available: false, error },
    headers: { server: null, hsts: null, contentTypeOptions: null, frameOptions: null, referrerPolicy: null, poweredBy: null, cdnIndicators: [] },
    spf: { available: false, records: [], error },
    notFoundPage: { status: null, isCustom404: false },
    canonicalization: { apexStatus: null, wwwStatus: null, wwwRedirectsToApex: false },
    adsTxt: { status: null, exists: false },
  };
}

/** `result` is what the job has done so far: it can be read while the job runs and after it stopped early */
type Progress = (percent: number, step: string, result?: unknown) => Promise<void>;

export interface AuditRunOptions {
  route?: string;
  pageSpeed?: boolean;
  llm?: boolean;
  trigger: "manual" | "schedule" | "queue";
  createdBy: string | null;
}

/** A full live audit: sitemap, crawl, link checks, PageSpeed, Search Console and LLM probes; the snapshot is stored. */
export async function runAudit(options: AuditRunOptions, progress: Progress = async () => undefined): Promise<{ report: SeoCheckupReportData; durationMs: number; routes: number }> {
  const startedAt = Date.now();
  const origin = getSiteOrigin();
  const reportRoute = options.route && /^\/(?!\/)/.test(options.route) ? options.route : "/";
  await progress(3, "Reading robots.txt and the sitemap");
  const siteChecks = await runSiteChecks(origin).catch(() => emptySiteChecks(origin));
  const locations = await auditedLocations();
  let paths = auditPageRoutes(siteChecks.sitemap.entries, origin, locations).map(route => route.path);
  if (paths.length === 0) throw new FixError(503, "The website's sitemap.xml did not open or is empty, so no page could be checked. Your last report was kept. Try again in a minute.");
  if (!paths.includes(reportRoute)) paths = [reportRoute, ...paths];

  await progress(10, `Crawling ${paths.length} pages${locations.all.size > locations.chosen.size ? `, with ${locations.chosen.size} of the ${locations.all.size} location pages` : ""}`);
  let crawls = await crawlRoutes(origin, paths, { concurrency: 2, delayMs: 200 });
  const discovered = discoverLinkedPaths(origin, crawls, new Set([...paths, ...locations.all])).slice(0, Math.max(0, DISCOVERY_BUDGET - paths.length));
  if (discovered.length) {
    await progress(40, `Crawling ${discovered.length} linked pages missing from the sitemap`);
    crawls = [...crawls, ...(await crawlRoutes(origin, discovered, { concurrency: 2, delayMs: 200 }))];
  }

  if (isLocalSite(origin)) {
    const read = ownAddress(siteChecks.sitemap.entries, origin);
    crawls = crawls.map((crawl) => asOwnPage(crawl, read));
    siteChecks.sitemap.entries = siteChecks.sitemap.entries.map((entry) => ({ ...entry, loc: read(entry.loc) }));
  }

  // Before the checks, so that the report is about the same pages that are stored with it
  const found = crawls.length;
  crawls = crawlsThatFit(crawls, reportRoute);
  if (crawls.length < found) log.warn({ event: "seo_audit_pages_left_out", pages: found - crawls.length });

  await progress(55, "Checking links");
  const linkStatuses = await checkLinks(crawls).catch(() => null);
  const ownHost = new URL(origin).hostname.replace(/^www\./, "");
  const externalHosts = new Set<string>();
  for (const c of crawls) {
    for (const u of [...(c.stylesheets ?? []), ...(c.scripts ?? []), ...(c.images ?? []).map((i) => i.src ?? "")]) {
      try {
        const url = new URL(u, c.url);
        if (/^https?:$/.test(url.protocol) && url.hostname.replace(/^www\./, "") !== ownHost) externalHosts.add(url.hostname);
      } catch {
        // not a usable address
      }
    }
  }
  siteChecks.externalRobots = await checkExternalRobots(Array.from(externalHosts).slice(0, 20)).catch(() => undefined);

  await progress(70, "PageSpeed, Search Console and AI visibility");
  const reportCrawl = crawls.find((c) => c.requestedPath === reportRoute);
  if (!reportCrawl) throw new FixError(404, "The requested page could not be opened.");
  const pageUrl = reportCrawl?.url || `${origin}/`;
  const withPageSpeed = options.pageSpeed !== false;
  const [pageSpeed, pageSpeedDesktop, gsc, llm] = await Promise.all([
    withPageSpeed ? runPageSpeed(pageUrl, "mobile") : Promise.resolve(null),
    withPageSpeed ? runPageSpeed(pageUrl, "desktop") : Promise.resolve(null),
    isLocalSite(origin) ? Promise.resolve(null) : fetchSearchAnalytics(28),
    !isLocalSite(origin) && options.llm !== false ? runLlmVisibility() : Promise.resolve([]),
  ]);

  await progress(90, "Building the report");
  const report = buildSeoCheckupReport({ origin, reportRoute: reportCrawl?.requestedPath || "/", crawls, siteChecks, pageSpeed, pageSpeedDesktop, gsc: gsc ?? { available: false, message: "Local audit", siteUrl: null, rangeStart: null, rangeEnd: null, totals: null, pages: [], fetchedAt: null }, llm, linkStatuses });
  const durationMs = Date.now() - startedAt;
  await auditSnapshots().insertOne({
    _id: new ObjectId(),
    origin,
    reportRoute: report.route,
    report,
    crawls,
    siteChecks,
    linkChecks: linkStatusesToList(linkStatuses),
    gsc,
    llm,
    pageSpeed,
    pageSpeedDesktop,
    durationMs,
    trigger: options.trigger,
    createdBy: options.createdBy,
    createdAt: new Date(),
    deletedAt: null,
  });
  // Older snapshots are archived and their heavy crawl data dropped (never deleted)
  const old = await auditSnapshots().find(liveSnapshot, { projection: { _id: 1 } }).sort({ createdAt: -1 }).skip(KEEP_SNAPSHOTS).toArray();
  if (old.length) await auditSnapshots().updateMany({ _id: { $in: old.map((d) => d._id) } }, { $set: { deletedAt: new Date(), crawls: [], linkChecks: null } });
  await progress(100, "Done");
  return { report, durationMs, routes: crawls.length };
}

// ---------- one job at a time ----------

async function claimLock(kind: JobKind, jobId: string): Promise<boolean> {
  const now = new Date();
  try {
    const res = await locks().findOneAndUpdate(
      { _id: "audit", $or: [{ jobId: null }, { leaseUntil: { $lt: now } }] },
      { $set: { jobId, kind, leaseUntil: new Date(now.getTime() + LEASE_MS) } },
      { upsert: true, returnDocument: "after" },
    );
    return res?.jobId === jobId;
  } catch (error) {
    if ((error as { code?: number }).code === 11000) return false;
    throw error;
  }
}
const releaseLock = (jobId: string) => locks().updateOne({ _id: "audit", jobId }, { $set: { jobId: null, kind: null } });

export async function activeJob(): Promise<{ jobId: string; kind: JobKind } | null> {
  const lock = await locks().findOne({ _id: "audit" });
  return lock?.jobId && lock.kind && lock.leaseUntil > new Date() ? { jobId: lock.jobId, kind: lock.kind } : null;
}

/** Clears a stuck lock (the job of a stopped process); the job, if any, is marked failed. */
export async function forceUnlock(): Promise<void> {
  const lock = await locks().findOneAndUpdate({ _id: "audit" }, { $set: { jobId: null, kind: null } });
  if (lock?.jobId) {
    cancelled.add(lock.jobId);
    await auditJobs().updateOne({ _id: lock.jobId, state: { $in: ["waiting", "active"] } }, { $set: { state: "failed", error: "Stopped by an admin", updatedAt: new Date() } });
  }
}

export async function cancelRunning(): Promise<"stopping" | "idle"> {
  const current = await activeJob();
  if (!current) return "idle";
  cancelled.add(current.jobId);
  await auditJobs().updateOne({ _id: current.jobId }, { $set: { step: "Stopping…", updatedAt: new Date() } });
  return "stopping";
}

export type EnqueueResult = { started: true; jobId: string } | { started: false; activeJobId: string | null; kind: JobKind | null };

async function enqueue(kind: JobKind, createdBy: string | null, work: (progress: Progress, jobId: string) => Promise<unknown>): Promise<EnqueueResult> {
  const jobId = `local-${randomUUID()}`;
  if (!(await claimLock(kind, jobId))) {
    const current = await activeJob();
    return { started: false, activeJobId: current?.jobId ?? null, kind: current?.kind ?? null };
  }
  const now = new Date();
  await auditJobs().insertOne({ _id: jobId, kind, state: "waiting", progress: 0, step: "Queued", createdBy, createdAt: now, updatedAt: now, leaseUntil: new Date(now.getTime() + LEASE_MS) });
  const progress: Progress = async (percent, step, result) => {
    if (cancelled.has(jobId)) throw new JobCancelled("Stopped by an admin");
    const leaseUntil = new Date(Date.now() + LEASE_MS);
    await Promise.all([
      auditJobs().updateOne({ _id: jobId }, { $set: { state: "active", progress: Math.round(percent), step, updatedAt: new Date(), leaseUntil, ...(result === undefined ? {} : { result }) } }),
      locks().updateOne({ _id: "audit", jobId }, { $set: { leaseUntil } }),
    ]);
  };
  // keeps the lease alive during long steps (a crawl can take minutes)
  const heartbeat = setInterval(() => {
    const leaseUntil = new Date(Date.now() + LEASE_MS);
    void locks().updateOne({ _id: "audit", jobId }, { $set: { leaseUntil } }).catch(() => undefined);
    void auditJobs().updateOne({ _id: jobId }, { $set: { leaseUntil } }).catch(() => undefined);
  }, 30_000);
  heartbeat.unref();
  setImmediate(() => {
    work(progress, jobId)
      .then((result) => auditJobs().updateOne({ _id: jobId }, { $set: { state: "completed", progress: 100, step: "Done", result, updatedAt: new Date() } }))
      .catch(async (error: unknown) => {
        const message = error instanceof JobCancelled ? error.message : error instanceof FixError ? error.message : "The job failed. Check the server log.";
        log.error({ event: "seo_job_failed", kind, jobId, reason: error instanceof Error ? error.name : "error" });
        await auditJobs().updateOne({ _id: jobId }, { $set: { state: "failed", error: message, updatedAt: new Date() } });
      })
      .finally(() => {
        clearInterval(heartbeat);
        cancelled.delete(jobId);
        void releaseLock(jobId).catch(() => undefined);
      });
  });
  return { started: true, jobId };
}

export async function jobStatus(jobId: string) {
  const job = await auditJobs().findOne({ _id: jobId });
  if (!job) return { jobId, state: "not_found" as const, progress: 0, step: null, error: "Unknown job id", skipped: false, method: "in_process_fallback" as const };
  // a job whose process stopped: its lease ran out without an end
  const lost = (job.state === "active" || job.state === "waiting") && job.leaseUntil < new Date();
  return {
    jobId,
    state: lost ? ("failed" as const) : job.state,
    progress: job.progress,
    step: job.step,
    ...(job.result === undefined ? {} : { result: job.result }),
    error: lost ? "The job stopped unexpectedly (server restart). Run it again." : (job.error ?? null),
    skipped: false,
    method: "in_process_fallback" as const,
  };
}

const auditSummary = (r: Awaited<ReturnType<typeof runAudit>>) => ({ generatedAt: r.report.generatedAt, seoScore: r.report.seoScore, routes: r.routes, durationMs: r.durationMs });

export function triggerAudit(createdBy: string | null, trigger: "manual" | "schedule" | "queue" = "queue", route?: string) {
  return enqueue("audit", createdBy, async (progress) => {
    const result = await runAudit({ trigger, createdBy, route }, progress);
    await afterAudit(result, trigger);
    return auditSummary(result);
  });
}

export function triggerAutoFixAll(actor: Actor, maxPages: number) {
  return enqueue("autofix_all", actor.name, (progress) => autoFixAllPages(actor, maxPages, (done, total) => progress((done / Math.max(1, total)) * 100, `Fixed ${done} of ${total} pages`)));
}

export function triggerGenerateAll(actor: Actor, mode: GenerateMode, source: CmsSource) {
  return enqueue("generate_all", actor.name, (progress) => generateAllPages(source, mode, actor, progress));
}

export function triggerLocationTexts(actor: Actor, slugs: string[], topics: Topics, source: CmsSource) {
  return enqueue("location_texts", actor.name, (progress) => writeTexts(slugs, topics, source, (done: TextProgress) =>
    progress((done.done / Math.max(1, done.total)) * 100, `Text ${Math.min(done.done + 1, done.total)} of ${done.total}`, done)));
}

export function triggerAreaPages(actor: Actor, plan: AreaPlan, home: boolean, subjects: Subject[]) {
  return enqueue("location_pages", actor.name, (progress) => makeAreaPages(plan, home, subjects, (state) =>
    progress((state.done / Math.max(1, state.total)) * 100, `${state.at}: ${state.done} of ${state.total} pages`, state)));
}

/** Runs an audit inside the request (POST /seo-audit/run) while holding the same lock as the queue */
export async function runAuditNow(options: AuditRunOptions, force: boolean) {
  if (force) {
    const current = await activeJob();
    // only a lock left behind by a stopped job may be broken
    if (current) {
      const job = await auditJobs().findOne({ _id: current.jobId });
      if (!job || job.leaseUntil < new Date()) await forceUnlock();
    }
  }
  const jobId = `run-${randomUUID()}`;
  if (!(await claimLock("audit", jobId))) return null;
  const heartbeat = setInterval(() => void locks().updateOne({ _id: "audit", jobId }, { $set: { leaseUntil: new Date(Date.now() + LEASE_MS) } }).catch(() => undefined), 30_000);
  heartbeat.unref();
  try {
    const result = await runAudit(options);
    await afterAudit(result, options.trigger);
    return result;
  } finally {
    clearInterval(heartbeat);
    await releaseLock(jobId);
  }
}

// ---------- schedule ----------

const DAY = 24 * 60 * 60 * 1000;
export function nextRunAfter(frequency: SeoSettingsDoc["frequency"], intervalDays: number, planned: Date | null | undefined, now = Date.now()): Date | null {
  if (frequency === "once" || frequency === "on_demand") return null;
  const step = Math.max(1, intervalDays) * DAY;
  let t = planned ? planned.getTime() : Number.NaN;
  if (!Number.isFinite(t)) return new Date(now + step);
  if (t <= now) t += Math.ceil((now - t + 1) / step) * step;
  return new Date(t);
}

const DEFAULT_SETTINGS: Omit<SeoSettingsDoc, "updatedAt"> = { _id: "audit", frequency: "on_demand", intervalDays: 7, autoPilotEnabled: false, webhookUrl: "", lastRunAt: null, nextRunAt: null };

export async function scheduleStatus() {
  const settings = (await seoSettings().findOne({ _id: "audit" })) ?? DEFAULT_SETTINGS;
  const open = await autoPilotProposals().findOne({ state: "open" }, { sort: { createdAt: -1 }, projection: { "items.status": 1 } });
  return {
    usingRedis: false,
    redisConnected: false,
    isAuditInProgress: Boolean(await activeJob()),
    approvalsWaiting: open ? open.items.filter((i) => i.status === "pending").length : 0,
    schedule: {
      frequency: settings.frequency,
      intervalDays: settings.intervalDays,
      autoPilotEnabled: settings.autoPilotEnabled,
      lastRunAt: settings.lastRunAt?.toISOString(),
      nextRunAt: settings.nextRunAt?.toISOString(),
      webhookUrl: settings.webhookUrl,
    },
  };
}

export class ScheduleError extends Error {}

export async function updateSchedule(input: { frequency: SeoSettingsDoc["frequency"]; intervalDays: number; autoPilotEnabled: boolean; webhookUrl: string; runAt?: string }, by: string) {
  if (input.webhookUrl) {
    try {
      await assertPublicHttpUrl(input.webhookUrl);
    } catch {
      throw new ScheduleError("The webhook URL must be a public https address.");
    }
  }
  const intervalDays = input.frequency === "daily" ? 1 : input.frequency === "weekly" ? 7 : Math.min(365, Math.max(1, input.intervalDays));
  const chosen = input.runAt ? new Date(input.runAt) : null;
  if (chosen && Number.isNaN(chosen.getTime())) throw new ScheduleError("The date and time are not valid.");
  let nextRunAt: Date | null = null;
  if (input.frequency === "once") {
    if (!chosen) throw new ScheduleError("Choose the date and time for the one-time audit.");
    if (chosen.getTime() < Date.now() + 30_000) throw new ScheduleError("Choose a date and time in the future.");
    nextRunAt = chosen;
  } else if (input.frequency !== "on_demand") nextRunAt = chosen ? nextRunAfter(input.frequency, intervalDays, chosen) : new Date(Date.now() + intervalDays * DAY);
  const before = await seoSettings().findOne({ _id: "audit" });
  const after = await seoSettings().findOneAndUpdate(
    { _id: "audit" },
    { $set: { frequency: input.frequency, intervalDays, autoPilotEnabled: input.autoPilotEnabled, webhookUrl: input.webhookUrl, nextRunAt, updatedAt: new Date(), updatedBy: by }, $setOnInsert: { lastRunAt: null } },
    { upsert: true, returnDocument: "after" },
  );
  return { before, after };
}

async function afterAudit(result: Awaited<ReturnType<typeof runAudit>>, trigger: AuditRunOptions["trigger"]) {
  const settings = await seoSettings().findOne({ _id: "audit" });
  const now = new Date();
  const nextRunAt = settings && trigger === "schedule" ? nextRunAfter(settings.frequency, settings.intervalDays, settings.nextRunAt) : (settings?.nextRunAt ?? null);
  await seoSettings().updateOne({ _id: "audit" }, { $set: { lastRunAt: now, nextRunAt, updatedAt: now }, $setOnInsert: { frequency: "on_demand", intervalDays: 7, autoPilotEnabled: false, webhookUrl: "" } }, { upsert: true });
  const [latest, previous] = await auditSnapshots().find(liveSnapshot).sort({ createdAt: -1 }).limit(2).toArray();
  if (latest) await recordAuditAlerts(latest, previous ?? null);
  if (trigger === "schedule" && settings?.autoPilotEnabled) await createProposal("schedule").catch((error: unknown) => log.warn({ event: "seo_autopilot_failed", reason: error instanceof Error ? error.name : "error" }));
  if (settings?.webhookUrl) {
    const body = JSON.stringify({ event: "seo_audit_completed", site: getSiteName(), origin: getSiteOrigin(), trigger, ...auditSummary(result), issues: result.report.issues.length });
    await safeFetch(settings.webhookUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body, timeoutMs: 10_000 }).catch(() => log.warn({ event: "seo_webhook_failed" }));
  }
}

let ticker: NodeJS.Timeout | null = null;
/** Checks the schedule every minute; the lock makes sure only one process runs a due audit. */
export function startSeoScheduler() {
  if (ticker) return;
  ticker = setInterval(() => {
    void (async () => {
      const settings = await seoSettings().findOne({ _id: "audit" });
      if (!settings?.nextRunAt || settings.frequency === "on_demand" || settings.nextRunAt > new Date()) return;
      // move the plan forward first, so a failing audit is not retried every minute
      const claimed = await seoSettings().findOneAndUpdate(
        { _id: "audit", nextRunAt: settings.nextRunAt },
        { $set: { nextRunAt: nextRunAfter(settings.frequency, settings.intervalDays, settings.nextRunAt) } },
      );
      if (!claimed) return;
      const result = await triggerAudit(AUTO_PILOT.name, "schedule");
      log.info({ event: "seo_scheduled_audit", started: result.started });
    })().catch((error: unknown) => log.warn({ event: "seo_scheduler_failed", reason: error instanceof Error ? error.name : "error" }));
  }, 60_000);
  ticker.unref();
}
export function stopSeoScheduler() {
  if (ticker) clearInterval(ticker);
  ticker = null;
}

// ---------- Auto-Pilot with approval ----------

const ALLOWED_TYPES = new Set(["title", "description", "canonical", "og", "schema", "h1"]);
const stable = (v: unknown): string => {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(v ?? null);
};
function optionsFor(item: AutoPilotItemDoc): AutoFixOptions {
  const after = item.after;
  const text = typeof after === "string" ? after : "";
  switch (item.type) {
    case "title":
      return { metaTitle: text };
    case "description":
      return { metaDescription: text };
    case "canonical":
      return { canonicalUrl: text };
    case "schema":
      return { schemaMarkup: text };
    case "h1":
      return { h1Heading: text };
    case "og": {
      const image = after && typeof after === "object" && "ogImage" in after ? String((after as { ogImage?: unknown }).ogImage ?? "") : "";
      return image ? { ogImage: image } : {};
    }
    default:
      return {};
  }
}
const statusCounts = (items: AutoPilotItemDoc[]) => {
  const c: Record<ProposalItemStatus, number> = { pending: 0, applying: 0, applied: 0, rejected: 0, stale: 0, failed: 0 };
  for (const i of items) c[i.status] += 1;
  return c;
};
const proposalView = (p: AutoPilotProposalDoc, withItems: boolean) => ({
  id: p._id.toHexString(),
  source: p.source,
  state: p.state,
  createdAt: p.createdAt.toISOString(),
  pagesChecked: p.pagesChecked,
  counts: statusCounts(p.items),
  notProposed: p.notProposed ?? [],
  ...(withItems ? { items: p.items.map((i) => ({ id: i._id.toHexString(), route: i.route, type: i.type, before: i.before ?? null, after: i.after ?? null, status: i.status, note: i.note ?? null, decidedAt: i.decidedAt?.toISOString() ?? null, decidedBy: i.decidedBy ?? null })) } : {}),
});

const PROPOSER: Actor = { name: "Auto-Pilot (proposal)", id: null };

export async function createProposal(source: string) {
  const crawls = await loadCrawls();
  const routes = Array.from(new Set(crawls.filter((c) => c.ok && (c.httpStatus ?? 200) < 400 && c.requestedPath).map((c) => toCleanPath(c.requestedPath)))).slice(0, MAX_AUTOFIX_PAGES);
  const items: AutoPilotItemDoc[] = [];
  const notProposed: Array<{ route: string; reason: string }> = [];
  for (const route of routes) {
    try {
      const res = await autoFixPage(route, "all", {}, PROPOSER, { crawls, dryRun: true });
      for (const p of res.preview ?? []) if (ALLOWED_TYPES.has(p.type)) items.push({ _id: new ObjectId(), route, type: p.type, before: p.before ?? null, after: p.after ?? null, status: "pending" });
      for (const [k, v] of Object.entries(res.skipped ?? {})) if (k !== "page") notProposed.push({ route, reason: `${k}: ${v}` });
    } catch (error) {
      notProposed.push({ route, reason: error instanceof FixError ? error.message.slice(0, 160) : "error" });
    }
  }
  await autoPilotProposals().updateMany({ state: "open" }, { $set: { state: "superseded", updatedAt: new Date() } });
  if (!items.length && !notProposed.length) return null;
  const now = new Date();
  const doc: AutoPilotProposalDoc = { _id: new ObjectId(), source, state: items.length ? "open" : "closed", items, pagesChecked: routes.length, notProposed, createdAt: now, updatedAt: now };
  await autoPilotProposals().insertOne(doc);
  return doc._id.toHexString();
}

export async function autoPilotOverview() {
  const open = await autoPilotProposals().findOne({ state: "open" }, { sort: { createdAt: -1 } });
  const recent = await autoPilotProposals().find({ state: { $ne: "superseded" } }).sort({ createdAt: -1 }).limit(8).toArray();
  return {
    waiting: open ? statusCounts(open.items).pending : 0,
    current: open ? proposalView(open, true) : null,
    recent: recent.filter((p) => !open || !p._id.equals(open._id)).map((p) => proposalView(p, false)),
  };
}

export async function decideProposal(proposalId: string, approveIds: string[], rejectIds: string[], actor: Actor) {
  const doc = await autoPilotProposals().findOne({ _id: new ObjectId(proposalId) });
  if (!doc) throw new FixError(404, "This proposal does not exist any more.");
  if (doc.state !== "open") throw new FixError(409, "This proposal is not open any more. Reload to see the latest.");
  const approve = new Set(approveIds);
  const reject = new Set(rejectIds.filter((id) => !approve.has(id)));
  const known = new Map(doc.items.map((i) => [i._id.toHexString(), i]));
  for (const id of [...approve, ...reject]) if (!known.has(id)) throw new FixError(400, "One of the selected changes is not part of this proposal.");
  const setItem = (id: string, status: ProposalItemStatus, note: string | null, from: ProposalItemStatus) =>
    autoPilotProposals().updateOne(
      { _id: doc._id },
      { $set: { "items.$[el].status": status, "items.$[el].note": note ?? undefined, "items.$[el].decidedAt": new Date(), "items.$[el].decidedBy": actor.name, updatedAt: new Date() } },
      { arrayFilters: [{ "el._id": new ObjectId(id), "el.status": from }] },
    );
  const results: Array<{ id: string; status: ProposalItemStatus; note: string | null }> = [];
  for (const id of reject) {
    const r = await setItem(id, "rejected", null, "pending");
    if (r.modifiedCount) results.push({ id, status: "rejected", note: null });
  }
  for (const id of approve) {
    const item = known.get(id);
    if (!item) continue;
    const claimed = await autoPilotProposals().updateOne({ _id: doc._id, items: { $elemMatch: { _id: item._id, status: "pending" } } }, { $set: { "items.$.status": "applying" } });
    if (!claimed.modifiedCount) {
      results.push({ id, status: item.status, note: "Already decided." });
      continue;
    }
    let status: ProposalItemStatus = "applied";
    let note: string | null = null;
    try {
      const options = optionsFor(item);
      const type = item.type as Parameters<typeof autoFixPage>[1];
      const probe = await autoFixPage(item.route, type, options, actor, { dryRun: true });
      const now = (probe.preview ?? []).find((p) => p.type === item.type);
      if (!now || stable(now.before) !== stable(item.before)) {
        status = "stale";
        note = now ? "This page was changed after the suggestion was made. Nothing was changed." : "Already set, or no longer needed. Nothing was changed.";
      } else {
        const res = await autoFixPage(item.route, type, options, { name: `Auto-Pilot (approved by ${actor.name})`, id: actor.id });
        if (!res.fixLogs?.length) {
          status = "failed";
          note = res.message || "Nothing was written.";
        }
      }
    } catch (error) {
      status = "failed";
      note = error instanceof FixError ? error.message : "The change could not be applied.";
    }
    await setItem(id, status, note, "applying");
    results.push({ id, status, note });
  }
  const fresh = await autoPilotProposals().findOne({ _id: doc._id });
  if (!fresh) throw new FixError(404, "This proposal does not exist any more.");
  if (!fresh.items.some((i) => i.status === "pending" || i.status === "applying")) {
    await autoPilotProposals().updateOne({ _id: doc._id, state: "open" }, { $set: { state: "closed", updatedAt: new Date() } });
    fresh.state = "closed";
  }
  return { results, proposal: proposalView(fresh, true) };
}
