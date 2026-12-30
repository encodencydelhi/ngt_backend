import { timingSafeEqual } from "node:crypto";
import { HttpError } from "./http.ts";
import { counters } from "./store.ts";
import { sha256 } from "./crypto.ts";
import type { Request } from "express";

export async function limit(req: Request, scope: string, identity: string, maximum: number, windowMs: number, message = "Too many requests. Try again later.") {
  const now = Date.now();
  const expiresAt = new Date(now + windowMs);
  const id = sha256(scope + ":" + identity);
  const recent = { $filter: { input: { $ifNull: ["$hits", []] }, cond: { $gt: ["$$this", now - windowMs] } } };
  const update = [
    { $set: { hits: recent } },
    { $set: { lastAccepted: { $lt: [{ $size: "$hits" }, maximum] } } },
    { $set: { hits: { $cond: ["$lastAccepted", { $concatArrays: ["$hits", [now]] }, "$hits"] },
      expiresAt: { $cond: ["$lastAccepted", expiresAt, "$expiresAt"] } } },
  ];
  let row;
  try {
    row = await counters().findOneAndUpdate({ _id: id }, update, { upsert: true, returnDocument: "after" });
  } catch (error) {
    if (!(typeof error === "object" && error && "code" in error && error.code === 11000)) throw error;
    row = await counters().findOneAndUpdate({ _id: id }, update, { returnDocument: "after" });
  }
  if (!row) throw new HttpError(503, "Request could not be completed");
  if (!row.lastAccepted) {
    req.res?.setHeader("Retry-After", Math.max(1, Math.ceil((row.hits[0] + windowMs - Date.now()) / 1000)));
    throw new HttpError(429, message);
  }
}

export function ip(req: Request) {
  return req.ip ?? "unknown";
}

// Only identified website servers reading public content use the rendering budget.
// This never sets an identity, skips an IP block or grants access to staff data.
export function isWebsiteRead(req: Request, key?: string): boolean {
  if (!key || req.method !== "GET") return false;
  const token = req.get("x-ngt-website-read");
  if (!token || !/^[a-f0-9]{64}$/.test(token) || token.length !== key.length) return false;
  if (!/^\/(?:seo\/page\/[^/]+|seo\/by-path|site-pages\/[^/]+|site-pages\/details\/(?:objective|initiative|album)\/[^/]+|public\/sitemap-entries|public\/locations(?:\/[^/]+)?|about-page|blog|blog\/categories)$/.test(req.path)) return false;
  return timingSafeEqual(Buffer.from(token), Buffer.from(key));
}
