// Google service-account access for live GA4 and Search Console data (ported from the Moksha Sewa backend).
// The JWT is signed locally and exchanged for a short-lived token; nothing else leaves this server.
import crypto from "node:crypto";
import { z } from "zod";
import type { Config } from "../env.ts";

export const GOOGLE_SCOPES = {
  analytics: "https://www.googleapis.com/auth/analytics.readonly",
  searchConsole: "https://www.googleapis.com/auth/webmasters.readonly",
} as const;

type GoogleConfig = Pick<Config, "GOOGLE_SERVICE_ACCOUNT_EMAIL" | "GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY">;

const tokenCache = new Map<string, { token: string; expiresAt: number }>();

/** A safe, short reason for the admin screen; never a raw provider body. */
export class GoogleError extends Error {}

function fromJson(candidate: string): string | null {
  try {
    const parsed: unknown = JSON.parse(candidate);
    if (typeof parsed === "string") return parsed.trim();
    const withKey = z.object({ private_key: z.string() }).safeParse(parsed);
    return withKey.success ? withKey.data.private_key.trim() : null;
  } catch {
    return null;
  }
}

/** Accepts the PEM with real or escaped newlines, the whole service-account JSON, or either of those base64-encoded. */
export function normalizePrivateKey(value: string): string {
  let key = value.trim();
  key = fromJson(key) ?? key;
  if ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'"))) key = key.slice(1, -1);
  key = key.replace(/\\\\n/g, "\\n").replace(/\\r\\n/g, "\n").replace(/\\n/g, "\n").replace(/\r\n/g, "\n");
  if (!key.includes("BEGIN PRIVATE KEY")) {
    const decoded = Buffer.from(key, "base64").toString("utf8").trim();
    const decodedKey = fromJson(decoded);
    if (decodedKey) key = decodedKey;
    else if (decoded.includes("BEGIN PRIVATE KEY")) key = decoded;
  }
  return key.replace(/\\n/g, "\n").replace(/\r\n/g, "\n");
}

export function hasGoogleServiceAccount(config: GoogleConfig): boolean {
  return Boolean(config.GOOGLE_SERVICE_ACCOUNT_EMAIL && config.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY);
}

const tokenReply = z.object({ access_token: z.string().min(1).optional(), expires_in: z.number().optional(), error: z.string().optional() });

export async function googleAccessToken(config: GoogleConfig, scopes: string[]): Promise<string> {
  const email = config.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  const rawKey = config.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY;
  if (!email || !rawKey) throw new GoogleError("Google service account is not configured");
  const scope = [...scopes].sort().join(" ");
  // A new service account saved in Admin → Settings must not reuse the old account's token
  const cacheKey = crypto.createHash("sha256").update(email + "\n" + rawKey).digest("hex").slice(0, 16) + " " + scope;
  const cached = tokenCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;

  const now = Math.floor(Date.now() / 1000);
  const encode = (value: string | Buffer) => Buffer.from(value).toString("base64url");
  const unsigned = encode(JSON.stringify({ alg: "RS256", typ: "JWT" })) + "." + encode(JSON.stringify({ iss: email, scope, aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 }));
  let keyObject: crypto.KeyObject;
  try {
    keyObject = crypto.createPrivateKey(normalizePrivateKey(rawKey));
  } catch {
    throw new GoogleError("Google service-account private key is invalid. Store the complete PEM (with \\n) or base64 JSON.");
  }
  const assertion = unsigned + "." + encode(crypto.sign("RSA-SHA256", Buffer.from(unsigned), keyObject));
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
  });
  const body = tokenReply.safeParse(await response.json().catch(() => null));
  if (!response.ok || !body.success || !body.data.access_token) {
    throw new GoogleError("Google rejected the service account (HTTP " + response.status + "). Check the key and that the account has access.");
  }
  tokenCache.set(cacheKey, { token: body.data.access_token, expiresAt: Date.now() + (body.data.expires_in ?? 3600) * 1000 });
  return body.data.access_token;
}

const googleErrorBody = z.object({ error: z.object({ message: z.string().optional(), status: z.string().optional() }).optional() });

