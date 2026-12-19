import { mkdtemp, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Router, type Request, type RequestHandler } from "express";
import multer from "multer";
import { z } from "zod";
import { type Config, websiteOrigin } from "../env.ts";
import type { createAuth } from "../auth.ts";
import { HttpError, parse } from "../http.ts";
import { ip, limit } from "../rate.ts";
import { audit } from "../store.ts";
import cloudinary, { isCloudinaryConfigured } from "./deps.ts";
import { draftFromLink } from "./draft.ts";
import { engagementReport, likeItem, openItem, shareItem, totalsOf } from "./engagement.ts";
import { openCopyFile } from "./copy.ts";
import { MEDIA_FILE_TYPES, MEDIA_PLATFORMS, MEDIA_SECTIONS, MEDIA_TABS, type IMediaPost, type MediaSection } from "./model.ts";
import {
  addByLink, archiveNow, checkConnections, checkLinkNow, clearLessons, copyFileLink, copyNow, fixMissingPictures, listPosts, markNotDuplicate,
  pictureIdeas, readSettingsView, removePost, saveOrder, saveSettings, startSync, tabsOf, updatePost,
} from "./service.ts";
import { readFeedSettings, readPost, readPublishedPosts } from "./store.ts";
import { sectionOf, clip, type OutletLists } from "./text.ts";

/*
 * Media Feed: the coverage the website's Media & Press page shows.
 *   GET  /media-feed, /media-press/public    website: only what an admin approved, only the fields a card needs
 *   GET  /media-feed/go/:id                  website: "Read / Watch" (counted, then sent to the original or its saved copy)
 *   POST /media-feed/posts/:id/share|like    website: counted per visitor, rate limited
 *   GET  /media-feed/copy/:token             a signed 30-minute link to one file of our saved copy (admin opens it)
 *   /media-feed/admin/...                    Admin → Media Feed: media.* permissions, every change audited
 */

