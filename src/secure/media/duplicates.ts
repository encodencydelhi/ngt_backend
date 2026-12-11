import type { IMediaPost } from "./model.ts";

/*
 * Admin → Media Feed: items that are the same story twice. The sync already keeps one item per exact link / video, but
 * the same story still comes in twice: a Google News link and the publisher's own, the AMP or mobile page, a link with
 * tracking bits, the same report on two pages of one site, or the admin adding by hand what the sync found.
 *
 * Two items are taken as the same when they share:
 *   - the link, once cleaned (https, no www / m. / amp, no tracking query, no trailing "/")
 *   - the YouTube video
 *   - the title, once cleaned ("… - Times of India" / "| Source" cut off, case and punctuation ignored), or a title
 *     whose words are nearly all the same (≥ 85 %, at least 6 words); never for two different YouTube videos
 * The admin can say "not a duplicate" for a pair (kept on both items: notDuplicateOf), and that pair is never shown again.
 *
 * In each group the item kept is the live one, else one an admin added, else the oldest; the others are marked as
 * duplicates of it, so the admin can hide them with one click.
 */

export interface DuplicateInfo {
  /** the item this one repeats (the one kept) */
  ofId: string;
  ofTitle: string;
  ofStatus: string;
  reason: "link" | "video" | "title";
}

const TRACKING = /^(utm_[a-z_]*|fbclid|gclid|igshid|si|feature|ref|ref_src|ref_url|share|s|mc_[a-z_]*|cmpid|ito|_ga)$/i;

export function cleanLink(raw: string): string {
  try {
    const u = new URL(raw.trim());
    let host = u.hostname.toLowerCase().replace(/^(www|m|mobile|amp)\./, "");
    if (host === "youtu.be") host = "youtube.com";
    let path = u.pathname.replace(/\/amp\/?$/i, "/").replace(/\.amp(\.html)?$/i, "$1").replace(/\/+$/, "");
    if (path.endsWith("/index.html")) path = path.slice(0, -"/index.html".length);
    const keep = [...u.searchParams.entries()].filter(([k]) => !TRACKING.test(k)).sort(([a], [b]) => a.localeCompare(b));
    const query = keep.length ? `?${keep.map(([k, v]) => `${k}=${v}`).join("&")}` : "";
    return `${host}${path.toLowerCase()}${query}`;
  } catch {
    return raw.trim().toLowerCase();
  }
}

const STOP = new Set(["the", "a", "an", "of", "to", "in", "on", "for", "and", "is", "at", "by", "with", "from", "ka", "ki", "ke", "me", "mein", "se", "hai", "aur"]);

/** "Moksha Voyage helps families – Times of India" → "moksha voyage helps families" */
export function cleanTitle(title: string, sourceName?: string): string {
  let t = String(title || "").toLowerCase();
  // the outlet's name at the end: "… - Source", "… | Source", "… — Source"
  t = t.replace(/\s+[-|–—:]\s+[^-|–—:]{2,60}$/, "");
  if (sourceName) t = t.replace(new RegExp(`\\b${sourceName.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "g"), "");
  return t
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const words = (t: string) => new Set(t.split(" ").filter((w) => w.length > 1 && !STOP.has(w)));

function similar(a: Set<string>, b: Set<string>): boolean {
  if (a.size < 6 || b.size < 6) return false;
  let both = 0;
  for (const w of a) if (b.has(w)) both++;
  return both / Math.max(a.size, b.size) >= 0.85;
}

/** The duplicates among the items: id → which item it repeats (only the items that repeat another) */
export function findDuplicates(posts: IMediaPost[]): Map<string, DuplicateInfo> {
  const ids = posts.map((p) => String(p._id));
  const parent = ids.map((_, i) => i);
  const reasonOf = new Map<number, DuplicateInfo["reason"]>();
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const notPair = (i: number, j: number) => {
    const a = posts[i] as IMediaPost & { notDuplicateOf?: string[] };
    const b = posts[j] as IMediaPost & { notDuplicateOf?: string[] };
    return Boolean(a.notDuplicateOf?.includes(ids[j]) || b.notDuplicateOf?.includes(ids[i]));
  };
  const join = (i: number, j: number, reason: DuplicateInfo["reason"]) => {
    if (i === j || notPair(i, j)) return;
    // two different YouTube videos are two items even with the same title (a channel often reuses one title for a
    // Short and the full video, or for several Shorts)
    const [vi, vj] = [posts[i].videoId, posts[j].videoId];
    if (reason === "title" && vi && vj && vi !== vj) return;
    const a = find(i);
    const b = find(j);
    if (a === b) return;
    parent[b] = a;
    if (!reasonOf.has(i)) reasonOf.set(i, reason);
    if (!reasonOf.has(j)) reasonOf.set(j, reason);
  };

  // exact matches by link / video / title
  const firstBy = new Map<string, number>();
  const link = (i: number, key: string, reason: DuplicateInfo["reason"]) => {
    if (!key) return;
    const seen = firstBy.get(key);
    if (seen === undefined) firstBy.set(key, i);
    else join(seen, i, reason);
  };
  const titleWords: Set<string>[] = [];
  posts.forEach((p, i) => {
    link(i, `link:${cleanLink(p.url)}`, "link");
    if (p.videoId) link(i, `video:${p.videoId}`, "video");
    const t = cleanTitle(p.rawTitle || p.title, p.sourceName);
    if (t.length >= 20) link(i, `title:${t}`, "title");
    titleWords[i] = words(cleanTitle(p.title, p.sourceName));
  });
  // nearly the same title (only items not already grouped with each other)
  for (let i = 0; i < posts.length; i++) {
    for (let j = i + 1; j < posts.length; j++) {
      if (find(i) !== find(j) && similar(titleWords[i], titleWords[j])) join(i, j, "title");
    }
  }

  const groups = new Map<number, number[]>();
  posts.forEach((_, i) => {
    const root = find(i);
    groups.set(root, [...(groups.get(root) ?? []), i]);
  });

  const rank = (p: IMediaPost) =>
    (p.status === "published" ? 0 : p.status === "review" ? 2 : 4) + (p.origin === "manual" ? 0 : 1);
  const out = new Map<string, DuplicateInfo>();
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    const keep = [...members].sort(
      (a, b) => rank(posts[a]) - rank(posts[b]) || new Date(posts[a].createdAt).getTime() - new Date(posts[b].createdAt).getTime(),
    )[0];
    for (const i of members) {
      if (i === keep) continue;
      out.set(ids[i], {
        ofId: ids[keep],
        ofTitle: posts[keep].title,
        ofStatus: posts[keep].status,
        reason: reasonOf.get(i) ?? "title",
      });
    }
  }
  return out;
}
