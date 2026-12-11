import type { IMediaPost } from "./model.ts";
import { logger } from "./deps.ts";
import { assertPublicHttpUrl } from "./ssrf.ts";
import { readPost, readPostsWhere, setPost } from "./store.ts";
import { findDirectLink, UA } from "./sources.ts";
import { copyPost } from "./copy.ts";

/**
 * Keeping the Media pages' links alive.
 *
 *   Archive copy  every live item's page is saved on the Wayback Machine (web.archive.org, the public internet archive).
 *   Our copy      and also in our own storage (mediaFeed.copy.ts): text, pictures, the page itself, a screenshot and a
 *                 PDF. Only the admin sees it; the website shows the card and the archive's copy (copyright).
 *   Link check    once a day each live item's link is checked. Gone twice in a row (404 / 410, a removed YouTube video,
 *                 a site that no longer exists): the website opens the archive copy instead. With no archive copy the
 *                 item goes to "Waiting for review" with the reason, unless an admin already chose to keep it.
 *
 * Instagram, Facebook, LinkedIn and X pages cannot be read without a login: their links are "not checked" (an admin
 * checks them), but they are archived when the archive can save them.
 */

export const LINK_GONE_REASON = "Original link removed by the publisher";

/** checked at most this often per item */
const CHECK_EVERY_MS = 20 * 36e5;
/** an archive that failed is tried again after this */
const ARCHIVE_RETRY_MS = 3 * 864e5;
/** a sync run checks / archives at most this many (the archive is slow and asks to go gently) */
const CHECKS_PER_RUN = 60;
const ARCHIVES_PER_RUN = 6;
/** our own copies per run (each opens the page in a browser: up to a minute or two) */
const COPIES_PER_RUN = 4;
/** a copy that failed is tried again after this */
const COPY_RETRY_MS = 864e5;
/** the whole round (checks and archive copies) stops after this */
const ROUND_BUDGET_MS = 5 * 60_000;

export const LOGIN_WALLED = new Set(["instagram", "facebook", "linkedin", "x"]);

type LinkResult = "ok" | "gone" | "unknown";

const isOurs = (url: string) => /^https?:\/\/([a-z0-9-]+\.)*(namogange\.org|res\.cloudinary\.com)\//i.test(url);
const sample = (p: Pick<IMediaPost, "key" | "foundBy">) => p.foundBy === "sample" || p.key.startsWith("sample:");

/** Items whose page is someone's link (not an upload, not a sample, not our own site) */
export const hasOutsideLink = (p: IMediaPost) => /^https?:\/\//i.test(p.url) && !isOurs(p.url) && !sample(p);

export const GOOGLE_NEWS = /^https?:\/\/news\.google\.com\//i;

/**
 * A Google News link only redirects (in a browser) to the article: its page is always "there" and its archive copy is
 * Google's page, not the article. The article's own link is looked up first (the same headline on Bing News) and saved
 * on the item. Without a match the Google link stays: checked as "unknown", never marked gone by it.
 */
export async function ownLink(p: IMediaPost): Promise<IMediaPost> {
  if (!GOOGLE_NEWS.test(p.url)) return p;
  const found = await findDirectLink(p.rawTitle || p.title, p.sourceName);
  if (!found) return p;
  await setPost(String(p._id), { url: found.url });
  return { ...p, url: found.url } as IMediaPost;
}

/** No archive copy yet, or only a copy of Google News's redirect page (not the article) */
export const needsArchive = (p: IMediaPost) => !p.archiveUrl || /\/web\/\d+\/https?:\/\/news\.google\.com\//i.test(p.archiveUrl);

/* ───────────── archive ───────────── */

const snapshotOf = (location: string | null | undefined, url: string): string | undefined => {
  const stamp = location?.match(/\/web\/(\d{8,14})/)?.[1];
  return stamp ? `https://web.archive.org/web/${stamp}/${url}` : undefined;
};

/** The newest copy the archive already has (null when none) */
async function existingSnapshot(url: string): Promise<string | undefined> {
  try {
    const res = await fetch(`https://archive.org/wayback/available?${new URLSearchParams({ url })}`, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(20_000) });
    if (!res.ok) return undefined;
    const body = (await res.json()) as { archived_snapshots?: { closest?: { available?: boolean; url?: string; status?: string } } };
    const closest = body.archived_snapshots?.closest;
    return closest?.available && closest.url && closest.status?.startsWith("2") ? closest.url.replace(/^http:/, "https:") : undefined;
  } catch {
    return undefined;
  }
}

