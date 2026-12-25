import { MEDIA_EDITABLE, MEDIA_SECTIONS, MEDIA_COPY_PARTS, type MediaCopyPart, type IMediaFeedSettings, type IMediaPost, type MediaFormat, type MediaKind, type MediaFileType, type MediaPlatform, type MediaSection } from "./model.ts";
import { findDuplicates } from "./duplicates.ts";
import { ApiError } from "./deps.ts";
import { runtimeEnv } from "../runtimeSettings.ts";
import { assertPublicHttpUrl } from "./ssrf.ts";
import { articleMeta, oEmbed, storeImage, youtubeDetails, youtubeThumbnail } from "./enrich.ts";
import { pullPost, pushPosts, readFeedSettings, readPost, readPosts, setFeedSettings, setPost, syncRunning } from "./store.ts";
import type { ObjectId } from "mongodb";
import { database } from "../store.ts";
import { metaAccounts, metaPostForLink, redditLogin } from "./sources.ts";
import { draftFromLink } from "./draft.ts";
import { totalsOf } from "./engagement.ts";
import { runMediaSync } from "./sync.ts";
import {
  DEFAULT_AI_INSTRUCTIONS, DEFAULT_BUSINESS_OUTLETS, DEFAULT_NEWSPAPER_OUTLETS, DEFAULT_TV_OUTLETS, OWN_X_HANDLES, brandMatches, cleanTitle, clip, titleFingerprint,
  guessLanguage, sectionOf, urlKey, youTubeId, type OutletLists,
} from "./text.ts";
import { archivePost, archiveSoon, checkPostLink, hasOutsideLink, LINK_GONE_REASON } from "./links.ts";
import { copyLinkToken, copyPost, copySoon } from "./copy.ts";

/** The order on the website and in Admin: the admin's positions (1, 2, 3…) first, then pinned, then newest */
const byPosition = (a: Pick<IMediaPost, "rank" | "pinned" | "publishedAt">, b: Pick<IMediaPost, "rank" | "pinned" | "publishedAt">) =>
  (a.rank || Infinity) - (b.rank || Infinity) ||
  Number(b.pinned) - Number(a.pinned) ||
  new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime();

/** The website's filter tabs an item belongs to (an admin's choice wins) */
export function tabsOf(p: Pick<IMediaPost, "tab" | "format" | "platform" | "official">): string[] {
  const tabs = new Set<string>();
  if (p.tab) tabs.add(p.tab);
  else {
    if (p.format === "short") tabs.add("short");
    if (p.platform === "youtube" && p.format !== "short") tabs.add("youtube");
    if (p.platform === "x") tabs.add("x");
    if (p.platform === "linkedin") tabs.add("linkedin");
    if (p.platform === "reddit" || p.platform === "web" || p.format === "thread") tabs.add("community");
  }
  if (p.official) tabs.add("official");
  return [...tabs];
}

