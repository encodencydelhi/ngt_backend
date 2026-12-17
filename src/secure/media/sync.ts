import type { IMediaFeedSettings, IMediaPost, MediaSourceRun, MediaStatus, MediaSyncRun } from "./model.ts";
import { logger } from "./deps.ts";
import { aiAvailable, judge, type AiInput, type AiVerdict } from "./ai.ts";
import { articleMeta, oEmbed, storeImage, youtubeDetails, youtubeThumbnail } from "./enrich.ts";
import { bingNews, facebook, findDirectLink, googleNews, instagram, podcasts, reddit, rssFeeds, youtubeChannels, youtubeSearch, type Candidate, type SourceResult } from "./sources.ts";
import { pushPosts, readFeedSettings, readPostKeys, readPosts, setFeedSettings, setPost, takeLease } from "./store.ts";

/** Runs fn over items, at most `size` at a time, keeping the order of the results */
async function pool<T, R>(items: T[], size: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); } };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
  return out;
}
const PARALLEL = 6;
import { runLinkCare } from "./links.ts";
import { DEFAULT_BRAND_TERMS, DEFAULT_OTHER_BRAND_TERMS, DEFAULT_SEARCH_QUERIES, brandLabel, brandMatches, ourMatches, cleanTitle, clip, guessLanguage, hasAny, titleFingerprint } from "./text.ts";

/**
 * Media Feed sync: reads every source switched on in Admin → Media Feed → Settings, keeps what is about us and
 * saves it. Runs by itself every few hours (startMediaFeedSchedule) and when an admin presses "Sync now".
 *
 * Nothing found goes on the website by itself: new items wait in "Review" until an admin approves them (unless an
 * admin switches auto-publish on in Settings). Before that, the sync keeps out what is not about us:
 *  - a partner channel's videos that do not name us; an article / video whose full text does not name us
 *  - blocked words and sources (Settings)
 *  - with the AI check on: items the AI says are not about us go to "Hidden" (still listed in the admin)
 * Something an admin hid, approved or edited is never changed back by a sync.
 */

const LEASE_MS = 15 * 60_000;
const MAX_NEW_PER_RUN = 80;

const hostOf = (url?: string) => {
  try {
    return url ? new URL(url).hostname.replace(/^www\./, "") : "";
  } catch {
    return "";
  }
};

function blockedReason(c: { rawTitle: string; summary?: string; sourceName?: string; url: string }, s: IMediaFeedSettings): string | undefined {
  const source = hasAny(`${c.sourceName ?? ""} ${hostOf(c.url)}`, s.blockedSources ?? []);
  if (source) return `Blocked source: ${source}`;
  const word = hasAny(`${c.rawTitle} ${c.summary ?? ""}`, s.blockedTerms ?? []);
  if (word) return `Blocked word: ${word}`;
  return undefined;
}

async function runSource(key: string, fn: () => Promise<SourceResult>): Promise<{ run: MediaSourceRun; items: Candidate[] }> {
  try {
    const result = await fn();
    return { run: { key, ok: true, found: result.items.length, added: 0, skipped: result.skipped }, items: result.items };
  } catch (error) {
    logger.warn(`[mediaFeed] ${key}: ${(error as Error).message}`);
    return { run: { key, ok: false, found: 0, added: 0, error: clip((error as Error).message, 280) }, items: [] };
  }
}

export interface Prepared {
  c: Candidate;
  doc: Partial<IMediaPost>;
  checkedText: string;
  readFully: boolean;
  /** the sister brand's names found in it */
  otherMatches: string[];
}

const channelOf = (p: Pick<IMediaPost, "sourceUrl">) => p.sourceUrl?.match(/\/channel\/(UC[\w-]{22})/)?.[1];

/**
 * Items still waiting for review (found by the sync, no admin decision or edit yet) that now fall outside this website:
 * only about the sister brand, or from a YouTube channel that is no longer ours here. They are hidden with the reason,
 * never deleted, so the admin can still bring one back. Returns how many were hidden.
 */
/** YouTube items saved without their channel's name (it decides TV & Video vs Social): filled in, 30 per run */
async function fillChannelNames(posts: IMediaPost[]): Promise<number> {
  const missing = posts.filter((p) => p.platform === "youtube" && !p.sourceName && !(p.edited ?? []).includes("sourceName") && p.status !== "hidden").slice(0, 30);
  const done = await pool(missing, PARALLEL, async (p) => {
    const name = (await oEmbed(p.videoId ? `https://www.youtube.com/watch?v=${p.videoId}` : p.url))?.authorName?.trim();
    return Boolean(name && (await setPost(String(p._id), { sourceName: clip(name!, 120) })));
  });
  return done.filter(Boolean).length;
}

