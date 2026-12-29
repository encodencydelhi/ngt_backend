import { createHash, createHmac } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { Router } from "express";
import type { ObjectId, UpdateFilter } from "mongodb";
import nodemailer from "nodemailer";
import { z } from "zod";
import type { createAuth } from "./auth.ts";
import { packSecret, unpackSecret } from "./crypto.ts";
import { type Config, envFieldSchemas } from "./env.ts";
import { HttpError, parse } from "./http.ts";
import { log } from "./log.ts";
import { isPrivateIp } from "./media/ssrf.ts";
import { DEFAULT_GEMINI_MODEL, GEMINI_MODELS, geminiModel } from "./geminiModels.ts";
import { modelOption, OPENAI_MODELS, openaiModel } from "./openaiModels.ts";
import { limit } from "./rate.ts";
import { audit, database, staff } from "./store.ts";
import { type TeamInboxKey, teamPhoneKey } from "./teamInbox.ts";

/*
 * Keys & integrations (Admin → Settings). Provider keys, AI models, mail settings and team recipients that staff can
 * change without a deployment. A value saved here wins; when none is saved the server .env value is used.
 *
 * - Secrets are encrypted with AES-256-GCM (packSecret, DATA_ENCRYPTION_KEY) and never leave the server: no route
 *   returns them, so they cannot be viewed or copied, only replaced. The admin sees a short HMAC fingerprint.
 * - Every value passes the same Zod rule as its .env variable (envFieldSchemas), plus the extra rule below.
 * - Bootstrap and security-perimeter values stay in .env only: the database URL, the signing and encryption keys,
 *   origins, CORS, proxies and cookies, payment keys and webhook secrets, and provider endpoint URLs (an editable
 *   URL could send a stored key to another server).
 * - The website and the admin panel have their own .env values (RUNTIME_APPS). A value saved for them is stored
 *   encrypted and hidden here like a key, and each app reads its own through GET /settings/apps/:app. Those values are
 *   public by nature (they end up in the page), so a server secret must never be listed for an app.
 *   The admin panel follows the website address saved for the website unless it has its own. This server's own
 *   WEBSITE_URL (email and payment links, SEO audit) is an origin and stays in .env.
 */

export const DEFAULT_MAIN_MODEL = "gpt-6.2-sol";
export const DEFAULT_FAST_MODEL = "gpt-6-luna";
// Every model in openaiModels.ts and geminiModels.ts, newest first, under its family in the admin picker
const MODEL_OPTIONS = OPENAI_MODELS.map(modelOption);
const GEMINI_OPTIONS = GEMINI_MODELS.map(modelOption);
const listedModel = z.string().refine(id => Boolean(openaiModel(id)), "Choose a model from the list");
const listedGemini = z.string().refine(id => Boolean(geminiModel(id)), "Choose a model from the list");

export const RUNTIME_APPS = ["website", "admin"] as const;
type AppId = typeof RUNTIME_APPS[number];

export const RUNTIME_GROUPS = [
  { id: "website", title: "Website (frontend) .env", note: "The website's own settings. A saved value reaches the website within a minute, with no build or deployment." },
  { id: "admin", title: "Admin panel .env", note: "This admin panel's own settings. A saved value is used within a minute; reload the page to see it." },
  { id: "ai", title: "AI: OpenAI and Gemini", note: "Main model: careers CV-to-job match, job description writer, Media Feed and SEO. Fast model: reading CV details and checking candidate photos." },
  { id: "email", title: "Email (SMTP)", note: "Used for every email: staff codes, receipts, form confirmations and team alerts." },
  { id: "whatsapp", title: "WhatsApp", note: "Provider keys. The team's numbers are under Team WhatsApp numbers." },
  { id: "bots", title: "Bot protection (Cloudflare Turnstile)", note: "Secrets that verify the website's Turnstile check. They must match the site keys under Website (frontend) .env." },
  { id: "google", title: "Google Analytics, Search Console and PageSpeed", note: "The service account needs read access to the GA4 property and the Search Console property." },
  { id: "mediaFeed", title: "Media Feed sources", note: "Optional. Without a key, that source says so in Admin → Media Feed." },
  { id: "teamEmail", title: "Team inboxes", note: "Who gets the team email for each form. An empty box uses the default inbox. Emails saved on a team template in Message Templates come first." },
  { id: "teamWhatsApp", title: "Team WhatsApp numbers", note: "Who gets the team WhatsApp for each form. An empty box uses the default team numbers. Use the international format, for example +919876543210." },
] as const;
type GroupId = typeof RUNTIME_GROUPS[number]["id"];

type Kind = "secret" | "longSecret" | "text" | "email" | "phone" | "phones" | "select" | "boolean" | "number";
type Option = { value: string; label: string; group?: string; note?: string; price?: string };
interface Entry {
  key: string; group: GroupId; label: string; hint: string; kind: Kind; options?: readonly Option[]; rule?: z.ZodType<string>;
  /** Set for a value of the website or the admin panel; name is the variable in that app's .env. */
  app?: AppId; name?: string;
  /** An address picked from the ones the backend's own .env already allows (allowedOrigins). */
  address?: "website" | "admin";
}

