import { getSiteOrigin } from "./audit/seoSite.ts";
// Collections of the SEO audit tools (shapes ported from the Moksha Sewa backend models).
import type { ObjectId } from "mongodb";
import { database } from "../store.ts";
import type { CrawlResult } from "./audit/crawler.service.ts";
import type { GscResult } from "./audit/gsc.service.ts";
import type { LinkStatusList } from "./audit/linkCheck.service.ts";
import type { SemrushIssue, SemrushPage } from "./audit/semrushCsv.service.ts";
import type { TaskState } from "./audit/semrushCompare.service.ts";
import type { SiteChecks } from "./audit/siteChecks.service.ts";
import type { LlmPlatformResult, PageSpeedSnapshot, SeoCheckupReportData } from "./audit/types.ts";

export interface AuditSnapshotDoc {
  _id: ObjectId;
  origin: string;
  reportRoute: string;
  report: SeoCheckupReportData;
  crawls: CrawlResult[];
  siteChecks: SiteChecks | null;
  linkChecks: LinkStatusList | null;
  gsc: GscResult | null;
  llm: LlmPlatformResult[];
  pageSpeed: PageSpeedSnapshot | null;
  pageSpeedDesktop: PageSpeedSnapshot | null;
  durationMs: number;
  trigger: "manual" | "schedule" | "queue";
  createdBy: string | null;
  createdAt: Date;
  /** Older snapshots are archived (crawl data dropped to keep the collection small), never deleted */
  deletedAt: Date | null;
}

export type FixValue = string | null | Record<string, unknown>;