async function hideSisterBrandOnly(posts: IMediaPost[], terms: string[], otherTerms: string[], ownIds: string[]): Promise<number> {
  let hidden = 0;
  for (const p of posts) {
    if (p.origin !== "auto" || p.decidedBy || (p.edited ?? []).length) continue;
    const text = [p.rawTitle, p.title, p.summary, p.sourceName].filter(Boolean).join("\n");
    const ours = ourMatches(text, terms).length > 0;
    // hidden by the sync for not naming us, but a newer rule finds us in it ("मोक्ष सेवा" with Namo Gange): back to review
    if (p.status === "hidden" && ours && /^Our name is not/.test(p.reason ?? "")) {
      if (await setPost(String(p._id), { status: "review", reason: "Names us: approve it to show it on the website.", brandMatches: ourMatches(text, terms) })) hidden++;
      continue;
    }
    if (p.status !== "review") continue;
    const theirs = brandMatches(text, otherTerms);
    const channel = p.platform === "youtube" ? channelOf(p) : undefined;
    const fromOurChannel = p.official && (!channel || ownIds.includes(channel));
    let reason = "";
    if (p.official && !fromOurChannel && !ours) reason = "From a channel that is not ours on this website (Settings › YouTube channels).";
    else if (!fromOurChannel && !ours && theirs.length) reason = `Only about ${theirs[0]}: it belongs on their website. Bring it back if it is a joint story.`;
    // found by a search, but our name is nowhere in it, not even in the full article read when it was found
    else if (!p.official && !ours && !brandMatches((p.brandMatches ?? []).join(" "), terms).length) reason = "Our name is not in it (title, text or the full article): not about us. Bring it back if it is.";
    if (!reason) continue;
    if (await setPost(String(p._id), { status: "hidden", reason })) hidden++;
  }
  return hidden;
}

