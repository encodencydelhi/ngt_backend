import { Router } from "express";
import { z } from "zod";
import type { createAuth, Permission } from "./auth.ts";
import { parse } from "./http.ts";
import { database, live } from "./store.ts";
import type { Config } from "./env.ts";
import { buildDashboardOverview, DASHBOARD_RANGES } from "./seo/dashboard.ts";

const ranges = { "1h": 3_600_000, "24h": 86_400_000, "7d": 7 * 86_400_000, "28d": 28 * 86_400_000, "30d": 30 * 86_400_000, "90d": 90 * 86_400_000 };
const empty = z.strictObject({});

export function createAdminOverview(auth: ReturnType<typeof createAuth>, config: Config) {
  const router = Router();
  router.get("/dashboard/overview", auth.authenticate, async (req, res) => {
    const { range } = parse(z.strictObject({ range: z.enum(DASHBOARD_RANGES).default("7d") }), req.query);
    const permissions = res.locals.permissions as Permission[];
    const since = range === "this_month" ? new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1))
      : range === "prev_month" ? new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 1, 1))
      : new Date(Date.now() - ranges[range]);
    const db = database();
    const metrics = await Promise.all([
      permissions.includes("contact.read") ? db.collection("agritechenquiries").countDocuments({ ...live, createdAt: { $gte: since } }) : null,
      permissions.includes("contact.read") ? db.collection("ngt_public_intake").countDocuments({ ...live, kind: "contact", createdAt: { $gte: since } }) : null,
      permissions.includes("volunteer.read") ? db.collection("ngt_public_intake").countDocuments({ ...live, kind: "volunteer", createdAt: { $gte: since } }) : null,
      permissions.includes("content.read") ? db.collection("blogs").countDocuments(live) : null,
      permissions.includes("content.read") ? db.collection("faqs").countDocuments(live) : null,
    ]);
    // The live dashboard (GA4, Search Console, PageSpeed, index coverage, site status) plus the original counters
    const overview = await buildDashboardOverview(config, range, permissions);
    res.json({ ...overview, agritech: metrics[0], contact: metrics[1], volunteer: metrics[2], blogs: metrics[3], faqs: metrics[4] });
  });

  router.get("/reports/admin/overview", ...auth.requirePermission("donation.read"), async (req, res) => {
    parse(empty, req.query);
    type Totals = { count: number; amountPaise: number };
    const [totals] = await database().collection("ngt_donation_payments").aggregate<Totals>([
      { $match: { refundedAt: null } },
      { $lookup: { from: "ngt_donations", localField: "donationId", foreignField: "_id", as: "donation" } },
      { $match: { donation: { $elemMatch: live } } },
      { $group: { _id: null, count: { $sum: 1 }, amountPaise: { $sum: "$amountPaise" } } },
    ]).toArray();
    res.json(totals ?? { count: 0, amountPaise: 0 });
  });
  return router;
}
