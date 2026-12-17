import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import * as cheerio from "cheerio";
import { createRequire } from "node:module";
import cloudinary, { isCloudinaryConfigured, env, logger } from "./deps.ts";
import type { IMediaPost, MediaCopyFile, MediaCopyPart, MediaOwnCopy } from "./model.ts";
import { assertPublicHttpUrl, safeFetch } from "./ssrf.ts";
import { readPost, setPost } from "./store.ts";
import { GOOGLE_NEWS, hasOutsideLink, LOGIN_WALLED, ownLink } from "./links.ts";
import { UA } from "./sources.ts";
import { clip, decodeEntities } from "./text.ts";

// Playwright is optional (not a dependency of this backend): installed on the server, it adds the screenshot, the PDF
// and the reading of public Instagram / Facebook embeds. Without it every copy still keeps the text, page and pictures.
const require = createRequire(import.meta.url);
// Only the Playwright APIs this module uses. Playwright remains optional.
type BrowserRoute = { request(): { url(): string }; continue(): Promise<void>; abort(): Promise<void> };
type BrowserPage = {
  route(pattern: string, handler: (route: BrowserRoute) => Promise<void>): Promise<void>;
  goto(url: string, options: { waitUntil: string; timeout: number }): Promise<unknown>;
  waitForLoadState(state: string, options: { timeout: number }): Promise<void>;
  evaluate(script: string): Promise<unknown>;
  waitForTimeout(ms: number): Promise<void>;
  content(): Promise<string>;
  screenshot(options: { type: "png"; timeout: number; fullPage?: boolean }): Promise<Buffer>;
  emulateMedia(options: { media: string }): Promise<void>;
  pdf(options: { format: string; printBackground: boolean; margin: Record<string, string> }): Promise<Buffer>;
};
type Browser = {
  newContext(options: { userAgent: string; viewport: { width: number; height: number }; locale: string; extraHTTPHeaders?: Record<string, string> }): Promise<{ newPage(): Promise<BrowserPage> }>;
  close(): Promise<void>;
};
type Playwright = { chromium: { launch(options: { args: string[]; executablePath?: string }): Promise<Browser> } };

/*
 * The build (nixpacks.toml) downloads Chromium into node_modules (PLAYWRIGHT_BROWSERS_PATH=0). Where the server is
 * started without that variable, Playwright would look in ~/.cache/ms-playwright and find nothing: when the browser is
 * there in node_modules, use it. Set before Playwright is first loaded (it reads the variable once).
 */
if (!process.env.PLAYWRIGHT_BROWSERS_PATH) {
  try {
    const local = path.join(path.dirname(require.resolve("playwright-core/package.json")), ".local-browsers");
    if (fs.existsSync(local)) process.env.PLAYWRIGHT_BROWSERS_PATH = "0";
  } catch {
    // Playwright is not installed: launchBrowser() says so
  }
}

/**
 * OUR copy of each outside page on the Media pages, kept besides the archive's (web.archive.org): if the publisher
 * deletes the article AND the archive ever loses or removes its copy, we still have it.
 *
 *   reader      one self-contained page: title, source, date, the article's words and its pictures (inside the file)
 *   text        the article's words alone
 *   html        the page exactly as the site sent it
 *   screenshot  the whole page as a browser showed it (when this server has a browser: Playwright's Chromium)
 *   pdf         the same, as a PDF
 *
 * Kept privately (Cloudinary "authenticated" files; without Cloudinary, under storage/media-copies on this server,
 * never under public/). Only the admin opens them, through a link that works for 30 minutes and is served with
 * a sandbox policy, so nothing in a saved page can run. The website itself never shows our copy (the article is
 * the publisher's): it shows the card and the archive's copy.
 *
 * A copy is made once and kept (it is the record of what was published); "Save again" in the admin makes a new one.
 * Instagram, Facebook, LinkedIn and X need a login and YouTube's videos may not be downloaded: for those the copy holds
 * what we have (title, text, picture, link).
 */

const LOCAL_ROOT = path.resolve(process.cwd(), "storage", "media-copies");
const PAGE_LIMIT = 5_000_000;
const IMAGE_LIMIT = 6_000_000;
const MAX_IMAGES = 25;
const IMAGES_TOTAL_LIMIT = 25_000_000;
const LINK_MINUTES = 30;

/* ───────────── storage ───────────── */

