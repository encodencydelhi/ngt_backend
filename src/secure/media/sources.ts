import * as cheerio from "cheerio";
import type { MediaFormat, MediaKind, MediaPlatform, IMediaFeedSettings, MediaChannel } from "./model.ts";
import { cleanTitle, clip, decodeEntities, parseDuration, relativeDate, stripTags, titleFingerprint, urlKey } from "./text.ts";
import { runtimeEnv } from "../runtimeSettings.ts";
export interface Candidate {
  kind: MediaKind;
  platform: MediaPlatform;
  format: MediaFormat;
  key: string;
  url: string;
  videoId?: string;
  rawTitle: string;
  summary?: string;
  sourceName?: string;
  sourceUrl?: string;
  image?: string;
  publishedAt?: Date;
  durationSec?: number;
  official: boolean;
  foundBy: string;
  /** a YouTube channel that only counts videos naming us */
  onlyBrandMentions?: boolean;
  /** YouTube channel id of the uploader, when known */
  channelId?: string;
  /** found by searching our name: the brand words may be only in the full article */
  fromSearch?: boolean;
  /** likes, comments… as the platform gives them now (our own Instagram / Facebook posts) */
  stats?: { likes?: number; comments?: number; shares?: number; views?: number };
}

export interface SourceResult {
  key: string;
  items: Candidate[];
  skipped?: string;
}

export const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";

export async function getText(url: string, init: { headers?: Record<string, string>; timeoutMs?: number } = {}): Promise<string> {
  const res = await fetch(url, {
    headers: { "User-Agent": UA, "Accept-Language": "en-IN,en;q=0.9,hi;q=0.8", ...init.headers },
    signal: AbortSignal.timeout(init.timeoutMs ?? 20_000),
  });
  if (!res.ok) throw new Error(`${new URL(url).hostname} answered ${res.status}`);
  return res.text();
}

async function getJson<T>(url: string, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(url, { headers: { "User-Agent": UA, ...headers }, signal: AbortSignal.timeout(20_000) });
  const body = (await res.json().catch(() => null)) as T & { error?: { message?: string } | string };
  if (!res.ok) {
    const message = typeof body?.error === "string" ? body.error : body?.error?.message;
    throw new Error(`${new URL(url).hostname} answered ${res.status}${message ? `: ${message}` : ""}`);
  }
  return body;
}

const ytThumb = (id: string) => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
const youtubeCandidate = (id: string, extra: Partial<Candidate> & { rawTitle: string; foundBy: string; official: boolean }): Candidate => ({
  kind: "social",
  platform: "youtube",
  format: "video",
  key: `youtube:${id}`,
  url: `https://www.youtube.com/watch?v=${id}`,
  videoId: id,
  image: ytThumb(id),
  ...extra,
});

/* ───────────── YouTube: our channels (public RSS, no key) ───────────── */

export async function youtubeChannels(channels: MediaChannel[]): Promise<SourceResult> {
  const items: Candidate[] = [];
  const errors: string[] = [];
  for (const channel of channels.filter((c) => c.enabled && c.channelId)) {
    try {
      const xml = await getText(`https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channel.channelId)}`);
      const $ = cheerio.load(xml, { xml: true });
      $("entry").each((_, el) => {
        const entry = $(el);
        const id = entry.find("yt\\:videoId").text().trim();
        if (!id) return;
        items.push(
          youtubeCandidate(id, {
            rawTitle: entry.find("title").first().text().trim(),
            summary: clip(entry.find("media\\:description").text(), 900),
            sourceName: channel.name || entry.find("author > name").text().trim(),
            sourceUrl: `https://www.youtube.com/channel/${channel.channelId}`,
            image: entry.find("media\\:thumbnail").attr("url") || ytThumb(id),
            publishedAt: new Date(entry.find("published").text().trim()),
            official: channel.official,
            onlyBrandMentions: channel.onlyBrandMentions,
            channelId: channel.channelId,
            foundBy: "youtube-channel",
          }),
        );
      });
    } catch (error) {
      errors.push(`${channel.name}: ${(error as Error).message}`);
    }
  }
  if (errors.length && !items.length) throw new Error(errors.join("; "));
  return { key: "youtube-channel", items };
}