const mb = 1024 * 1024;
const id24 = z.string().regex(/^[a-f\d]{24}$/i, "Invalid id");
const idParam = z.strictObject({ id: id24 });
const text = (max: number) => z.string().trim().max(max);
const link = z.string().trim().max(2000).refine((v) => !v || /^https:\/\//i.test(v), "Use a full https:// link");
const words = (max: number) => z.array(z.string().trim().min(1).max(120)).max(max);
const count = z.coerce.number().int().min(0).max(1_000_000_000).optional();
const statsSchema = z.strictObject({ likes: count, comments: count, shares: count, views: count }).partial();
const format = z.enum(["short", "video", "post", "thread", "article"]);
const date = z.string().max(40).refine((v) => !Number.isNaN(Date.parse(v)), "Pick a valid date");

const updateSchema = z.strictObject({
  status: z.enum(["published", "review", "hidden"]).optional(),
  url: z.string().trim().max(2000).regex(/^https?:\/\//i, "Use a full https:// link").optional(),
  pinned: z.boolean().optional(),
  rank: z.coerce.number().int().min(0).max(9999).optional(),
  featured: z.boolean().optional(),
  section: z.enum([...MEDIA_SECTIONS, ""]).optional(),
  mediaUrl: link.optional(),
  mediaType: z.enum(MEDIA_FILE_TYPES).optional(),
  durationSec: z.coerce.number().int().min(0).max(86_400).optional(),
  kind: z.enum(["social", "news"]).optional(),
  format: format.optional(),
  tab: z.enum([...MEDIA_TABS, ""]).optional(),
  title: text(300).min(3, "Write a title (at least 3 characters)").optional(),
  summary: text(1000).optional(),
  sourceName: text(120).optional(),
  subtitle: text(120).optional(),
  language: text(40).optional(),
  image: link.optional(),
  imageAlt: text(200).optional(),
  publishedAt: date.optional(),
  platform: z.enum(MEDIA_PLATFORMS).optional(),
  author: text(80).optional(),
  stats: statsSchema.optional(),
});

const addSchema = z.strictObject({
  url: z.union([z.literal(""), z.string().trim().url("Paste the full link (https://…)").max(2000).regex(/^https?:\/\//i, "Paste the full link (https://…)")]).optional(),
  kind: z.enum(["social", "news"]).optional(),
  title: text(300).optional(),
  summary: text(1000).optional(),
  sourceName: text(120).optional(),
  author: text(80).optional(),
  platform: z.enum(MEDIA_PLATFORMS).optional(),
  format: format.optional(),
  language: text(40).optional(),
  image: link.optional(),
  imageAlt: text(200).optional(),
  publishedAt: z.string().max(40).refine((v) => !v || !Number.isNaN(Date.parse(v)), "Pick a valid date").optional(),
  stats: statsSchema.optional(),
  status: z.enum(["published", "review"]).optional(),
  allowDuplicate: z.boolean().optional(),
  section: z.enum([...MEDIA_SECTIONS, ""]).optional(),
  mediaUrl: link.optional(),
  mediaType: z.enum(MEDIA_FILE_TYPES).optional(),
  durationSec: z.coerce.number().int().min(0).max(86_400).optional(),
  copies: z.strictObject({ archive: z.boolean().optional(), own: z.boolean().optional() }).optional(),
}).refine((b) => Boolean(b.url) || Boolean(b.image) || Boolean(b.mediaUrl), { message: "Paste a link, or upload a picture, a recording or a video", path: ["url"] });

const draftSchema = z.strictObject({
  url: z.string().trim().url("Paste the full link (https://…)").max(2000).regex(/^https?:\/\//i),
  text: text(5000).optional(),
});

const orderSchema = z.strictObject({
  section: z.enum([...MEDIA_SECTIONS, "featured"]),
  ids: z.array(id24).min(1).max(500),
});

const settingsSchema = z.strictObject({
  enabled: z.boolean().optional(),
  intervalHours: z.coerce.number().int().min(1).max(168).optional(),
  brandTerms: words(40).min(1, "Keep at least one name to look for").optional(),
  otherBrandTerms: words(40).optional(),
  searchQueries: words(6).min(1, "Keep at least one search").optional(),
  blockedTerms: words(100).optional(),
  blockedSources: words(100).optional(),
  youtubeChannels: z.array(z.strictObject({
    name: text(80).min(1, "Channel name is required"),
    channelId: z.string().trim().regex(/^UC[\w-]{22}$/, "A channel id looks like UCxxxxxxxxxxxxxxxxxxxxxx (24 characters)"),
    official: z.boolean().default(true),
    onlyBrandMentions: z.boolean().default(false),
    enabled: z.boolean().default(true),
  })).max(20).optional(),
  sources: z.strictObject({
    youtubeChannels: z.boolean(), youtubeSearch: z.boolean(), googleNews: z.boolean(), bingNews: z.boolean(), instagram: z.boolean(),
    facebook: z.boolean(), reddit: z.boolean(), podcasts: z.boolean(), rss: z.boolean(),
  }).partial().optional(),
  instagramUserId: z.string().trim().regex(/^\d*$/, "The Instagram account id is a number").max(40).optional(),
  facebookPageId: z.string().trim().regex(/^\d*$/, "The Facebook page id is a number").max(40).optional(),
  rssFeeds: z.array(z.string().trim().url("An RSS feed is a full https:// link").max(1000).regex(/^https?:\/\//i)).max(30).optional(),
  tvOutlets: words(200).optional(),
  businessOutlets: words(200).optional(),
  newspaperOutlets: words(200).optional(),
  autoPublishOfficial: z.boolean().optional(),
  autoPublishMentions: z.boolean().optional(),
  maxAgeDays: z.coerce.number().int().min(7).max(3650).optional(),
  ai: z.strictObject({ enabled: z.boolean().optional(), instructions: text(4000).optional() }).optional(),
});

const listQuery = z.strictObject({
  id: z.string().regex(/^[a-f0-9]{24}$/i).optional(),
  status: z.enum(["published", "review", "hidden", ""]).optional(),
  kind: z.enum(["social", "news", ""]).optional(),
  section: z.enum([...MEDIA_SECTIONS, ""]).optional(),
  origin: z.enum(["manual", "auto", ""]).optional(),
  search: z.string().max(200).optional(),
  duplicates: z.literal("1").optional(),
  noPicture: z.literal("1").optional(),
  page: z.coerce.number().int().min(1).max(10_000).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
const empty = z.strictObject({});
const visitorBody = z.object({ v: z.string().max(40).optional(), on: z.boolean().optional(), via: z.string().max(20).optional() }).passthrough();

/* ───────────── what the website gets ───────────── */

const WEBSITE_GROUPS = ["featured", ...MEDIA_SECTIONS] as const;
const FEATURED_COUNT = 4;

const byPosition = (a: IMediaPost, b: IMediaPost) =>
  (a.rank || Infinity) - (b.rank || Infinity) || Number(b.pinned) - Number(a.pinned) || new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime();

/** One card: only what the website shows. Never the AI verdict, reasons, who decided, saved copies or anything internal. */
function card(p: IMediaPost, s: OutletLists) {
  const gone = p.linkStatus === "gone";
  const url = gone ? p.archiveUrl || (p.sourceUrl && /^https?:\/\//.test(p.sourceUrl) ? p.sourceUrl : p.url) : p.url;
  return {
    key: String(p._id),
    id: String(p._id),
    kind: p.kind,
    section: sectionOf(p, s),
    featured: p.featured || undefined,
    platform: p.platform,
    format: p.format,
    tabs: tabsOf(p),
    url,
    videoId: gone ? undefined : p.videoId || undefined,
    archived: gone && p.archiveUrl ? true : undefined,
    title: p.title,
    summary: p.summary ? clip(p.summary, 240) : undefined,
    sourceName: p.sourceName || undefined,
    subtitle: p.subtitle || undefined,
    author: p.author || undefined,
    language: p.language || undefined,
    durationSec: p.durationSec || undefined,
    // only a real recording or video: an article's link is never played as media
    mediaUrl: p.mediaUrl || undefined,
    mediaType: p.mediaUrl ? p.mediaType || "video" : undefined,
    thumbnail: p.image || undefined,
    imageAlt: p.imageAlt || p.title,
    publishedAt: p.publishedAt,
    official: p.official || undefined,
    likes: totalsOf(p).likes || undefined,
  };
}

// The website feed is read on every visit; keep one copy for a short time and let concurrent visits share one read.
const FEED_TTL_MS = 30_000;
let feedCache: { at: number; value: Promise<Awaited<ReturnType<typeof buildWebsiteFeed>>> } | null = null;
export function websiteFeed() {
  if (!feedCache || Date.now() - feedCache.at > FEED_TTL_MS) {
    const value = buildWebsiteFeed();
    feedCache = { at: Date.now(), value };
    value.catch(() => { if (feedCache?.value === value) feedCache = null; });
  }
  return feedCache.value;
}
/** Called after an admin change so the website shows it on the next visit. */
export function forgetWebsiteFeed() { feedCache = null; }

async function buildWebsiteFeed() {
  const [settings, published] = await Promise.all([readFeedSettings(), readPublishedPosts()]);
  const live = published.sort(byPosition);
  const featuredOrder = (p: IMediaPost) => p.featuredRank || Infinity;
  const reports = live.filter((p) => sectionOf(p, settings) !== "social");
  const marked = reports.filter((p) => p.featured).sort((a, b) => featuredOrder(a) - featuredOrder(b));
  // Featured Coverage: the ones an admin marked, else the newest TV / news reports; a featured card is not repeated below
  const featured = (marked.length ? marked : reports.filter((p) => ["tv", "digital", "newspaper", "business"].includes(sectionOf(p, settings)))).slice(0, FEATURED_COUNT);
  const featuredIds = new Set(featured.map((p) => String(p._id)));
  const groups = Object.fromEntries(WEBSITE_GROUPS.map((key) => [key, [] as ReturnType<typeof card>[]])) as Record<(typeof WEBSITE_GROUPS)[number], ReturnType<typeof card>[]>;
  groups.featured = featured.map((p) => card(p, settings));
  for (const p of live) {
    if (featuredIds.has(String(p._id))) continue;
    const section = sectionOf(p, settings) as MediaSection;
    if (groups[section].length < 60) groups[section].push(card(p, settings));
  }
  return groups;
}

/* ───────────── uploads (Admin → Media Feed: a picture, a recording or a video) ───────────── */

type Upload = { kind: "image" | "audio" | "video"; max: number };
function sniff(head: Buffer): Upload | null {
  const ascii = (from: number, to: number) => head.toString("ascii", from, to);
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return { kind: "image", max: 10 * mb };
  if (head.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return { kind: "image", max: 10 * mb };
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return { kind: "image", max: 10 * mb };
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WAVE") return { kind: "audio", max: 100 * mb };
  if (ascii(0, 3) === "ID3" || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0)) return { kind: "audio", max: 100 * mb };
  if (ascii(0, 4) === "OggS") return { kind: "audio", max: 100 * mb };
  if (ascii(4, 8) === "ftyp") return { kind: /^M4A|^M4B/.test(ascii(8, 12)) ? "audio" : "video", max: 100 * mb };
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return { kind: "video", max: 100 * mb };
  return null;
}

function uploadToCloudinary(filePath: string, kind: Upload["kind"]): Promise<{ secure_url: string; public_id: string }> {
  return cloudinary.uploader.upload(
    filePath,
    { folder: "ngt/media-feed", resource_type: kind === "image" ? "image" : "video", overwrite: false, timeout: 120_000,
      ...(kind === "image" ? { transformation: [{ width: 1920, height: 1920, crop: "limit" }] } : {}) },
  );
}

async function readHead(filePath: string): Promise<Buffer> {
  const handle = await open(filePath, "r");
  try {
    const head = Buffer.alloc(16);
    const { bytesRead } = await handle.read(head, 0, head.length, 0);
    return head.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

/* ───────────── router ───────────── */

const mediaUpload: import("express").RequestHandler = async (req, res, next) => {
  const directory = await mkdtemp(join(tmpdir(), "ngt-media-"));
  res.locals.mediaUploadDir = directory;
  multer({ storage: multer.diskStorage({ destination: directory }), limits: { files: 1, fileSize: 100 * mb, fields: 2, parts: 3 } }).single("file")(req, res, async (error: unknown) => {
    if (error) {
      await rm(directory, { recursive: true, force: true }).catch(() => {});
      return next(new HttpError(error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE" ? 413 : 400, "Upload a picture (up to 10 MB), a recording or a video (up to 100 MB)."));
    }
    next();
  });
};

function storeUpload(audioOnly: boolean): import("express").RequestHandler {
  return async (req, res) => {
    const directory = typeof res.locals.mediaUploadDir === "string" ? res.locals.mediaUploadDir : "";
    try {
      const file = req.file;
      if (!file?.path) throw new HttpError(400, "Choose a file to upload.");
      const type = sniff(await readHead(file.path));
      if (audioOnly && type?.kind !== "audio") throw new HttpError(400, "Choose an MP3, M4A, WAV or OGG recording.");
      if (!type) throw new HttpError(400, "Use a JPEG, PNG or WebP picture, an MP3 / M4A / WAV / OGG recording, or an MP4 / WebM / MOV video.");
      if (file.size > type.max) throw new HttpError(413, type.kind === "image" ? "A picture can be at most 10 MB." : "A recording or video can be at most 100 MB.");
      if (!isCloudinaryConfigured()) throw new HttpError(503, "File storage (Cloudinary) is not set up on the server.");
      const stored = await uploadToCloudinary(file.path, type.kind).catch(() => { throw new HttpError(502, "The file could not be stored. Try again."); });
      await audit(req, "MEDIA_FILE_UPLOADED", "media_file", stored.public_id, undefined, { kind: type.kind, bytes: file.size });
      res.status(201).json({ url: stored.secure_url, publicId: stored.public_id, kind: type.kind });
    } finally {
      if (directory) await rm(directory, { recursive: true, force: true }).catch(() => {});
    }
  };
}

const storeMediaUpload = storeUpload(false);
const storeSiteMusicUpload = storeUpload(true);

export function createMedia(config: Config, auth: ReturnType<typeof createAuth>) {
  const router = Router();
  // any admin change (approve, edit, hide, order, settings, sync) shows on the website at the next visit
  router.use("/media-feed/admin", (req, res, next) => {
    if (req.method !== "GET") res.on("finish", () => { if (res.statusCode < 400) forgetWebsiteFeed(); });
    next();
  });
  const read = auth.requirePermission("media.read");
  const create = auth.requirePermission("media.create");
  const update = auth.requirePermission("media.update");
  const archive = auth.requirePermission("media.archive");
  // saving the feed's settings and starting a sync change what the website shows: a fresh authenticator code
  const manage = auth.requirePermission("media.manage", true);
  const actorName = (req: Request) => {
    const actor = req.res?.locals.actor as { first_name?: string; last_name?: string } | undefined;
    return [actor?.first_name, actor?.last_name].filter(Boolean).join(" ") || "Admin";
  };
  // links to our saved copies are opened from the admin, which reaches this API on its own origin (/api/v1)
  const apiBase = "/api/v1/media-feed";
  const publicLimit: RequestHandler = async (req, _res, next) => {
    await limit(req, "media-public", ip(req), 120, 60_000);
    next();
  };

  /* website */
  const feed: RequestHandler = async (req, res) => {
    parse(z.strictObject({ section: z.string().max(40).optional(), t: z.string().max(16).optional() }), req.query);
    res.set("Cache-Control", "public, max-age=60, stale-while-revalidate=300").json({ success: true, data: await websiteFeed() });
  };
  router.get("/media-feed", publicLimit, feed);
  router.get("/media-press/public", publicLimit, feed);

  const visitorOf = (req: Request) => {
    const body = parse(visitorBody, req.body ?? {});
    return `${ip(req)}|${String(req.get("user-agent") || "").slice(0, 120)}|${body.v ?? ""}`;
  };
  router.get("/media-feed/go/:id", publicLimit, async (req, res) => {
    parse(empty, req.query);
    const { id } = parse(idParam, req.params);
    const to = await openItem(id, visitorOf(req), apiBase).catch(() => null);
    res.set({ "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer" });
    res.redirect(302, to && /^https?:\/\//i.test(to) ? to : websiteOrigin(config) + "/media-press");
  });
  router.post("/media-feed/posts/:id/like", publicLimit, async (req, res) => {
    const { id } = parse(idParam, req.params);
    await limit(req, "media-like", ip(req), 30, 60_000);
    const on = parse(visitorBody, req.body ?? {}).on !== false;
    const out = await likeItem(id, visitorOf(req), on);
    if (!out) throw new HttpError(404, "This item is not on the website.");
    res.json({ success: true, data: out });
  });
  router.post("/media-feed/posts/:id/share", publicLimit, async (req, res) => {
    const { id } = parse(idParam, req.params);
    await limit(req, "media-share", ip(req), 30, 60_000);
    const via = String(parse(visitorBody, req.body ?? {}).via ?? "other");
    if (!(await shareItem(id, visitorOf(req), via))) throw new HttpError(404, "This item is not on the website.");
    res.json({ success: true });
  });

  // a saved copy's file: no login (a browser tab opens it), the signed 30-minute link is the key; nothing in it can run
  router.get("/media-feed/copy/:token", publicLimit, async (req, res) => {
    const token = z.string().max(2000).regex(/^[\w-]+\.[\w-]+$/).safeParse(req.params.token);
    const found = token.success ? await openCopyFile(token.data).catch(() => null) : null;
    if (!found) {
      res.status(404).type("text/plain").send("This link has ended (links last 30 minutes). Open the file again from the admin.");
      return;
    }
    res.set({
      "Content-Type": found.file.contentType,
      "Content-Disposition": `inline; filename="${found.name}"`,
      "Content-Security-Policy": "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex, nofollow",
    });
    res.send(found.data);
  });

  /* admin: items */
  router.get("/media-feed/admin/posts", ...read, async (req, res) => {
    const q = parse(listQuery, req.query);
    res.json(await listPosts({ ...q, duplicates: q.duplicates === "1", noPicture: q.noPicture === "1" }));
  });
  router.post("/media-feed/admin/posts", ...create, async (req, res) => {
    parse(empty, req.query);
    const body = parse(addSchema, req.body);
    const result = await addByLink(body, actorName(req));
    if (result.post) await audit(req, result.existed ? "MEDIA_POST_REPUBLISHED" : "MEDIA_POST_ADDED", "media_post", String(result.post._id), undefined, { title: result.post.title, url: result.post.url, status: result.post.status });
    res.status(result.existed ? 200 : 201).json(result.post);
  });
  router.post("/media-feed/admin/draft", ...create, async (req, res) => {
    parse(empty, req.query);
    await limit(req, "media-draft", ip(req), 30, 60 * 60_000);
    res.json(await draftFromLink(parse(draftSchema, req.body), await readFeedSettings()));
  });
  router.post("/media-feed/admin/upload", ...create, mediaUpload, storeMediaUpload);
  router.post("/site-pages/siteLayout/music/upload",
    ...auth.requirePermission("settings.update"), mediaUpload, storeSiteMusicUpload);
  router.patch("/media-feed/admin/posts/:id", ...update, async (req, res) => {
    parse(empty, req.query);
    const { id } = parse(idParam, req.params);
    const body = parse(updateSchema, req.body);
    const before = await readPost(id);
    const after = await updatePost(id, body, actorName(req));
    await audit(req, "MEDIA_POST_UPDATED", "media_post", id, before && pick(before, Object.keys(body)), after && pick(after, Object.keys(body)));
    res.json(after);
  });
  router.post("/media-feed/admin/posts/:id/not-duplicate", ...update, async (req, res) => {
    const { id } = parse(idParam, req.params);
    const { of } = parse(z.strictObject({ of: id24 }), req.body);
    const result = await markNotDuplicate(id, of);
    await audit(req, "MEDIA_POST_NOT_DUPLICATE", "media_post", id, undefined, { of });
    res.json(result);
  });
  router.post("/media-feed/admin/posts/:id/archive", ...update, async (req, res) => {
    const { id } = parse(idParam, req.params);
    res.json(await archiveNow(id));
  });
  router.post("/media-feed/admin/posts/:id/check-link", ...update, async (req, res) => {
    const { id } = parse(idParam, req.params);
    res.json(await checkLinkNow(id));
  });
  router.post("/media-feed/admin/posts/:id/copy", ...update, async (req, res) => {
    const { id } = parse(idParam, req.params);
    res.json(await copyNow(id));
  });
  router.get("/media-feed/admin/posts/:id/copy/:part/link", ...read, async (req, res) => {
    const { id, part } = parse(z.strictObject({ id: id24, part: z.enum(["reader", "text", "html", "screenshot", "pdf"]) }), req.params);
    const { which } = parse(z.strictObject({ which: z.coerce.number().int().min(0).max(5).optional() }), req.query);
    res.json(await copyFileLink(id, part, which ?? 0, apiBase));
  });
  router.post("/media-feed/admin/fix-pictures", ...update, async (req, res) => {
    const { skip } = parse(z.strictObject({ skip: z.array(z.string().trim().max(40)).max(2000).optional() }), req.body ?? {});
    res.json(await fixMissingPictures(skip ?? []));
  });
  router.put("/media-feed/admin/order", ...update, async (req, res) => {
    const body = parse(orderSchema, req.body);
    const result = await saveOrder(body.section, body.ids);
    await audit(req, "MEDIA_ORDER_SAVED", "media_section", body.section, undefined, { ids: body.ids });
    res.json(result);
  });
  router.delete("/media-feed/admin/posts/:id", ...archive, async (req, res) => {
    const { id } = parse(idParam, req.params);
    const before = await readPost(id);
    const result = await removePost(id, req.res?.locals.actor?._id);
    await audit(req, "MEDIA_POST_REMOVED", "media_post", id, before && { title: before.title, url: before.url, status: before.status }, { deleted: true });
    res.json(result);
  });

  /* admin: clicks and likes, picture ideas, connections */
  router.get("/media-feed/admin/engagement", ...read, async (req, res) => {
    const { days } = parse(z.strictObject({ days: z.coerce.number().int().min(1).max(365).optional() }), req.query);
    res.json(await engagementReport(days ?? 30));
  });
  router.get("/media-feed/admin/pexels", ...read, async (req, res) => {
    const q = parse(z.strictObject({ q: z.string().max(200).optional(), page: z.coerce.number().int().min(1).max(20).optional() }), req.query);
    res.json(await pictureIdeas(q.q ?? "", q.page ?? 1));
  });
  router.get("/media-feed/admin/connections", ...read, async (req, res) => {
    parse(empty, req.query);
    res.json(await checkConnections());
  });

  /* admin: settings and sync */
  router.get("/media-feed/admin/settings", ...read, async (req, res) => {
    parse(empty, req.query);
    res.json(await readSettingsView());
  });
  router.put("/media-feed/admin/settings", ...manage, async (req, res) => {
    parse(empty, req.query);
    const body = parse(settingsSchema, req.body);
    const before = await readFeedSettings();
    const after = await saveSettings(body, actorName(req));
    await audit(req, "MEDIA_SETTINGS_UPDATED", "media_settings", "feed", pick(before, Object.keys(body)), pick(after, Object.keys(body)));
    res.json(after);
  });
  router.delete("/media-feed/admin/settings/lessons", ...manage, async (req, res) => {
    const result = await clearLessons();
    await audit(req, "MEDIA_AI_LESSONS_CLEARED", "media_settings", "feed");
    res.json(result);
  });
  router.post("/media-feed/admin/sync", ...update, async (req, res) => {
    await limit(req, "media-sync", ip(req), 6, 60 * 60_000);
    const result = await startSync();
    await audit(req, "MEDIA_SYNC_STARTED", "media_settings", "feed");
    res.status(202).json(result);
  });

  return { router };
}

function pick(source: object, keys: string[]) {
  const record = source as Record<string, unknown>;
  return Object.fromEntries(keys.filter((key) => key in record).map((key) => [key, record[key]]));
}