async function putFile(folder: string, name: string, data: Buffer, contentType: string): Promise<MediaCopyFile> {
  const isImage = contentType.startsWith("image/");
  if (isCloudinaryConfigured()) {
    const result = await new Promise<{ public_id: string; format?: string; bytes: number }>((resolve, reject) => {
      cloudinary.uploader
        .upload_stream(
          {
            resource_type: isImage ? "image" : "raw",
            type: "authenticated",
            folder: `media-feed-copies/${folder}`,
            // a raw file keeps its extension in its id; a picture's format is separate
            public_id: isImage ? name.replace(/\.[a-z0-9]+$/i, "") : name,
            overwrite: true,
            timeout: 120_000,
          },
          (error, res) => (error || !res ? reject(error ?? new Error("Upload failed")) : resolve(res)),
        )
        .end(data);
    });
    return { store: "cloudinary", id: result.public_id, resourceType: isImage ? "image" : "raw", format: result.format, contentType, bytes: data.length };
  }
  const dir = path.join(LOCAL_ROOT, folder);
  await fs.promises.mkdir(dir, { recursive: true });
  await fs.promises.writeFile(path.join(dir, name), data);
  return { store: "local", id: `${folder}/${name}`, contentType, bytes: data.length };
}

/** A stored file's bytes (for the admin's link) */
export async function readCopyFile(file: MediaCopyFile): Promise<Buffer> {
  if (file.store === "local") {
    const full = path.resolve(LOCAL_ROOT, file.id);
    if (!full.startsWith(LOCAL_ROOT + path.sep)) throw new Error("Bad file path");
    return fs.promises.readFile(full);
  }
  const url = cloudinary.utils.private_download_url(file.id, file.resourceType === "raw" ? "" : file.format || "png", {
    resource_type: file.resourceType || "raw",
    type: "authenticated",
    expires_at: Math.floor(Date.now() / 1000) + 300,
  });
  const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`Storage answered ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/* ───────────── the admin's 30-minute link ───────────── */

const linkSecret = () => crypto.createHash("sha256").update(`media-copy-link:${env.ENCRYPTION_KEY}`).digest();

export function copyLinkToken(postId: string, part: MediaCopyPart, which = 0): string {
  const body = Buffer.from(JSON.stringify({ p: postId, f: part, w: which, e: Date.now() + LINK_MINUTES * 60_000 })).toString("base64url");
  const sig = crypto.createHmac("sha256", linkSecret()).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function readCopyLinkToken(token: string): { postId: string; part: MediaCopyPart; which: number } | null {
  const [body, sig] = String(token).split(".");
  if (!body || !sig) return null;
  const want = crypto.createHmac("sha256", linkSecret()).update(body).digest();
  const given = Buffer.from(sig, "base64url");
  if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) return null;
  try {
    const data = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { p?: string; f?: MediaCopyPart; w?: number; e?: number };
    if (!data.p || !data.f || !data.e || data.e < Date.now()) return null;
    return { postId: data.p, part: data.f, which: Math.max(0, Math.floor(Number(data.w) || 0)) };
  } catch {
    return null;
  }
}

/** The file a link names, with its bytes; null when the link is wrong, old, or the file is gone */
export async function openCopyFile(token: string): Promise<{ file: MediaCopyFile; data: Buffer; name: string } | null> {
  const ask = readCopyLinkToken(token);
  if (!ask) return null;
  const post = await readPost(ask.postId);
  const copy = ask.which > 0 ? post?.previousCopies?.[ask.which - 1] : post?.ownCopy;
  const file = copy?.files?.[ask.part];
  if (!post || !file) return null;
  const data = await readCopyFile(file);
  const ext = { reader: "html", text: "txt", html: "html", screenshot: "png", pdf: "pdf" }[ask.part];
  const slug = (post.title || "media").replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").slice(0, 60) || "media";
  return { file, data, name: `${slug}-${ask.part}.${ext}` };
}

/* ───────────── reading the page ───────────── */

async function readBytes(res: Response, max: number): Promise<Buffer | null> {
  const reader = res.body?.getReader();
  if (!reader) return null;
  const chunks: Buffer[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    total += value.length;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

/** GET with redirects followed by hand (each hop checked: public addresses only) */
async function fetchPublic(raw: string, accept: string, max: number): Promise<{ url: string; type: string; data: Buffer } | null> {
  let url = raw;
  for (let hop = 0; hop < 6; hop++) {
    let res: Response;
    try {
      res = await safeFetch(url, { headers: { "User-Agent": UA, Accept: accept, "Accept-Language": "en-IN,en;q=0.9,hi;q=0.8" }, timeoutMs: 30_000 });
    } catch {
      return null;
    }
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get("location");
      void res.body?.cancel().catch(() => undefined);
      if (!next) return null;
      url = new URL(next, url).toString();
      continue;
    }
    if (!res.ok) {
      void res.body?.cancel().catch(() => undefined);
      return null;
    }
    const data = await readBytes(res, max).catch(() => null);
    return data ? { url, type: (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase(), data } : null;
  }
  return null;
}

/* ───────────── the browser (screenshot and PDF) ───────────── */

// when the browser last failed to start: tried again after a while (it may have been installed meanwhile)
let browserFailedAt = 0;
/** why it failed, shown to the admin in the "no browser" note */
let browserError = "";
const BROWSER_RETRY_MS = 30 * 1000;
/** one page in the browser at a time: copies are few and the server is small */
let browserQueue: Promise<unknown> = Promise.resolve();

/**
 * Every Chromium this server has, best first: Playwright's own downloads (inside node_modules, ~/.cache/ms-playwright,
 * PLAYWRIGHT_BROWSERS_PATH, /ms-playwright) of any version, then a system Chrome / Chromium. Playwright alone looks in
 * one folder for one exact version, so a browser installed by hand (another folder or version) was never found.
 */
function chromiumCandidates(): string[] {
  const roots = new Set<string>();
  const envPath = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (envPath && envPath !== "0") roots.add(envPath);
  try {
    roots.add(path.join(path.dirname(require.resolve("playwright-core/package.json")), ".local-browsers"));
  } catch {
    // Playwright is not installed
  }
  const home = process.env.HOME || process.env.USERPROFILE || "/root";
  roots.add(path.join(home, ".cache", "ms-playwright"));
  roots.add("/root/.cache/ms-playwright");
  roots.add("/ms-playwright");
  if (process.env.LOCALAPPDATA) roots.add(path.join(process.env.LOCALAPPDATA, "ms-playwright"));
  const inside = [
    "chrome-linux/chrome",
    "chrome-linux64/chrome",
    "chrome-linux/headless_shell",
    "chrome-headless-shell-linux64/chrome-headless-shell",
    "chrome-win/chrome.exe",
    "chrome-win64/chrome.exe",
    "chrome-headless-shell-win64/chrome-headless-shell.exe",
  ];
  const found: string[] = [];
  for (const root of roots) {
    let dirs: string[] = [];
    try {
      dirs = fs.readdirSync(root).filter((d) => d.startsWith("chromium"));
    } catch {
      continue;
    }
    // newest version first; the full browser before the headless shell
    dirs.sort((a, b) => (parseInt(b.replace(/\D+/g, ""), 10) || 0) - (parseInt(a.replace(/\D+/g, ""), 10) || 0) || a.length - b.length);
    for (const d of dirs) for (const rel of inside) {
      const exe = path.join(root, d, rel);
      if (fs.existsSync(exe)) found.push(exe);
    }
  }
  for (const exe of ["/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/snap/bin/chromium"]) {
    if (fs.existsSync(exe)) found.push(exe);
  }
  return [...new Set(found)];
}

async function launchBrowser(): Promise<Browser | null> {
  if (process.env.MEDIA_FEED_COPY_BROWSER === "off") {
    browserError = "turned off (MEDIA_FEED_COPY_BROWSER=off)";
    return null;
  }
  if (Date.now() - browserFailedAt < BROWSER_RETRY_MS) return null;
  let playwright: Playwright;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    playwright = require("playwright");
  } catch {
    browserFailedAt = Date.now();
    browserError = "Playwright is not installed";
    logger.warn("[mediaFeed] copy: Playwright is not installed (screenshot, PDF and Instagram / Facebook reading are skipped)");
    return null;
  }
  const args = ["--no-sandbox", "--disable-dev-shm-usage"];
  // Playwright's own choice first, then every Chromium found on the server
  const tries: (string | undefined)[] = [undefined, ...chromiumCandidates()];
  const errors: string[] = [];
  for (const executablePath of tries) {
    try {
      const browser = await playwright.chromium.launch({ args, ...(executablePath ? { executablePath } : {}) });
      browserError = "";
      return browser;
    } catch (error) {
      errors.push(`${executablePath ?? "default"}: ${(error as Error).message.split("\n")[0].slice(0, 200)}`);
    }
  }
  browserFailedAt = Date.now();
  browserError = tries.length === 1 ? errors[0].replace(/^default: /, "") + " (no Chromium found in any usual folder)" : errors[errors.length - 1];
  logger.warn(`[mediaFeed] copy: no browser on this server. Tried: ${errors.join(" | ")}`);
  return null;
}

interface Capture {
  html?: string;
  screenshot?: Buffer;
  pdf?: Buffer;
  note?: string;
}

async function captureInBrowser(url: string): Promise<Capture> {
  const run = browserQueue.then(async (): Promise<Capture> => {
    const browser = await launchBrowser();
    if (!browser) return { note: `Screenshot and PDF: this server has no browser (install Playwright's Chromium to add them).${browserError ? ` Reason: ${browserError}` : ""}` };
    const safeHosts = new Map<string, boolean>();
    try {
      const context = await browser.newContext({ userAgent: UA, viewport: { width: 1280, height: 900 }, locale: "en-IN" });
      const page = await context.newPage();
      // the page's own requests (pictures, scripts) may only go to public addresses, never to this server's network
      await page.route("**/*", async route => {
        const target = route.request().url();
        if (!/^https?:/i.test(target)) return route.continue();
        let host = "";
        try {
          host = new URL(target).hostname;
        } catch {
          return route.abort();
        }
        if (!safeHosts.has(host)) {
          safeHosts.set(host, await assertPublicHttpUrl(target).then(() => true, () => false));
        }
        return safeHosts.get(host) ? route.continue() : route.abort();
      });
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45_000 });
      await page.waitForLoadState("networkidle", { timeout: 12_000 }).catch(() => undefined);
      // scroll down once so pictures that load on scroll are there
      // (runs inside the page: written as text, the server has no document / window)
      await page
        .evaluate(
          `(async () => {
            for (let y = 0; y < document.body.scrollHeight && y < 30000; y += 800) {
              window.scrollTo(0, y);
              await new Promise((r) => setTimeout(r, 120));
            }
            window.scrollTo(0, 0);
          })()`,
        )
        .catch(() => undefined);
      await page.waitForTimeout(1500);
      const out: Capture = { html: await page.content().catch(() => undefined) };
      out.screenshot = await page
        .screenshot({ fullPage: true, type: "png", timeout: 60_000 })
        .catch(() => page.screenshot({ type: "png", timeout: 30_000 }).catch(() => undefined));
      await page.emulateMedia({ media: "screen" }).catch(() => undefined);
      out.pdf = await page.pdf({ format: "A4", printBackground: true, margin: { top: "12mm", bottom: "12mm", left: "10mm", right: "10mm" } }).catch(() => undefined);
      if (!out.screenshot || !out.pdf) out.note = `The browser could not make ${!out.screenshot && !out.pdf ? "a screenshot or PDF" : !out.screenshot ? "a screenshot" : "a PDF"} of this page.`;
      return out;
    } catch (error) {
      return { note: `The browser could not open the page (${(error as Error).message.split("\n")[0].slice(0, 120)}).` };
    } finally {
      await browser.close().catch(() => undefined);
    }
  });
  browserQueue = run.catch(() => undefined);
  return run;
}

