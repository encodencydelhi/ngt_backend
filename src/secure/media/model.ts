import type { ObjectId } from "mongodb";

// Media Feed: the shapes kept in ngt_media_posts / ngt_media_settings (ported from the Moksha Sewa backend).
export const MEDIA_KINDS = ["social", "news"] as const;
export const MEDIA_PLATFORMS = ["youtube", "instagram", "facebook", "x", "linkedin", "reddit", "podcast", "news", "web"] as const;
export const MEDIA_FORMATS = ["short", "video", "post", "thread", "article"] as const;
export const MEDIA_STATUSES = ["published", "review", "hidden"] as const;
/** The website's filter tabs. Worked out from platform / format / official unless an admin picked one. */
export const MEDIA_TABS = ["short", "youtube", "x", "linkedin", "community", "official"] as const;
export const MEDIA_SECTIONS = ["social", "tv", "digital", "newspaper", "business", "radio", "podcast"] as const;

export type MediaKind = (typeof MEDIA_KINDS)[number];
export type MediaSection = (typeof MEDIA_SECTIONS)[number];
export type MediaPlatform = (typeof MEDIA_PLATFORMS)[number];
export type MediaFormat = (typeof MEDIA_FORMATS)[number];
export type MediaStatus = (typeof MEDIA_STATUSES)[number];
export type MediaTab = (typeof MEDIA_TABS)[number];

/** Fields an admin can change; once changed, a later sync never writes over them */
export const MEDIA_EDITABLE = [
  "title", "summary", "sourceName", "subtitle", "language", "image", "imageAlt", "publishedAt", "tab", "format", "kind",
  "platform", "author", "stats", "section", "mediaUrl", "mediaType", "durationSec",
] as const;

/** An uploaded recording or video that plays on the website itself (a radio or TV clip, a podcast episode) */
export const MEDIA_FILE_TYPES = ["audio", "video"] as const;
export type MediaFileType = (typeof MEDIA_FILE_TYPES)[number];

/** Likes, comments, shares / reposts and views, as the admin wrote them (a snapshot: the website says so) */
export interface MediaStats {
  likes?: number;
  comments?: number;
  shares?: number;
  views?: number;
}

export interface IMediaPost {
  _id: ObjectId;
  kind: MediaKind;
  platform: MediaPlatform;
  format: MediaFormat;
  /** platform + id ("youtube:ZW-VtYZWeBs") or "url:<normalised link>": one item per story */
  key: string;
  url: string;
  videoId?: string;
  title: string;
  rawTitle?: string;
  summary?: string;
  sourceName?: string;
  sourceUrl?: string;
  subtitle?: string;
  /** the account that posted it ("@hvgoenka", "u/mokshasewa") */
  author?: string;
  stats?: MediaStats;
  language?: string;
  durationSec?: number;
  /** an uploaded recording or video (Admin → Media Feed): it plays on the website */
  mediaUrl?: string;
  mediaType?: MediaFileType;
  image?: string;
  imageAlt?: string;
  originalImage?: string;
  publishedAt: Date;
  official: boolean;
  tab?: MediaTab | "";
  /** the admin's choice of Media page section ("" = worked out by itself) */
  section?: MediaSection | "";
  /** shown in /media's "Featured Coverage" */
  featured?: boolean;
  status: MediaStatus;
  reason?: string;
  origin: "auto" | "manual";
  foundBy?: string;
  brandMatches: string[];
  aiVerdict?: { relevant: boolean; tone: "positive" | "neutral" | "negative"; note?: string; at: Date };
  pinned: boolean;
  /** the admin's position in its section (1 = first on the website); none: after the positioned ones, newest first */
  rank?: number;
  /** its place in /media → Featured Coverage (1 = the big card), set with Arrange order → Featured */
  featuredRank?: number;
  /** the page's copy on the Wayback Machine (web.archive.org): the website opens it when the original is gone */
  archiveUrl?: string;
  archivedAt?: Date;
  archiveTriedAt?: Date;
  archiveError?: string;
  /** the daily link check: ok, gone (twice in a row) or unknown (a page that needs a login, a site that did not answer) */
  linkStatus?: "ok" | "gone" | "unknown";
  linkCheckedAt?: Date;
  linkFails?: number;
  linkGoneAt?: Date;
  /** an admin put it back on the website after its link was found gone: the check no longer moves it */
  linkKept?: boolean;
  /** items an admin said are NOT the same story as this one (Media Feed → duplicates) */
  notDuplicateOf?: string[];
  ownCopy?: MediaOwnCopy;
  engagement?: MediaEngagement;
  /** earlier copies ("Save again", or the link was changed): newest first, the last 5 */
  previousCopies?: MediaOwnCopy[];
  copyTriedAt?: Date;
  copyError?: string;
  edited: string[];
  decidedBy?: string;
  decidedAt?: Date;
  lastSeenAt: Date;
  createdAt: Date;
  updatedAt: Date;
  /** removed by an admin: kept, never shown (nothing is ever hard-deleted) */
  deletedAt?: Date | null;
  deletedBy?: ObjectId | null;
}

