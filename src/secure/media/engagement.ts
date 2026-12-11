import type { IMediaPost } from "./model.ts";
import { copyLinkToken } from "./copy.ts";
import { incPost, posts as postsCollection, readPost, readPosts } from "./store.ts";

/**
 * Media Feed on the website: every "Read / Watch" open goes through /media-feed/go/:id (counted, then sent on), likes
 * and shares are counted here too, and Admin → Media Feed shows them per item and per day.
 *
 * Kept on the item itself (`engagement`: totals + each day), with one atomic $inc on that item only: nothing else of
 * the item or of the feed is written, so a click never undoes an admin's edit or a sync.
 *
 * Where an open goes: the original page; when the daily check found it removed, our saved copy (the Internet Archive's,
 * else our own copy of the article), and only when neither exists the outlet's home page.
 */

/** "2026-12-05" in India time */
export const dayOf = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(d);

/** each day's numbers are kept this long (the totals forever) */
const KEEP_DAYS = 400;

/* ───────────── one visitor counts once ───────────── */

// The same visitor on the same item: a click counts once in 30 minutes, a share (per button) once in 5; a like is
// remembered so a second like (or an unlike without a like) does nothing. In memory: a restart forgets, which only
// means one more count can slip in.
const seen = new Map<string, number>();
const CLICK_MS = 30 * 60_000;
const SHARE_MS = 5 * 60_000;
const LIKE_MS = 30 * 24 * 3600_000;

function firstTime(key: string, ms: number): boolean {
  const now = Date.now();
  const at = seen.get(key);
  if (at && now - at < ms) return false;
  seen.set(key, now);
  if (seen.size > 50_000) {
    for (const [k, t] of seen) if (now - t > LIKE_MS || seen.size > 40_000) seen.delete(k);
  }
  return true;
}

const isId = (id: string) => /^[a-f0-9]{24}$/i.test(id);

/** +n on the item's counters ("clicks", "likes", "shares", "via.whatsapp"…) and on today's */
async function add(postId: string, inc: Record<string, number>): Promise<void> {
  const day = dayOf();
  const short: Record<string, string> = { clicks: "c", likes: "l", shares: "s" };
  const $inc: Record<string, number> = {};
  for (const [what, n] of Object.entries(inc)) {
    $inc[`engagement.${what}`] = n;
    if (short[what]) $inc[`engagement.days.${day}.${short[what]}`] = n;
  }
  await incPost(postId, $inc);
}

async function livePost(id: string): Promise<IMediaPost | undefined> {
  if (!isId(id)) return undefined;
  const p = await readPost(id);
  return p && p.status === "published" ? p : undefined;
}

/* ───────────── an open ───────────── */

/** Where "Read / Watch" sends a visitor */
export function targetOf(p: IMediaPost, apiBase: string): string {
  if (p.mediaUrl && !p.url) return p.mediaUrl;
  if (p.linkStatus !== "gone") return p.url;
  if (p.archiveUrl) return p.archiveUrl;
  if (p.ownCopy) return `${apiBase}/copy/${copyLinkToken(String(p._id), "reader")}`;
  return p.sourceUrl && /^https?:\/\//.test(p.sourceUrl) ? p.sourceUrl : p.url;
}

/** Counts the open (once per visitor in 30 minutes) and says where to send them (null: not on the website) */
export async function openItem(id: string, visitor: string, apiBase: string): Promise<string | null> {
  const p = await livePost(id);
  if (!p) return null;
  if (firstTime(`c:${visitor}:${id}`, CLICK_MS)) await add(id, { clicks: 1 }).catch(() => undefined);
  return targetOf(p, apiBase);
}

/* ───────────── likes and shares ───────────── */

export async function likeItem(id: string, visitor: string, on: boolean): Promise<{ likes: number } | null> {
  const p = await livePost(id);
  if (!p) return null;
  const key = `l:${visitor}:${id}`;
  const liked = seen.has(key) && Date.now() - (seen.get(key) ?? 0) < LIKE_MS;
  let likes = Math.max(0, p.engagement?.likes ?? 0);
  if (on && !liked) {
    seen.set(key, Date.now());
    await add(id, { likes: 1 });
    likes++;
  } else if (!on && liked && likes > 0) {
    seen.delete(key);
    await add(id, { likes: -1 });
    likes--;
  }
  return { likes };
}