/** Asks the archive to save the page now ("Save Page Now"); its address, or the error in words */
async function saveSnapshot(url: string): Promise<{ archiveUrl?: string; error?: string }> {
  try {
    const res = await fetch(`https://web.archive.org/save/${url}`, { headers: { "User-Agent": UA }, redirect: "follow", signal: AbortSignal.timeout(120_000) });
    const found = snapshotOf(res.headers.get("content-location"), url) ?? snapshotOf(res.url, url);
    if (found) return { archiveUrl: found };
    if (res.status === 429) return { error: "The archive asked to wait (too many saves). It is tried again later." };
    if (res.status === 403 || res.status === 451) return { error: "This site does not let the archive save its pages." };
    // saving can finish a little after the answer
    const later = await existingSnapshot(url);
    return later ? { archiveUrl: later } : { error: `The archive could not save it (answer ${res.status}). It is tried again later.` };
  } catch (error) {
    return { error: (error as Error).name === "TimeoutError" ? "The archive took too long. It is tried again later." : "The archive did not answer. It is tried again later." };
  }
}

/** Makes (or finds) the item's archive copy and saves it on the item */
export async function archivePost(p: IMediaPost): Promise<{ archiveUrl?: string; error?: string }> {
  if (!hasOutsideLink(p)) return { error: "Nothing to archive: this item has no outside link." };
  p = await ownLink(p);
  if (GOOGLE_NEWS.test(p.url)) {
    const error = "This is a Google News link, not the article's own. Edit the item and paste the article's link: then it is archived.";
    await setPost(String(p._id), { archiveTriedAt: new Date(), archiveError: error }, ["archiveUrl", "archivedAt"]);
    return { error };
  }
  const url = p.url;
  const existing = await existingSnapshot(url);
  const result: { archiveUrl?: string; error?: string } = existing ? { archiveUrl: existing } : await saveSnapshot(url);
  if (result.archiveUrl) await setPost(String(p._id), { archiveUrl: result.archiveUrl, archivedAt: new Date(), archiveTriedAt: new Date() }, ["archiveError"]);
  else await setPost(String(p._id), { archiveTriedAt: new Date(), archiveError: result.error });
  return result;
}

/**
 * Archives one item in the background (after it is added or approved): never blocks or fails the admin's request.
 * Only live items, unless the admin asked for it while adding (anyStatus: also one waiting for review).
 */
export function archiveSoon(id: string | undefined, anyStatus = false): void {
  if (!id || process.env.NODE_ENV === "test" || process.env.MEDIA_FEED_ARCHIVE === "off") return;
  void (async () => {
    const p = await readPost(id);
    if (p && (anyStatus || p.status === "published") && needsArchive(p) && hasOutsideLink(p)) await archivePost(p);
  })().catch((error) => logger.warn(`[mediaFeed] archive: ${(error as Error).message}`));
}

/* ───────────── link check ───────────── */