/** One run. Returns the run's record (also saved on the settings). Never throws. */
export async function runMediaSync(trigger: MediaSyncRun["trigger"]): Promise<MediaSyncRun> {
  const run: MediaSyncRun = { startedAt: new Date(), trigger, ok: false, added: 0, updated: 0, published: 0, review: 0, sources: [] };
  const s = await readFeedSettings();
  if (!(await takeLease(LEASE_MS))) {
    run.error = "A sync is already running. Try again in a few minutes.";
    return run;
  }

  try {
    const now = new Date();
    const terms = s.brandTerms?.length ? s.brandTerms : DEFAULT_BRAND_TERMS;
    const queries = (s.searchQueries?.length ? s.searchQueries : DEFAULT_SEARCH_QUERIES).slice(0, 6);
    const ownIds = (s.youtubeChannels ?? []).map((c) => c.channelId);
    const otherTerms = s.otherBrandTerms ?? DEFAULT_OTHER_BRAND_TERMS;
    const on = s.sources;

    // items still waiting for review that a sister-brand rule now leaves out are hidden, with the reason
    // The saved items come from the server's kept copy (reading them all from the database is the slow part).
    // The sister-brand rule runs again only when those rules have changed.
    const rules = JSON.stringify([terms, otherTerms, ownIds]);
    const storedRules = (s as { appliedRules?: string }).appliedRules;
    if (storedRules !== rules) {
      run.updated += await hideSisterBrandOnly(await readPosts(), terms, otherTerms, ownIds);
      await setFeedSettings({ appliedRules: rules });
    }
    const saved = await readPosts();
    run.updated += await fillChannelNames(saved);

    const jobs: [string, boolean, () => Promise<SourceResult>][] = [
      ["youtube-channel", on.youtubeChannels, () => youtubeChannels(s.youtubeChannels ?? [])],
      ["youtube-search", on.youtubeSearch, () => youtubeSearch(queries, ownIds)],
      ["google-news", on.googleNews, () => googleNews(queries)],
      ["bing-news", on.bingNews, () => bingNews(queries)],
      ["instagram", on.instagram, () => instagram(s)],
      ["facebook", on.facebook, () => facebook(s)],
      ["reddit", on.reddit, () => reddit(queries)],
      ["podcasts", on.podcasts !== false, () => podcasts(queries)],
      ["rss", on.rss !== false, () => rssFeeds(s.rssFeeds ?? [])],
    ];
    const results = await Promise.all(jobs.filter(([, enabled]) => enabled).map(([key, , fn]) => runSource(key, fn)));
    run.sources = results.map((r) => r.run);

    // one candidate per story: same key, or (news) the same headline from Google and Bing; the one with a picture wins
    const minDate = Date.now() - (s.maxAgeDays || 730) * 864e5;
    const byKey = new Map<string, Candidate>();
    const newsTitles = new Set<string>();
    const all = results.flatMap((r) => r.items).sort((a, b) => Number(Boolean(b.image)) - Number(Boolean(a.image)) || Number(b.official) - Number(a.official));
    for (const c of all) {
      if (!c.rawTitle?.trim() || (c.publishedAt && (Number.isNaN(c.publishedAt.getTime()) || c.publishedAt.getTime() < minDate))) continue;
      if (c.kind === "news") {
        const fp = titleFingerprint(cleanTitle(c.rawTitle, c.sourceName));
        if (newsTitles.has(fp)) continue;
        newsTitles.add(fp);
      }
      const prev = byKey.get(c.key);
      if (!prev) byKey.set(c.key, c);
      else if (c.official && !prev.official) byKey.set(c.key, { ...prev, ...c });
    }

    const savedByKey = new Map(saved.map((p) => [p.key, p]));
    const knownNews = new Set(saved.filter((p) => p.kind === "news").map((p) => titleFingerprint(cleanTitle(p.rawTitle || p.title, p.sourceName))));
    // items an admin deleted are never added again
    const deleted = new Set(s.deletedKeys ?? []);
    for (const k of deleted) if (k.startsWith("news:")) knownNews.add(k.slice(5));

    // already saved: a missing picture is filled in (nothing an admin changed is touched)
    await pool([...byKey], PARALLEL, async ([key, c]) => {
      const post = savedByKey.get(key);
      if (!post) return;
      const set: Record<string, unknown> = {};
      if (!post.image && c.image && !(post.edited ?? []).includes("image")) set.image = await storeImage(c.image, key);
      // an earlier copy to Cloudinary failed and the outside link was kept: try again (Instagram / Facebook links
      // expire within days, and the admin only shows pictures from Cloudinary)
      else if (post.image && /^https?:\/\//i.test(post.image) && !post.image.includes("res.cloudinary.com/") && !(post.edited ?? []).includes("image")) {
        const copy = await storeImage(c.image || post.image, key);
        if (copy?.includes("res.cloudinary.com/")) set.image = copy;
      }
      if (c.official && !post.official) set.official = true;
      // our own Instagram / Facebook posts: today's likes and comments (unless an admin wrote them)
      const stats = liveStats(c.stats);
      if (stats && !(post.edited ?? []).includes("stats") && JSON.stringify(stats) !== JSON.stringify(post.stats ?? {})) set.stats = stats;
      if (Object.keys(set).length && (await setPost(String(post._id), set))) run.updated++;
    });

    // new ones: details, our-name check, AI, then saved
    const fresh = [...byKey.values()].filter((c) => !savedByKey.has(c.key) && !deleted.has(c.key) && !(c.kind === "news" && knownNews.has(titleFingerprint(cleanTitle(c.rawTitle, c.sourceName)))));
    fresh.sort((a, b) => (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0));
    // each new item's details come from its own site: several at a time, in the same order
    const found = await pool(fresh.slice(0, MAX_NEW_PER_RUN).filter((c) => !blockedReason(c, s)), PARALLEL, (c) => prepare(c).catch(() => null));
    const prepared: Prepared[] = [];
    for (const p of found) {
      if (!p || blockedReason({ ...p.c, rawTitle: p.doc.rawTitle || p.c.rawTitle, sourceName: p.doc.sourceName }, s)) continue;
      p.doc.brandMatches = ourMatches(p.checkedText, terms);
      p.otherMatches = brandMatches(p.checkedText, otherTerms);
      prepared.push(p);
    }
    const kept = prepared.filter((p) => {
      const named = (p.doc.brandMatches ?? []).length > 0;
      if (p.c.official) return !p.c.onlyBrandMentions || named;
      // only about the sister brand: it belongs on their website, not ours (naming both of us = a collab, kept)
      if (!named && p.otherMatches.length) return false;
      // the whole article / description was read and does not name us: a search engine's loose match
      return named || !p.readFully;
    });

    const aiOn = Boolean(s.ai?.enabled && aiAvailable());
    const toJudge: AiInput[] = kept.filter((p) => !p.c.official).map((p) => ({ id: p.c.key, title: p.doc.rawTitle || p.c.rawTitle, source: p.doc.sourceName, text: clip(p.checkedText, 1500), url: p.c.url }));
    const verdicts: Map<string, AiVerdict> = aiOn ? await judge(toJudge, s) : new Map();

    // pictures go to Cloudinary several at a time
    const images = await pool(kept, PARALLEL, (p) => storeImage(p.doc.originalImage, p.c.key));
    const docs: Partial<IMediaPost>[] = [];
    for (const [i, p] of kept.entries()) {
      const v = verdicts.get(p.c.key);
      const decision = decide(p, v, aiOn, s);
      p.doc.status = decision.status;
      p.doc.reason = decision.reason;
      if (v) p.doc.aiVerdict = { relevant: v.relevant, tone: v.tone, note: v.note, at: new Date() };
      p.doc.image = images[i];
      p.doc.lastSeenAt = now;
      docs.push(p.doc);
      run.added++;
      if (decision.status === "published") run.published++;
      if (decision.status === "review") run.review++;
      const sourceRun = run.sources.find((r) => r.key === p.c.foundBy);
      if (sourceRun) sourceRun.added++;
    }
    // a parallel run may have saved some of them meanwhile: only the ones still missing
    const latestKeys = await readPostKeys();
    await pushPosts(docs.filter((d) => !latestKeys.has(d.key!)));

    // dead links and archive copies (a failure here never fails the sync)
    run.links = await runLinkCare().catch((error) => {
      logger.warn(`[mediaFeed] link check: ${(error as Error).message}`);
      return undefined;
    });
    run.ok = run.sources.some((r) => r.ok) || run.sources.length === 0;
  } catch (error) {
    run.error = clip((error as Error).message, 300);
    logger.error(`[mediaFeed] sync failed: ${run.error}`);
  } finally {
    run.finishedAt = new Date();
    await setFeedSettings({ lastRun: run, runningUntil: null }, { $push: { runs: { $each: [run], $slice: -20 } } } as never).catch(() => undefined);
  }
  return run;
}

