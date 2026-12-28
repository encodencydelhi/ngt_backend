import type { Request, Response, Router } from "express";
import { z } from "zod";
import { randomToken, sha256, packSecret, unpackSecret } from "./crypto.ts";
import { hmac } from "./donations.ts";
import type { Config } from "./env.ts";
import { cookie, HttpError, parse } from "./http.ts";
import { ip, limit } from "./rate.ts";
import { audit, database } from "./store.ts";
import { name, opaqueToken, text } from "./validation.ts";

type Account = {
  _id: string;
  version: number;
  details?: string;
  sessionDigest?: string;
  expiresAt?: Date;
};
const accounts = () => database().collection<Account>("ngt_website_accounts");
export const accountIndex = () => accounts().createIndex({ sessionDigest: 1 }, { unique: true, sparse: true });
const details = z.strictObject({
  name,
  city: z.union([z.literal(""), text(1, 80).refine(value => /^[\p{L}][\p{L}\p{M} .’'()-]*$/u.test(value))]),
});
const update = details.extend({ version: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER) });
const empty = z.strictObject({});
const lifetime = 60 * 60 * 1000;
const cookieName = "ngt_website_session";
const options = (config: Config) => ({
  path: "/api/v1/account", httpOnly: true, secure: config.COOKIE_SECURE, sameSite: "strict" as const,
});
const unauthorized = () => new HttpError(401, "Please sign in again.");

// Only called after an account-specific code has been atomically consumed.
// A fresh sign-in revokes any previous session for this number.
export async function signIn(config: Config, req: Request, res: Response, verifiedMobile: string) {
  const id = hmac(config.DATA_ENCRYPTION_KEY, "website-account:" + verifiedMobile);
  const token = randomToken();
  await accounts().updateOne({ _id: id }, {
    $set: { sessionDigest: sha256(token), expiresAt: new Date(Date.now() + lifetime) },
    $setOnInsert: { version: 0 },
  }, { upsert: true });
  await audit(req, "WEBSITE_SIGN_IN", "WebsiteAccount", id);
  res.cookie(cookieName, token, { ...options(config), maxAge: lifetime });
  res.json({ success: true });
}

export function mountAccount(router: Router, config: Config, origin: (req: Request) => string) {
  router.use("/account", (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    res.set("X-Robots-Tag", "noindex, nofollow");
    origin(req);
    parse(empty, req.query);
    if (!req.is("application/json")) throw new HttpError(415, "Send JSON.");
    next();
  });
  async function session(req: Request) {
    await limit(req, "website-account-ip", ip(req), 60, 60_000);
    const value = opaqueToken.safeParse(cookie(req, cookieName));
    if (!value.success) throw unauthorized();
    return { sessionDigest: sha256(value.data), expiresAt: { $gt: new Date() } };
  }
  router.post("/account/profile", async (req, res) => {
    const filter = await session(req);
    parse(empty, req.body);
    const row = await accounts().findOne(filter);
    if (!row) throw unauthorized();
    const profile = row.details
      ? details.parse(JSON.parse(unpackSecret(row.details, config.DATA_ENCRYPTION_KEY, "profile:" + row._id)))
      : { name: "", city: "" };
    res.json({ ...profile, version: row.version });
  });
  router.post("/account/save", async (req, res) => {
    const filter = await session(req);
    const input = parse(update, req.body);
    const row = await accounts().findOne(filter, { projection: { _id: 1 } });
    if (!row) throw unauthorized();
    const profile = { name: input.name, city: input.city };
    const encrypted = packSecret(JSON.stringify(profile), config.DATA_ENCRYPTION_KEY, "profile:" + row._id);
    const saved = await accounts().updateOne({ ...filter, _id: row._id, version: input.version }, {
      $set: { details: encrypted }, $inc: { version: 1 },
    });
    if (!saved.modifiedCount) throw new HttpError(409, "Your profile changed. Reload before saving again.");
    await audit(req, "WEBSITE_PROFILE_UPDATED", "WebsiteAccount", row._id);
    res.json({ ...profile, version: input.version + 1 });
  });
  router.post("/account/logout", async (req, res) => {
    const filter = await session(req);
    parse(empty, req.body);
    const row = await accounts().findOneAndUpdate(filter, { $unset: { sessionDigest: "", expiresAt: "" } });
    if (row) await audit(req, "WEBSITE_SIGN_OUT", "WebsiteAccount", row._id);
    res.clearCookie(cookieName, options(config));
    res.json({ success: true });
  });
}