/** Is the item's own page still there? */
async function linkState(p: IMediaPost): Promise<LinkResult> {
  // YouTube: the Data API (with a key) says plainly; else the oEmbed page answers 404 for a removed video
  if (p.platform === "youtube" && p.videoId) {
    const key = process.env.YOUTUBE_API_KEY;
    try {
      if (key) {
        const res = await fetch(`https://www.googleapis.com/youtube/v3/videos?${new URLSearchParams({ part: "status", id: p.videoId, key })}`, { signal: AbortSignal.timeout(15_000) });
        if (!res.ok) return "unknown";
        const body = (await res.json()) as { items?: { status?: { privacyStatus?: string } }[] };
        const video = body.items?.[0];
        return !video || video.status?.privacyStatus === "private" ? "gone" : "ok";
      }
      const res = await fetch(`https://www.youtube.com/oembed?${new URLSearchParams({ format: "json", url: `https://www.youtube.com/watch?v=${p.videoId}` })}`, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(15_000) });
      return res.ok ? "ok" : res.status === 404 ? "gone" : "unknown";
    } catch {
      return "unknown";
    }
  }
  if (LOGIN_WALLED.has(p.platform)) return "unknown";
  try {
    await assertPublicHttpUrl(p.url);
  } catch {
    return "unknown";
  }
  try {
    const res = await fetch(p.url, { headers: { "User-Agent": UA, Accept: "text/html,*/*" }, redirect: "follow", signal: AbortSignal.timeout(20_000) });
    void res.body?.cancel().catch(() => undefined);
    if (res.status === 404 || res.status === 410) return "gone";
    return res.ok ? "ok" : "unknown";
  } catch (error) {
    // the site's name no longer exists at all
    const code = (error as { cause?: { code?: string } }).cause?.code;
    return code === "ENOTFOUND" ? "gone" : "unknown";
  }
}

/** Checks one item's link and acts on it; the item as saved after */
export async function checkPostLink(p: IMediaPost): Promise<{ state: LinkResult; gone: boolean; movedToReview: boolean }> {
  p = await ownLink(p);
  // still a Google News link: it always opens, so it says nothing about the article
  const state: LinkResult = GOOGLE_NEWS.test(p.url) ? "unknown" : await linkState(p);
  const id = String(p._id);
  const set: Record<string, unknown> = { linkCheckedAt: new Date() };
  const unset: string[] = [];
  let movedToReview = false;

  if (state === "ok") {
    set.linkStatus = "ok";
    set.linkFails = 0;
    unset.push("linkGoneAt");
    // it came back: an item this check sent to review goes live again
    if (p.status === "review" && p.reason?.startsWith(LINK_GONE_REASON)) {
      set.status = "published";
      unset.push("reason");
    }
  } else if (state === "gone") {
    const fails = (p.linkFails ?? 0) + 1;
    set.linkFails = fails;
    if (fails >= 2) {
      set.linkStatus = "gone";
      if (!p.linkGoneAt) set.linkGoneAt = new Date();
      // no archive copy to open instead, and no admin decision yet: off the website until someone looks
      if (p.status === "published" && !p.archiveUrl && !p.linkKept) {
        set.status = "review";
        set.reason = `${LINK_GONE_REASON} (checked ${new Date().toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}). Add another link, keep it without a link, or hide it.`;
        movedToReview = true;
      }
    }
  } else if (!p.linkStatus) {
    set.linkStatus = "unknown";
  }
  await setPost(id, set, unset);
  return { state, gone: set.linkStatus === "gone" || p.linkStatus === "gone", movedToReview };
}

/* ───────────── the daily round (part of each sync) ───────────── */

export async function runLinkCare(): Promise<{ checked: number; gone: number; movedToReview: number; archived: number; copied: number }> {
  const out = { checked: 0, gone: 0, movedToReview: 0, archived: 0, copied: 0 };
  if (process.env.MEDIA_FEED_LINK_CHECK === "off") return out;
  const now = Date.now();
  const goneReason = new RegExp("^" + LINK_GONE_REASON.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const live = (await readPostsWhere({ $or: [{ status: "published" }, { status: "review", reason: goneReason }] })).filter((p) => (p.status === "published" || (p.status === "review" && p.reason?.startsWith(LINK_GONE_REASON))) && hasOutsideLink(p));

  const due = live
    .filter((p) => !p.linkCheckedAt || now - new Date(p.linkCheckedAt).getTime() > CHECK_EVERY_MS)
    .sort((a, b) => new Date(a.linkCheckedAt ?? 0).getTime() - new Date(b.linkCheckedAt ?? 0).getTime())
    .slice(0, CHECKS_PER_RUN);
  // the round never makes a sync long (the sync holds its lease for 15 minutes): what is left waits for the next one
  const stopAt = now + ROUND_BUDGET_MS;
  for (const p of due) {
    if (Date.now() > stopAt) break;
    const r = await checkPostLink(p);
    out.checked++;
    if (r.state === "gone") out.gone++;
    if (r.movedToReview) out.movedToReview++;
  }

  if (process.env.MEDIA_FEED_ARCHIVE !== "off") {
    const toArchive = live
      .filter((p) => p.status === "published" && needsArchive(p) && (!p.archiveTriedAt || now - new Date(p.archiveTriedAt).getTime() > ARCHIVE_RETRY_MS))
      .slice(0, ARCHIVES_PER_RUN);
    for (const p of toArchive) {
      // a save can take 2 minutes: none starts that could end past the budget
      if (Date.now() > stopAt - 120_000) break;
      if ((await archivePost(p)).archiveUrl) out.archived++;
    }
  }

  if (process.env.MEDIA_FEED_COPY !== "off") {
    // our own copy: every live item gets one (also items in review because their link went: maybe still openable)
    const toCopy = live
      .filter((p) => !p.ownCopy && (!p.copyTriedAt || now - new Date(p.copyTriedAt).getTime() > COPY_RETRY_MS))
      .slice(0, COPIES_PER_RUN);
    for (const p of toCopy) {
      if (Date.now() > stopAt - 90_000) break;
      if ((await copyPost(p)).ownCopy) out.copied++;
    }
  }
  return out;
}