const apiKey = z.string().min(8, "Too short for a key").max(600, "Too long for a key").regex(/^\S+$/, "A key has no spaces or line breaks");
const plainText = (max: number) => z.string().max(max).regex(/^[^\r\n\0]*$/, "Use a single line");
const staffPhone = z.string().regex(/^\+[1-9]\d{7,14}$/, "Use the international format, for example +919876543210");
const hostname = z.string().max(253).regex(/^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i, "Use a host name such as smtp.example.org");
// "Name <mail@example.org>" or a bare address; no line breaks, so it cannot inject mail headers
const fromAddress = z.string().max(200).regex(/^(?:[^\r\n<>"]{1,80} <[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+>|[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+)$/, "Use mail@example.org or Name <mail@example.org>");

const secret = (key: string, group: GroupId, label: string, hint: string, rule: z.ZodType<string> = apiKey): Entry => ({ key, group, label, hint, kind: "secret", rule });
const inbox = (key: TeamInboxKey | "FORM_NOTIFY_EMAIL", label: string, hint = "Empty: the default inbox"): Entry => ({ key, group: "teamEmail", label, hint, kind: "email" });
const teamPhone = (key: string, label: string): Entry => ({ key, group: "teamWhatsApp", label, hint: "Empty: the default team numbers", kind: "phone", rule: staffPhone });

const appValue = (app: AppId, name: string, label: string, hint: string, rule: z.ZodType<string>): Entry =>
  ({ key: app + "." + name, group: app, app, name, label, hint, kind: "text", rule });
const appAddress = (app: AppId, name: string, address: "website" | "admin", label: string, hint: string): Entry =>
  ({ key: app + "." + name, group: app, app, name, address, label, hint, kind: "select" });
// Scripts run with full access to the page, so only the provider's own host is accepted (the website's CSP has the same hosts)
const scriptOn = (host: string) => z.string().max(300).refine(value => {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return url.origin === "https://" + host && !url.username && !url.password && !url.hash && !url.search && url.pathname.endsWith(".js");
}, "Use the script address on https://" + host);
const siteKey = z.string().regex(/^[\w-]{10,100}$/, "Use the site key from Cloudflare Turnstile (not the secret)");
const imageBase = z.string().max(300).refine(value => {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === "https:" && !url.username && !url.password && !url.hash && !url.search && !value.endsWith("/");
}, "Use an https:// address without a slash at the end");
const mediaHost = /^https:\/\/(?:\*\.)?(?:[a-z0-9-]{1,63}\.){1,8}[a-z]{2,24}(?::\d{1,5})?$/i;
const mediaHosts = z.string().max(1000).refine(value => {
  const hosts = value.split(",").map(host => host.trim());
  return hosts.length <= 20 && hosts.every(host => mediaHost.test(host));
}, "Use https:// addresses separated by commas, for example https://cdn.example.org, https://*.example.org");

/*
 * The .env values of the two Next.js apps. Not here, because they cannot work from the database: the address each app
 * reads these settings from (NEXT_PUBLIC_API_BASE_URL, NEXT_PUBLIC_API_URL, NGT_BACKEND_ORIGIN), the session cookie name
 * (ADMIN_SESSION_COOKIE must equal COOKIE_NAME) and the website's copy of the server secret NGT_SSR_READ_KEY, which a
 * public read would reveal. Only the backend's copy of that key can be saved here (RUNTIME_SETTINGS below).
 */
const APP_SETTINGS: readonly Entry[] = [
  appAddress("website", "NEXT_PUBLIC_CLIENT_URL", "website", "Website address", "Canonical links, sitemap, robots, share links and SEO. A new domain first goes in CORS_ORIGINS in the backend .env, where WEBSITE_URL sets the links in emails and payments"),
  appAddress("website", "NEXT_PUBLIC_ADMIN_APP_URL", "admin", "Admin panel address", "The Admin button in the website header, when the header content has no link of its own"),
  appValue("website", "NEXT_PUBLIC_IMAGE_BASE_URL", "Old image address", "Put before old image paths that start with /uploads/", imageBase),
  appValue("website", "NEXT_PUBLIC_TURNSTILE_SITE_KEY", "Turnstile site key", "Website forms. Must belong to the same widget as the Turnstile secret below", siteKey),
  appValue("website", "NEXT_PUBLIC_TURNSTILE_INVISIBLE_SITE_KEY", "Invisible Turnstile site key", "Donation checkout. Must belong to the same widget as the invisible secret below", siteKey),
  appValue("website", "NEXT_PUBLIC_TURNSTILE_SCRIPT_URL", "Turnstile script", "https://challenges.cloudflare.com/turnstile/v0/api.js", scriptOn("challenges.cloudflare.com")),
  appValue("website", "NEXT_PUBLIC_RAZORPAY_CHECKOUT_URL", "Razorpay checkout script", "https://checkout.razorpay.com/v1/checkout.js", scriptOn("checkout.razorpay.com")),
  appValue("website", "GA4_MEASUREMENT_ID", "GA4 measurement ID", "Used when SEO settings have no measurement ID. Starts with G-", z.string().regex(/^G-[A-Z0-9]{6,14}$/, "A measurement ID looks like G-XXXXXXXXXX")),
  appAddress("admin", "NEXT_PUBLIC_CLIENT_URL", "website", "Website address", "Links to the website, image previews and SEO tools in this panel. Empty: the address saved under Website (frontend) .env"),
  appAddress("admin", "NEXT_PUBLIC_SITE_PREVIEW_URL", "website", "Local website preview", "Used only while developing on a computer, never on the live admin"),
  appValue("admin", "ADMIN_EXTRA_MEDIA_HOSTS", "Extra image and video hosts", "Other https:// hosts this panel may show images, audio and video from, separated by commas", mediaHosts),
];

// Every form with a team inbox also has a team WhatsApp number
const TEAM_INBOXES: readonly Entry[] = [
  inbox("CONTACT_TEAM_EMAIL", "Contact page"),
  inbox("SUPPORT_TEAM_EMAIL", "Support"),
  inbox("VOLUNTEER_TEAM_EMAIL", "Volunteer"),
  inbox("MEMBER_TEAM_EMAIL", "Membership"),
  inbox("CAMPUS_TEAM_EMAIL", "Student & Campus"),
  inbox("CAREER_TEAM_EMAIL", "Careers", "Used when Career Settings has no active HR recipient. Empty: the default inbox"),
  inbox("DONATION_TEAM_EMAIL", "Donations", "Online donations. Empty: the default inbox"),
  inbox("CSR_TEAM_EMAIL", "CSR team"),
  inbox("IHWE_TEAM_EMAIL", "IHWE 2027"),
  inbox("AGRITECH_TEAM_EMAIL", "Agritech desk"),
  inbox("ANN_SEWA_STAFF_EMAIL", "Ann Sewa"),
  inbox("BLOG_STAFF_EMAIL", "Blog editorial"),
  inbox("ICA_STAFF_EMAIL", "Indian Folk & Tribal Art"),
  inbox("SSBS_STAFF_EMAIL", "Swachh & Swasth Bharat Sankalp"),
  inbox("AG_STAFF_EMAIL", "Aviral Ganga"),
  inbox("MBMA_STAFF_EMAIL", "Meri Beti Mera Abhiman"),
  inbox("NGTF_STAFF_EMAIL", "NGT Farms"),
  inbox("BKR_STAFF_EMAIL", "Bachchon Ki Rangshala"),
  inbox("BOE_STAFF_EMAIL", "BOE 2027"),
  inbox("IHEX_STAFF_EMAIL", "IHEX"),
  inbox("PHWE_STAFF_EMAIL", "PHWE"),
  inbox("BDWE_STAFF_EMAIL", "Bharat Development Expo"),
  inbox("AM_REG_STAFF_EMAIL", "Arogya Mantra registrations"),
  inbox("AM_ENQ_STAFF_EMAIL", "Arogya Mantra enquiries"),
  inbox("AYUSH_TEAM_EMAIL", "Ayush Mitra", "Service requests, providers and their fee. Empty: the default inbox"),
  inbox("VCL_TEAM_EMAIL", "Vaidhyashala Clinic"),
  inbox("YSC_TEAM_EMAIL", "The Yogshala Clinic"),
  inbox("YJ_TEAM_EMAIL", "The Yogshala Jobs"),
  inbox("ICOA_TEAM_EMAIL", "ICOA"),
  inbox("AJO_TEAM_EMAIL", "AcharyaJiOnline.com"),
  inbox("TGMY_TEAM_EMAIL", "Grand Master of Yoga"),
  inbox("KATHA_TEAM_EMAIL", "Bhagwat Katha"),
  inbox("AFF_TEAM_EMAIL", "Arogya Film Festival"),
  inbox("AWARDS_TEAM_EMAIL", "Healthcare Awards"),
];

export const RUNTIME_SETTINGS: readonly Entry[] = [
  ...APP_SETTINGS,
  // Not an app value: it is never handed out by /settings/apps/website, so the website keeps its own copy in its .env
  secret("NGT_SSR_READ_KEY", "website", "Website read key", "Must equal NGT_SSR_READ_KEY in the website's .env. Gives the website's server its own limit for loading page content",
    z.string().regex(/^[a-f0-9]{64}$/, "Use the 64-character key made of 0-9 and a-f")),

  secret("OPENAI_API_KEY", "ai", "OpenAI API key", "Starts with sk-. Careers, Media Feed and SEO use it.", z.string().regex(/^sk-[\w-]{20,300}$/, "An OpenAI key starts with sk- and has no spaces")),
  { key: "OPENAI_MODEL", group: "ai", label: "Main model", hint: "Careers match score, JD writer, Media Feed and SEO", kind: "select", options: MODEL_OPTIONS, rule: listedModel },
  { key: "OPENAI_MODEL_FAST", group: "ai", label: "Fast model", hint: "Reading CV details and the candidate photo check", kind: "select", options: MODEL_OPTIONS, rule: listedModel },
  secret("GEMINI_API_KEY", "ai", "Gemini API key", "SEO audit: second AI provider, used when OpenAI is unavailable."),
  { key: "GEMINI_MODEL", group: "ai", label: "Gemini model", hint: "SEO audit and AI recommendations when Gemini is used", kind: "select", options: GEMINI_OPTIONS, rule: listedGemini },

  { key: "SMTP_HOST", group: "email", label: "Mail server", hint: "Host name of the SMTP relay", kind: "text", rule: hostname },
  { key: "SMTP_PORT", group: "email", label: "Port", hint: "Usually 587 (STARTTLS) or 465 (TLS)", kind: "number", rule: z.string().regex(/^\d{1,5}$/, "Use a port number") },
  { key: "SMTP_SECURE", group: "email", label: "Implicit TLS", hint: "On for port 465. Off uses STARTTLS (required in production).", kind: "boolean" },
  { key: "SMTP_USER", group: "email", label: "Login", hint: "SMTP user name", kind: "text", rule: plainText(254) },
  secret("SMTP_PASS", "email", "Password", "SMTP password or app password", z.string().min(1).max(500).regex(/^[^\r\n\0]+$/, "Use a single line")),
  { key: "SMTP_FROM", group: "email", label: "From address", hint: "Name <mail@example.org> or mail@example.org", kind: "text", rule: fromAddress },

  secret("OPUS_API_KEY", "whatsapp", "Opus API key", "OTP, visitor confirmations and team alerts"),
  secret("MEDIA360_API_KEY", "whatsapp", "Media360 API key", "Approved WhatsApp templates through Media360"),
  { key: "WHATSAPP_CONTACT_PHONE", group: "whatsapp", label: "Help number in messages", hint: "Printed at the end of visitor WhatsApp messages when Settings → General has no WhatsApp number", kind: "phone", rule: z.string().regex(/^\+?[\d\s()-]{8,20}$/, "Use a valid phone number") },

  secret("TURNSTILE_SECRET", "bots", "Turnstile secret", "Website forms"),
  secret("TURNSTILE_INVISIBLE_SECRET", "bots", "Invisible Turnstile secret", "Donation checkout"),

  { key: "GA4_PROPERTY_ID", group: "google", label: "GA4 property ID", hint: "Numbers only", kind: "text" },
  { key: "GSC_SITE_URL", group: "google", label: "Search Console property", hint: "sc-domain:namogange.org or an https:// prefix ending in /", kind: "text" },
  { key: "GOOGLE_SERVICE_ACCOUNT_EMAIL", group: "google", label: "Service account email", hint: "…@….iam.gserviceaccount.com", kind: "email" },
  { key: "GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY", group: "google", label: "Service account private key", hint: "The full PEM block or the base64 JSON key", kind: "longSecret", rule: z.string().min(100, "Paste the complete key").max(8000).regex(/^[^\0]+$/) },
  secret("PAGESPEED_API_KEY", "google", "PageSpeed API key", "Optional; without it Google allows a small shared quota"),

  secret("YOUTUBE_API_KEY", "mediaFeed", "YouTube API key", "Channel and search results, removed-video checks"),
  secret("META_ACCESS_TOKEN", "mediaFeed", "Facebook page token", "Our own posts and their likes (with the linked Instagram account)"),
  { key: "REDDIT_CLIENT_ID", group: "mediaFeed", label: "Reddit app ID", hint: "Script-type Reddit app", kind: "text", rule: z.string().regex(/^[\w-]{10,40}$/, "Use the Reddit app ID") },
  secret("REDDIT_CLIENT_SECRET", "mediaFeed", "Reddit app secret", "Script-type Reddit app"),
  { key: "REDDIT_USERNAME", group: "mediaFeed", label: "Reddit user name", hint: "Shown in the request agent", kind: "text", rule: z.string().regex(/^[\w-]{3,20}$/, "Use a Reddit user name") },
  secret("PEXELS_API_KEY", "mediaFeed", "Pexels API key", "Free stock photos as picture ideas"),

  inbox("FORM_NOTIFY_EMAIL", "Default inbox", "Used by every form below whose own box is empty"),
  ...TEAM_INBOXES,

  { key: "ADMIN_WHATSAPP_NUMBERS", group: "teamWhatsApp", label: "Default team numbers", hint: "Used by every form below whose own box is empty. Up to 10 Indian mobiles, comma-separated", kind: "phones", rule: plainText(200).regex(/\d/, "Add at least one number") },
  ...TEAM_INBOXES.map(({ key, label }) => teamPhone(teamPhoneKey(key as TeamInboxKey), label)),
];

const byKey = new Map(RUNTIME_SETTINGS.map(entry => [entry.key, entry]));
const envRules = new Map<string, z.ZodType>(Object.entries(envFieldSchemas));
// Stored encrypted and never shown again: every key, and every website and admin panel value
const isSecret = (entry: Entry) => entry.kind === "secret" || entry.kind === "longSecret" || Boolean(entry.app);
const context = (key: string) => "runtime-setting:" + key;
const hour = 3_600_000;

interface StoredSetting {
  _id: string;
  raw?: string;
  packed?: string;
  version: number;
  updatedAt: Date;
  updatedBy: ObjectId;
  resetAt?: Date;
  resetBy?: ObjectId;
}
const collection = () => database().collection<StoredSetting>("ngt_runtime_settings");

/* ---------------- validation ---------------- */

function entryFor(key: string): Entry {
  const entry = byKey.get(key);
  if (!entry) throw new HttpError(404, "Unknown setting");
  return entry;
}

/** The addresses this server already accepts, so an address saved in the admin can never point at another site. */
function allowedOrigins(entry: Entry, config: Config): string[] {
  if (entry.address === "admin") return [config.ADMIN_ORIGIN];
  const sites = [...config.CORS_ORIGINS, config.WEBSITE_URL, config.NODE_ENV === "production" ? undefined : config.WEBSITE_URL_LOCAL];
  return [...new Set(sites.filter((site): site is string => Boolean(site) && site !== config.ADMIN_ORIGIN))];
}

function options(entry: Entry, config: Config): readonly Option[] | undefined {
  return entry.address ? allowedOrigins(entry, config).map(site => ({ value: site, label: site })) : entry.options;
}

/** The trimmed text to store and the typed value the backend reads, or a 400 with the rule's own message. */
function check(entry: Entry, input: string): { raw: string; parsed: unknown } {
  const raw = entry.kind === "longSecret" ? input.replace(/\r\n?/g, "\n").trim() : input.trim();
  if (!raw) throw new HttpError(400, entry.label + " cannot be empty. To go back to the server value, use “Use server value”.");
  const extra = entry.rule?.safeParse(raw);
  if (extra && !extra.success) throw new HttpError(400, entry.label + ": " + (extra.error.issues[0]?.message ?? "invalid value"));
  const rule = envRules.get(entry.key);
  if (!rule) return { raw, parsed: raw };
  const result = rule.safeParse(raw);
  if (!result.success || result.data === undefined) throw new HttpError(400, entry.label + ": " + (result.success ? "invalid value" : result.error.issues[0]?.message ?? "invalid value"));
  return { raw, parsed: result.data };
}

/* ---------------- in-memory values ---------------- */

type Override = { raw: string; parsed: unknown };
let overrides = new Map<string, Override>();

function readRow(row: StoredSetting, encryptionKey: string): string | undefined {
  if (row.packed) return unpackSecret(row.packed, encryptionKey, context(row._id));
  return row.raw;
}

/** Reads every saved value into memory. A value that no longer decrypts or validates is skipped, so .env is used. */
export async function loadRuntimeSettings(encryptionKey: string) {
  const rows = await collection().find({ $or: [{ raw: { $type: "string" } }, { packed: { $type: "string" } }] }).limit(500).toArray();
  const next = new Map<string, Override>();
  const bad = new Set<string>();
  for (const row of rows) {
    const entry = byKey.get(row._id);
    if (!entry) continue;
    try {
      const raw = readRow(row, encryptionKey);
      if (raw !== undefined) next.set(row._id, check(entry, raw));
    } catch {
      bad.add(row._id);
    }
  }
  overrides = next;
  if (bad.size) log.warn({ event: "runtime_settings_unreadable", keys: [...bad] });
}

/** Re-reads saved values every 30 seconds, so a change made on another server process reaches this one. */
export function startRuntimeSettingsRefresh(encryptionKey: string, everyMs = 30_000) {
  const timer = setInterval(() => {
    loadRuntimeSettings(encryptionKey).catch(() => log.warn({ event: "runtime_settings_refresh_failed" }));
  }, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}

/** Admin value first, then the process environment. For code that reads keys outside the validated config. */
export function runtimeEnv(name: string): string | undefined {
  return overrides.get(name)?.raw ?? (process.env[name]?.trim() || undefined);
}

const bases = new WeakMap<object, Config>();

const WEBSITE_ADDRESS = "website.NEXT_PUBLIC_CLIENT_URL";

/** The value saved for an app. An address counts only while the backend still allows it. */
function savedAppValue(key: string, config: Config): string | undefined {
  const entry = byKey.get(key), saved = overrides.get(key)?.raw;
  return entry && saved && (!entry.address || allowedOrigins(entry, config).includes(saved)) ? saved : undefined;
}

/**
 * The same config object, except that every key listed above is read live: the admin value when one is saved,
 * otherwise the .env value. Code keeps reading `config.SMTP_HOST` etc. and picks up a change without a restart.
 */
export function withRuntimeSettings(config: Config): Config {
  if (bases.has(config)) return config;
  const envValues: Record<string, unknown> = { ...config };
  const live: Config = { ...config };
  for (const entry of RUNTIME_SETTINGS) {
    if (!envRules.has(entry.key)) continue;
    const fallback = envValues[entry.key];
    Object.defineProperty(live, entry.key, { enumerable: true, get: () => overrides.get(entry.key)?.parsed ?? fallback });
  }
  bases.set(live, config);
  return live;
}

/** The last website read accepted with the read key. In memory only: it answers whether the website sends the same key. */
let websiteRead: { key: string; at: number } | undefined;
export function noteWebsiteRead(config: Config) {
  if (config.NGT_SSR_READ_KEY) websiteRead = { key: config.NGT_SSR_READ_KEY, at: Date.now() };
}

/** Clears the in-memory values. Tests only. */
export function resetRuntimeSettingsCache() {
  overrides = new Map();
  websiteRead = undefined;
}

/** The values saved for one app, by .env name. The admin panel follows the website's address unless it has its own. */
function appValues(app: AppId, config: Config): Record<string, string> {
  const values: Record<string, string> = {};
  for (const entry of APP_SETTINGS) {
    if (entry.app !== app || !entry.name) continue;
    const saved = savedAppValue(entry.key, config) ?? (entry.key === "admin.NEXT_PUBLIC_CLIENT_URL" ? savedAppValue(WEBSITE_ADDRESS, config) : undefined);
    if (saved) values[entry.name] = saved;
  }
  return values;
}

/* ---------------- what the admin may see ---------------- */

function fingerprint(value: string, encryptionKey: string) {
  const key = createHash("sha256").update("ngt-runtime-fingerprint:" + encryptionKey).digest();
  const hex = createHmac("sha256", key).update(value).digest("hex");
  return hex.slice(0, 4) + "-" + hex.slice(4, 8);
}

function display(value: unknown): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (Array.isArray(value)) return value.length ? value.join(", ") : undefined;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value);
  return undefined;
}

/** The .env side of a setting, as text. Config keys come from the parsed config, the others from process.env. */
function envText(entry: Entry, config: Config): string | undefined {
  if (!envRules.has(entry.key)) return process.env[entry.key]?.trim() || undefined;
  const values: Record<string, unknown> = { ...(bases.get(config) ?? config) };
  return display(values[entry.key]);
}

type Status = {
  key: string; group: GroupId; app?: AppId; name?: string; label: string; hint: string; kind: Kind; options?: readonly Option[];
  source: "admin" | "env" | "none"; unreadable: boolean; value?: string; envValue?: string;
  fingerprint?: string; envFingerprint?: string; updatedAt?: Date; updatedBy?: string;
};

function describe(entry: Entry, row: StoredSetting | null | undefined, config: Config, names: Map<string, string>): Status {
  const env = envText(entry, config);
  let saved: string | undefined;
  let broken = false;
  if (row && (row.raw !== undefined || row.packed !== undefined)) {
    try { saved = readRow(row, config.DATA_ENCRYPTION_KEY); } catch { broken = true; }
  }
  const secretValue = isSecret(entry);
  // This server cannot see an app's own .env, so "env" for an app only means that nothing is saved here
  const source = saved !== undefined ? "admin" : env !== undefined || entry.app ? "env" : "none";
  const effective = saved ?? env;
  return {
    key: entry.key, group: entry.group, app: entry.app, name: entry.name, label: entry.label, hint: entry.hint, kind: entry.kind, options: options(entry, config),
    source, unreadable: broken,
    value: secretValue ? undefined : effective,
    envValue: secretValue ? undefined : env,
    fingerprint: secretValue && effective ? fingerprint(effective, config.DATA_ENCRYPTION_KEY) : undefined,
    envFingerprint: secretValue && env ? fingerprint(env, config.DATA_ENCRYPTION_KEY) : undefined,
    updatedAt: saved !== undefined ? row?.updatedAt : undefined,
    updatedBy: saved !== undefined && row ? names.get(row.updatedBy.toHexString()) : undefined,
  };
}

async function staffNames(rows: StoredSetting[]) {
  const ids = [...new Map(rows.map(row => [row.updatedBy.toHexString(), row.updatedBy])).values()];
  if (!ids.length) return new Map<string, string>();
  const people = await staff().find({ _id: { $in: ids } }, { projection: { first_name: 1, last_name: 1 } }).limit(500).toArray();
  return new Map(people.map(person => [person._id.toHexString(), [person.first_name, person.last_name].filter(Boolean).join(" ")]));
}

/** Audit view of a value: secrets as a fingerprint only, never the value. */
function auditView(entry: Entry, raw: string | undefined, encryptionKey: string) {
  if (raw === undefined) return { source: "env" };
  return isSecret(entry) ? { source: "admin", fingerprint: fingerprint(raw, encryptionKey) } : { source: "admin", value: raw };
}

/* ---------------- connection checks ---------------- */

type Check = { ok: boolean; message: string; checks?: { model: string; ok: boolean; message: string }[] };

async function checkOpenAI(): Promise<Check> {
  const key = runtimeEnv("OPENAI_API_KEY");
  if (!key) return { ok: false, message: "No OpenAI key is saved here or in the server .env." };
  const models = [...new Set([runtimeEnv("OPENAI_MODEL") ?? DEFAULT_MAIN_MODEL, runtimeEnv("OPENAI_MODEL_FAST") ?? DEFAULT_FAST_MODEL])];
  const checks: { model: string; ok: boolean; message: string }[] = [];
  for (const model of models) {
    try {
      // Reading a model's details is free: no tokens are used
      const response = await fetch("https://api.openai.com/v1/models/" + encodeURIComponent(model), {
        headers: { Authorization: "Bearer " + key }, signal: AbortSignal.timeout(10_000), redirect: "error",
      });
      const message = response.ok ? "Available"
        : response.status === 401 ? "OpenAI refused this key (401). Save a new key."
        : response.status === 403 ? "This key's project is not allowed to use this model (403)."
        : response.status === 404 ? "This key cannot use this model (404)."
        : response.status === 429 ? "Rate limited or out of credit (429)."
        : "OpenAI answered " + response.status + ".";
      checks.push({ model, ok: response.ok, message });
    } catch {
      checks.push({ model, ok: false, message: "OpenAI could not be reached." });
    }
  }
  const ok = checks.every(item => item.ok);
  return { ok, message: ok ? "The key works with both models." : "Some checks failed.", checks };
}

async function checkGemini(config: Config): Promise<Check> {
  const key = config.GEMINI_API_KEY;
  if (!key) return { ok: false, message: "No Gemini key is saved here or in the server .env." };
  const model = config.GEMINI_MODEL || DEFAULT_GEMINI_MODEL;
  let check: { model: string; ok: boolean; message: string };
  try {
    // Reading a model's details is free; the key goes in a header, never in the URL
    const response = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model), {
      headers: { "x-goog-api-key": key }, signal: AbortSignal.timeout(10_000), redirect: "error",
    });
    const message = response.ok ? "Available"
      : [400, 401, 403].includes(response.status) ? "Google refused this key (" + response.status + "). Save a new key."
      : response.status === 404 ? "This key cannot use this model (404)."
      : response.status === 429 ? "Rate limited or out of quota (429)."
      : "Google answered " + response.status + ".";
    check = { model, ok: response.ok, message };
  } catch {
    check = { model, ok: false, message: "Google could not be reached." };
  }
  return { ok: check.ok, message: check.ok ? "The key works with this model." : "The check failed.", checks: [check] };
}