/** Gone (the daily check): the website opens the archive copy, else the outlet's home page; a removed video no longer plays */
const linkOf = (p: IMediaPost) => {
  if (p.linkStatus !== "gone") return { url: p.url, videoId: p.videoId || undefined, archived: undefined };
  if (p.archiveUrl) return { url: p.archiveUrl, videoId: undefined, archived: true as const };
  return { url: p.sourceUrl && /^https?:\/\//.test(p.sourceUrl) ? p.sourceUrl : p.url, videoId: undefined, archived: undefined };
};

const publicPost = (p: IMediaPost, s: OutletLists) => ({
  key: p.key,
  id: String(p._id),
  kind: p.kind,
  section: sectionOf(p, s),
  featured: p.featured || undefined,
  platform: p.platform,
  format: p.format,
  tabs: tabsOf(p),
  ...linkOf(p),
  title: p.title,
  summary: p.summary ? clip(p.summary, 240) : undefined,
  sourceName: p.sourceName || undefined,
  sourceUrl: p.sourceUrl || undefined,
  subtitle: p.subtitle || undefined,
  author: p.author || undefined,
  stats: p.stats && Object.values(p.stats).some((v) => typeof v === "number") ? p.stats : undefined,
  language: p.language || undefined,
  durationSec: p.durationSec || undefined,
  mediaUrl: p.mediaUrl || undefined,
  mediaType: p.mediaUrl ? p.mediaType || "video" : undefined,
  image: p.image || undefined,
  imageAlt: p.imageAlt || p.title,
  publishedAt: p.publishedAt,
  official: p.official,
  pinned: p.pinned || undefined,
  rank: p.rank || undefined,
});

/* ───────────── website ───────────── */

const FEATURED_COUNT = 4;

/**
 * What the website's Media pages show: only what an admin approved, in the admin's order (positions, then pinned, then newest).
 *   sections   each Media page section's items (/media and its View All pages)
 *   social     Social Media & Reels (/media/social-media-reels)
 *   news       every news report (Digital News, Newspapers, Business Media): that page's "Related News Reports"
 *   featured   /media's Featured Coverage: the ones an admin marked, else the newest reports
 *   stats      /media's "Coverage at a Glance", counted from the approved items
 */
export async function publicFeed(limit = 120) {
  const settings = await readFeedSettings();
  const live = (await readPosts()).filter((p) => p.status === "published").sort(byPosition);
  // our own website's likes and shares (Admin → Media Feed → Clicks & likes)
  const items = live.map((p) => {
    const t = totalsOf(p);
    return { ...publicPost(p, settings), ours: { likes: t.likes, shares: t.shares } };
  });
  const sections = Object.fromEntries(MEDIA_SECTIONS.map((key) => [key, items.filter((p) => p.section === key).slice(0, limit)])) as Record<MediaSection, typeof items>;
  const reports = items.filter((p) => p.section !== "social");
  // Featured Coverage in the admin's own order (Arrange order → Featured), then the usual order
  const featuredRank = new Map(live.map((p) => [String(p._id), p.featuredRank || Infinity]));
  const marked = reports.filter((p) => p.featured).sort((a, b) => (featuredRank.get(a.id) ?? Infinity) - (featuredRank.get(b.id) ?? Infinity));
  const featured = (marked.length ? marked : reports.filter((p) => ["tv", "digital", "newspaper", "business"].includes(p.section))).slice(0, FEATURED_COUNT);
  return {
    sections,
    social: sections.social,
    news: items.filter((p) => p.kind === "news").slice(0, limit),
    featured,
    stats: {
      items: items.length,
      languages: new Set(items.map((p) => p.language || "English")).size,
      outlets: new Set(items.map((p) => (p.sourceName || p.author || "").trim().toLowerCase()).filter(Boolean)).size,
    },
    updatedAt: settings.lastRun?.finishedAt ?? null,
  };
}

/* ───────────── admin: items ───────────── */

export async function listPosts(q: { id?: string; status?: string; kind?: string; section?: string; origin?: string; search?: string; duplicates?: boolean; noPicture?: boolean; page?: number; limit?: number }) {
  const settings = await readFeedSettings();
  const posts = await readPosts();
  // the same story twice: each repeat points to the item kept (hidden ones are left out: already dealt with)
  const dupes = findDuplicates(posts.filter((p) => p.status !== "hidden"));
  const all = posts.map((p) => ({ ...p, autoSection: sectionOf({ ...p, section: "" }, settings), shownIn: sectionOf(p, settings), duplicateOf: dupes.get(String(p._id)) }));
  const counts: Record<string, number> = { published: 0, review: 0, hidden: 0, social: 0, news: 0, total: all.length };
  for (const key of MEDIA_SECTIONS) counts[`section:${key}`] = 0;
  counts["origin:manual"] = 0;
  counts["origin:auto"] = 0;
  counts.inView = 0;
  // items with no picture of their own: the card shows only the platform's mark (hidden ones only on the Hidden tab)
  const noPicture = (p: (typeof all)[number]) => !p.image?.trim() && (q.status === "hidden" || p.status !== "hidden");
  // "Duplicates" and "No picture" count what the list shows when they are clicked: the same tab, section and filters
  const inScreen = all.filter((p) => (!q.status || p.status === q.status) && (!q.kind || p.kind === q.kind) && (!q.section || p.shownIn === q.section) && (!q.origin || p.origin === q.origin));
  counts.duplicates = inScreen.filter((p) => p.duplicateOf).length;
  counts.noPicture = inScreen.filter(noPicture).length;
  for (const p of all) {
    counts[p.status]++;
    counts[p.kind]++;
    // the section and who-added counts follow the status tab on screen ("Live: TV & Video 7")
    if (q.status && p.status !== q.status) continue;
    counts[`origin:${p.origin}`]++;
    if (q.origin && p.origin !== q.origin) continue;
    counts[`section:${p.shownIn}`]++;
    counts.inView++;
  }
  const needle = q.search?.trim().toLowerCase();
  const filtered = inScreen
    .filter(p => !q.id || String(p._id) === q.id)
    .filter((p) => !q.duplicates || p.duplicateOf)
    .filter((p) => !q.noPicture || noPicture(p))
    .filter((p) => !needle || `${p.title} ${p.rawTitle ?? ""} ${p.sourceName ?? ""} ${p.url}`.toLowerCase().includes(needle))
    .sort(byPosition);
  const limit = Math.min(Math.max(Number(q.limit) || 30, 1), 100);
  const page = Math.max(Number(q.page) || 1, 1);
  const pageItems = filtered.slice((page - 1) * limit, page * limit);
  // what website visitors did with each (opens, likes, shares): the totals, not every day's
  const items = pageItems.map(({ engagement, ...p }) => ({ ...p, tabs: tabsOf(p), engagement: totalsOf({ engagement }) }));
  return { items, total: filtered.length, page, limit, counts };
}

/**
 * Admin → Media Feed → Arrange order: the section's live items in the order the admin set. The first gets position 1;
 * the section's other items lose their position (they follow, newest first).
 */
export async function saveOrder(section: MediaSection | "featured", ids: string[]) {
  if (section === "featured") return saveFeaturedOrder(ids);
  const settings = await readFeedSettings();
  const inSection = (await readPosts()).filter((p) => p.status === "published" && sectionOf(p, settings) === section);
  const known = new Map(inSection.map((p) => [String(p._id), p]));
  const order = [...new Set(ids)].filter((id) => known.has(id));
  if (!order.length) throw ApiError.badRequest("None of these items is live in this section any more. Reload the list.");
  const position = new Map(order.map((id, i) => [id, i + 1]));
  let changed = 0;
  for (const p of inSection) {
    const id = String(p._id);
    const rank = position.get(id);
    if (rank === p.rank || (!rank && !p.rank)) continue;
    await setPost(id, rank ? { rank } : {}, rank ? [] : ["rank"]);
    changed++;
  }
  return { section, positioned: order.length, changed };
}

async function remember(post: IMediaPost, decision: "show" | "hide") {
  // only others' items found by the sync teach the AI check
  if (post.origin !== "auto" || post.official) return;
  await setFeedSettings({}, { $push: { "ai.lessons": { $each: [{ title: post.rawTitle || post.title, sourceName: post.sourceName, decision, at: new Date() }], $slice: -40 } } } as never);
}

export async function updatePost(id: string, body: Record<string, unknown>, adminName: string) {
  const post = await readPost(id);
  if (!post) throw ApiError.notFound("This item no longer exists. Reload the list.");
  const set: Record<string, unknown> = {};
  const edited = new Set(post.edited ?? []);
  for (const field of MEDIA_EDITABLE) {
    if (body[field] === undefined) continue;
    set[field] = field === "publishedAt" ? new Date(String(body[field])) : body[field];
    edited.add(field);
  }
  if (typeof body.image === "string" && body.image && body.image !== post.image) set.image = await storeImage(body.image, `${post.key}:admin:${Date.now()}`);
  if (typeof body.pinned === "boolean") set.pinned = body.pinned;
  if (typeof body.featured === "boolean") set.featured = body.featured;
  const unset: string[] = [];
  // a new link: checked like any link; its archive copy and the link check start again
  if (typeof body.url === "string" && body.url.trim() && body.url.trim() !== post.url) {
    const url = (await assertPublicHttpUrl(body.url.trim())).toString();
    set.url = url;
    const videoId = youTubeId(url);
    if (videoId) set.videoId = videoId;
    else unset.push("videoId");
    unset.push("archiveUrl", "archivedAt", "archiveTriedAt", "archiveError", "linkStatus", "linkCheckedAt", "linkFails", "linkGoneAt", "linkKept", "ownCopy", "copyTriedAt", "copyError");
    // our copy of the old link is kept with the earlier copies; the new link gets its own
    if (post.ownCopy) set.previousCopies = [post.ownCopy, ...(post.previousCopies ?? [])].slice(0, 5);
    edited.add("url");
    // it was off the website only because its old link was gone: the new link puts it back
    if (post.status === "review" && post.reason?.startsWith(LINK_GONE_REASON) && body.status === undefined) {
      set.status = "published";
      unset.push("reason");
    }
  }
  if (typeof body.rank === "number") {
    if (body.rank >= 1) set.rank = Math.floor(body.rank);
    else unset.push("rank");
  }
  if (typeof body.status === "string" && body.status !== post.status) {
    set.status = body.status;
    set.decidedBy = adminName;
    set.decidedAt = new Date();
    if (body.status === "hidden") set.reason = `Hidden by ${adminName}`;
    else unset.push("reason");
    // back on the website although its link is gone: the admin decided, the daily check leaves it there
    if (body.status === "published" && post.linkStatus === "gone") set.linkKept = true;
    await remember(post, body.status === "published" ? "show" : "hide");
  }
  set.edited = [...edited];
  if (!(await setPost(id, set, unset))) throw ApiError.notFound("This item no longer exists. Reload the list.");
  if (set.status === "published" || (set.url && post.status === "published")) {
    archiveSoon(id);
    copySoon(id);
  }
  return readPost(id);
}

/**
 * Removed from the feed: never erased, only marked deleted (Admin no longer lists it, the website never shows it). One
 * the sync found has its link remembered too, so the next sync does not bring it back.
 */
export async function removePost(id: string, actorId?: ObjectId) {
  const post = await readPost(id);
  if (!post) throw ApiError.notFound("This item no longer exists.");
  if (post.origin !== "manual") {
    const gone = [post.key, ...(post.kind === "news" ? [`news:${titleFingerprint(cleanTitle(post.rawTitle || post.title, post.sourceName))}`] : [])].filter(Boolean);
    await setFeedSettings({}, { $push: { deletedKeys: { $each: gone, $slice: -5000 } } } as never);
    await remember(post, "hide");
  }
  await pullPost(id, actorId);
  return { deleted: true };
}

/** Adds an item from a pasted link (approved at once): works out the platform and fills in the details */
/** What an admin can write when adding an item by hand (all optional except the link) */
export interface ManualDetails {
  title?: string;
  summary?: string;
  sourceName?: string;
  author?: string;
  platform?: MediaPlatform;
  format?: MediaFormat;
  language?: string;
  image?: string;
  imageAlt?: string;
  publishedAt?: string;
  stats?: { likes?: number; comments?: number; shares?: number; views?: number };
  status?: "published" | "review";
  /** add it even though it looks like an item already in the feed (the admin was told and said yes) */
  allowDuplicate?: boolean;
  section?: MediaSection | "";
  /** an uploaded recording or video that plays on the website */
  mediaUrl?: string;
  mediaType?: MediaFileType;
  durationSec?: number;
  /**
   * Add with full details → "Save copies": the Internet Archive's copy and our own copy of the page. Left out: both are
   * made once it is live. true: made now, even while it waits for review. false: not made now (the daily run still can).
   */
  copies?: { archive?: boolean; own?: boolean };
}

/**
 * Before adding by hand: the same story already in the feed (live or waiting, not hidden) under another link or the
 * same title. Refused with the item it repeats (409), unless the admin said "add anyway" (allowDuplicate).
 */
async function refuseDuplicate(candidate: { url: string; title: string; videoId?: string; sourceName?: string }, allow?: boolean) {
  if (allow) return;
  const existing = (await readPosts()).filter((p) => p.status !== "hidden");
  const probe = { ...candidate, _id: "new", status: "review", origin: "manual", createdAt: new Date() } as unknown as IMediaPost;
  const dupes = findDuplicates([...existing, probe]);
  // either the new one repeats an item, or (when the new one would be the copy kept) an item repeats it
  let hit = dupes.get("new");
  if (!hit) {
    const twinId = [...dupes.entries()].find(([, d]) => d.ofId === "new")?.[0];
    const twin = twinId ? existing.find((p) => String(p._id) === twinId) : undefined;
    if (twin) hit = { ofId: twinId!, ofTitle: twin.title, ofStatus: twin.status, reason: dupes.get(twinId!)!.reason };
  }
  if (!hit) return;
  const where = hit.ofStatus === "published" ? "live on the website" : "waiting for review";
  const why = hit.reason === "link" ? "same link" : hit.reason === "video" ? "same video" : "same title";
  throw new ApiError(409, `Already in the Media Feed (${why}): "${hit.ofTitle}", ${where}. Add it anyway only if it is a different story.`);
}

/** After adding: the archive copy and our own copy, as the admin chose (see ManualDetails.copies) */
function saveCopies(post: { _id: unknown; status: string } | undefined, copies: ManualDetails["copies"]): void {
  if (!post) return;
  const id = String(post._id);
  const live = post.status === "published";
  if (copies?.archive === true || (copies?.archive !== false && live)) archiveSoon(id, true);
  if (copies?.own === true || (copies?.own !== false && live)) copySoon(id, true);
}

/**
 * Something with no link of its own (a newspaper cutting, a TV or radio clip's picture, a WhatsApp forward): the uploaded
 * picture is what the card shows and opens. Everything else is what the admin wrote.
 */
async function addWithoutLink(input: { kind?: MediaKind } & ManualDetails, adminName: string) {
  const mediaUrl = input.mediaUrl?.trim() ? (await assertPublicHttpUrl(input.mediaUrl.trim())).toString() : undefined;
  const image = input.image?.trim() ? (await assertPublicHttpUrl(input.image.trim())).toString() : undefined;
  if (!image && !mediaUrl) throw new ApiError(400, "Upload a picture, a recording or a video: there is no link.");
  const title = input.title?.trim() ?? "";
  if (title.length < 3) throw new ApiError(400, "Write a title: there is no link to read it from.");
  if (!input.sourceName?.trim()) throw new ApiError(400, "Write where it appeared (the newspaper, channel or page name): there is no link to read it from.");
  const key = `upload:${urlKey((mediaUrl ?? image)!)}`;
  const already = (await readPosts()).find((p) => p.key === key);
  if (already) {
    if (already.status !== "published") await setPost(String(already._id), { status: "published", decidedBy: adminName, decidedAt: new Date() }, ["reason"]);
    // added again: its archive copy and our copy are made now if it has none yet (nothing happens when it has them)
    archiveSoon(String(already._id));
    copySoon(String(already._id));
    return { post: await readPost(String(already._id)), existed: true };
  }
  const settings = await readFeedSettings();
  const platform: MediaPlatform = input.platform ?? (input.kind === "social" ? "web" : "news");
  const kind: MediaKind = input.kind ?? (platform === "news" ? "news" : "social");
  const stats = input.stats && Object.values(input.stats).some((v) => typeof v === "number") ? input.stats : undefined;
  const published = input.publishedAt && !Number.isNaN(Date.parse(input.publishedAt)) ? new Date(input.publishedAt) : new Date();
  const sourceName = input.sourceName?.trim();
  const clean = cleanTitle(title, sourceName) || title;
  const edited = ["title", "publishedAt", ...(image ? ["image"] : []), ...(mediaUrl ? ["mediaUrl", "mediaType"] : []), ...(input.summary?.trim() ? ["summary"] : []), ...(sourceName ? ["sourceName"] : []), ...(stats ? ["stats"] : [])];
  await refuseDuplicate({ url: (mediaUrl ?? image)!, title, sourceName }, input.allowDuplicate);
  await pushPosts([
    {
      kind,
      platform,
      format: input.format ?? (kind === "news" ? "article" : "post"),
      key,
      // the card opens the recording / video (it also plays on the page), else the picture
      url: (mediaUrl ?? image)!,
      mediaUrl,
      mediaType: mediaUrl ? input.mediaType ?? "video" : undefined,
      durationSec: input.durationSec || undefined,
      title: clean,
      rawTitle: clip(title, 500),
      summary: clip(input.summary?.trim(), 1000) || undefined,
      sourceName: clip(sourceName, 120) || undefined,
      author: input.author?.trim() || undefined,
      stats,
      language: input.language?.trim() || guessLanguage(title),
      image,
      originalImage: image,
      imageAlt: clip(input.imageAlt?.trim() || clean, 200),
      publishedAt: published,
      official: false,
      tab: "",
      section: input.section || "",
      featured: false,
      status: input.status ?? "published",
      origin: "manual",
      foundBy: "admin",
      brandMatches: brandMatches(`${title} ${input.summary ?? ""}`, settings.brandTerms),
      pinned: false,
      edited,
      decidedBy: adminName,
      decidedAt: new Date(),
      lastSeenAt: new Date(),
    },
  ]);
  const post = (await readPosts()).find((p) => p.key === key);
  saveCopies(post, input.copies);
  return { post, existed: false };
}

export async function addByLink(input: { url?: string; kind?: MediaKind } & ManualDetails, adminName: string) {
  if (!input.url?.trim()) return addWithoutLink(input, adminName);
  const url = (await assertPublicHttpUrl(input.url.trim())).toString();
  const host = new URL(url).hostname.replace(/^(www|m|mobile)\./, "");
  const id = youTubeId(url);
  const settings = await readFeedSettings();
  // our own Instagram / Facebook post: its details come from our account, under the key the sync gives it (no double)
  const ours = id ? null : await metaPostForLink(url, settings);
  const key = id ? `youtube:${id}` : ours?.key ?? urlKey(url);
  const already = (await readPosts()).find((p) => p.key === key || (ours !== null && p.url === ours.url));
  if (already) {
    if (already.status !== "published") await setPost(String(already._id), { status: "published", decidedBy: adminName, decidedAt: new Date() }, ["reason"]);
    // added again: the archive save and our own copy are (re)tried now, as for a new link
    archiveSoon(String(already._id));
    copySoon(String(already._id));
    return { post: await readPost(String(already._id)), existed: true };
  }

  let platform: MediaPlatform = "web";
  let format: MediaFormat = "post";
  let kind: MediaKind = input.kind ?? "social";
  let title = "";
  let summary: string | undefined;
  let sourceName: string | undefined;
  let sourceUrl: string | undefined;
  let image: string | undefined;
  let publishedAt: Date | undefined;
  let durationSec: number | undefined;
  let finalUrl = url;
  let official = false;
  let xAuthor: string | undefined;

  let ownStats: { likes?: number; comments?: number; shares?: number; views?: number } | undefined;
  if (ours) {
    platform = ours.platform;
    format = ours.format;
    kind = "social";
    title = ours.rawTitle;
    summary = ours.summary;
    sourceName = ours.sourceName;
    sourceUrl = ours.sourceUrl;
    image = ours.image;
    publishedAt = ours.publishedAt;
    finalUrl = ours.url;
    official = true;
    ownStats = ours.stats;
  } else if (id) {
    const d = await youtubeDetails(id);
    platform = "youtube";
    format = d.isShort ? "short" : "video";
    title = d.title || "";
    summary = d.description;
    sourceName = d.channelName;
    sourceUrl = d.channelId ? `https://www.youtube.com/channel/${d.channelId}` : undefined;
    publishedAt = d.publishedAt;
    durationSec = d.durationSec;
    image = await youtubeThumbnail(id);
    finalUrl = d.isShort ? `https://www.youtube.com/shorts/${id}` : `https://www.youtube.com/watch?v=${id}`;
    const channel = settings.youtubeChannels.find((c) => c.channelId === d.channelId);
    official = Boolean(channel?.official);
    if (channel) sourceName = channel.name;
    if (!title) {
      const o = await oEmbed(url);
      title = o?.title || "";
      sourceName = sourceName || o?.authorName;
    }
  } else {
    if (host === "x.com" || host === "twitter.com") platform = "x";
    else if (host.endsWith("reddit.com")) (platform = "reddit"), (format = "thread");
    else if (host.endsWith("instagram.com")) (platform = "instagram"), (format = /\/(reel|reels|tv)\//.test(url) ? "short" : "post");
    else if (host.endsWith("facebook.com") || host === "fb.watch") (platform = "facebook"), (format = /\/(reel|videos?|watch)\b/.test(url) || host === "fb.watch" ? "short" : "post");
    else if (host.endsWith("linkedin.com")) platform = "linkedin";
    else if (!input.kind || input.kind === "news") (platform = "news"), (format = "article"), (kind = "news");

    const o = await oEmbed(url);
    if (o) {
      title = o.title || "";
      sourceName = o.authorName;
      sourceUrl = o.authorUrl;
      image = o.image;
    }
    // an X post (X's free oEmbed gives its text and account): the account is the author; ours make it Official
    const handle = platform === "x" && o?.authorUrl ? new URL(o.authorUrl).pathname.split("/")[1] : undefined;
    if (handle) (xAuthor = `@${handle}`), (official = OWN_X_HANDLES.includes(handle.toLowerCase()));
    const meta = await articleMeta(url);
    if (meta) {
      if (platform === "news" || platform === "web") finalUrl = meta.finalUrl;
      title = title || meta.title || "";
      summary = meta.description;
      sourceName = sourceName || meta.siteName;
      image = image || meta.image;
      publishedAt = meta.publishedAt;
    }
    const names: Record<string, string> = { x: "X", reddit: "Reddit", instagram: "Instagram", facebook: "Facebook", linkedin: "LinkedIn" };
    const fallbackTitles: Record<string, string> = { x: "X post", reddit: "Reddit discussion", instagram: "Instagram reel", facebook: "Facebook post", linkedin: "LinkedIn post" };
    // anyone's Instagram / Facebook post: the card's words and picture from the post's public embed (+ the AI), as "Fill with AI"
    if ((platform === "instagram" || platform === "facebook") && !title && !image) {
      const d = await draftFromLink({ url }, settings).catch(() => null);
      if (d) {
        title = d.title;
        summary = summary || d.summary || undefined;
        sourceName = sourceName || d.sourceName || undefined;
        xAuthor = d.author || undefined;
        image = d.image;
        format = d.format || format;
        if (d.publishedAt) publishedAt = new Date(d.publishedAt);
      }
    }
    if (!sourceName) sourceName = names[platform] ?? host;
    if (!title) title = fallbackTitles[platform] ?? host;
  }

  // what the admin wrote wins, and is kept: a later sync never writes over it
  const edited: string[] = [];
  const take = <T,>(field: string, value: T | undefined | "", current: T): T => {
    if (value === undefined || value === "") return current;
    edited.push(field);
    return value as T;
  };
  title = take("title", input.title?.trim(), title);
  summary = take("summary", input.summary?.trim(), summary);
  sourceName = take("sourceName", input.sourceName?.trim(), sourceName);
  platform = take("platform", input.platform, platform);
  format = take("format", input.format, format);
  if (input.publishedAt && !Number.isNaN(Date.parse(input.publishedAt))) (publishedAt = new Date(input.publishedAt)), edited.push("publishedAt");
  const author = input.author?.trim() || xAuthor;
  if (input.author?.trim()) edited.push("author");
  const typedStats = input.stats && Object.values(input.stats).some((v) => typeof v === "number") ? input.stats : undefined;
  if (typedStats) edited.push("stats");
  const stats = typedStats ?? ownStats;
  if (input.image?.trim()) (image = input.image.trim()), edited.push("image");
  const clean = cleanTitle(title, sourceName) || title;
  await refuseDuplicate({ url: finalUrl, title, videoId: id ?? undefined, sourceName }, input.allowDuplicate);
  await pushPosts([
    {
      kind,
      platform,
      format,
      key,
      url: finalUrl,
      videoId: id,
      title: clean,
      rawTitle: clip(title, 500),
      summary: clip(summary, 1000) || undefined,
      sourceName: clip(sourceName, 120) || undefined,
      sourceUrl,
      author,
      stats,
      language: input.language?.trim() || guessLanguage(title),
      durationSec: input.durationSec || durationSec,
      mediaUrl: input.mediaUrl?.trim() ? (await assertPublicHttpUrl(input.mediaUrl.trim())).toString() : undefined,
      mediaType: input.mediaUrl?.trim() ? input.mediaType ?? "video" : undefined,
      image: await storeImage(image, key),
      originalImage: image,
      imageAlt: clip(input.imageAlt?.trim() || clean, 200),
      publishedAt: publishedAt && !Number.isNaN(publishedAt.getTime()) ? publishedAt : new Date(),
      official,
      tab: "",
      section: input.section || "",
      featured: false,
      status: input.status ?? "published",
      origin: "manual",
      foundBy: "admin",
      brandMatches: brandMatches(`${title} ${summary ?? ""}`, settings.brandTerms),
      pinned: false,
      edited,
      decidedBy: adminName,
      decidedAt: new Date(),
      lastSeenAt: new Date(),
    },
  ]);
  const post = (await readPosts()).find((p) => p.key === key);
  saveCopies(post, input.copies);
  return { post, existed: false };
}

/* ───────────── admin: settings and sync ───────────── */

const settingsView = (s: IMediaFeedSettings) => ({
  ...s,
  running: syncRunning(s),
  defaults: { aiInstructions: DEFAULT_AI_INSTRUCTIONS, tvOutlets: DEFAULT_TV_OUTLETS, businessOutlets: DEFAULT_BUSINESS_OUTLETS, newspaperOutlets: DEFAULT_NEWSPAPER_OUTLETS },
  // which keys the server has (never the keys themselves)
  keys: {
    youtubeApi: Boolean(runtimeEnv("YOUTUBE_API_KEY")),
    meta: Boolean(runtimeEnv("META_ACCESS_TOKEN")),
    reddit: Boolean(runtimeEnv("REDDIT_CLIENT_ID") && runtimeEnv("REDDIT_CLIENT_SECRET")),
        openai: Boolean(runtimeEnv("OPENAI_API_KEY")),
    pexels: Boolean(runtimeEnv("PEXELS_API_KEY")),
  },
});

/** Settings › “Check connections”: what the server's keys open (never the keys themselves) */
export async function checkConnections() {
  const s = await readFeedSettings();
  const meta = await metaAccounts(s, true);
  let reddit: { ok: boolean; message: string };
  try {
    reddit = (await redditLogin())
      ? { ok: true, message: "Connected: Reddit search works." }
      : { ok: false, message: "No keys yet: REDDIT_CLIENT_ID and REDDIT_CLIENT_SECRET in the server's .env are empty." };
  } catch (error) {
    reddit = { ok: false, message: clip((error as Error).message, 300) };
  }
  return {
    meta: {
      ok: Boolean(meta.page && !meta.error),
      page: meta.page,
      instagram: meta.instagram,
      message: meta.error
        ? meta.error
        : `Connected: Facebook page ${meta.page?.name || meta.page?.id || "?"}${meta.instagram ? `, Instagram ${meta.instagram.username ? `@${meta.instagram.username}` : meta.instagram.id}` : " (no Instagram professional account linked to it)"}.`,
    },
    reddit,
  };
}

export async function readSettingsView() {
  return settingsView(await readFeedSettings());
}

const SIMPLE_FIELDS = [
  "enabled", "intervalHours", "brandTerms", "otherBrandTerms", "searchQueries", "blockedTerms", "blockedSources", "youtubeChannels",
  "instagramUserId", "facebookPageId", "rssFeeds", "tvOutlets", "businessOutlets", "newspaperOutlets", "autoPublishOfficial", "autoPublishMentions", "maxAgeDays",
] as const;

export async function saveSettings(body: Record<string, unknown>, adminName: string) {
  const current = await readFeedSettings();
  const set: Record<string, unknown> = { updatedBy: adminName, updatedAt: new Date() };
  for (const field of SIMPLE_FIELDS) if (body[field] !== undefined) set[field] = body[field];
  if (body.sources && typeof body.sources === "object") set.sources = { ...current.sources, ...(body.sources as object) };
  const ai = body.ai as { enabled?: boolean; instructions?: string } | undefined;
  if (ai) {
    if (typeof ai.enabled === "boolean") set["ai.enabled"] = ai.enabled;
    if (typeof ai.instructions === "string" && ai.instructions.trim() !== (current.ai.instructions || "").trim()) {
      // the old version stays in the history (last 20), so it can be restored
      set["ai.history"] = [...(current.ai.history ?? []), { instructions: current.ai.instructions, version: current.ai.version, savedAt: new Date(), savedBy: adminName }].slice(-20);
      set["ai.instructions"] = ai.instructions.trim();
      set["ai.version"] = (current.ai.version || 1) + 1;
    }
  }
  await setFeedSettings(set);
  return readSettingsView();
}

export async function clearLessons() {
  await setFeedSettings({ "ai.lessons": [] });
  return readSettingsView();
}

/** Starts a sync and answers at once (a run takes a minute or two); the admin page follows it through the settings */
export async function startSync() {
  const s = await readFeedSettings();
  if (syncRunning(s)) return { started: false, running: true };
  void runMediaSync("admin");
  return { started: true, running: true };
}

/* ───────────── admin: picture ideas (our own photos; Pexels too when it has a key) ───────────── */

export interface PictureIdea {
  id: string;
  thumb: string;
  large: string;
  alt: string;
  /** "Namo Gange Trust gallery", "Media Feed" or the Pexels photographer */
  credit: string;
  /** the photo's page on Pexels (empty for our own) */
  pageUrl: string;
  source: "ours" | "pexels";
}

const IDEAS_PER_PAGE = 15;
const words = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2);

/** Our own photos for a thumbnail: Admin → Gallery images, and the pictures of our own approved Media Feed items. No key needed. */
async function ownIdeas(query: string, page: number): Promise<{ photos: PictureIdea[]; more: boolean }> {
  // Admin → Gallery (galleryimages: one document per album, its pictures inside)
  const albums = await database().collection<{ _id: ObjectId; images?: { url?: string; alt?: string }[]; image_alt?: string; category?: string; status?: string }>("galleryimages")
    .find({ status: { $ne: "Inactive" } }, { projection: { images: 1, image_alt: 1, category: 1 } }).sort({ createdAt: -1 }).limit(200).toArray();
  const fromGallery = albums.flatMap((album) => (album.images ?? [])
    .filter((image) => typeof image.url === "string" && /^https:\/\//i.test(image.url))
    .map((image, index) => ({
      idea: { id: `g:${String(album._id)}:${index}`, thumb: image.url!, large: image.url!, alt: image.alt || album.image_alt || album.category || "Namo Gange Trust", credit: "Namo Gange Trust gallery", pageUrl: "", source: "ours" as const },
      text: [image.alt, album.image_alt, album.category].filter(Boolean).join(" "),
    }))).slice(0, 500);
  const seen = new Set(fromGallery.map((g) => g.idea.large));
  const fromFeed = (await readPosts())
    .filter((p) => p.status === "published" && p.official && p.image && /^https:\/\//i.test(p.image) && !seen.has(p.image) && (seen.add(p.image), true))
    .map((p) => ({
      idea: { id: `f:${String(p._id)}`, thumb: p.image!, large: p.image!, alt: p.imageAlt || p.title, credit: "Media Feed", pageUrl: "", source: "ours" as const },
      text: [p.title, p.imageAlt, p.summary].filter(Boolean).join(" "),
    }));

  // the photos sharing the most words with the search first; the rest after them, newest first
  const want = new Set(words(query));
  const ranked = [...fromGallery, ...fromFeed]
    .map((x, order) => ({ ...x, order, score: want.size ? words(x.text).filter((w) => want.has(w)).length : 0 }))
    .sort((a, b) => b.score - a.score || a.order - b.order);
  const start = (page - 1) * IDEAS_PER_PAGE;
  return { photos: ranked.slice(start, start + IDEAS_PER_PAGE).map((x) => x.idea), more: ranked.length > start + IDEAS_PER_PAGE };
}

/** Free Pexels photos, only when PEXELS_API_KEY is set (Pexels is not giving new keys at the moment) */
async function pexelsPhotos(query: string, page: number): Promise<{ photos: PictureIdea[]; message?: string }> {
  const key = runtimeEnv("PEXELS_API_KEY");
  if (!key) return { photos: [] };
  const q = query.trim().slice(0, 100) || "news interview";
  try {
    const res = await fetch(`https://api.pexels.com/v1/search?${new URLSearchParams({ query: q, per_page: String(IDEAS_PER_PAGE), page: String(page), orientation: "landscape" })}`, {
      headers: { Authorization: key },
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 401 || res.status === 403) return { photos: [], message: "Pexels did not accept PEXELS_API_KEY." };
    if (res.status === 429) return { photos: [], message: "Pexels asked to wait (too many searches this hour)." };
    if (!res.ok) return { photos: [], message: `Pexels answered ${res.status}.` };
    const body = (await res.json()) as { photos?: { id: number; alt?: string; url: string; photographer: string; src: { medium: string; large2x: string; landscape: string } }[] };
    return {
      photos: (body.photos ?? []).map((p) => ({
        id: `p:${p.id}`,
        thumb: p.src.medium,
        large: p.src.landscape || p.src.large2x,
        alt: p.alt || q,
        credit: `${p.photographer} (Pexels)`,
        pageUrl: p.url,
        source: "pexels" as const,
      })),
    };
  } catch {
    return { photos: [], message: "Pexels did not answer." };
  }
}

/**
 * Pictures that suit an item's thumbnail (Admin → Media Feed → Edit → Picture ideas): our own photos (Gallery and our
 * approved items) first, then free Pexels photos when the server has a key. The chosen one is copied to our storage on save.
 */
export async function pictureIdeas(query: string, page = 1): Promise<{ photos: PictureIdea[]; more: boolean; pexels: boolean; message?: string }> {
  const p = Math.min(Math.max(Math.floor(page) || 1, 1), 20);
  const [own, stock] = await Promise.all([ownIdeas(query, p), pexelsPhotos(query, p)]);
  const photos = [...own.photos, ...stock.photos];
  return {
    photos,
    more: own.more || stock.photos.length === IDEAS_PER_PAGE,
    pexels: Boolean(runtimeEnv("PEXELS_API_KEY")),
    message:
      stock.message ??
      (photos.length ? undefined : "No photos yet. Upload photos in Admin → Gallery (they show here for every item), or upload one for this item."),
  };
}

/* ───────────── admin: one item's archive copy and link check ───────────── */

export async function archiveNow(id: string) {
  const post = await readPost(id);
  if (!post) throw ApiError.notFound("This item no longer exists. Reload the list.");
  if (!hasOutsideLink(post)) throw ApiError.badRequest("This item has no outside link to archive (an upload, or our own page).");
  const r = await archivePost(post);
  if (!r.archiveUrl) throw ApiError.badRequest(r.error ?? "The archive could not save it. Try again later.");
  return readPost(id);
}

export async function checkLinkNow(id: string) {
  const post = await readPost(id);
  if (!post) throw ApiError.notFound("This item no longer exists. Reload the list.");
  if (!hasOutsideLink(post)) throw ApiError.badRequest("This item has no outside link to check (an upload, or our own page).");
  // a check by hand counts at once: one "gone" is enough
  const r = await checkPostLink({ ...post, linkFails: Math.max(post.linkFails ?? 0, 1) } as typeof post);
  return { ...r, post: await readPost(id) };
}

/* ───────────── admin: pictures that no longer open ───────────── */

/** Does this picture still open? (a 404 from Cloudinary when it was deleted there) */
async function pictureOpens(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { method: "GET", signal: AbortSignal.timeout(15_000), headers: { "User-Agent": "Mozilla/5.0" } });
    await res.body?.cancel().catch(() => undefined);
    return res.ok && /^image\//i.test(res.headers.get("content-type") ?? "");
  } catch {
    return false;
  }
}

/**
 * Admin → Media Feed → "Fix missing pictures": every item whose picture no longer opens (or has none) gets it again from
 * where it came: a YouTube video's own thumbnail, the picture the item was found with, else the report page's picture.
 * It is saved again like the first time (same Cloudinary name, so the old link works again). Items edited by hand with
 * an uploaded picture have no other source: they are listed, to upload again.
 * A few at a time (a request must end within a proxy's ~100 s): `more` says to call again; `skip` = the ids already
 * found without a source.
 */
export async function fixMissingPictures(skip: string[] = [], limit = 15) {
  const skipped = new Set(skip);
  const posts = (await readPosts()).filter((p) => !skipped.has(String(p._id)));
  const fixed: string[] = [];
  const noSource: { id: string; title: string }[] = [];
  let checked = 0;
  let more = false;
  const queue = [...posts];
  const work = async () => {
    for (let p = queue.shift(); p; p = queue.shift()) {
      if (p.image && (await pictureOpens(p.image))) continue;
      if (checked >= limit) {
        more = true;
        queue.length = 0;
        break;
      }
      checked++;
      const sources: string[] = [];
      if (p.platform === "youtube" && p.videoId) sources.push(await youtubeThumbnail(p.videoId));
      if (p.originalImage && !p.originalImage.includes("res.cloudinary.com/")) sources.push(p.originalImage);
      if (!sources.length && p.kind === "news" && /^https?:\/\//i.test(p.url ?? "")) {
        const meta = await articleMeta(p.url).catch(() => null);
        if (meta?.image) sources.push(meta.image);
      }
      let done = false;
      for (const source of sources) {
        if (!(await pictureOpens(source))) continue;
        const image = await storeImage(source, p.key);
        if (image && (await setPost(String(p._id), { image, ...(p.originalImage ? {} : { originalImage: source }) }))) {
          fixed.push(String(p._id));
          done = true;
          break;
        }
      }
      if (!done) noSource.push({ id: String(p._id), title: p.title });
    }
  };
  await Promise.all([work(), work(), work()]);
  return { total: posts.length + skipped.size, broken: checked, fixed: fixed.length, noSource, more };
}

/* ───────────── admin: our own copy ───────────── */

/** Makes our copy of the item's page now (a new one when it has one: the earlier is kept) */
export async function copyNow(id: string) {
  const post = await readPost(id);
  if (!post) throw ApiError.notFound("This item no longer exists. Reload the list.");
  if (!hasOutsideLink(post)) throw ApiError.badRequest("This item has no outside link to copy (an upload, or our own page).");
  const r = await copyPost(post);
  if (!r.ownCopy) throw ApiError.badRequest(r.error ?? "Our copy could not be made. Try again later.");
  return readPost(id);
}

/**
 * A 30-minute link to one file of our copy (the current one, or an earlier one: `which` 1 = the newest earlier copy).
 * `base` is this API's address for the link, as the admin reached it.
 */
export async function copyFileLink(id: string, part: string, which: number, base: string) {
  if (!(MEDIA_COPY_PARTS as readonly string[]).includes(part)) throw ApiError.badRequest("Unknown file.");
  const post = await readPost(id);
  if (!post) throw ApiError.notFound("This item no longer exists. Reload the list.");
  const copy = which > 0 ? post.previousCopies?.[which - 1] : post.ownCopy;
  if (!copy?.files?.[part as MediaCopyPart]) throw ApiError.notFound("This file is not in the saved copy.");
  return { url: `${base}/copy/${copyLinkToken(id, part as MediaCopyPart, which)}` };
}

/**
 * "Not a duplicate": these two items are different stories. Kept on both, so they are never shown as duplicates again.
 */
export async function markNotDuplicate(id: string, otherId: string) {
  const posts = await readPosts();
  const a = posts.find((p) => String(p._id) === id);
  const b = posts.find((p) => String(p._id) === otherId);
  if (!a || !b) throw ApiError.notFound("Item not found. Reload the list.");
  const add = (list: string[] | undefined, value: string) => [...new Set([...(list ?? []), value])].slice(-50);
  await setPost(id, { notDuplicateOf: add(a.notDuplicateOf, otherId) });
  await setPost(otherId, { notDuplicateOf: add(b.notDuplicateOf, id) });
  return { id, otherId };
}

/** Arrange order → Featured: /media's Featured Coverage (live, featured items) in the admin's order; 1 = the big card */
async function saveFeaturedOrder(ids: string[]) {
  const featured = (await readPosts()).filter((p) => p.status === "published" && p.featured);
  const known = new Set(featured.map((p) => String(p._id)));
  const order = [...new Set(ids)].filter((id) => known.has(id));
  if (!order.length) throw ApiError.badRequest("None of these items is live and featured any more. Reload the list.");
  const position = new Map(order.map((id, i) => [id, i + 1]));
  let changed = 0;
  for (const p of featured) {
    const id = String(p._id);
    const rank = position.get(id);
    if (rank === p.featuredRank || (!rank && !p.featuredRank)) continue;
    await setPost(id, rank ? { featuredRank: rank } : {}, rank ? [] : ["featuredRank"]);
    changed++;
  }
  return { section: "featured" as const, positioned: order.length, changed };
}