export const SHARE_WAYS = ["whatsapp", "copy", "native", "other"] as const;

export async function shareItem(id: string, visitor: string, via: string): Promise<boolean> {
  if (!(await livePost(id))) return false;
  const way = (SHARE_WAYS as readonly string[]).includes(via) ? via : "other";
  if (firstTime(`s:${visitor}:${id}:${way}`, SHARE_MS)) await add(id, { shares: 1, [`via.${way}`]: 1 });
  return true;
}

/* ───────────── totals ───────────── */

export interface Totals {
  clicks: number;
  likes: number;
  shares: number;
  shareVia: Record<string, number>;
  lastDay?: string;
}

export function totalsOf(p: Pick<IMediaPost, "engagement">): Totals {
  const e = p.engagement ?? {};
  const days = Object.keys(e.days ?? {}).sort();
  return {
    clicks: Math.max(0, e.clicks ?? 0),
    likes: Math.max(0, e.likes ?? 0),
    shares: Math.max(0, e.shares ?? 0),
    shareVia: { ...(e.via ?? {}) },
    lastDay: days[days.length - 1],
  };
}

/** Admin → Media Feed → Clicks & likes: totals, each day, and every item that has any (most opened first) */
export async function engagementReport(days = 30) {
  const span = Math.min(Math.max(Math.round(days) || 30, 1), 365);
  const from = dayOf(new Date(Date.now() - (span - 1) * 24 * 3600_000));
  const perDay = new Map<string, { day: string; clicks: number; likes: number; shares: number }>();
  for (let i = span - 1; i >= 0; i--) {
    const d = dayOf(new Date(Date.now() - i * 24 * 3600_000));
    perDay.set(d, { day: d, clicks: 0, likes: 0, shares: 0 });
  }
  const posts = (await readPosts()).filter((p) => p.engagement);
  const items = posts
    .map((p) => {
      const recent = { clicks: 0, likes: 0, shares: 0 };
      for (const [day, n] of Object.entries(p.engagement?.days ?? {})) {
        if (day < from) continue;
        (recent.clicks += n.c ?? 0), (recent.likes += n.l ?? 0), (recent.shares += n.s ?? 0);
        const d = perDay.get(day);
        if (d) (d.clicks += n.c ?? 0), (d.likes += n.l ?? 0), (d.shares += n.s ?? 0);
      }
      return { id: String(p._id), title: p.title, sourceName: p.sourceName, platform: p.platform, status: p.status, url: p.url, total: totalsOf(p), recent };
    })
    .sort((a, b) => b.recent.clicks - a.recent.clicks || b.total.clicks - a.total.clicks);
  void forgetOldDays(posts);
  const sum = (k: "clicks" | "likes" | "shares") => [...perDay.values()].reduce((n, d) => n + d[k], 0);
  const allTime = (k: "clicks" | "likes" | "shares") => items.reduce((n, i) => n + i.total[k], 0);
  return {
    days: span,
    totals: { clicks: sum("clicks"), likes: sum("likes"), shares: sum("shares") },
    allTime: { clicks: allTime("clicks"), likes: allTime("likes"), shares: allTime("shares") },
    perDay: [...perDay.values()],
    items,
  };
}

/** Days older than KEEP_DAYS are dropped from the items (their totals stay) */
async function forgetOldDays(posts: IMediaPost[]): Promise<void> {
  const oldest = dayOf(new Date(Date.now() - KEEP_DAYS * 24 * 3600_000));
  for (const p of posts) {
    const old = Object.keys(p.engagement?.days ?? {}).filter((d) => d < oldest);
    if (!old.length) continue;
    await postsCollection().updateOne({ _id: p._id }, { $unset: Object.fromEntries(old.map((d) => [`engagement.days.${d}`, ""])) }).catch(() => undefined);
  }
}
