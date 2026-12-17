// LOAD ENV FIRST — MUST BE FIRST LINE 
import "dotenv/config";
import helmet from "helmet";
import { z } from "zod";
import mongoose from "mongoose";
import { pathToFileURL } from "node:url";
import multer from "multer";
import cloudinary from "./src/config/cloudinary.js";
import { loadConfig, trustedProxies } from "./src/secure/env.ts";
import { createUploads } from "./src/secure/uploads.ts";
import { boeDeliveryIndexes, startBoeNotifications } from "./src/secure/boeNotifications.ts";
import { ihexDeliveryIndexes, startIhexNotifications } from "./src/secure/ihexNotifications.ts";
import { phweDeliveryIndexes, startPhweNotifications } from "./src/secure/phweNotifications.ts";
import { mbmaDeliveryIndexes, startMbmaNotifications } from "./src/secure/mbmaNotifications.ts";
import { agDeliveryIndexes, startAviralGangaNotifications } from "./src/secure/aviralGangaNotifications.ts";
import { createIhweIntake } from "./src/secure/ihweIntake.ts";
import { createForms, formIndexes, turnstileSelfCheck } from "./src/secure/forms.ts";
import { createEventTemplateRoutes } from "./src/secure/eventTemplateRoutes.ts";
import { createDonations, donationIndexes } from "./src/secure/donations.ts";
import { createAuth } from "./src/secure/auth.ts";
import { createStaffRouter } from "./src/secure/staff.ts";
import { createSiteSettings } from "./src/secure/siteSettings.ts";
import { createCareers } from "./src/secure/careers/routes.ts";
import { careerIndexes } from "./src/secure/careers/store.ts";
import { createIpLimits, ipBlockGuard, ipLimitIndexes } from "./src/secure/ipLimits.ts";
import { createMedia } from "./src/secure/media/routes.ts";
import { createNotifications, notificationIndexes } from "./src/secure/notifications.ts";
import { mediaIndexes, warmPosts } from "./src/secure/media/store.ts";
import { startMediaFeedSchedule } from "./src/secure/media/sync.ts";
import { ip, limit } from "./src/secure/rate.ts";
import { createPincode } from "./src/secure/pincode.ts";
import { ayushIndexes, createAyushOps } from "./src/secure/ayushOps.ts";
import { createTgmyOps, tgmyIndexes } from "./src/secure/tgmy/ops.ts";
import { createFestivalPayments, festivalPaymentIndexes } from "./src/secure/festivalPayments.ts";
import { createKathaOps, kathaIndexes } from "./src/secure/katha/ops.ts";
import { secureIndexes } from "./src/secure/store.ts";
import { rejectUnsafeKeys, reportError, requestId, HttpError, parse } from "./src/secure/http.ts";
import express from "express";
import cors from "cors";
// import adminRoutes from "./src/routes/adminRoutes.js";
import bannerRoutes from "./src/routes/home_banner/bannerRoutes.js";
import galleryImageRoutes from "./src/routes/galleryImageRoutes.js";
import galleryVideoRoutes from "./src/routes/galleryVideoRoutes.js";
import trustbodyRoutes from "./src/routes/trustbodies/trustBodyroutes.js";
import categoryImageRoutes from "./src/routes/add_by_admin/categoryImageRoutes.js";
import categoryVideoRoutes from "./src/routes/add_by_admin/categoryVideoRoutes.js";
import statusOptionRoutes from "./src/routes/add_by_admin/statusOptionRoutes.js";
import blogRoutes from "./src/routes/blog/blogRoutes.js";
import faqRoutes from "./src/routes/faqs/faqroutes.js";
import memberRoutes from "./src/routes/membership/memberRoutes.js";
import categoryRoutes from "./src/routes/add_by_admin/categoryRoutes.js";
import occupationRoutes from "./src/routes/add_by_admin/occupationRoutes.js";
import designationRoutes from "./src/routes/add_by_admin/designationRoutes.js";
import departmentRoutes from "./src/routes/add_by_admin/departmentRoutes.js";
import professionRoutes from "./src/routes/add_by_admin/professionRoutes.js";
import universityRoutes from "./src/routes/add_by_admin/universityRoutes.js";
import enquiryRoutes from "./src/routes/add_by_admin/enquiryRoutes.js";
import dataRoutes from "./src/routes/add_by_admin/dataRoutes.js";
import objectiveRoutes from "./src/routes/objective/objectiveRoutes.js";
import objNameRoutes from "./src/routes/add_by_admin/objNameRoutes.js";
import initiativeRoutes from "./src/routes/initiative/initiativeRoutes.js";
import testimonialRoutes from "./src/routes/testimonial/testimonialRoutes.js";
import achievementRoutes from "./src/routes/achievement/achievementRoutes.js";
import organizationRoutes from "./src/routes/add_by_admin/organizationRoutes.js";
import eventRoutes from "./src/routes/add_by_admin/eventRoutes.js";
import sourceRoutes from "./src/routes/add_by_admin/sourceRoutes.js";
import callTargetRoutes from "./src/routes/add_by_admin/callTargetRoutes.js";
import coordinatorRoutes from "./src/routes/add_by_admin/coordinatorStatusRoutes.js";
import bankRoutes from "./src/routes/add_by_admin/bankRoutes.js";
import publishedRoutes from "./src/routes/add_by_admin/publishedRoutes.js";
import recentUpdateRoutes from "./src/routes/recent-update/recentUpdateRoutes.js";
import newsLetterRoutes from "./src/routes/newsletters/newsLetterroutes.js";
import enquiryListRoutes from "./src/routes/enquiry_list/enquiryListRoutes.js";
import supportRoutes from "./src/routes/support/supportRoutes.js";
import ipRoutes from "./src/routes/add_by_admin/ipRoutes.js";
import roleRoutes from "./src/routes/add_by_admin/roleRoutes.js";
import sidebarRoutes from "./src/routes/add_by_admin/sidebarRoutes.js";
import roleRightsRoutes from "./src/routes/role_rights/roleRightsRoutes.js";
import volunteerRoutes from "./src/routes/volunteer/volunteerRoutes.js";
import agsRouters from "./src/routes/ags/agsDelegateRoutes.js";
import agsEventRoutes from "./src/routes/add_by_admin/agsEventRoutes.js";
import collegeRoutes from "./src/routes/college/collegeRoutes.js";
import clientStatusRoutes from "./src/routes/clientStatus/clientStatus.routes.js";
import agsPaymentRoutes from "./src/routes/ags/agsPayment.routes.js";
import { createSeoRoutes } from "./src/routes/seo/seo.routes.js";
import heroRoutes from "./src/routes/hero/heroRoutes.js";
import aboutRoutes from "./src/routes/about_us/aboutRoutes.js";
import { createAboutPageRoutes } from "./src/routes/about_us/aboutPageRoutes.js";
import { createSitePageRoutes } from "./src/routes/site_pages/sitePageRoutes.js";
import { createSeoCodeRoutes } from "./src/routes/seo/seoCode.routes.js";
import socialRoutes from "./src/routes/seo/socialMediaRoutes.js";
import jobRoutes from "./src/routes/job/jobRoutes.js";
import jobApplyRoutes from "./src/routes/job/jobApplyRoutes.js";
import clickAnalyticsRoutes from "./src/routes/click_analytics/clickAnalytics.routes.js";
import otpRoutes from "./src/routes/otpRoutes.js";
import csrPartnershipRoutes from "./src/routes/csr_partnership/csrPartnershipRoutes.js";
import { createAgritechEnquiryRoutes } from "./src/routes/agritech/agritechEnquiryRoutes.js";