/* ───────────── an Instagram / Facebook post, through their public embed ───────────── */

/**
 * Instagram's / Facebook's own embed page for a post: what any website showing the post opens (no login, no token).
 * Null for other links. The website plays posts with the same pages (moksha_clone_voyage lib/mediaFeed.core socialEmbed).
 */
export function socialEmbedUrl(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^(www|m|mobile|web)\./, "");
  if (host.endsWith("instagram.com")) {
    const m = u.pathname.match(/\/(p|reels?|tv)\/([A-Za-z0-9_-]+)/);
    return m ? `https://www.instagram.com/${m[1] === "reels" ? "reel" : m[1]}/${m[2]}/embed/captioned/` : null;
  }
  if (host.endsWith("facebook.com") || host === "fb.watch") {
    const video = host === "fb.watch" || /\/(reel|videos?|watch)\b/.test(u.pathname);
    return `https://www.facebook.com/plugins/${video ? "video" : "post"}.php?href=${encodeURIComponent(u.origin + u.pathname + u.search)}&show_text=true&width=500`;
  }
  return null;
}

export interface EmbedRead {
  /** the words the embed shows: account, caption, counts, "a week ago"… (the AI turns them into the card) */
  text?: string;
  /** the post's picture (or its video's first frame): the biggest picture in the embed */
  image?: string;
  note?: string;
}

