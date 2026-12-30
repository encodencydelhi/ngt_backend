import { log } from "./log.ts";
import { Router, type RequestHandler } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import type { Config } from "./env.ts";
import type { createAuth } from "./auth.ts";
import { audit, database } from "./store.ts";
import { HttpError, parse } from "./http.ts";
import { ip } from "./rate.ts";
import { sha256 } from "./crypto.ts";

/*
 * Admin → Careers & Applications → IP Block Limits. Each protected public API allows one IP `maxAttempts` requests
 * within `blockHours`; the next attempt blocks that IP on that API for `blockHours`, until it ends or staff lift it.
 * This sits on top of the fixed per-route limits in rate.ts (those always apply; these are the ones staff can tune).
 * Outside production every test comes from one machine, so blocks only start in production.
 */

interface ProtectedApi { key: string; label: string; method: "POST" | "PATCH"; paths: RegExp[]; display: string; maxAttempts: number; blockHours: number }

export const PROTECTED_APIS: ProtectedApi[] = [
  { key: "resume-upload", label: "Resume Upload", method: "POST", paths: [/^\/careers\/cv\/upload$/], display: "/careers/cv/upload", maxAttempts: 5, blockHours: 24 },
  { key: "cv-analysis", label: "AI CV Check", method: "POST", paths: [/^\/careers\/cv\/analyze$/], display: "/careers/cv/analyze", maxAttempts: 10, blockHours: 24 },
  { key: "candidate-photo", label: "Candidate Photo", method: "POST", paths: [/^\/careers\/candidates\/[a-f\d]{24}\/photo$/i], display: "/careers/candidates/:id/photo", maxAttempts: 10, blockHours: 24 },
  { key: "job-application", label: "Job Application", method: "POST", paths: [/^\/careers\/applications(?:\/[^/]+\/submit)?$/], display: "/careers/applications", maxAttempts: 10, blockHours: 24 },
  { key: "contact-enquiry", label: "Contact Enquiry", method: "POST", paths: [/^\/contact-enquiry$/], display: "/contact-enquiry", maxAttempts: 5, blockHours: 24 },
  // Its own budget: a filmmaker's entry and a screening request from a shared office or campus IP must not use up the Contact page's
  { key: "film-festival", label: "Arogya Film Festival", method: "POST", paths: [/^\/arogya-film-festival\/(?:submissions|registrations)$/], display: "/arogya-film-festival/submissions", maxAttempts: 10, blockHours: 24 },
  // IHWE 2027: one visitor may send several of the nine forms (visitor pass, delegate, Buyer–Seller Meet…)
  { key: "ihwe-2027", label: "IHWE 2027 Forms", method: "POST", paths: [/^\/ihwe\/2027\/submissions$/], display: "/ihwe/2027/submissions", maxAttempts: 15, blockHours: 24 },
  { key: "boe-2027", label: "Bharat Organic Expo 2027 Forms", method: "POST", paths: [/^\/boe\/2027\/(?:enquiries|registrations)$/], display: "/boe/2027/*", maxAttempts: 20, blockHours: 24 },
  { key: "ihex-2027", label: "Indo Himalayan Expo Forms", method: "POST", paths: [/^\/ihex\/2027\/submissions$/], display: "/ihex/2027/submissions", maxAttempts: 15, blockHours: 24 },
  { key: "phwe", label: "Punjab Wellness Expo Forms", method: "POST", paths: [/^\/phwe\/2018\/submissions$/], display: "/phwe/2018/submissions", maxAttempts: 15, blockHours: 24 },
  { key: "aviral-ganga", label: "Aviral Ganga Forms", method: "POST", paths: [/^\/aviral-ganga\/submissions$/], display: "/aviral-ganga/submissions", maxAttempts: 15, blockHours: 24 },
  { key: "meri-beti", label: "Meri Beti Mera Abhiman Forms", method: "POST", paths: [/^\/meri-beti-mera-abhiman\/submissions$/], display: "/meri-beti-mera-abhiman/submissions", maxAttempts: 15, blockHours: 24 },
  { key: "icoa", label: "ICOA Applications & Requests", method: "POST", paths: [/^\/icoa\/submissions$/], display: "/icoa/submissions", maxAttempts: 15, blockHours: 24 },
  { key: "acharyaji-online", label: "AcharyaJiOnline.com Forms", method: "POST", paths: [/^\/acharyaji-online\/submissions$/], display: "/acharyaji-online/submissions", maxAttempts: 15, blockHours: 24 },
  { key: "yogshala-jobs", label: "The Yogshala Jobs Forms", method: "POST", paths: [/^\/yogshala-jobs\/submissions$/], display: "/yogshala-jobs/submissions", maxAttempts: 15, blockHours: 24 },
  { key: "the-yogshala-clinic", label: "The Yogshala Clinic Forms", method: "POST", paths: [/^\/the-yogshala-clinic\/submissions$/], display: "/the-yogshala-clinic/submissions", maxAttempts: 15, blockHours: 24 },
  { key: "vaidhyashala-clinic", label: "Vaidhyashala Clinic Forms", method: "POST", paths: [/^\/vaidhyashala-clinic\/submissions$/], display: "/vaidhyashala-clinic/submissions", maxAttempts: 15, blockHours: 24 },
  { key: "ngt-farms", label: "NGT Farms Forms", method: "POST", paths: [/^\/ngt-farms\/submissions$/], display: "/ngt-farms/submissions", maxAttempts: 15, blockHours: 24 },
  { key: "swachh-swasth-bharat", label: "Swachh & Swasth Bharat Forms", method: "POST", paths: [/^\/swachh-swasth-bharat\/submissions$/], display: "/swachh-swasth-bharat/submissions", maxAttempts: 15, blockHours: 24 },
  { key: "bdwe", label: "Bharat Development Expo Forms", method: "POST", paths: [/^\/bdwe\/submissions$/], display: "/bdwe/submissions", maxAttempts: 15, blockHours: 24 },
  { key: "tgmy", label: "Grand Master of Yoga Forms", method: "POST", paths: [/^\/tgmy\/(?:registrations|enquiries|updates)$/], display: "/tgmy/*", maxAttempts: 15, blockHours: 24 },
  { key: "bhagwat-katha", label: "Bhagwat Katha Forms", method: "POST", paths: [/^\/bhagwat-katha\/(?:updates|hosting|sewa)$/], display: "/bhagwat-katha/*", maxAttempts: 15, blockHours: 24 },
  { key: "agritech", label: "Agritech Expo Enquiry", method: "POST", paths: [/^\/agritech-enquiries\/create$/], display: "/agritech-enquiries/create", maxAttempts: 15, blockHours: 24 },
  { key: "csr-enquiry", label: "CSR Partnership", method: "POST", paths: [/^\/csr-partnerships\/create$/], display: "/csr-partnerships/create", maxAttempts: 5, blockHours: 24 },
  { key: "support-form", label: "Support Form", method: "POST", paths: [/^\/support\/create$/], display: "/support/create", maxAttempts: 5, blockHours: 24 },
  { key: "volunteer-form", label: "Volunteer / Member", method: "POST", paths: [/^\/volunteers\/create$/, /^\/members\/create$/], display: "/volunteers/create", maxAttempts: 5, blockHours: 24 },
  { key: "campus-form", label: "Campus Engagement", method: "POST", paths: [/^\/campus-engagement\/create$/], display: "/campus-engagement/create", maxAttempts: 5, blockHours: 24 },
  { key: "ayush-mitra-form", label: "Ayush Mitra Forms", method: "POST", paths: [/^\/ayush-mitra\/(?:requests|providers)$/], display: "/ayush-mitra/requests", maxAttempts: 5, blockHours: 24 },
  { key: "phone-otp", label: "Phone OTP (WhatsApp)", method: "POST", paths: [/^\/otp\/send-mobile-otp$/], display: "/otp/send-mobile-otp", maxAttempts: 8, blockHours: 24 },
  { key: "verify-otp", label: "OTP Verification", method: "POST", paths: [/^\/otp\/verify-otp$/], display: "/otp/verify-otp", maxAttempts: 30, blockHours: 1 },
  { key: "email-otp", label: "Email OTP", method: "POST", paths: [/^\/otp\/send-email-otp$/], display: "/otp/send-email-otp", maxAttempts: 8, blockHours: 24 },
  // Sent by the page itself when an email is typed in a form with a fee, so it is counted apart and blocks for an hour only
  { key: "form-email-otp", label: "Form Email Check", method: "POST", paths: [/^\/otp\/send-form-otp$/], display: "/otp/send-form-otp", maxAttempts: 30, blockHours: 1 },
];