export interface MediaEngagement {
  clicks?: number;
  likes?: number;
  shares?: number;
  via?: Record<string, number>;
  days?: Record<string, { c?: number; l?: number; s?: number }>;
}


export interface MediaChannel {
  name: string;
  channelId: string;
  /** our own channel: its videos show as "Official" */
  official: boolean;
  /** only videos that name Namo Gange Trust (a partner channel that posts other things too) */
  onlyBrandMentions: boolean;
  enabled: boolean;
}

export interface MediaSourceRun {
  key: string;
  ok: boolean;
  found: number;
  added: number;
  error?: string;
  skipped?: string;
}

/** One file of our copy: in Cloudinary (private, "authenticated") or, without Cloudinary, on this server outside public/ */
export interface MediaCopyFile {
  store: "cloudinary" | "local";
  /** Cloudinary public id, or the path under storage/media-copies */
  id: string;
  resourceType?: "image" | "raw";
  format?: string;
  contentType: string;
  bytes: number;
}

export const MEDIA_COPY_PARTS = ["reader", "text", "html", "screenshot", "pdf"] as const;
export type MediaCopyPart = (typeof MEDIA_COPY_PARTS)[number];

export interface MediaOwnCopy {
  savedAt: Date;
  /** the page that was saved */
  sourceUrl: string;
  title?: string;
  byline?: string;
  publishedAt?: Date;
  siteName?: string;
  words: number;
  images: number;
  files: Partial<Record<MediaCopyPart, MediaCopyFile>>;
  missing: string[];
}

export interface MediaSyncRun {
  startedAt: Date;
  finishedAt?: Date;
  trigger: "schedule" | "admin" | "startup";
  ok: boolean;
  added: number;
  updated: number;
  published: number;
  review: number;
  sources: MediaSourceRun[];
  /** the link round: links checked, found gone, sent to review; archive copies made */
  links?: { checked: number; gone: number; movedToReview: number; archived: number; copied?: number };
  error?: string;
}

export interface MediaAiLesson {
  title: string;
  sourceName?: string;
  decision: "show" | "hide";
  at: Date;
}

/** Admin → Media Feed → Settings. Keys and tokens stay in the server's .env: only ids and choices live here. */
export interface IMediaFeedSettings {
  enabled: boolean;
  intervalHours: number;
  brandTerms: string[];
  /** the sister brand's names: an item naming only them is skipped, one naming both of us is a collab */
  otherBrandTerms?: string[];
  searchQueries: string[];
  blockedTerms: string[];
  blockedSources: string[];
  youtubeChannels: MediaChannel[];
  sources: {
    youtubeChannels: boolean;
    youtubeSearch: boolean;
    googleNews: boolean;
    bingNews: boolean;
    instagram: boolean;
    facebook: boolean;
    reddit: boolean;
    podcasts?: boolean;
    rss?: boolean;
  };
  instagramUserId?: string;
  facebookPageId?: string;
  /** RSS / Atom links the admin adds (Google Alerts, a paper's section, a podcast's feed) */
  rssFeeds?: string[];
  /** outlet names that put an item in a Media page section: a news channel's YouTube video → TV & Video */
  tvOutlets?: string[];
  /** a report by one of them → Business Media (checked before newspapers) */
  businessOutlets?: string[];
  /** a report by one of them → Newspapers; any other news report → Digital News */
  newspaperOutlets?: string[];
  /** off by default: nothing goes on the website until an admin approves it */
  autoPublishOfficial: boolean;
  autoPublishMentions: boolean;
  maxAgeDays: number;
  ai: {
    enabled: boolean;
    instructions: string;
    version: number;
    history: { instructions: string; version: number; savedAt: Date; savedBy?: string }[];
    lessons: MediaAiLesson[];
  };
  lastRun?: MediaSyncRun;
  runs: MediaSyncRun[];
  /** a sync is running until then (one at a time, across server instances) */
  runningUntil?: Date | null;
  /** the server process holding it ("host:pid") */
  runningBy?: string;
  /** auto-found items an admin deleted (their key, "news:<title fingerprint>" for news): a sync never adds them again */
  deletedKeys?: string[];
  updatedBy?: string;
  updatedAt?: Date;
}


