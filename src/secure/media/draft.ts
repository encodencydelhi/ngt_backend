import { env, logger } from "./deps.ts";
import { MEDIA_PLATFORMS, type IMediaFeedSettings, type MediaFormat, type MediaKind, type MediaPlatform, type MediaSection } from "./model.ts";
import { assertPublicHttpUrl } from "./ssrf.ts";
import { articleMeta, oEmbed, youtubeDetails, youtubeThumbnail } from "./enrich.ts";
import { metaPostForLink, type Candidate } from "./sources.ts";
import { readSocialEmbed } from "./copy.ts";
import { DEFAULT_AI_INSTRUCTIONS, DEFAULT_BRAND_TERMS, OWN_X_HANDLES, brandMatches, clip, guessLanguage, sectionOf, youTubeId } from "./text.ts";
import { abandonOpenAIBudget, reconcileOpenAIBudget, releaseOpenAIBudget, reserveOpenAIBudget } from "../openaiBudget.ts";

/**
 * Admin → Media Feed → "Add with full details" → "Fill with AI": any link (LinkedIn, Facebook, Instagram, Reddit, X,
 * YouTube, a news site, a video anywhere) and, optionally, the post's text pasted by the admin. The server reads what
 * the page shows publicly; the AI turns it into the card's words (title, short description, names, type, language).
 * Nothing is saved here: the admin checks the draft, changes what they like and saves it with the normal "Add".
 * The AI only uses what it is given: no invented facts, dates or numbers (likes / views are never filled by it).
 */

const FORMATS: MediaFormat[] = ["short", "video", "post", "thread", "article"];

export interface MediaDraft {
  url: string;
  kind: MediaKind;
  platform: MediaPlatform;
  format: MediaFormat;
  title: string;
  summary: string;
  sourceName: string;
  author: string;
  language: string;
  publishedAt?: string;
  image?: string;
  imageAlt: string;
  durationSec?: number;
  /** does it name us (title, text or the admin's text) */
  namesUs: boolean;
  /** the Media page section it would show in (worked out from the platform and the outlet) */
  section: MediaSection;
  /** one of our own accounts / channels */
  official: boolean;
  /** what the draft was made from, for the admin ("the page", "your text", "AI") */
  madeFrom: string[];
  /** a short note for the admin: what is missing, what to check */
  note: string;
}