// Exact public reads retained for the existing website. Other legacy mutations stay closed
const publicReads = new Set([
  "/galleryimage", "/gallery-video", "/category-image", "/blog", "/faq", "/objectives",
  "/initiatives", "/events", "/published", "/recent-updates", "/newsletters", "/seo",
  "/about-page", "/social-media/get", "/jobs/list",
]);

// Public read: GET /api/v1/site-pages/<key>
const sitePageKeyPattern = /^[a-z][a-zA-Z0-9]{0,30}$/;
// Authenticated CMS writes — each route is guarded by auth.authenticate + requirePermission
const authenticatedCmsRoutes = [
  ["PUT", /^\/about-page\/section\/[^/]+$/],
  ["PUT", /^\/about-page\/publish$/],
  ["POST", /^\/about-page\/upload-image$/],
  ["POST", /^\/uploads$/],
  ["POST", /^\/seo\/create$/],
  ["POST", /^\/seo\/generate$/],
  ["PUT", /^\/seo\/[^/]+$/],
  ["DELETE", /^\/seo\/[^/]+$/],
  ["GET", /^\/seo-code$/],
  ["GET", /^\/seo-code\/[^/]+$/],
  ["POST", /^\/seo-code\/create$/],
  ["PUT", /^\/seo-code\/[^/]+$/],
  ["DELETE", /^\/seo-code\/[^/]+$/],
  ["GET", /^\/site-pages$/],
  ["GET", /^\/site-pages\/detail-editor\/[^/]+$/],
  ["GET", /^\/site-pages\/[^/]+\/defaults$/],
  ["PUT", /^\/site-pages\/[^/]+\/section\/[^/]+$/],
  ["PUT", /^\/site-pages\/[^/]+\/publish$/],
  ["PUT", /^\/site-pages\/[^/]+\/seo$/],
  ["POST", /^\/site-pages\/[^/]+\/reset$/],
];