/** POST JSON to a fixed Google API endpoint and return the parsed body, or a short safe error. */
export async function googlePost(token: string, endpoint: string, body: unknown, timeoutMs = 15_000): Promise<unknown> {
  const response = await fetch(endpoint, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(timeoutMs),
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new GoogleError(googleFailure(response.status, json));
  return json;
}

export async function googleGet(token: string, endpoint: string, timeoutMs = 12_000): Promise<unknown> {
  const response = await fetch(endpoint, { redirect: "error", signal: AbortSignal.timeout(timeoutMs), headers: { Authorization: "Bearer " + token } });
  const json: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new GoogleError(googleFailure(response.status, json));
  return json;
}

function googleFailure(status: number, json: unknown): string {
  const parsed = googleErrorBody.safeParse(json);
  const reason = parsed.success ? parsed.data.error?.status : undefined;
  if (status === 403) return "The service account has no access to this Google property (HTTP 403). Add it as a user.";
  if (status === 404) return "Google could not find this property (HTTP 404). Check the property ID or site URL.";
  if (status === 429) return "Google quota exceeded for now (HTTP 429). Try again later.";
  return "Google API error (HTTP " + status + (reason ? ", " + reason.slice(0, 40) : "") + ")";
}

export function safeGoogleMessage(error: unknown, fallback: string): string {
  return error instanceof GoogleError ? error.message : fallback;
}

// ---- GA4 Data API ----

const ga4Row = z.object({
  dimensionValues: z.array(z.object({ value: z.string().optional() })).optional(),
  metricValues: z.array(z.object({ value: z.string().optional() })).optional(),
});
export const ga4Report = z.object({ rows: z.array(ga4Row).optional() });
export type Ga4Row = z.infer<typeof ga4Row>;

export async function runGa4Report(token: string, propertyId: string, body: unknown, realtime = false): Promise<Ga4Row[]> {
  const method = realtime ? "runRealtimeReport" : "runReport";
  const json = await googlePost(token, "https://analyticsdata.googleapis.com/v1beta/properties/" + encodeURIComponent(propertyId) + ":" + method, body);
  return ga4Report.parse(json).rows ?? [];
}

export const metricNumber = (row: Ga4Row | undefined, index: number) => Number(row?.metricValues?.[index]?.value ?? 0) || 0;
export const dimensionText = (row: Ga4Row | undefined, index: number) => row?.dimensionValues?.[index]?.value ?? "";

// ---- Search Console ----

const gscRow = z.object({
  keys: z.array(z.string()).optional(),
  clicks: z.number().optional(),
  impressions: z.number().optional(),
  ctr: z.number().optional(),
  position: z.number().optional(),
});
export type GscRow = z.infer<typeof gscRow>;

export async function querySearchConsole(token: string, siteUrl: string, body: Record<string, unknown>, timeoutMs = 20_000): Promise<GscRow[]> {
  const json = await googlePost(token, "https://www.googleapis.com/webmasters/v3/sites/" + encodeURIComponent(siteUrl) + "/searchAnalytics/query", { type: "web", ...body }, timeoutMs);
  return z.object({ rows: z.array(gscRow).optional() }).parse(json).rows ?? [];
}

const sitemapsReply = z.object({
  sitemap: z.array(z.object({
    path: z.string().optional(),
    errors: z.union([z.string(), z.number()]).optional(),
    warnings: z.union([z.string(), z.number()]).optional(),
    lastDownloaded: z.string().optional(),
    contents: z.array(z.object({ submitted: z.union([z.string(), z.number()]).optional(), indexed: z.union([z.string(), z.number()]).optional() })).optional(),
  })).optional(),
});

export async function searchConsoleSitemaps(token: string, siteUrl: string) {
  const json = await googleGet(token, "https://www.googleapis.com/webmasters/v3/sites/" + encodeURIComponent(siteUrl) + "/sitemaps");
  return sitemapsReply.parse(json).sitemap ?? [];
}

const inspectionReply = z.object({
  inspectionResult: z.object({
    indexStatusResult: z.object({
      verdict: z.string().optional(),
      coverageState: z.string().optional(),
      lastCrawlTime: z.string().optional(),
      googleCanonical: z.string().optional(),
    }).optional(),
  }).optional(),
});

/** Google's own indexing verdict for one URL of the property (URL Inspection API, 2000 calls a day). */
export async function inspectUrl(token: string, siteUrl: string, url: string) {
  const json = await googlePost(token, "https://searchconsole.googleapis.com/v1/urlInspection/index:inspect", { inspectionUrl: url, siteUrl }, 20_000);
  return inspectionReply.parse(json).inspectionResult?.indexStatusResult ?? null;
}