/** Platform and type from the link alone */
function fromLink(url: string): { platform: MediaPlatform; format: MediaFormat; kind: MediaKind } {
  const host = new URL(url).hostname.replace(/^(www|m|mobile|in|old)\./, "");
  if (host === "x.com" || host === "twitter.com") return { platform: "x", format: "post", kind: "social" };
  if (host.endsWith("reddit.com")) return { platform: "reddit", format: "thread", kind: "social" };
  if (host.endsWith("instagram.com")) return { platform: "instagram", format: /\/(reel|reels|tv)\//.test(url) ? "short" : "post", kind: "social" };
  if (host.endsWith("facebook.com") || host === "fb.watch") {
    return { platform: "facebook", format: /\/(reel|videos?|watch)\b/.test(url) || host === "fb.watch" ? "short" : "post", kind: "social" };
  }
  if (host.endsWith("linkedin.com")) return { platform: "linkedin", format: /\/(video|events)\//.test(url) ? "video" : "post", kind: "social" };
  if (/(^|\.)(spotify\.com|podcasts\.apple\.com|anchor\.fm|jiosaavn\.com|gaana\.com)$/.test(host)) return { platform: "podcast", format: "post", kind: "social" };
  return { platform: "news", format: "article", kind: "news" };
}

/** What the AI may answer, with each field checked */
function readAnswer(raw: string): Partial<MediaDraft> & { notes?: string } {
  let j: Record<string, unknown> = {};
  try {
    j = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
  const str = (k: string, max: number) => (typeof j[k] === "string" ? clip(String(j[k]), max) : undefined);
  const platform = MEDIA_PLATFORMS.includes(j.platform as MediaPlatform) ? (j.platform as MediaPlatform) : undefined;
  const format = FORMATS.includes(j.format as MediaFormat) ? (j.format as MediaFormat) : undefined;
  const date = str("publishedAt", 40);
  return {
    title: str("title", 160),
    summary: str("summary", 400),
    sourceName: str("sourceName", 120),
    author: str("author", 80),
    language: str("language", 40),
    imageAlt: str("imageAlt", 200),
    platform,
    format,
    publishedAt: date && !Number.isNaN(Date.parse(date)) ? new Date(date).toISOString() : undefined,
    notes: str("note", 240),
  };
}

async function askAi(facts: Record<string, unknown>, settings: IMediaFeedSettings): Promise<ReturnType<typeof readAnswer> | null> {
  if (!env.OPENAI_API_KEY) return null;
  const system = [
    "You write the card for one item on a company website's \"Social Media & Reels\" page.",
    (settings.ai?.instructions || DEFAULT_AI_INSTRUCTIONS).trim(),
    "Use ONLY the facts given (the page's public details and the admin's pasted text). Never invent names, dates, numbers, quotes or events.",
    "When a fact is not given, return an empty string for it. Do not guess the date.",
    "title: what the post / video / report is about, clear and natural, at most 90 characters, in the post's own language (Hindi stays Hindi, Hinglish stays Hinglish). No hashtags, no emojis, no clickbait, no site names.",
    "summary: one or two plain sentences (at most 220 characters) saying what it shows or says, same language as the title.",
    "sourceName: the person, page, channel or newspaper that PUBLISHED it, only when the facts say who posted it (channel, account, site). A name merely mentioned in the text is not the publisher: then return \"\". author: their @handle when it is in the facts, else \"\".",
    `platform: one of ${MEDIA_PLATFORMS.join(", ")} ("news" for a news website or newspaper, "web" for any other website). format: one of ${FORMATS.join(", ")} (short = reel / short video).`,
    "language: the language's English name (Hindi, English, Hinglish, Marathi…). imageAlt: a short description of what the picture likely shows, from the facts only (\"\" if unknown).",
    "note: one short line for the admin: what could not be read and should be checked or filled (e.g. \"The page needs a login: paste the post's caption.\"). Empty when all is clear.",
    'Return JSON: {"title":"","summary":"","sourceName":"","author":"","platform":"","format":"","language":"","publishedAt":"","imageAlt":"","note":""}',
  ].join("\n");
  const model = env.OPENAI_MODEL ?? "gpt-6.2-sol";
  const promptTokens = Math.ceil((system.length + JSON.stringify(facts).length) / 3);
  const maxCompletionTokens = 1200;
  const reservation = await reserveOpenAIBudget(model, promptTokens, maxCompletionTokens, "media-feed", { dailyCostUsd: 10, monthlyCostUsd: 200 });
  if (!reservation) {
    logger.warn("[mediaFeed] OpenAI budget exhausted; draft generation was not sent");
    return null;
  }
  let settled = false;
  try {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        max_completion_tokens: maxCompletionTokens,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: system },
          { role: "user", content: JSON.stringify(facts) },
        ],
      }),
      signal: AbortSignal.timeout(45_000),
    });
    if (!res.ok) {
      if (res.status < 500 && res.status !== 429) await releaseOpenAIBudget(reservation);
      else await abandonOpenAIBudget(reservation);
      settled = true;
      throw new Error(`OpenAI answered ${res.status}`);
    }
    const body = (await res.json()) as { choices?: { message?: { content?: string } }[]; usage?: { prompt_tokens: number; completion_tokens: number } };
    const content = body.choices?.[0]?.message?.content || "{}";
    const usage = body.usage;
    if (usage && Number.isSafeInteger(usage.prompt_tokens) && usage.prompt_tokens >= 0
      && Number.isSafeInteger(usage.completion_tokens) && usage.completion_tokens >= 0) {
      await reconcileOpenAIBudget(reservation, usage.prompt_tokens, usage.completion_tokens);
    } else await abandonOpenAIBudget(reservation);
    settled = true;
    return readAnswer(content);
  } catch (error) {
    if (!settled) await abandonOpenAIBudget(reservation).catch(() => undefined);
    logger.warn(`[mediaFeed] AI draft failed: ${(error as Error).message}`);
    return null;
  }
}