/**
 * Admin → Media Feed, an Instagram / Facebook link (anyone's public post): the browser opens the post's public embed,
 * like a website showing it does, and keeps its words and picture for the card. One link at a time, only when an admin
 * adds it; nothing else of Instagram / Facebook is opened.
 */
export async function readSocialEmbed(postUrl: string): Promise<EmbedRead> {
  const embed = socialEmbedUrl(postUrl);
  if (!embed) return {};
  const run = browserQueue.then(async (): Promise<EmbedRead> => {
    const browser = await launchBrowser();
    if (!browser) return { note: `This server has no browser to open Instagram / Facebook posts (install Playwright's Chromium).${browserError ? ` Reason: ${browserError}` : ""}` };
    const safeHosts = new Map<string, boolean>();
    try {
      const context = await browser.newContext({ userAgent: UA, viewport: { width: 540, height: 1100 }, locale: "en-US", extraHTTPHeaders: { "Accept-Language": "en-US,en;q=0.9" } });
      const page = await context.newPage();
      await page.route("**/*", async route => {
        const target = route.request().url();
        if (!/^https?:/i.test(target)) return route.continue();
        let host = "";
        try {
          host = new URL(target).hostname;
        } catch {
          return route.abort();
        }
        if (!safeHosts.has(host)) safeHosts.set(host, await assertPublicHttpUrl(target).then(() => true, () => false));
        return safeHosts.get(host) ? route.continue() : route.abort();
      });
      await page.goto(embed, { waitUntil: "domcontentloaded", timeout: 30_000 });
      await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => undefined);
      await page.waitForTimeout(1500);
      // (runs inside the page: written as text, the server has no document)
      const found = (await page
        .evaluate(
          `(() => {
            let best = "", area = 0;
            for (const img of Array.from(document.images)) {
              const a = (img.naturalWidth || 0) * (img.naturalHeight || 0);
              if (a > area && /^https:/.test(img.currentSrc || img.src)) (area = a), (best = img.currentSrc || img.src);
            }
            return { text: (document.body && document.body.innerText) || "", image: area >= 40000 ? best : "" };
          })()`,
        )
        .catch(() => ({ text: "", image: "" }))) as { text: string; image: string };
      const text = found.text.replace(/\n{3,}/g, "\n\n").trim();
      return { text: text ? clip(text, 4000) : undefined, image: found.image || undefined, note: text ? undefined : "The post did not open (it may be private or removed)." };
    } catch (error) {
      return { note: `The post could not be opened (${(error as Error).message.split("\n")[0].slice(0, 120)}).` };
    } finally {
      await browser.close().catch(() => undefined);
    }
  });
  browserQueue = run.catch(() => undefined);
  return run;
}