const cacheTimestamp = z.string().regex(/^\d{1,16}$/).optional();
const noQuery = z.strictObject({});
const galleryQuery = z.strictObject({ t: cacheTimestamp });
const seoPath = z.string().max(500).regex(/^\/[\p{L}\p{N}/_-]*$/u);

export function createApp(config) {
  const app = express();
  const auth = createAuth(config);
  // Ayush Mitra operations and its registration fee (separate from donations: own orders, records, receipts and webhook)
  const ayush = createAyushOps(config, auth);
  // The Grand Master of Yoga 2027: entry fee, selection stages, enquiries and broadcasts (own orders and receipts; paid through the common Razorpay webhook)
  const tgmy = createTgmyOps(config, auth);
  // Arogya Film Festival 2027: the filmmaker registration fee (own orders and receipts; paid through the common Razorpay webhook)
  const festival = createFestivalPayments(config);
  // Donations own the account's single Razorpay webhook; the fees above settle their own orders through it
  const payments = createDonations(config, auth, [ayush.onPayment, tgmy.onPayment, festival.onPayment]);
  const katha = createKathaOps(config, auth);
  const intake = createForms(config, auth);
  // Logs whether Cloudflare accepts TURNSTILE_SECRET (never the secret itself); does not delay start-up
  void turnstileSelfCheck(config);
  app.disable("x-powered-by");
  app.set("trust proxy", trustedProxies([...config.TRUST_PROXY, ...config.ADMIN_PROXY_IPS]));
  app.use(requestId);
  app.use(helmet({
    strictTransportSecurity: config.NODE_ENV === "production" ? { maxAge: 31536000, includeSubDomains: true } : false,
    referrerPolicy: { policy: "strict-origin-when-cross-origin" },
    contentSecurityPolicy: { directives: { frameAncestors: ["'none'"] } },
  }));
  app.use("/api/v1", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    const started = Date.now();
    res.once("finish", () => console.info(JSON.stringify({
      requestId: res.locals.requestId, userId: res.locals.actor?._id,
      route: req.route?.path ?? "unmatched", method: req.method, status: res.statusCode, elapsedMs: Date.now() - started,
    })));
    next();
  });
  app.use(cors({
    origin(origin, callback) { callback(null, Boolean(origin && config.CORS_ORIGINS.includes(origin))); },
    credentials: true,
  }));
  // One Razorpay webhook for every payment: donations, Ayush Mitra, TGMY and the film festival fee
  app.use("/api/v1/payments/webhooks/razorpay", payments.webhook);
  app.use("/api/v1", async (req, _res, next) => {
    if (!await auth.loadIdentity(req, req.res)) await limit(req, "global", ip(req), 300, 15 * 60_000);
    next();
  });
  app.use(ipBlockGuard(config));
  app.use(express.json({ limit: "100kb" }));
  app.use("/api/v1", rejectUnsafeKeys);
  app.use("/api/v1/auth", auth.router);
  app.use("/api/v1", createStaffRouter(config, auth));
  app.use("/api/v1", createSiteSettings(config, auth).router);
  // Media & Press: website feed, visitor counts and Admin → Media Feed (media.* permissions)
  app.use("/api/v1", createMedia(config, auth).router);
  app.use("/api/v1", createNotifications(auth).router);
  app.use("/api/v1", createEventTemplateRoutes(auth));
  // Ayush Mitra: provider assignment, registration payment and activation (Admin → Ayush Mitra Requests / Providers)
  app.use("/api/v1", ayush.router);
  app.use("/api/v1", tgmy.router);
  app.use("/api/v1", festival.router);
  app.use("/api/v1", katha.router);
  app.use("/api/v1", createCareers(config, auth, intake));
  app.use("/api/v1", createIpLimits(auth));
  app.use("/api/v1", payments.router);
  app.use("/api/v1", createUploads(config, auth, intake));
  // IHWE 2027: the nine Expo, conference and awards forms (multipart; abstract and award files)
  app.use("/api/v1", createIhweIntake(config, intake));
  app.use("/api/v1", intake.router);
  app.use("/api/v1/agritech-enquiries", createAgritechEnquiryRoutes(intake, auth));
  // PIN code → city for the public forms (Ayush Mitra "City or PIN code")
  app.use("/api/v1", createPincode());

  /* ── CMS image upload (admin → Cloudinary) ── */
  const mb = 1024 * 1024;
  const uploadBuffer = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * mb } }).single("file");
  app.use("/api/v1/uploads", async (req, res, next) => {
    if (!await auth.loadIdentity(req, res)) return next(new HttpError(401, "Unauthenticated"));
    uploadBuffer(req, res, async (err) => {
      if (err) return next(new HttpError(400, "Invalid upload"));
      const file = req.file;
      if (!file) return next(new HttpError(400, "No file provided"));
      const folder = req.query.folder || "namo-gange/content";
      try {
        const result = await new Promise((resolve, reject) => {
          cloudinary.uploader.upload_stream(
            { folder, resource_type: "image", timeout: 120_000 },
            (error, result) => (error || !result ? reject(error ?? new Error("Upload failed")) : resolve(result)),
          ).end(file.buffer);
        });
        res.json({ success: true, data: { url: result.secure_url, publicId: result.public_id } });
      } catch (error) {
        next(error);
      }
    });
  });

  app.use("/api/v1", (req, res, next) => {
    const p = req.path.length > 1 ? req.path.replace(/\/+$/, "") : req.path;
    // Strip the /api/v1 mount prefix so pattern matching uses the route path only.
    const routePath = p.startsWith("/api/v1") ? (p.slice("/api/v1".length) || "/") : p;
    const route = routePath.toLowerCase();
    if (["GET", "HEAD"].includes(req.method)) {
      const seoMatch = /^\/seo\/page\/([^/]+)$/i.exec(routePath);
      if (seoMatch) {
        let decoded;
        try { decoded = decodeURIComponent(seoMatch[1]); }
        catch { return next(new HttpError(400, "Invalid page path")); }
        if (!decoded.startsWith("/")) decoded = "/" + decoded;
        parse(seoPath, decoded);
        parse(galleryQuery, req.query);
        return next();
      }
      if (publicReads.has(route)) {
        parse(route === "/galleryimage" ? galleryQuery : noQuery, req.query);
        return next();
      }
      if (/^\/site-pages\/details\/(objective|initiative|album)\/[^/]+$/.test(routePath)) {
        parse(noQuery, req.query);
        return next();
      }
      const sitePageMatch = /^\/site-pages\/([^/]+)$/.exec(routePath);
      if (sitePageMatch && sitePageKeyPattern.test(sitePageMatch[1])) {
        parse(noQuery, req.query);
        return next();
      }
    }
    if (authenticatedCmsRoutes.some(([method, pattern]) => method === req.method && pattern.test(routePath))) return next();
    // Unclassified routes, including legacy account and donation mutations, have no live entry point.
    res.status(404).json({ success: false, message: "Route unavailable", requestId: res.locals.requestId });
  });

  // Routes
  // app.use("/api/v1/admin", adminRoutes);
  app.use("/api/v1/banner", bannerRoutes);
  app.use("/api/v1/galleryImage", galleryImageRoutes);
  app.use("/api/v1/gallery-video", galleryVideoRoutes);
  app.use("/api/v1/trust-bodies", trustbodyRoutes);
  app.use("/api/v1/category-image", categoryImageRoutes);
  app.use("/api/v1/category-video", categoryVideoRoutes);
  app.use("/api/v1/status-option", statusOptionRoutes);
  app.use("/api/v1/blog", blogRoutes);
  app.use("/api/v1/faq", faqRoutes);
  app.use("/api/v1/members", memberRoutes);
  app.use("/api/v1/categories", categoryRoutes);
  app.use("/api/v1/occupations", occupationRoutes);
  app.use("/api/v1/designations", designationRoutes);
  app.use("/api/v1/departments", departmentRoutes);
  app.use("/api/v1/professions", professionRoutes);
  app.use("/api/v1/universities", universityRoutes);
  app.use("/api/v1/enquiries", enquiryRoutes);
  app.use("/api/v1/data", dataRoutes);
  app.use("/api/v1/objectives", objectiveRoutes);
  app.use("/api/v1/obj-name", objNameRoutes);
  app.use("/api/v1/initiatives", initiativeRoutes);
  app.use("/api/v1/testimonials", testimonialRoutes);
  app.use("/api/v1/achievements", achievementRoutes);
  app.use("/api/v1/organization", organizationRoutes);
  app.use("/api/v1/events", eventRoutes);
  app.use("/api/v1/sources", sourceRoutes);
  app.use("/api/v1/call-target", callTargetRoutes);
  app.use("/api/v1/coordinator-status", coordinatorRoutes);
  app.use("/api/v1/banks", bankRoutes);
  app.use("/api/v1/published", publishedRoutes);
  app.use("/api/v1/recent-updates", recentUpdateRoutes);
  app.use("/api/v1/newsletters", newsLetterRoutes);
  app.use("/api/v1/enquire-list", enquiryListRoutes);
  app.use("/api/v1/support", supportRoutes);
  app.use("/api/v1/ip", ipRoutes);
  app.use("/api/v1/role", roleRoutes);
  app.use("/api/v1/sidebar", sidebarRoutes);
  app.use("/api/v1/role-rights", roleRightsRoutes);
  app.use("/api/v1/volunteers", volunteerRoutes);
  app.use("/api/v1/ags-delegates", agsRouters);
  app.use("/api/v1/ags-events", agsEventRoutes);
  app.use("/api/v1/colleges", collegeRoutes);
  app.use("/api/v1/client-status", clientStatusRoutes);
  app.use("/api/v1/ags-payment", agsPaymentRoutes);
  app.use("/api/v1/seo", createSeoRoutes(auth));
  app.use("/api/v1/heroes", heroRoutes);
  app.use("/api/v1/about-us", aboutRoutes);
  app.use("/api/v1/about-page", createAboutPageRoutes(auth));
  app.use("/api/v1/site-pages", createSitePageRoutes(auth));
  app.use("/api/v1/seo-code", createSeoCodeRoutes(auth));
  app.use("/api/v1/social-media", socialRoutes);
  app.use("/api/v1/jobs", jobRoutes);
  app.use("/api/v1/job-apply", jobApplyRoutes);
  app.use("/api/v1/click-analytics", clickAnalyticsRoutes);
  app.use("/api/v1/otp", otpRoutes);
  app.use("/api/v1/csr-partnerships", csrPartnershipRoutes);

  app.get("/", (req, res) => res.send("Server Running"));

  app.use((_req, _res, next) => next(new HttpError(404, "Route unavailable")));
  app.use(reportError);
  return app;
}