/* ───────────── YouTube: others' videos about us ───────────── */

type YouTubeRun = { text: string; navigationEndpoint?: { browseEndpoint?: { browseId?: string } } };
type YouTubeText = { simpleText?: string; runs?: YouTubeRun[] };
type YouTubeResult = { id?: { videoId?: string }; snippet?: { title?: string; description?: string; channelId?: string; channelTitle?: string; publishedAt?: string } };
type YouTubeRenderer = { videoId?: string; ownerText?: YouTubeText; title?: YouTubeText; detailedMetadataSnippets?: { snippetText?: YouTubeText }[];
  publishedTimeText?: YouTubeText; lengthText?: YouTubeText };
type ShortsRenderer = { onTap?: { innertubeCommand?: { reelWatchEndpoint?: { videoId?: string } } }; entityId?: string;
  overlayMetadata?: { primaryText?: { content?: string } }; accessibilityText?: string };

type RedditPost = { permalink?: string; over_18?: boolean; preview?: { images?: { source?: { url?: string } }[] }; id: string;
  title?: string; selftext?: string; subreddit_name_prefixed?: string; thumbnail?: string; created_utc?: number };
type MetaAccount = { id: string; name?: string; access_token?: string; instagram_business_account?: { id?: string; username?: string } };
type InstagramPost = { id: string; permalink: string; media_product_type?: string; media_type?: string; caption?: string; username?: string;
  thumbnail_url?: string; media_url?: string; timestamp?: string; like_count?: number; comments_count?: number };
type FacebookPost = { id: string; permalink_url: string; message?: string; full_picture?: string; from?: { name?: string }; created_time?: string;
  reactions?: { summary?: { total_count?: number } }; comments?: { summary?: { total_count?: number } }; shares?: { count?: number } };
type PodcastResult = { trackId?: number; trackViewUrl?: string; trackName?: string; description?: string; shortDescription?: string;
  collectionName?: string; collectionViewUrl?: string; artworkUrl600?: string; artworkUrl160?: string; releaseDate?: string; trackTimeMillis?: number };

/** Every object with the given key, anywhere in a JSON tree */
function collect<T extends object>(node: unknown, key: string, out: T[] = []): T[] {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const child of node) collect(child, key, out);
    return out;
  }
  for (const [k, v] of Object.entries(node)) {
    if (k === key && v && typeof v === "object") out.push(v as T);
    else collect(v, key, out);
  }
  return out;
}

const runsText = (value: YouTubeText | undefined) => value?.simpleText ?? value?.runs?.map((r) => r.text).join("") ?? "";

