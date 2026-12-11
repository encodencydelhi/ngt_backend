import crypto from "node:crypto";
import * as cheerio from "cheerio";
import cloudinary, { isCloudinaryConfigured } from "./deps.ts";
import { readLimited, safeFetch } from "./ssrf.ts";
import { logger } from "./deps.ts";
import { UA } from "./sources.ts";
import { clip, decodeEntities, parseDuration } from "./text.ts";

/**
 * Media Feed: details a source does not give (a YouTube video's date, length and Short-or-not; a news article's
 * picture, outlet and text), and copying pictures to Cloudinary so the website never depends on another site's
 * image link staying up.
 */

export interface YouTubeDetails {
  title?: string;
  description?: string;
  channelName?: string;
  channelId?: string;
  durationSec?: number;
  publishedAt?: Date;
  isShort?: boolean;
  isLive?: boolean;
}

/** A video's watch page: date, length, channel, description, and whether it is a Short */
export async function youtubeDetails(id: string): Promise<YouTubeDetails> {
  const out: YouTubeDetails = {};
  try {
    const res = await fetch(`https://www.youtube.com/watch?v=${id}&hl=en`, { headers: { "User-Agent": UA, "Accept-Language": "en" }, signal: AbortSignal.timeout(20_000) });
    const html = await res.text();
    const m = html.match(/ytInitialPlayerResponse\s*=\s*(\{.*?\});\s*(?:var|<\/script>)/s);
    if (m) {
      const data = JSON.parse(m[1]);
      const v = data.videoDetails ?? {};
      const mf = data.microformat?.playerMicroformatRenderer ?? {};
      out.title = v.title;
      out.description = v.shortDescription;
      out.channelName = v.author;
      out.channelId = v.channelId;
      out.durationSec = parseDuration(Number(v.lengthSeconds) || undefined);
      const date = mf.publishDate || mf.uploadDate;
      if (date) out.publishedAt = new Date(date);
      out.isLive = Boolean(v.isLiveContent || mf.liveBroadcastDetails);
    }
  } catch (error) {
    logger.warn(`[mediaFeed] YouTube details for ${id}: ${(error as Error).message}`);
  }
  try {
    // a Short opens at /shorts/<id>; any other video is redirected to /watch
    const res = await fetch(`https://www.youtube.com/shorts/${id}`, { method: "HEAD", redirect: "manual", headers: { "User-Agent": UA }, signal: AbortSignal.timeout(15_000) });
    out.isShort = res.status === 200;
  } catch {
    /* unknown: the length decides */
  }
  if (out.isShort === undefined && out.durationSec !== undefined) out.isShort = out.durationSec > 0 && out.durationSec <= 60;
  return out;
}

export interface ArticleMeta {
  finalUrl: string;
  title?: string;
  description?: string;
  image?: string;
  siteName?: string;
  publishedAt?: Date;
  /** the page's readable text (to check that it names us) */
  text: string;
}

/** Follows redirects (public addresses only, at most 5) and reads the page's tags and text */
export async function articleMeta(raw: string): Promise<ArticleMeta | null> {
  let url = raw;
  for (let hop = 0; hop < 6; hop++) {
    let res: Response;
    try {
      res = await safeFetch(url, { headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml", "Accept-Language": "en-IN,en;q=0.9,hi;q=0.8" }, timeoutMs: 15_000 });
    } catch (error) {
      logger.warn(`[mediaFeed] article ${url}: ${(error as Error).message}`);
      return null;
    }
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get("location");
      if (!next) return null;
      url = new URL(next, url).toString();
      continue;
    }
    if (!res.ok || !(res.headers.get("content-type") || "").includes("html")) return null;
    const html = await readLimited(res, 2_000_000).catch(() => "");
    if (!html) return null;
    const $ = cheerio.load(html);
    const meta = (...names: string[]) => {
      for (const n of names) {
        const v = $(`meta[property="${n}"]`).attr("content") || $(`meta[name="${n}"]`).attr("content");
        if (v?.trim()) return decodeEntities(v.trim());
      }
      return undefined;
    };
    const published = meta("article:published_time", "og:published_time", "datePublished", "publish-date", "pubdate");
    let image = meta("og:image:secure_url", "og:image", "twitter:image", "twitter:image:src");
    if (image) {
      try {
        image = new URL(image, url).toString();
      } catch {
        image = undefined;
      }
    }
    $("script, style, noscript, nav, footer, header, aside").replaceWith(""); // drops the tags from the parsed page (not a database delete)
    return {
      finalUrl: url,
      title: meta("og:title", "twitter:title") || $("title").first().text().trim() || undefined,
      description: meta("og:description", "description", "twitter:description"),
      image,
      siteName: meta("og:site_name", "application-name"),
      publishedAt: published && !Number.isNaN(Date.parse(published)) ? new Date(published) : undefined,
      text: clip($("body").text(), 60_000),
    };
  }
  return null;
}

/**
 * The picture, copied to Cloudinary (folder media-feed, one file per item). The original link when Cloudinary is
 * not set up or the copy fails.
 */
export async function storeImage(source: string | undefined, key: string): Promise<string | undefined> {
  if (!source || !/^https?:\/\//i.test(source)) return source;
  if (source.includes("res.cloudinary.com/")) return source;
  if (!isCloudinaryConfigured()) return source;
  try {
    const publicId = crypto.createHash("sha1").update(key).digest("hex").slice(0, 24);
    const result = await cloudinary.uploader.upload(source, {
      folder: "media-feed",
      public_id: publicId,
      overwrite: true,
      resource_type: "image",
      // cards show it at most ~520px wide: keep a sharp 1280px copy, not the full original
      transformation: [{ width: 1280, height: 1280, crop: "limit" }],
      timeout: 30_000,
    });
    return result.secure_url || source;
  } catch (error) {
    logger.warn(`[mediaFeed] image copy failed (${source}): ${(error as Error).message}`);
    return source;
  }
}

/** The sharpest thumbnail YouTube has for a video without black bars (maxres → hq720 → mq) */
export async function youtubeThumbnail(id: string): Promise<string> {
  for (const name of ["maxresdefault", "hq720", "mqdefault"]) {
    const url = `https://i.ytimg.com/vi/${id}/${name}.jpg`;
    try {
      const res = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(10_000) });
      if (res.ok) return url;
    } catch {
      /* try the next size */
    }
  }
  return `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
}

/** Details for a link an admin pastes (oEmbed where the platform offers it, else the page's tags) */
export async function oEmbed(url: string): Promise<{ title?: string; authorName?: string; authorUrl?: string; image?: string } | null> {
  const endpoints: [RegExp, string][] = [
    [/^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\//i, "https://publish.twitter.com/oembed?omit_script=1&url="],
    [/^https?:\/\/(?:www\.|old\.)?reddit\.com\//i, "https://www.reddit.com/oembed?url="],
    [/^https?:\/\/(?:www\.|m\.)?(?:youtube\.com|youtu\.be)\//i, "https://www.youtube.com/oembed?format=json&url="],
  ];
  const endpoint = endpoints.find(([re]) => re.test(url))?.[1];
  if (!endpoint) return null;
  try {
    const res = await fetch(endpoint + encodeURIComponent(url), { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return null;
    const data = (await res.json()) as { title?: string; author_name?: string; author_url?: string; thumbnail_url?: string; html?: string };
    // X gives the post's text only inside its html
    const text = data.title || (data.html ? cheerio.load(data.html)("p").first().text().trim() : undefined);
    return { title: text, authorName: data.author_name, authorUrl: data.author_url, image: data.thumbnail_url };
  } catch {
    return null;
  }
}