/** A key that differs from the website's causes no error there, only the lower visitor limit, so staff need a way to see it. */
function checkWebsiteKey(config: Config): Check {
  const key = config.NGT_SSR_READ_KEY;
  if (!key) return { ok: false, message: "No website read key is saved here or in the server .env." };
  const minutes = websiteRead?.key === key ? Math.floor((Date.now() - websiteRead.at) / 60_000) : undefined;
  if (minutes === undefined || minutes >= 10) {
    return { ok: false, message: "The website has not used this key in the last 10 minutes. Open any website page and test again. If this message stays, the key in the website's .env is missing or different." };
  }
  return { ok: true, message: "The website is using this key (last page read " + (minutes ? minutes + " min ago" : "just now") + ")." };
}

async function checkSmtp(config: Config): Promise<Check> {
  if (!config.SMTP_HOST || !config.SMTP_PORT) return { ok: false, message: "Mail server and port are not set." };
  if (config.NODE_ENV === "production") {
    const host = config.SMTP_HOST;
    const addresses = isIP(host) ? [host] : (await lookup(host, { all: true }).catch(() => [])).map(item => item.address);
    if (!addresses.length) return { ok: false, message: "The mail server name does not resolve." };
    if (addresses.some(isPrivateIp)) return { ok: false, message: "The mail server must be a public address." };
  }
  const transport = nodemailer.createTransport({
    host: config.SMTP_HOST, port: config.SMTP_PORT, secure: config.SMTP_SECURE,
    requireTLS: config.NODE_ENV === "production" && !config.SMTP_SECURE,
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 10_000,
    auth: config.SMTP_USER && config.SMTP_PASS ? { user: config.SMTP_USER, pass: config.SMTP_PASS } : undefined,
  });
  try {
    await transport.verify();
    return { ok: true, message: "Connected and signed in to the mail server." };
  } catch {
    return { ok: false, message: "Could not connect or sign in. Check the server, port, TLS, login and password." };
  } finally {
    transport.close();
  }
}