/* ───────────── the article in the page ───────────── */

interface Block {
  type: "h" | "p" | "quote" | "img";
  text?: string;
  src?: string;
}

interface Article {
  title?: string;
  byline?: string;
  siteName?: string;
  publishedAt?: Date;
  blocks: Block[];
}

const words = (text: string) => (text.match(/\S+/g) ?? []).length;

function extractArticle(html: string, baseUrl: string): Article {
  const $ = cheerio.load(html);
  const meta = (...names: string[]) => {
    for (const n of names) {
      const v = $(`meta[property="${n}"]`).attr("content") || $(`meta[name="${n}"]`).attr("content");
      if (v?.trim()) return decodeEntities(v.trim());
    }
    return undefined;
  };
  const published = meta("article:published_time", "og:published_time", "datePublished", "publish-date", "pubdate");
  const article: Article = {
    title: meta("og:title", "twitter:title") || $("h1").first().text().trim() || $("title").first().text().trim() || undefined,
    byline: meta("author", "article:author", "byl") || $('[rel="author"], [itemprop="author"]').first().text().trim() || undefined,
    siteName: meta("og:site_name", "application-name"),
    publishedAt: published && !Number.isNaN(Date.parse(published)) ? new Date(published) : undefined,
    blocks: [],
  };

  $("script, style, noscript, iframe, form, button, svg, nav, footer, header, aside, [aria-hidden='true']").replaceWith(""); // drops the tags from the parsed page (not a database delete)
  $("[class*='share'], [class*='social'], [class*='related'], [class*='comment'], [class*='advert'], [id*='advert'], [class*='newsletter']").replaceWith(""); // drops the tags from the parsed page (not a database delete)

  // the element holding the most paragraph text is the article
  const named = $("[itemprop='articleBody'], article, .article-body, .story-body, .entry-content, .post-content, main").toArray();
  let best = named.find((el) => words($(el).find("p").text()) > 80);
  if (!best) {
    let bestScore = 0;
    $("div, section").each((_i, el) => {
      const score = $(el)
        .children("p")
        .toArray()
        .reduce((n, p) => n + words($(p).text()), 0);
      if (score > bestScore) {
        bestScore = score;
        best = el;
      }
    });
  }
  const root = best ? $(best) : $("body");

  const seenText = new Set<string>();
  const seenImg = new Set<string>();
  root.find("h1, h2, h3, h4, p, li, blockquote, figcaption, img").each((_i, el) => {
    const tag = (el as { tagName?: string }).tagName?.toLowerCase();
    if (tag === "img") {
      const node = $(el);
      const raw =
        node.attr("data-src") || node.attr("data-original") || node.attr("data-lazy-src") || node.attr("src") || (node.attr("srcset") || "").split(/\s+/)[0];
      if (!raw || raw.startsWith("data:")) return;
      try {
        const src = new URL(raw, baseUrl).toString();
        if (seenImg.has(src) || /\.(svg|gif)(\?|$)/i.test(src) || seenImg.size >= MAX_IMAGES) return;
        seenImg.add(src);
        article.blocks.push({ type: "img", src, text: node.attr("alt")?.trim() || undefined });
      } catch {
        /* not a link */
      }
      return;
    }
    // a list item or caption inside a paragraph already taken, or the other way round: once only
    const text = $(el).text().replace(/\s+/g, " ").trim();
    if (!text || seenText.has(text) || (tag !== "p" && $(el).find("p").length)) return;
    seenText.add(text);
    article.blocks.push({ type: tag?.startsWith("h") ? "h" : tag === "blockquote" ? "quote" : "p", text });
  });

  // the picture the page names as its own (og:image), first, if the article had none
  const lead = meta("og:image:secure_url", "og:image", "twitter:image");
  if (lead && !article.blocks.some((b) => b.type === "img")) {
    try {
      article.blocks.unshift({ type: "img", src: new URL(lead, baseUrl).toString() });
    } catch {
      /* not a link */
    }
  }
  return article;
}