export interface FixLogDoc {
  _id: ObjectId;
  pageUrl: string;
  route: string;
  issueType: string;
  previousValue: FixValue;
  newValue: FixValue;
  /** "AI Auto-Pilot" or the staff member's display name */
  fixedBy: string;
  fixedById: ObjectId | null;
  status: "applied" | "failed" | "reverted";
  snapshot?: { before: Record<string, unknown>; after: Record<string, unknown> };
  errorReason?: string;
  reverted: boolean;
  revertedAt?: Date;
  revertedBy?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface RedirectDoc {
  _id: ObjectId;
  fromUrl: string;
  toUrl: string;
  statusCode: 301 | 302 | 307 | 308;
  isActive: boolean;
  hits: number;
  lastUsedAt?: Date;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export interface NotFoundDoc {
  _id: ObjectId;
  path: string;
  hits: number;
  referrers: Array<{ referrer: string; count: number; lastSeenAt: Date }>;
  firstSeenAt: Date;
  lastSeenAt: Date;
  redirectId?: ObjectId;
  resolvedTo?: string;
  resolvedBy?: string;
  status: "open" | "redirected" | "ignored";
}

export interface InternalLinkDoc {
  _id: ObjectId;
  fromPath: string;
  toPath: string;
  anchorText: string;
  anchorPlaced: boolean;
  anchorContext: string;
  similarity: number;
  sharedTerms: string[];
  fromTitle: string;
  toTitle: string;
  fromExcerpt: string;
  toExcerpt: string;
  contextSnippets: Array<{ term: string; fromSentence: string; toSentence: string }>;
  status: "suggested" | "applied" | "dismissed";
  appliedBy?: string;
  appliedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface OutreachDraftDoc {
  _id: ObjectId;
  mentionUrl: string;
  mentionTitle: string;
  mentionSnippet: string;
  subject: string;
  body: string;
  provider: string;
  status: "draft" | "pushing" | "pushed" | "failed";
  pushedAt?: Date;
  error?: string;
  createdBy?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface AiImageCheckDoc {
  _id: ObjectId;
  key: string;
  src: string;
  bytes: number;
  contentType: string;
  metadataSignals: string[];
  provenAi: boolean;
  visionVersion: number;
  visionLikelihood: number | null;
  visionKind: string | null;
  visionReasons: string[];
  visionModel: string | null;
  visionError: string | null;
  checkedAt: Date;
}

export interface KeywordAnalysisDoc {
  _id: ObjectId;
  url: string;
  contentHash: string;
  version: number;
  primaryRecommendation: string | null;
  lsiKeywords: string[];
  variations: Array<{ keyword: string; searchVolume: number; difficulty: number; cpc: number; intent: string; competition: string }>;
  model: string | null;
  analysedAt: Date;
}

export type ProposalItemStatus = "pending" | "applying" | "applied" | "rejected" | "stale" | "failed";
export interface AutoPilotItemDoc {
  _id: ObjectId;
  route: string;
  type: string;
  before: unknown;
  after: unknown;
  status: ProposalItemStatus;
  note?: string;
  decidedAt?: Date;
  decidedBy?: string;
}
export interface AutoPilotProposalDoc {
  _id: ObjectId;
  source: string;
  state: "open" | "closed" | "superseded";
  items: AutoPilotItemDoc[];
  pagesChecked: number;
  notProposed: Array<{ route: string; reason: string }>;
  createdAt: Date;
  updatedAt: Date;
}

export interface SeoSettingsDoc {
  _id: "audit";
  frequency: "daily" | "weekly" | "every_x_days" | "once" | "on_demand";
  intervalDays: number;
  autoPilotEnabled: boolean;
  webhookUrl: string;
  lastRunAt?: Date | null;
  nextRunAt?: Date | null;
  /** The process that is running the schedule's audit (a lease, so a stopped process does not block it forever) */
  leaseUntil?: Date | null;
  updatedAt: Date;
  updatedBy?: string;
}

export interface AuditJobDoc {
  _id: string;
  kind: "audit" | "autofix_all" | "generate_all" | "location_texts" | "location_pages";
  state: "waiting" | "active" | "completed" | "failed";
  progress: number;
  step: string | null;
  result?: unknown;
  error?: string | null;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
  /** The lease: a job whose lease expired is treated as failed (the process stopped) */
  leaseUntil: Date;
}

export interface TaskStateDoc {
  /** The site audit check id, as text */
  _id: string;
  status: "open" | "in_progress" | "done";
  note: string | null;
  updatedAt: Date;
  updatedBy?: string;
}

/** A backlink staff record by hand or by CSV import (shape the admin's backlink manager reads) */
export interface BacklinkDoc {
  _id: ObjectId;
  sourceUrl: string;
  targetUrl: string;
  anchorText: string;
  type: "dofollow" | "nofollow";
  daScore: number;
  status: "active" | "lost" | "broken";
  notes: string;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
  deletedBy?: ObjectId | null;
}

/** Sitewide SEO settings set in Advanced SEO: tracking IDs, the Search Console verification token and social links */
export interface SiteSeoSettingsDoc {
  _id: "site";
  ga4MeasurementId: string;
  gtmContainerId: string;
  googleSearchConsoleVerification: string;
  socialLinks: { facebook: string; instagram: string; twitter: string; youtube: string; linkedin: string };
  /** AI bots kept out by robots.txt and the staff's own llms.txt ("" = written from the pages); see aiSearch.ts */
  aiSearch?: { blockedBots: string[]; llmsTxt: string; revision: number; updatedAt: Date; updatedBy: string };
  updatedAt: Date;
  updatedBy: string | null;
}

/** Alt text saved from the admin for one image (keyed by its src); the website applies it to that image */
export interface ImageAltDoc {
  _id: string;
  alt: string;
  route: string;
  updatedAt: Date;
  updatedBy: string;
}

/** An uploaded Semrush Site Audit export; older imports are archived (deletedAt), never deleted */
export interface SemrushImportDoc {
  _id: ObjectId;
  issuesFileName: string | null;
  pagesFileName: string | null;
  issues: SemrushIssue[];
  pages: SemrushPage[] | null;
  taskStates: Record<string, TaskState>;
  uploadedBy: string | null;
  createdAt: Date;
  deletedAt: Date | null;
}

export interface SeoAlertDoc {
  _id: ObjectId;
  type: string;
  severity: "critical" | "warning" | "notice";
  title: string;
  message: string;
  acknowledgedAt: Date | null;
  acknowledgedBy?: string;
  createdAt: Date;
}

const db = () => database();
export const auditSnapshots = () => db().collection<AuditSnapshotDoc>("ngt_seo_audit_snapshots");
export const fixLogs = () => db().collection<FixLogDoc>("ngt_seo_fix_logs");
export const seoRedirects = () => db().collection<RedirectDoc>("ngt_seo_redirects");
export const notFoundHits = () => db().collection<NotFoundDoc>("ngt_seo_not_found");
export const internalLinks = () => db().collection<InternalLinkDoc>("ngt_seo_internal_links");
export const outreachDrafts = () => db().collection<OutreachDraftDoc>("ngt_seo_outreach_drafts");
export const aiImageChecks = () => db().collection<AiImageCheckDoc>("ngt_seo_ai_image_checks");
export const keywordAnalyses = () => db().collection<KeywordAnalysisDoc>("ngt_seo_keyword_analyses");
export const autoPilotProposals = () => db().collection<AutoPilotProposalDoc>("ngt_seo_autopilot");
export const seoSettings = () => db().collection<SeoSettingsDoc>("ngt_seo_settings");
export const auditJobs = () => db().collection<AuditJobDoc>("ngt_seo_jobs");
export const taskStates = () => db().collection<TaskStateDoc>("ngt_seo_task_states");
export const backlinks = () => db().collection<BacklinkDoc>("ngt_seo_backlinks");
export const imageAlts = () => db().collection<ImageAltDoc>("ngt_seo_image_alts");
export const semrushImports = () => db().collection<SemrushImportDoc>("ngt_seo_semrush_imports");
export const seoAlerts = () => db().collection<SeoAlertDoc>("ngt_seo_alerts");
export const siteSeoSettings = () => db().collection<SiteSeoSettingsDoc>("ngt_seo_site_settings");

export const liveSnapshot = { deletedAt: null, get origin() { return getSiteOrigin(); } };

export async function latestSnapshot(): Promise<AuditSnapshotDoc | null> {
  return auditSnapshots().findOne(liveSnapshot, { sort: { createdAt: -1 } });
}

export async function seoIndexes() {
  await Promise.all([
    auditSnapshots().createIndex({ deletedAt: 1, createdAt: -1 }),
    auditSnapshots().createIndex({ "report.route": 1, createdAt: -1 }),
    fixLogs().createIndex({ createdAt: -1 }),
    fixLogs().createIndex({ route: 1, issueType: 1, createdAt: -1 }),
    seoRedirects().createIndex({ fromUrl: 1 }, { unique: true }),
    notFoundHits().createIndex({ path: 1 }, { unique: true }),
    notFoundHits().createIndex({ status: 1, lastSeenAt: -1 }),
    internalLinks().createIndex({ fromPath: 1, toPath: 1 }, { unique: true }),
    internalLinks().createIndex({ status: 1, similarity: -1 }),
    outreachDrafts().createIndex({ mentionUrl: 1 }, { unique: true }),
    imageAlts().createIndex({ route: 1 }),
    aiImageChecks().createIndex({ key: 1 }, { unique: true }),
    keywordAnalyses().createIndex({ url: 1, contentHash: 1, version: 1 }, { unique: true }),
    autoPilotProposals().createIndex({ state: 1, createdAt: -1 }),
    auditJobs().createIndex({ state: 1, updatedAt: -1 }),
    backlinks().createIndex({ deletedAt: 1, createdAt: -1 }),
    backlinks().createIndex({ deletedAt: 1, sourceUrl: 1, targetUrl: 1 }),
    seoAlerts().createIndex({ acknowledgedAt: 1, createdAt: -1 }),
    semrushImports().createIndex({ deletedAt: 1, createdAt: -1 }),
  ]);
}