interface Rule { key: string; enabled: boolean; maxAttempts: number; blockHours: number }
interface Attempt { _id: ObjectId; ip: string; api: string; createdAt: Date }
interface Block { _id: ObjectId; ip: string; api: string; path: string; blockedUntil: Date; attempts: number; isBlock: boolean; liftedAt?: Date; liftedBy?: string; createdAt: Date }

const settings = () => database().collection<{ _id: "ipLimits"; rules: Rule[]; updatedAt: Date }>("ngt_settings_ip_limits");
const attempts = () => database().collection<Attempt>("ngt_ip_attempts");
const blocks = () => database().collection<Block>("ngt_ip_blocks");
const HOUR = 60 * 60 * 1000;
const byKey = (key: string) => PROTECTED_APIS.find(api => api.key === key);

export async function ipLimitIndexes() {
  await Promise.all([
    attempts().createIndex({ ip: 1, api: 1, createdAt: -1 }),
    attempts().createIndex({ createdAt: 1 }, { expireAfterSeconds: 60 * 24 * 60 * 60 }),
    blocks().createIndex({ isBlock: 1, createdAt: -1, _id: -1 }),
    blocks().createIndex({ ip: 1, api: 1, createdAt: -1 }),
    blocks().createIndex({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60 }),
  ]);
}