/* ───────────── our reader page ───────────── */

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** "Hindi" / "hi" / "en-IN" → a page language code */
const LANGS: Record<string, string> = { hindi: "hi", english: "en", marathi: "mr", gujarati: "gu", bengali: "bn", tamil: "ta", telugu: "te", kannada: "kn", malayalam: "ml", punjabi: "pa", urdu: "ur" };
const langCode = (language?: string) => {
  const v = (language || "").trim().toLowerCase();
  return /^[a-z]{2}(-[a-z]{2})?$/.test(v) ? v : LANGS[v] || "en";
};
const day = (d?: Date) => (d ? new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" }) : "");

function readerPage(a: Article, p: IMediaPost, sourceUrl: string, pictures: Map<string, string>, savedAt: Date): string {
  const body = a.blocks
    .map((b) => {
      if (b.type === "img") {
        const data = b.src ? pictures.get(b.src) : undefined;
        return data ? `<figure><img src="${data}" alt="${esc(b.text ?? "")}">${b.text ? `<figcaption>${esc(b.text)}</figcaption>` : ""}</figure>` : "";
      }
      if (b.type === "h") return `<h2>${esc(b.text ?? "")}</h2>`;
      if (b.type === "quote") return `<blockquote>${esc(b.text ?? "")}</blockquote>`;
      return `<p>${esc(b.text ?? "")}</p>`;
    })
    .join("\n");
  const facts = [a.siteName || p.sourceName, a.byline, day(a.publishedAt || p.publishedAt)].filter(Boolean).map((s) => esc(String(s))).join(" · ");
  return `<!DOCTYPE html>
<html lang="${langCode(p.language)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${esc(a.title || p.title)}</title>
<style>
body{margin:0;background:#f4f4f5;color:#111;font:17px/1.65 Georgia,"Noto Serif",serif}
main{max-width:760px;margin:0 auto;background:#fff;padding:28px 32px 48px}
.saved{font:13px/1.5 system-ui,sans-serif;background:#fff7e6;border:1px solid #f5d9a8;padding:10px 12px;margin-bottom:20px;color:#111}
.saved a{color:#111}
h1{font-size:30px;line-height:1.25;margin:0 0 6px}
.facts{font:14px system-ui,sans-serif;color:#333;margin-bottom:22px}
h2{font-size:22px;margin:26px 0 8px}
p{margin:0 0 14px}
blockquote{margin:16px 0;padding-left:14px;border-left:3px solid #ccc}
figure{margin:18px 0}
img{max-width:100%;height:auto;display:block}
figcaption{font:13px system-ui,sans-serif;color:#333;margin-top:4px}
</style>
</head>
<body><main>
<div class="saved">Namo Gange Trust's saved copy, made ${esc(day(savedAt))}, for our records. Original: <a href="${esc(sourceUrl)}" rel="noreferrer">${esc(sourceUrl)}</a>${
    p.archiveUrl ? ` · Archive copy: <a href="${esc(p.archiveUrl)}" rel="noreferrer">web.archive.org</a>` : ""
  }</div>
<h1>${esc(a.title || p.title)}</h1>
${facts ? `<div class="facts">${facts}</div>` : ""}
${body || (p.summary ? `<p>${esc(p.summary)}</p>` : "")}
</main></body>
</html>`;
}

/** Downloads the article's pictures (public addresses only) as data: links for the reader page */
async function picturesOf(blocks: Block[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  let total = 0;
  for (const b of blocks) {
    if (b.type !== "img" || !b.src || out.has(b.src)) continue;
    const got = await fetchPublic(b.src, "image/avif,image/webp,image/*,*/*;q=0.5", IMAGE_LIMIT).catch(() => null);
    if (!got || !/^image\/(png|jpe?g|webp|avif)$/.test(got.type) || got.data.length < 2_000) continue;
    if (total + got.data.length > IMAGES_TOTAL_LIMIT) break;
    total += got.data.length;
    out.set(b.src, `data:${got.type};base64,${got.data.toString("base64")}`);
  }
  return out;
}

/* ───────────── making the copy ───────────── */

const inFlight = new Set<string>();

/** Makes our copy of one item's page and keeps it on the item. Never throws: the error in words instead. */
export async function copyPost(post: IMediaPost): Promise<{ ownCopy?: MediaOwnCopy; error?: string }> {
  const id = String(post._id);
  if (!hasOutsideLink(post)) return { error: "Nothing to copy: this item has no outside link (an upload, or our own page)." };
  if (inFlight.has(id)) return { error: "A copy of this item is being made right now." };
  inFlight.add(id);
  try {
    const p = await ownLink(post);
    if (GOOGLE_NEWS.test(p.url)) {
      const error = "This is a Google News link, not the article's own. Edit the item and paste the article's link: then it is copied.";
      await setPost(id, { copyTriedAt: new Date(), copyError: error });
      return { error };
    }
    const savedAt = new Date();
    const folder = crypto.createHash("sha1").update(p.key).digest("hex").slice(0, 20);
    const stamp = savedAt.toISOString().replace(/[-:]/g, "").slice(0, 15);
    const missing: string[] = [];
    const files: MediaOwnCopy["files"] = {};

    let article: Article;
    let original: Buffer | undefined;
    let capture: Capture = {};

    if (LOGIN_WALLED.has(p.platform) || p.platform === "youtube") {
      // their pages need a login (or the video may not be downloaded): what we have is kept
      article = {
        title: p.title,
        byline: p.author || undefined,
        siteName: p.sourceName || undefined,
        publishedAt: p.publishedAt,
        blocks: [...(p.image ? [{ type: "img" as const, src: p.image }] : []), ...(p.summary ? [{ type: "p" as const, text: p.summary }] : [])],
      };
      missing.push(
        p.platform === "youtube"
          ? "The video itself is not saved (YouTube's rules): its title, text and picture are."
          : `${p.platform === "x" ? "X" : p.platform[0].toUpperCase() + p.platform.slice(1)} needs a login: the post's title, text and picture are saved, not the page.`,
      );
    } else {
      const page = await fetchPublic(p.url, "text/html,application/xhtml+xml", PAGE_LIMIT);
      if (page && !page.type.includes("html")) missing.push(`The link is not a web page (${page.type || "unknown type"}).`);
      original = page?.data;
      capture = await captureInBrowser(page?.url || p.url);
      if (capture.note) missing.push(capture.note);
      const html = capture.html || (page?.type.includes("html") ? page.data.toString("utf8") : "");
      if (!html && !capture.screenshot) {
        const error = "The page could not be opened (the site did not answer, or refused). It is tried again later.";
        await setPost(id, { copyTriedAt: new Date(), copyError: error });
        return { error };
      }
      if (!original && capture.html) original = Buffer.from(capture.html, "utf8");
      article = html ? extractArticle(html, page?.url || p.url) : { blocks: [] };
    }

    const pictures = await picturesOf(article.blocks);
    const wanted = article.blocks.filter((b) => b.type === "img").length;
    if (wanted > pictures.size) missing.push(`${wanted - pictures.size} of ${wanted} picture(s) could not be downloaded.`);
    const text = [article.title, ...article.blocks.filter((b) => b.type !== "img").map((b) => b.text)].filter(Boolean).join("\n\n");
    const wordCount = words(text);
    if (wordCount < 60 && !LOGIN_WALLED.has(p.platform) && p.platform !== "youtube") missing.push("Little or no article text was found on the page (the screenshot / PDF show it as it was).");

    const save = async (part: MediaCopyPart, name: string, data: Buffer | undefined, type: string) => {
      if (!data?.length) return;
      try {
        files[part] = await putFile(folder, `${stamp}-${name}`, data, type);
      } catch (error) {
        missing.push(`The ${part} file could not be stored (${(error as Error).message.slice(0, 80)}).`);
      }
    };
    const sourceUrl = p.url;
    await save("reader", "reader.html", Buffer.from(readerPage(article, p, sourceUrl, pictures, savedAt), "utf8"), "text/html; charset=utf-8");
    await save("text", "text.txt", Buffer.from(`${text}\n\nSource: ${sourceUrl}\nSaved: ${savedAt.toISOString()}\n`, "utf8"), "text/plain; charset=utf-8");
    await save("html", "original.html", original, "text/html; charset=utf-8");
    await save("screenshot", "screenshot.png", capture.screenshot, "image/png");
    await save("pdf", "page.pdf", capture.pdf, "application/pdf");

    if (!files.reader && !files.screenshot) {
      const error = "Our copy could not be stored. It is tried again later.";
      await setPost(id, { copyTriedAt: new Date(), copyError: error });
      return { error };
    }
    const ownCopy: MediaOwnCopy = {
      savedAt,
      sourceUrl,
      title: article.title,
      byline: article.byline,
      publishedAt: article.publishedAt,
      siteName: article.siteName,
      words: wordCount,
      images: pictures.size,
      files,
      missing,
    };
    // a copy made before is kept (newest first, the last 5): nothing saved is ever thrown away by a new one
    const fresh = await readPost(id);
    const previous = fresh?.ownCopy ? [fresh.ownCopy, ...(fresh.previousCopies ?? [])].slice(0, 5) : fresh?.previousCopies;
    await setPost(id, { ownCopy, copyTriedAt: new Date(), ...(previous?.length ? { previousCopies: previous } : {}) }, ["copyError"]);
    return { ownCopy };
  } catch (error) {
    logger.warn(`[mediaFeed] copy ${id}: ${(error as Error).message}`);
    const message = "Our copy could not be made right now. It is tried again later.";
    await setPost(id, { copyTriedAt: new Date(), copyError: message }).catch(() => undefined);
    return { error: message };
  } finally {
    inFlight.delete(id);
  }
}

/**
 * Copies one item in the background (after it is added or approved): never blocks or fails the admin's request.
 * Only live items, unless the admin asked for it while adding (anyStatus: also one waiting for review).
 */
export function copySoon(id: string | undefined, anyStatus = false): void {
  if (!id || process.env.NODE_ENV === "test" || process.env.MEDIA_FEED_COPY === "off") return;
  void (async () => {
    const p = await readPost(id);
    if (p && (anyStatus || p.status === "published") && !p.ownCopy && hasOutsideLink(p)) await copyPost(p);
  })().catch((error) => logger.warn(`[mediaFeed] copy: ${(error as Error).message}`));
}