/** YouTube search, newest first. With YOUTUBE_API_KEY the Data API; without, the public results page */
export async function youtubeSearch(queries: string[], ownChannelIds: string[]): Promise<SourceResult> {
  const items: Candidate[] = [];
  const key = runtimeEnv("YOUTUBE_API_KEY");
  for (const query of queries) {
    if (key) {
      const url = new URL("https://www.googleapis.com/youtube/v3/search");
      url.search = new URLSearchParams({ part: "snippet", type: "video", q: query, order: "date", maxResults: "25", regionCode: "IN", key }).toString();
      const data = await getJson<{ items?: YouTubeResult[] }>(url.toString());
      for (const row of data.items ?? []) {
        const id = row.id?.videoId;
        const s = row.snippet ?? {};
        if (!id || ownChannelIds.includes(s.channelId as string)) continue;
        items.push(
          youtubeCandidate(id, {
            rawTitle: decodeEntities(s.title ?? ""),
            summary: clip(s.description, 900),
            sourceName: s.channelTitle,
            sourceUrl: s.channelId ? `https://www.youtube.com/channel/${s.channelId}` : undefined,
            publishedAt: s.publishedAt ? new Date(s.publishedAt) : undefined,
            channelId: s.channelId,
            official: false,
            fromSearch: true,
            foundBy: "youtube-search",
          }),
        );
      }
      continue;
    }
    // sp=CAI%3D: sorted by upload date
    const html = await getText(`https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&sp=CAI%253D`);
    const match = html.match(/var ytInitialData = (\{.*?\});<\/script>/s);
    if (!match) throw new Error("YouTube search page changed (no results data). Add YOUTUBE_API_KEY to the server's .env.");
    const data: unknown = JSON.parse(match[1]);
    for (const v of collect<YouTubeRenderer>(data, "videoRenderer")) {
      const id = v.videoId as string | undefined;
      if (!id) continue;
      const owner = v.ownerText?.runs?.[0];
      const channelId = owner?.navigationEndpoint?.browseEndpoint?.browseId as string | undefined;
      if (channelId && ownChannelIds.includes(channelId)) continue;
      items.push(
        youtubeCandidate(id, {
          rawTitle: runsText(v.title),
          summary: clip(v.detailedMetadataSnippets?.map((d) => runsText(d.snippetText)).join(" "), 900),
          sourceName: owner?.text,
          sourceUrl: channelId ? `https://www.youtube.com/channel/${channelId}` : undefined,
          publishedAt: relativeDate(runsText(v.publishedTimeText)),
          durationSec: parseDuration(runsText(v.lengthText)),
          channelId,
          official: false,
          fromSearch: true,
          foundBy: "youtube-search",
        }),
      );
    }
    for (const s of collect<ShortsRenderer>(data, "shortsLockupViewModel")) {
      const id = (s.onTap?.innertubeCommand?.reelWatchEndpoint?.videoId ?? String(s.entityId ?? "").replace("shorts-shelf-item-", "")) as string;
      if (!/^[\w-]{11}$/.test(id)) continue;
      const title = String(s.overlayMetadata?.primaryText?.content ?? s.accessibilityText ?? "").replace(/,\s*[\d.,]+[KMB]?\s+views?.*$/i, "");
      items.push(youtubeCandidate(id, { rawTitle: title, format: "short", url: `https://www.youtube.com/shorts/${id}`, official: false, fromSearch: true, foundBy: "youtube-search" }));
    }
  }
  return { key: "youtube-search", items };
}

/* ───────────── News: Google News and Bing News (public RSS, no key) ───────────── */

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** One Google News feed; null when it still answers 429 after waiting once (up to a minute, as it asks) */
async function googleNewsFeed(url: string): Promise<string | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(url, {
      headers: { "User-Agent": UA, "Accept-Language": "en-IN,en;q=0.9,hi;q=0.8" },
      signal: AbortSignal.timeout(20_000),
    });
    if (res.ok) return res.text();
    if (res.status !== 429 && res.status !== 503) throw new Error(`news.google.com answered ${res.status}`);
    if (attempt === 0) await sleep(Math.min(Math.max(Number(res.headers.get("retry-after")) || 20, 5), 60) * 1000);
  }
  return null;
}

export async function googleNews(queries: string[]): Promise<SourceResult> {
  const items: Candidate[] = [];
  const editions = [
    { hl: "en-IN", gl: "IN", ceid: "IN:en" },
    { hl: "hi", gl: "IN", ceid: "IN:hi" },
  ];
  let asked = 0;
  for (const query of queries) {
    for (const ed of editions) {
      // Google News answers 429 (too many requests) when asked too fast: a pause between searches, one retry after
      // the wait it asks for, and when it still says no, the items found so far are kept (the next sync tries again)
      if (asked++) await sleep(2_500);
      const xml = await googleNewsFeed(`https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=${ed.hl}&gl=${ed.gl}&ceid=${ed.ceid}`);
      if (xml === null) {
        if (items.length) return { key: "google-news", items };
        throw new Error("Google News is busy: it asked this server to wait (too many requests). Nothing to do: the next sync tries again.");
      }
      const $ = cheerio.load(xml, { xml: true });
      $("item").each((_, el) => {
        const item = $(el);
        const link = item.find("link").text().trim();
        const source = item.find("source");
        if (!link) return;
        items.push({
          kind: "news",
          platform: "news",
          format: "article",
          key: urlKey(link),
          url: link,
          rawTitle: item.find("title").text().trim(),
          sourceName: source.text().trim() || undefined,
          sourceUrl: source.attr("url") || undefined,
          publishedAt: item.find("pubDate").text() ? new Date(item.find("pubDate").text()) : undefined,
          official: false,
          fromSearch: true,
          foundBy: "google-news",
        });
      });
    }
  }
  return { key: "google-news", items };
}