let cache: { at: number; rules: Map<string, Rule> } | null = null;
async function rules() {
  if (cache && Date.now() - cache.at < 15_000) return cache.rules;
  const saved = new Map((await settings().findOne({ _id: "ipLimits" }))?.rules.map(rule => [rule.key, rule]) ?? []);
  const map = new Map(PROTECTED_APIS.map(api => {
    const s = saved.get(api.key);
    return [api.key, { key: api.key, enabled: s?.enabled ?? true, maxAttempts: s?.maxAttempts ?? api.maxAttempts, blockHours: s?.blockHours ?? api.blockHours }];
  }));
  cache = { at: Date.now(), rules: map };
  return map;
}

const blockEnd = (block: Pick<Block, "blockedUntil" | "liftedAt">) => block.liftedAt && block.liftedAt < block.blockedUntil ? block.liftedAt : block.blockedUntil;

/** Mounted before the routes (and before any upload body is read). Never stops a visitor because the check itself failed. */
export function ipBlockGuard(config: Config): RequestHandler {
  return async (req, res, next) => {
    if (config.NODE_ENV !== "production") return next();
    const path = req.originalUrl.split("?")[0].toLowerCase().replace(/^\/api\/v1/, "").replace(/\/$/, "");
    const api = PROTECTED_APIS.find(item => item.method === req.method && item.paths.some(re => re.test(path)));
    if (!api) return next();
    try {
      const rule = (await rules()).get(api.key);
      const address = ip(req), now = new Date();
      // Record attempts before routing so rejected validation, OTP and CAPTCHA requests count too.
      await attempts().insertOne({ _id: new ObjectId(), ip: address, api: api.key, createdAt: now });
      if (!rule?.enabled) return next();
      const last = await blocks().find({ ip: address, api: api.key }).sort({ createdAt: -1 }).limit(1).next();
      let blockedUntil = last && blockEnd(last) > now ? blockEnd(last) : null;
      if (!blockedUntil) {
        const windowStart = new Date(now.getTime() - rule.blockHours * HOUR);
        const since = last && blockEnd(last) > windowStart ? blockEnd(last) : windowStart;
        const used = await attempts().countDocuments({ ip: address, api: api.key, createdAt: { $gt: since } });
        if (used > rule.maxAttempts) {
          blockedUntil = new Date(now.getTime() + rule.blockHours * HOUR);
          // Concurrent requests following the same block/unblock marker create one block record.
          const blockId = new ObjectId(sha256(`ip-block:${api.key}:${address}:${last?._id.toHexString() ?? "initial"}`).slice(0, 24));
          try {
            await blocks().insertOne({ _id: blockId, ip: address, api: api.key, path: path.slice(0, 200), blockedUntil, attempts: used, isBlock: true, createdAt: now });
          } catch (error) {
            if (!(typeof error === "object" && error && "code" in error && error.code === 11000)) throw error;
            const existing = await blocks().findOne({ _id: blockId });
            if (!existing) throw error;
            blockedUntil = blockEnd(existing);
          }
        }
      }
      if (blockedUntil) {
        const hours = Math.max(1, Math.ceil((blockedUntil.getTime() - Date.now()) / HOUR));
        res.setHeader("Retry-After", String(hours * 3600));
        res.status(429).json({ success: false, code: "API_BLOCKED", message: `Too many attempts. ${api.label} is blocked for your network for the next ${hours} hour${hours === 1 ? "" : "s"}.`, retryAt: blockedUntil.toISOString() });
        return;
      }
    } catch {
      log.warn({ event: "ip_block_check_failed", api: api.key });
    }
    next();
  };
}