export async function start() {
  const config = loadConfig();
  if (config.NODE_ENV === "production" && !config.TURNSTILE_SECRET) {
    console.warn(JSON.stringify({ event: "turnstile_not_configured" }));
  }
  if (config.NODE_ENV === "production" && !config.OPUS_API_KEY) console.warn(JSON.stringify({ event: "opus_whatsapp_not_configured" }));
  if (config.NODE_ENV === "production" && !config.ADMIN_WHATSAPP_NUMBERS.length) console.warn(JSON.stringify({ event: "admin_whatsapp_numbers_not_set" }));
  await mongoose.connect(config.MONGO_URL, { serverSelectionTimeoutMS: 5000 });
  await Promise.all([secureIndexes(), donationIndexes(), formIndexes(), mediaIndexes(), notificationIndexes(), careerIndexes(), ipLimitIndexes(), ayushIndexes(), tgmyIndexes(), kathaIndexes(), festivalPaymentIndexes()]);
  if (config.BOE_NOTIFICATIONS_ENABLED) await boeDeliveryIndexes();
  if (config.IHEX_NOTIFICATIONS_ENABLED) await ihexDeliveryIndexes();
  if (config.PHWE_NOTIFICATIONS_ENABLED) await phweDeliveryIndexes();
  if (config.MBMA_NOTIFICATIONS_ENABLED) await mbmaDeliveryIndexes();
  if (config.AG_NOTIFICATIONS_ENABLED) await agDeliveryIndexes();
  warmPosts();
  startMediaFeedSchedule();
  const server = createApp(config).listen(config.PORT, config.HOST, () => console.info(JSON.stringify({ event: "server_ready", port: config.PORT })));
  server.once("close", startBoeNotifications(config));
  server.once("close", startIhexNotifications(config));
  server.once("close", startPhweNotifications(config));
  server.once("close", startMbmaNotifications(config));
  server.once("close", startAviralGangaNotifications(config));
  return server;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  start().catch(error => {
    console.error(error instanceof Error && error.message.startsWith("Invalid environment:") ? error.message : "Backend startup failed");
    process.exitCode = 1;
    void mongoose.disconnect();
  });
}