/** The counts a platform gave (only the numbers it really has) */
function liveStats(stats?: Candidate["stats"]): Candidate["stats"] | undefined {
  if (!stats) return undefined;
  const out = Object.fromEntries(Object.entries(stats).filter(([, v]) => typeof v === "number")) as Candidate["stats"];
  return out && Object.keys(out).length ? out : undefined;
}

/** Fills in what the source left out and builds the item to save */
export async function prepare(c: Candidate): Promise<Prepared | null> {
  let rawTitle = c.rawTitle;
  let summary = c.summary;
  let sourceName = c.sourceName;
  let sourceUrl = c.sourceUrl;
  let publishedAt = c.publishedAt;
  let image = c.image;
  let url = c.url;
  let format = c.format;
  let durationSec = c.durationSec;
  let readFully = false;
  let articleText = "";

  if (c.platform === "youtube" && c.videoId) {
    const d = await youtubeDetails(c.videoId);
    rawTitle = d.title || rawTitle;
    summary = clip(d.description || summary, 900);
    // our channels keep the name written in Settings ("Moksha Sewa", not the channel's "Moksha sewa")
    sourceName = c.official ? sourceName || d.channelName : d.channelName || sourceName;
    // the channel's name decides TV & Video vs Social: when the watch page gave none, YouTube's oEmbed does
    if (!sourceName) sourceName = (await oEmbed(`https://www.youtube.com/watch?v=${c.videoId}`))?.authorName || undefined;
    if (d.channelId) sourceUrl = `https://www.youtube.com/channel/${d.channelId}`;
    publishedAt = d.publishedAt || publishedAt;
    durationSec = d.durationSec || durationSec;
    if (d.isShort) {
      format = "short";
      url = `https://www.youtube.com/shorts/${c.videoId}`;
    }
    readFully = Boolean(d.title);
    image = await youtubeThumbnail(c.videoId);
  } else if (c.kind === "news") {
    // a Google News link only opens in a browser: the same headline on Bing News gives the outlet's own link
    if (/news\.google\.com/.test(url)) {
      const direct = await findDirectLink(rawTitle, sourceName);
      if (direct) {
        url = direct.url;
        image = image || direct.image;
      }
    }
    const meta = /news\.google\.com/.test(url) ? null : await articleMeta(url);
    if (meta) {
      url = meta.finalUrl;
      image = image || meta.image;
      sourceName = sourceName || meta.siteName;
      publishedAt = publishedAt || meta.publishedAt;
      summary = summary || clip(meta.description, 600);
      articleText = meta.text;
      readFully = meta.text.length > 400;
    }
  }

  // Google sometimes gives the outlet as its address ("https://pradeshprakash.com"): its name then
  if (sourceName && /^https?:\/\//i.test(sourceName)) sourceName = hostOf(sourceName) || sourceName;
  const title = cleanTitle(rawTitle, sourceName);
  if (!title) return null;
  return {
    c,
    readFully,
    otherMatches: [],
    checkedText: [rawTitle, summary, articleText].filter(Boolean).join("\n"),
    doc: {
      kind: c.kind,
      platform: c.platform,
      format,
      key: c.key,
      url,
      videoId: c.videoId,
      title,
      rawTitle: clip(rawTitle, 500),
      summary: clip(summary, 1000) || undefined,
      sourceName: clip(sourceName, 120) || undefined,
      sourceUrl,
      language: guessLanguage(rawTitle),
      durationSec,
      originalImage: image,
      imageAlt: clip(title, 200),
      publishedAt: publishedAt && !Number.isNaN(publishedAt.getTime()) ? publishedAt : new Date(),
      official: c.official,
      stats: liveStats(c.stats),
      tab: "",
      origin: "auto",
      foundBy: c.foundBy,
      brandMatches: [],
      pinned: false,
      edited: [],
    },
  };
}

function decide(p: Prepared, verdict: AiVerdict | undefined, aiOn: boolean, s: IMediaFeedSettings): { status: MediaStatus; reason?: string } {
  const label = brandLabel(p.doc.brandMatches ?? []);
  const collab = (p.doc.brandMatches ?? []).length > 0 && p.otherMatches.length > 0;
  if (collab) p.doc.brandMatches = [...new Set([...(p.doc.brandMatches ?? []), ...p.otherMatches])];
  if (collab && !p.c.official) {
    if (aiOn && verdict && !verdict.relevant) return { status: "hidden", reason: `AI: not about us. ${verdict.note}`.trim() };
    return { status: "review", reason: `Collab: names both of us (${p.otherMatches[0]} too). Approve it if it is a joint story.` };
  }
  if (p.c.official) {
    // a partner channel's video: say which of us it is about ("Moksha Sewa")
    if (label && p.doc.sourceName && !p.doc.sourceName.toLowerCase().includes(label.toLowerCase())) p.doc.subtitle = label;
    return s.autoPublishOfficial ? { status: "published" } : { status: "review", reason: "Our own post: approve it to show it on the website." };
  }
  // found by a search, but our name is nowhere in it (a story about someone else that only shares a word): kept out of
  // the review list, hidden with the reason, so the admin can still bring it back from "Hidden"
  if (!(p.doc.brandMatches ?? []).length) {
    return {
      status: "hidden",
      reason: p.readFully ? "Our name is not in its text: not about us. Bring it back if it is." : "Our name is not in its title or summary (the full article could not be read). Bring it back if it is about us.",
    };
  }
  if (aiOn) {
    if (!verdict) return { status: "review", reason: "The AI check did not answer: please check it." };
    if (!verdict.relevant) return { status: "hidden", reason: `AI: not about us. ${verdict.note}`.trim() };
    if (verdict.tone === "negative") return { status: "review", reason: `AI: negative tone. ${verdict.note}`.trim() };
  }
  return s.autoPublishMentions ? { status: "published" } : { status: "review", reason: "Names us: approve it to show it on the website." };
}

/* ───────────── schedule ───────────── */

let timer: NodeJS.Timeout | undefined;

/** Checks every 15 minutes whether the next sync is due (Settings → every N hours); the first check 2 minutes after start */
export function startMediaFeedSchedule(): () => void {
  if (timer || process.env.MEDIA_FEED_SYNC === "off" || process.env.NODE_ENV === "test") return () => {};
  let stopped = false;
  const tick = async () => {
    try {
      const s = await readFeedSettings();
      if (stopped || !s.enabled) return;
      const last = s.lastRun?.startedAt ? new Date(s.lastRun.startedAt).getTime() : 0;
      if (Date.now() - last < (s.intervalHours || 6) * 36e5) return;
      const run = await runMediaSync(last ? "schedule" : "startup");
      if (run.added) logger.info(`[mediaFeed] sync: ${run.added} new (${run.review} waiting for approval)`);
    } catch (error) {
      logger.warn(`[mediaFeed] schedule: ${(error as Error).message}`);
    }
  };
  const initial = setTimeout(() => void tick(), 2 * 60_000);
  initial.unref?.();
  const interval = setInterval(() => void tick(), 15 * 60_000);
  timer = interval;
  interval.unref?.();
  return () => {
    stopped = true;
    clearTimeout(initial);
    clearInterval(interval);
    if (timer === interval) timer = undefined;
  };
}