export async function bingNews(queries: string[]): Promise<SourceResult> {
  const items: Candidate[] = [];
  for (const query of queries) {
    const xml = await getText(`https://www.bing.com/news/search?q=${encodeURIComponent(query)}&format=rss&setlang=en-IN&cc=IN`);
    const $ = cheerio.load(xml, { xml: true });
    $("item").each((_, el) => {
      const item = $(el);
      const click = item.find("link").text().trim();
      let url = click;
      try {
        url = new URL(click).searchParams.get("url") || click;
      } catch {
        /* keep the click link */
      }
      if (!url) return;
      const image = item.find("News\\:Image").text().trim();
      items.push({
        kind: "news",
        platform: "news",
        format: "article",
        key: urlKey(url),
        url,
        rawTitle: item.find("title").text().trim(),
        summary: clip(stripTags(item.find("description").text()), 600),
        // "Mint on MSN": the outlet is Mint
        sourceName: item.find("News\\:Source").text().trim().replace(/\s+on MSN$/i, "") || undefined,
        image: image ? image.replace(/^http:/, "https:").replace(/&pid=News$/, "&pid=News&w=640&h=360&c=7") : undefined,
        publishedAt: item.find("pubDate").text() ? new Date(item.find("pubDate").text()) : undefined,
        official: false,
        fromSearch: true,
        foundBy: "bing-news",
      });
    });
  }
  return { key: "bing-news", items };
}

/**
 * A Google News headline's own link (Google's links open only in a browser): the same headline searched on Bing
 * News, kept only when most of its words match.
 */
export async function findDirectLink(rawTitle: string, sourceName?: string): Promise<{ url: string; image?: string } | null> {
  const title = cleanTitle(rawTitle, sourceName);
  const words = new Set(titleFingerprint(title).split(" ").filter(Boolean));
  if (words.size < 3) return null;
  try {
    const found = await bingNews([`"${title.slice(0, 120)}"`]);
    const again = found.items.length ? found : await bingNews([title.slice(0, 120)]);
    let best: { url: string; image?: string; score: number } | null = null;
    for (const item of again.items) {
      const other = titleFingerprint(cleanTitle(item.rawTitle, item.sourceName)).split(" ");
      const score = other.filter((w) => words.has(w)).length / words.size;
      if (score >= 0.7 && (!best || score > best.score)) best = { url: item.url, image: item.image, score };
    }
    return best && !/bing\.com|news\.google\.com/.test(best.url) ? { url: best.url, image: best.image } : null;
  } catch {
    return null;
  }
}

/* ───────────── Reddit (free app keys: reddit.com/prefs/apps → "script") ───────────── */

// Reddit asks every app to name itself: "platform:app id:version (by /u/username)"
const redditAgent = () => `web:ngt-media-feed:1.0${runtimeEnv("REDDIT_USERNAME") ? ` (by /u/${runtimeEnv("REDDIT_USERNAME")})` : ""}`;