export async function draftFromLink(input: { url: string; text?: string }, settings: IMediaFeedSettings): Promise<MediaDraft> {
  const url = (await assertPublicHttpUrl(input.url.trim())).toString();
  const pasted = clip(input.text, 5000);
  const madeFrom: string[] = [];
  const guess = fromLink(url);
  const terms = settings.brandTerms?.length ? settings.brandTerms : DEFAULT_BRAND_TERMS;

  const facts: Record<string, unknown> = { link: url, platformFromLink: guess.platform, typeFromLink: guess.format };
  let image: string | undefined;
  let finalUrl = url;
  let durationSec: number | undefined;
  let official = false;
  let publishedAt: string | undefined;
  let ours: Candidate | null = null;

  const id = youTubeId(url);
  if (id) {
    const d = await youtubeDetails(id);
    Object.assign(guess, { platform: "youtube", format: d.isShort ? "short" : "video", kind: "social" });
    Object.assign(facts, { platformFromLink: "youtube", typeFromLink: d.isShort ? "short" : "video", title: d.title, description: clip(d.description, 2500), channel: d.channelName });
    finalUrl = d.isShort ? `https://www.youtube.com/shorts/${id}` : `https://www.youtube.com/watch?v=${id}`;
    image = await youtubeThumbnail(id);
    durationSec = d.durationSec;
    publishedAt = d.publishedAt?.toISOString();
    official = Boolean(d.channelId && settings.youtubeChannels.some((c) => c.channelId === d.channelId && c.official));
    if (!d.title) {
      // YouTube sometimes shows a server a consent page: its free oEmbed still gives the title and the channel
      const o = await oEmbed(url);
      if (o?.title) Object.assign(facts, { title: o.title, channel: o.authorName });
    }
    const ours = settings.youtubeChannels.find((c) => c.channelId === d.channelId);
    if (ours) facts.channel = ours.name;
    if (facts.title) madeFrom.push("the video");
  } else if ((ours = await metaPostForLink(url, settings))) {
    // our own Instagram / Facebook post: Meta gives our account its caption, picture and date (a server sees only a login page)
    Object.assign(guess, { platform: ours.platform, format: ours.format, kind: "social" });
    Object.assign(facts, { platformFromLink: ours.platform, typeFromLink: ours.format, postText: ours.summary || ours.rawTitle, account: ours.sourceName, accountLink: ours.sourceUrl });
    finalUrl = ours.url;
    image = ours.image;
    publishedAt = ours.publishedAt?.toISOString();
    official = true;
    madeFrom.push("our account");
  } else {
    const o = await oEmbed(url);
    if (o) {
      Object.assign(facts, { postText: o.title, account: o.authorName, accountLink: o.authorUrl });
      image = o.image;
      const handle = guess.platform === "x" && o.authorUrl ? new URL(o.authorUrl).pathname.split("/")[1] : undefined;
      if (handle) (facts.handle = `@${handle}`), (official = OWN_X_HANDLES.includes(handle.toLowerCase()));
      madeFrom.push("the post");
    }
    const meta = await articleMeta(url);
    // a login wall ("Instagram", "Log in or sign up to view"…) is not the post
    const wall = meta && /^(instagram|facebook|linkedin|log ?in|sign ?(in|up)|x|reddit)(\b|$)/i.test((meta.title || "").trim()) && (meta.title || "").length < 60;
    if (meta && !wall) {
      if (guess.platform === "news") finalUrl = meta.finalUrl;
      Object.assign(facts, {
        pageTitle: meta.title,
        pageDescription: meta.description,
        site: meta.siteName,
        pageText: clip(meta.text, 3500),
      });
      image = image || meta.image;
      publishedAt = meta.publishedAt?.toISOString();
      if (meta.title || meta.description) madeFrom.push("the page");
    }
  }
  // anyone's public Instagram / Facebook post: its own embed (what a website showing the post opens) gives the words
  // and the picture a server is refused
  let embedNote: string | undefined;
  if (!ours && (guess.platform === "instagram" || guess.platform === "facebook") && !madeFrom.includes("the post") && !madeFrom.includes("the page")) {
    const e = await readSocialEmbed(url);
    if (e.text) {
      facts.postEmbedText = e.text;
      facts.aboutPostEmbedText =
        "The words the post's public embed shows. The account that posted it comes first (the publisher: sourceName). On Instagram the caption is the text right after the likes count and the account name again, before 'View all … comments'; on Facebook it is the paragraph under the post. The caption IS the post's text: write the title and summary from it. Buttons and counts ('View profile', 'Verified', 'followers', 'Like', 'Comment', 'Share', 'Save', 'Add a comment', 'View more on Instagram') are not the post.";
      madeFrom.push("the post");
    }
    image = image || e.image;
    embedNote = e.note;
  }
  if (publishedAt) facts.publishedAt = publishedAt;
  if (pasted) {
    facts.adminPastedText = pasted;
    madeFrom.push("your text");
  }

  const ai = await askAi(facts, settings);
  if (ai) madeFrom.push("AI");

  const fallbackTitle = String(facts.title || facts.postText || facts.pageTitle || "").trim();
  const title = ai?.title || clip(fallbackTitle, 160);
  const summary = ai?.summary || clip(String(facts.description || facts.pageDescription || pasted || ""), 400);
  const platform = guess.platform === "youtube" || guess.platform === "x" ? guess.platform : ai?.platform || guess.platform;
  const format = ai?.format && (platform !== "news" || ai.format === "article") ? ai.format : guess.format;
  const everything = [title, summary, fallbackTitle, facts.pageDescription, facts.pageText, facts.description, facts.postEmbedText, facts.postText, pasted].filter(Boolean).join("\n");

  const missing: string[] = [];
  if (!title) missing.push("a title");
  if (!image) missing.push("a picture");
  if (!(ai?.publishedAt || publishedAt)) missing.push("the date");
  const note = [
    !madeFrom.some((m) => m !== "AI")
      ? guess.platform === "instagram" || guess.platform === "facebook"
        ? "Instagram / Facebook do not show the post's words or picture to our server. You can still save it: the post itself plays on the website from Instagram / Facebook. For the card: paste the caption above and click Fill with AI again (title), and upload a picture (a screenshot of the post)."
        : "The link shows nothing without a login: paste the post's text (caption) and try again, or fill it in by hand."
      : "",
    embedNote || "",
    ai?.notes || "",
    missing.length ? `Please add ${missing.join(", ")}.` : "",
    !env.OPENAI_API_KEY ? "AI is not set up (add the OpenAI key in Admin → Settings → Keys & integrations): filled from the page only." : "",
  ].filter(Boolean).join(" ");

  const kind: MediaKind = platform === "news" ? "news" : "social";
  const sourceName = ai?.sourceName || String(facts.channel || facts.account || facts.site || "");
  return {
    url: finalUrl,
    kind,
    section: sectionOf({ section: "", kind, platform, sourceName, official }, settings),
    platform,
    format,
    title,
    summary,
    sourceName,
    author: ai?.author || String(facts.handle || ""),
    language: ai?.language || guessLanguage(title) || "",
    publishedAt: ai?.publishedAt || publishedAt,
    image,
    imageAlt: ai?.imageAlt || clip(title, 200),
    durationSec,
    namesUs: brandMatches(everything, terms).length > 0,
    official,
    madeFrom,
    note,
  };
}