const empty = z.strictObject({ _: z.string().max(20).optional() });
const ruleInput = z.strictObject({ key: z.string().max(40), enabled: z.boolean().optional(), maxAttempts: z.number().int().min(1).max(1000).optional(), blockHours: z.number().int().min(1).max(720).optional() });
const ipAddress = z.string().trim().min(2).max(64).regex(/^[\da-fA-F:.]+$/, "Enter a valid IP address");

export function createIpLimits(auth: ReturnType<typeof createAuth>) {
  const router = Router();
  const notLifted = { $or: [{ liftedAt: { $exists: false } }, { liftedAt: null as unknown as Date }] };

  const list: RequestHandler = async (req, res) => {
    parse(empty, req.query);
    const query = parse(z.strictObject({
      page: z.number().int().min(1).max(1000000).default(1),
      active: z.boolean().default(false),
      api: z.string().max(40).default(""),
      search: z.string().trim().max(100).default(""),
    }), req.method === "GET" ? {} : req.body);
    if (query.api && !byKey(query.api)) throw new HttpError(400, "Unknown API");
    const size = req.method === "GET" ? 500 : 15;
    const current = await rules(), now = new Date();
    const today = new Date(now); today.setHours(0, 0, 0, 0);
    const history = { isBlock: true, createdAt: { $gte: new Date(now.getTime() - 30 * 24 * HOUR) } };
    const term = query.search.toLowerCase();
    const matching = PROTECTED_APIS.filter(item => item.label.toLowerCase().includes(term)).map(item => item.key);
    const filter = { ...history, ...(query.active && { blockedUntil: { $gt: now }, ...notLifted }),
      ...(query.api && { api: query.api }),
      ...(term && { $expr: { $or: [
        { $gte: [{ $indexOfCP: [{ $toLower: "$ip" }, { $literal: term }] }, 0] },
        { $in: ["$api", matching] },
      ] } }),
    };
    const [todayRows, activeRows, blocks30d, total, ips7d] = await Promise.all([
      attempts().aggregate<{ _id: string; n: number }>([{ $match: { createdAt: { $gte: today } } }, { $group: { _id: "$api", n: { $sum: 1 } } }]).toArray(),
      blocks().aggregate<{ _id: string; n: number }>([{ $match: { isBlock: true, blockedUntil: { $gt: now }, ...notLifted } }, { $group: { _id: "$api", n: { $sum: 1 } } }]).toArray(),
      blocks().countDocuments(history), blocks().countDocuments(filter),
      attempts().distinct("ip", { createdAt: { $gte: new Date(now.getTime() - 7 * 24 * HOUR) } }),
    ]);
    const page = Math.min(query.page, Math.max(1, Math.ceil(total / size)));
    const recent = await blocks().find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * size).limit(size).toArray();
    const todayBy = new Map(todayRows.map(row => [row._id, row.n])), activeBy = new Map(activeRows.map(row => [row._id, row.n]));
    const ruleRows = PROTECTED_APIS.map(api => ({ ...current.get(api.key)!, label: api.label, path: api.display,
      defaults: { maxAttempts: api.maxAttempts, blockHours: api.blockHours }, attemptsToday: todayBy.get(api.key) ?? 0, blockedNow: activeBy.get(api.key) ?? 0 }));
    const blockRows = recent.map(block => ({
      id: block._id.toHexString(), ip: block.ip, api: block.api, apiLabel: byKey(block.api)?.label ?? block.api, path: block.path,
      attempts: block.attempts, blockedAt: block.createdAt, blockedUntil: block.blockedUntil,
      status: block.liftedAt && block.liftedAt < block.blockedUntil ? "Unblocked" : blockEnd(block) > now ? "Blocked" : "Expired",
      liftedAt: block.liftedAt ?? null, liftedBy: block.liftedBy ?? null,
    }));
    res.json({ rules: ruleRows, blocks: blockRows, total, page, stats: {
      blockedNow: activeRows.reduce((total, row) => total + row.n, 0), blocks30d,
      attemptsToday: ruleRows.reduce((n, row) => n + row.attemptsToday, 0), ips7d: ips7d.length,
      protectedOn: ruleRows.filter(row => row.enabled).length, protectedTotal: ruleRows.length } });
  };
  router.get("/api-limits/admin", ...auth.requirePermission("system.read"), list);
  router.post("/api-limits/admin/search", ...auth.requirePermission("system.read"), list);

  router.put("/api-limits/admin", ...auth.requirePermission("system.manage"), async (req, res) => {
    parse(empty, req.query);
    const { rules: incoming } = parse(z.strictObject({ rules: z.array(ruleInput).max(PROTECTED_APIS.length) }), req.body);
    const current = await rules(), before = [...current.values()].map(rule => ({ ...rule }));
    for (const item of incoming) {
      const rule = current.get(item.key);
      if (!rule) throw new HttpError(400, "Unknown API");
      current.set(item.key, { ...rule, ...Object.fromEntries(Object.entries(item).filter(([, v]) => v !== undefined)) });
    }
    const next = [...current.values()];
    await settings().updateOne({ _id: "ipLimits" }, { $set: { rules: next, updatedAt: new Date() } }, { upsert: true });
    cache = null;
    await audit(req, "IP_LIMITS_UPDATED", "settings", "ipLimits", before, next);
    res.json(next);
  });

  router.post("/api-limits/admin/unblock", ...auth.requirePermission("system.manage"), async (req, res) => {
    parse(empty, req.query);
    const body = parse(z.strictObject({ ip: ipAddress, api: z.string().max(40).optional() }), req.body);
    if (body.api && !byKey(body.api)) throw new HttpError(400, "Unknown API");
    const keys = body.api ? [body.api] : PROTECTED_APIS.map(api => api.key);
    const actor = res.locals.actor, by = [actor.first_name, actor.last_name].filter(Boolean).join(" ") || actor.email, now = new Date();
    const lifted = await blocks().updateMany({ ip: body.ip, api: { $in: keys }, isBlock: true, blockedUntil: { $gt: now }, ...notLifted }, { $set: { liftedAt: now, liftedBy: by } });
    // zero-length rows mark where each API's count starts again
    await blocks().insertMany(keys.map(api => ({ _id: new ObjectId(), ip: body.ip, api, path: "", blockedUntil: now, attempts: 0, isBlock: false, liftedAt: now, liftedBy: by, createdAt: now })));
    await audit(req, "IP_UNBLOCKED", "settings", "ipLimits", undefined, { ip: body.ip, api: body.api ?? "all", lifted: lifted.modifiedCount });
    res.json({ lifted: lifted.modifiedCount });
  });

  return router;
}