/** An app-only Reddit token from the app's keys (read-only: it can search, never post) */
export async function redditLogin(): Promise<string | null> {
  const id = runtimeEnv("REDDIT_CLIENT_ID");
  const secret = runtimeEnv("REDDIT_CLIENT_SECRET");
  if (!id || !secret) return null;
  const tokenRes = await fetch("https://www.reddit.com/api/v1/access_token", {
    method: "POST",
    headers: { Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`, "Content-Type": "application/x-www-form-urlencoded", "User-Agent": redditAgent() },
    body: "grant_type=client_credentials",
    signal: AbortSignal.timeout(15_000),
  });
  const token = ((await tokenRes.json().catch(() => ({}))) as { access_token?: string }).access_token;
  if (!token) throw new Error(`Reddit login failed (${tokenRes.status}). Check REDDIT_CLIENT_ID / REDDIT_CLIENT_SECRET (the app must be a "script" app, and approved if Reddit asked for approval).`);
  return token;
}

export async function reddit(queries: string[]): Promise<SourceResult> {
  const token = await redditLogin();
  if (!token) return { key: "reddit", items: [], skipped: "Not connected yet: needs free Reddit app keys (REDDIT_CLIENT_ID and REDDIT_CLIENT_SECRET in the server's .env, from reddit.com/prefs/apps)." };
  const items: Candidate[] = [];
  for (const query of queries) {
    const data = await getJson<{ data?: { children?: { data: RedditPost }[] } }>(
      `https://oauth.reddit.com/search?q=${encodeURIComponent(query)}&sort=new&limit=50&type=link`,
      { Authorization: `Bearer ${token}`, "User-Agent": redditAgent() },
    );
    for (const { data: p } of data.data?.children ?? []) {
      if (!p?.permalink || p.over_18) continue;
      const preview = (p.preview?.images?.[0]?.source?.url as string | undefined)?.replace(/&amp;/g, "&");
      items.push({
        kind: "social",
        platform: "reddit",
        format: "thread",
        key: `reddit:${p.id}`,
        url: `https://www.reddit.com${p.permalink}`,
        rawTitle: decodeEntities(p.title ?? ""),
        summary: clip(p.selftext, 900),
        sourceName: p.subreddit_name_prefixed,
        sourceUrl: `https://www.reddit.com/${p.subreddit_name_prefixed}`,
        image: preview || (/^https?:/.test(p.thumbnail ?? "") ? p.thumbnail : undefined),
        publishedAt: p.created_utc ? new Date(p.created_utc * 1000) : undefined,
        official: false,
        fromSearch: true,
        foundBy: "reddit",
      });
    }
  }
  return { key: "reddit", items };
}

/* ───────────── Instagram / Facebook: our accounts (Meta Graph API page token) ───────────── */

const GRAPH = "https://graph.facebook.com/v21.0";
const metaUrl = (path: string, params: Record<string, string>, token: string) =>
  `${GRAPH}/${path}?${new URLSearchParams({ ...params, access_token: token }).toString()}`;

export interface MetaAccounts {
  page?: { id: string; name: string };
  instagram?: { id: string; username?: string };
  error?: string;
}

type MetaPage = { id: string; name: string; token?: string; instagram?: { id: string; username?: string } };
let metaCache: { token: string; at: number; pages: MetaPage[]; error?: string } | null = null;

/** The pages a token opens: a user / system-user token lists its pages (each with its own page token); a page token is the page */
async function metaPages(token: string): Promise<{ pages: MetaPage[]; error?: string }> {
  const ig = "instagram_business_account{id,username}";
  try {
    const list = await getJson<{ data?: MetaAccount[] }>(metaUrl("me/accounts", { fields: `id,name,access_token,${ig}`, limit: "50" }, token));
    if (list.data?.length) {
      return {
        pages: list.data.map((p) => ({
          id: String(p.id),
          name: String(p.name ?? ""),
          token: p.access_token,
          instagram: p.instagram_business_account?.id ? { id: String(p.instagram_business_account.id), username: p.instagram_business_account.username } : undefined,
        })),
      };
    }
  } catch {
    // a page token has no /me/accounts: it is the page itself
  }
  try {
    const me = await getJson<MetaAccount>(metaUrl("me", { fields: `id,name,${ig}` }, token));
    const instagram = me.instagram_business_account?.id ? { id: String(me.instagram_business_account.id), username: me.instagram_business_account.username } : undefined;
    return { pages: [{ id: String(me.id), name: String(me.name ?? ""), token, instagram }] };
  } catch (error) {
    return { pages: [], error: metaError((error as Error).message) };
  }
}

/**
 * What META_ACCESS_TOKEN opens: our Facebook page and the Instagram professional account linked to it. The ids written in
 * Settings pick the page / account (when the token opens several); left empty, the token's (first) page is used, so only
 * the token is needed. `token` is the page's own token, for the server only (never sent to a browser).
 */
export async function metaAccounts(settings: Pick<IMediaFeedSettings, "facebookPageId" | "instagramUserId">, fresh = false): Promise<MetaAccounts & { token?: string }> {
  const token = runtimeEnv("META_ACCESS_TOKEN");
  if (!token) return { error: "No Meta token yet: META_ACCESS_TOKEN in the server's .env is empty." };
  if (fresh || !metaCache || metaCache.token !== token || Date.now() - metaCache.at > 6 * 3600e3) {
    metaCache = { token, at: Date.now(), ...(await metaPages(token)) };
  }
  const { pages, error } = metaCache;
  if (!pages.length) return { error: error || "This token opens no Facebook page. Give it pages_show_list and our page." };
  const wantPage = settings.facebookPageId?.trim();
  const wantIg = settings.instagramUserId?.trim();
  const page = (wantPage && pages.find((p) => p.id === wantPage)) || (wantIg && pages.find((p) => p.instagram?.id === wantIg)) || pages[0];
  if (wantPage && page.id !== wantPage) return { error: `This token does not open the Facebook page id ${wantPage} written in Settings (it opens: ${pages.map((p) => p.name || p.id).join(", ")}). Clear the id or fix it.` };
  return {
    page: { id: page.id, name: page.name },
    instagram: wantIg && page.instagram?.id !== wantIg ? { id: wantIg } : page.instagram,
    token: page.token || token,
  };
}

function metaError(message: string): string {
  if (/expired|code.?190|OAuthException|Invalid OAuth|Cannot parse access token/i.test(message))
    return `The Meta token in META_ACCESS_TOKEN does not work (${clip(message.replace(/^graph\.facebook\.com answered \d+: /, ""), 160)}). Copy the page token again (Settings › Connect every platform › Instagram + Facebook) and restart the server.`;
  if (/instagram_business_account|nonexisting field/i.test(message))
    return "META_ACCESS_TOKEN is a user token, not a page token. Use the page token (Graph API Explorer → User or Page → the Namo Gange Trust page).";
  return clip(message, 240);
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

export async function instagram(settings: IMediaFeedSettings): Promise<SourceResult> {
  const token = runtimeEnv("META_ACCESS_TOKEN");
  if (!token) return { key: "instagram", items: [], skipped: "Not connected yet: needs a Meta page token (META_ACCESS_TOKEN in the server's .env). Until then, add Instagram posts with “Add with full details”." };
  const accounts = await metaAccounts(settings);
  if (!accounts.instagram) {
    if (accounts.error) throw new Error(accounts.error);
    return { key: "instagram", items: [], skipped: "The Facebook page has no Instagram professional account linked (Instagram app → Settings → Account type → Professional, then link it to the Facebook page)." };
  }
  const data = await getJson<{ data?: InstagramPost[] }>(
    metaUrl(`${encodeURIComponent(accounts.instagram.id)}/media`, { fields: "id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,username,like_count,comments_count", limit: "50" }, accounts.token ?? token),
  ).catch((error: Error) => Promise.reject(new Error(metaError(error.message))));
  const items: Candidate[] = (data.data ?? []).filter((m) => m.permalink).map((m) => ({
    kind: "social",
    platform: "instagram",
    format: m.media_product_type === "REELS" || m.media_type === "VIDEO" ? "short" : "post",
    key: `instagram:${m.id}`,
    url: m.permalink,
    rawTitle: clip(String(m.caption ?? "").split("\n")[0], 200) || "Instagram post",
    summary: clip(m.caption, 900),
    sourceName: m.username ? `@${m.username}` : "Instagram",
    sourceUrl: m.username ? `https://www.instagram.com/${m.username}/` : undefined,
    image: m.thumbnail_url || m.media_url,
    publishedAt: m.timestamp ? new Date(m.timestamp) : undefined,
    official: true,
    foundBy: "instagram",
    stats: { likes: num(m.like_count), comments: num(m.comments_count) },
  }));
  return { key: "instagram", items };
}

export async function facebook(settings: IMediaFeedSettings): Promise<SourceResult> {
  const token = runtimeEnv("META_ACCESS_TOKEN");
  if (!token) return { key: "facebook", items: [], skipped: "Not connected yet: needs a Meta page token (META_ACCESS_TOKEN in the server's .env). Until then, add Facebook posts with “Add with full details”." };
  const accounts = await metaAccounts(settings);
  if (!accounts.page) throw new Error(accounts.error || "Could not find the Facebook page for this token.");
  const data = await getJson<{ data?: FacebookPost[] }>(
    metaUrl(
      `${encodeURIComponent(accounts.page.id)}/published_posts`,
      { fields: "id,message,full_picture,permalink_url,created_time,from,shares,reactions.summary(true).limit(0),comments.summary(true).limit(0)", limit: "50" },
      accounts.token ?? token,
    ),
  ).catch((error: Error) => Promise.reject(new Error(metaError(error.message))));
  const items: Candidate[] = (data.data ?? []).filter((p) => p.permalink_url && (p.message || p.full_picture)).map((p) => ({
    kind: "social",
    platform: "facebook",
    format: /\/(reel|videos?)\//.test(p.permalink_url) ? "short" : "post",
    key: `facebook:${p.id}`,
    url: p.permalink_url,
    rawTitle: clip(String(p.message ?? "").split("\n")[0], 200) || "Facebook post",
    summary: clip(p.message, 900),
    sourceName: p.from?.name || accounts.page?.name || "Facebook",
    image: p.full_picture,
    publishedAt: p.created_time ? new Date(p.created_time) : undefined,
    official: true,
    foundBy: "facebook",
    stats: { likes: num(p.reactions?.summary?.total_count), comments: num(p.comments?.summary?.total_count), shares: num(p.shares?.count) },
  }));
  return { key: "facebook", items };
}

/**
 * An Instagram / Facebook link an admin pastes: the same post among our own account's latest 50 (Meta Graph API, the
 * page token), so it gets its caption, picture, date and counts. Instagram and Facebook show a logged-out reader no
 * details, so without this the item had only "Instagram reel". Null when it is not ours, older, or Meta is not connected.
 */
export async function metaPostForLink(url: string, settings: IMediaFeedSettings): Promise<Candidate | null> {
  if (!runtimeEnv("META_ACCESS_TOKEN")) return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^(www|m|mobile|web)\./, "");
  const path = (p: string) => p.replace(/\/+$/, "").toLowerCase();
  try {
    if (host.endsWith("instagram.com")) {
      const code = u.pathname.match(/\/(?:p|reels?|tv)\/([A-Za-z0-9_-]+)/)?.[1];
      if (!code) return null;
      const { items } = await instagram(settings);
      return items.find((c) => c.url.includes(`/${code}/`) || c.url.endsWith(`/${code}`)) ?? null;
    }
    if (host.endsWith("facebook.com") || host === "fb.watch") {
      const { items } = await facebook(settings);
      const want = path(u.pathname);
      // the post's number, from /posts/123, /videos/123, /reel/123, ?story_fbid=123 or ?v=123
      const number = u.pathname.match(/\/(?:posts|videos|reel|permalink)\/(\d{6,})/)?.[1] || u.searchParams.get("story_fbid") || u.searchParams.get("v") || u.searchParams.get("fbid");
      return (
        items.find((c) => {
          const theirs = new URL(c.url);
          return path(theirs.pathname) === want || (number && (c.key.endsWith(`_${number}`) || c.url.includes(number)));
        }) ?? null
      );
    }
  } catch {
    // Meta not reachable or the token does not work: the link is still added, with what could be read
  }
  return null;
}

/* ───────────── Podcasts: Apple Podcasts search (public, no key; also lists most Spotify / YouTube podcasts) ───────────── */

export async function podcasts(queries: string[]): Promise<SourceResult> {
  const items: Candidate[] = [];
  for (const query of queries) {
    const term = query.replace(/"/g, "").trim();
    if (!term) continue;
    const data = await getJson<{ results?: PodcastResult[] }>(
      `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&media=podcast&entity=podcastEpisode&limit=50&country=IN`,
    );
    for (const e of data.results ?? []) {
      if (!e.trackId || !e.trackViewUrl) continue;
      items.push({
        kind: "social",
        platform: "podcast",
        format: "post",
        key: `podcast:${e.trackId}`,
        url: e.trackViewUrl,
        rawTitle: String(e.trackName ?? ""),
        summary: clip(stripTags(String(e.description ?? e.shortDescription ?? "")), 900),
        sourceName: e.collectionName,
        sourceUrl: e.collectionViewUrl,
        image: e.artworkUrl600 || e.artworkUrl160,
        publishedAt: e.releaseDate ? new Date(e.releaseDate) : undefined,
        durationSec: e.trackTimeMillis ? Math.round(Number(e.trackTimeMillis) / 1000) : undefined,
        official: false,
        fromSearch: true,
        foundBy: "podcasts",
      });
    }
  }
  return { key: "podcasts", items };
}

/* ───────────── RSS / Atom feeds the admin adds (Google Alerts, a paper's section, a podcast's feed, a blog) ───────────── */

/** Google Alerts links go through google.com/url?url=…: the story's own link */
function unwrapLink(raw: string): string {
  try {
    const u = new URL(raw);
    if (/(^|\.)google\.[a-z.]+$/.test(u.hostname) && u.pathname === "/url") return u.searchParams.get("url") || u.searchParams.get("q") || raw;
  } catch {
    /* keep it */
  }
  return raw;
}

/**
 * rss.app gives a feed several links: the embed / wall / widget ones (rss.app/embed/v1/wall/<id>) are web pages,
 * only rss.app/feeds/<id>.xml is the feed. Whichever was pasted, read the feed.
 */
export function rssFeedUrl(link: string): string {
  try {
    const u = new URL(link.trim());
    if (!/(^|\.)rss\.app$/i.test(u.hostname) || /\.(xml|json)$/i.test(u.pathname)) return link.trim();
    const id = u.pathname.split("/").filter(Boolean).pop() ?? "";
    return /^[A-Za-z0-9]{10,}$/.test(id) ? `https://rss.app/feeds/${id}.xml` : link.trim();
  } catch {
    return link.trim();
  }
}

export async function rssFeeds(feeds: string[]): Promise<SourceResult> {
  const list = feeds.map(rssFeedUrl).filter((f) => /^https?:\/\//i.test(f));
  if (!list.length) return { key: "rss", items: [], skipped: "No feeds yet: add Google Alerts or other RSS links in Settings › RSS feeds." };
  const items: Candidate[] = [];
  const errors: string[] = [];
  for (const feed of list) {
    try {
      const xml = await getText(feed);
      const $ = cheerio.load(xml, { xml: true });
      // a web page (not RSS / Atom): say so, instead of quietly finding nothing
      if (!$("rss, feed, rdf\\:RDF").length) {
        errors.push(`${feed}: this link is a web page, not an RSS feed (use the feed's .xml link)`);
        continue;
      }
      const feedTitle = stripTags($("channel > title, feed > title").first().text()) || new URL(feed).hostname.replace(/^www\./, "");
      $("item, entry").each((_, el) => {
        const item = $(el);
        const href = item.find("link").attr("href") || item.find("link").first().text().trim() || item.find("guid").text().trim();
        if (!/^https?:\/\//i.test(href)) return;
        const url = unwrapLink(href);
        const audio = item.find("enclosure[type^='audio']").attr("url");
        const date = item.find("pubDate").text() || item.find("published").text() || item.find("updated").text();
        const image = item.find("media\\:thumbnail").attr("url") || item.find("media\\:content[medium='image']").attr("url") || item.find("itunes\\:image").attr("href");
        let host = "";
        try {
          host = new URL(url).hostname.replace(/^www\./, "");
        } catch {
          return;
        }
        items.push({
          kind: audio ? "social" : "news",
          platform: audio ? "podcast" : "news",
          format: audio ? "post" : "article",
          key: urlKey(url),
          url,
          rawTitle: stripTags(item.find("title").first().text()),
          summary: clip(stripTags(item.find("description").text() || item.find("summary").text() || item.find("content").text()), 900) || undefined,
          // a Google Alert's feed is "Google Alert - Moksha Sewa": the outlet is the story's own site
          // rss.app keyword feeds are named after the keyword too ("Moksha Voyage"): there as well, the story's own site
          sourceName: audio ? feedTitle : /google alert/i.test(feedTitle) || /^https?:\/\/(www\.)?rss\.app\//i.test(feed) ? host : feedTitle,
          image,
          publishedAt: date ? new Date(date) : undefined,
          official: false,
          fromSearch: true,
          foundBy: "rss",
        });
      });
    } catch (error) {
      errors.push(`${feed}: ${(error as Error).message}`);
    }
  }
  if (errors.length && !items.length) throw new Error(errors.join("; "));
  return { key: "rss", items };
}