/* ---------------- routes ---------------- */

const empty = z.strictObject({});
const appParams = z.strictObject({ app: z.enum(RUNTIME_APPS) });
const keyParams = z.strictObject({ key: z.string().max(64).refine(key => byKey.has(key), "Unknown setting") });
const valueBody = z.strictObject({ value: z.string().max(8000) });
const providerParams = z.strictObject({ provider: z.enum(["openai", "gemini", "smtp", "website"]) });
const duplicateKey = (error: unknown) => Boolean(error && typeof error === "object" && "code" in error && error.code === 11000);

export function createRuntimeSettings(config: Config, auth: ReturnType<typeof createAuth>) {
  const router = Router();

  // Read by the website's and the admin panel's servers for every visitor, before any login: public values only.
  router.get("/settings/apps/:app", (req, res) => {
    const { app } = parse(appParams, req.params);
    parse(empty, req.query);
    res.json({ values: appValues(app, config) });
  });

  router.get("/system/runtime-settings", ...auth.requirePermission("system.read"), async (req, res) => {
    parse(empty, req.query);
    const rows = await collection().find({}).limit(500).toArray();
    const saved = new Map(rows.map(row => [row._id, row]));
    const names = await staffNames(rows.filter(row => row.raw !== undefined || row.packed !== undefined));
    res.set("Cache-Control", "no-store").json({
      groups: RUNTIME_GROUPS,
      items: RUNTIME_SETTINGS.map(entry => describe(entry, saved.get(entry.key), config, names)),
    });
  });

  router.put("/system/runtime-settings/:key", ...auth.requirePermission("system.manage", true), async (req, res) => {
    const { key } = parse(keyParams, req.params);
    parse(empty, req.query);
    const { value } = parse(valueBody, req.body);
    await limit(req, "runtime-settings", res.locals.actor._id.toHexString(), 60, hour);
    const entry = entryFor(key);
    const checked = check(entry, value);
    if (entry.address && !allowedOrigins(entry, config).includes(checked.raw)) {
      throw new HttpError(400, entry.label + ": choose an address from the list. A new domain first goes in CORS_ORIGINS in the backend .env.");
    }
    const before = await collection().findOne({ _id: key });
    let previous: string | undefined;
    try { previous = before ? readRow(before, config.DATA_ENCRYPTION_KEY) : undefined; } catch { previous = undefined; }
    const meta = { updatedAt: new Date(), updatedBy: res.locals.actor._id };
    // A secret is stored only encrypted; a plain value only as text. The other field is removed so a kind never mixes.
    const update: UpdateFilter<StoredSetting> = isSecret(entry)
      ? { $set: { ...meta, packed: packSecret(checked.raw, config.DATA_ENCRYPTION_KEY, context(key)) }, $unset: { raw: "", resetAt: "", resetBy: "" }, $inc: { version: 1 } }
      : { $set: { ...meta, raw: checked.raw }, $unset: { packed: "", resetAt: "", resetBy: "" }, $inc: { version: 1 } };
    try {
      await collection().updateOne({ _id: key }, update, { upsert: true });
    } catch (error) {
      if (duplicateKey(error)) throw new HttpError(409, "Someone saved this setting at the same moment. Reload and try again.");
      throw error;
    }
    overrides.set(key, checked);
    await audit(req, "RUNTIME_SETTING_UPDATED", "runtime_setting", key,
      auditView(entry, previous, config.DATA_ENCRYPTION_KEY), auditView(entry, checked.raw, config.DATA_ENCRYPTION_KEY));
    log.info({ event: "runtime_setting_updated", key });
    const row = await collection().findOne({ _id: key });
    res.json(describe(entry, row, config, await staffNames(row ? [row] : [])));
  });

  // Goes back to the .env value. The record stays (with resetAt) and the audit trail keeps the history.
  router.post("/system/runtime-settings/:key/reset", ...auth.requirePermission("system.manage", true), async (req, res) => {
    const { key } = parse(keyParams, req.params);
    parse(empty, req.query);
    parse(empty, req.body ?? {});
    const entry = entryFor(key);
    const before = await collection().findOneAndUpdate(
      { _id: key, $or: [{ raw: { $type: "string" } }, { packed: { $type: "string" } }] },
      { $unset: { raw: "", packed: "" }, $set: { resetAt: new Date(), resetBy: res.locals.actor._id }, $inc: { version: 1 } },
    );
    if (!before) throw new HttpError(404, "No admin value is saved for this setting");
    let previous: string | undefined;
    try { previous = readRow(before, config.DATA_ENCRYPTION_KEY); } catch { previous = undefined; }
    overrides.delete(key);
    await audit(req, "RUNTIME_SETTING_RESET", "runtime_setting", key, auditView(entry, previous, config.DATA_ENCRYPTION_KEY), { source: "env" });
    log.info({ event: "runtime_setting_reset", key });
    res.json(describe(entry, null, config, new Map()));
  });

  router.post("/system/runtime-settings/test/:provider", ...auth.requirePermission("system.manage"), async (req, res) => {
    const { provider } = parse(providerParams, req.params);
    parse(empty, req.query);
    parse(empty, req.body ?? {});
    await limit(req, "runtime-settings-test", res.locals.actor._id.toHexString(), 20, hour);
    res.json(provider === "openai" ? await checkOpenAI() : provider === "gemini" ? await checkGemini(config) : provider === "website" ? checkWebsiteKey(config) : await checkSmtp(config));
  });

  return router;
}
