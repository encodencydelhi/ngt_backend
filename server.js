import { createIcoaPayments, icoaPaymentIndexes } from "./src/secure/icoaPayments.ts";
import { ajoPaymentIndexes, createAjoPayments } from "./src/secure/ajoPayments.ts";
// LOAD ENV FIRST — MUST BE FIRST LINE 
import "dotenv/config";
import { startClinicNotifications } from "./src/secure/clinicNotifications.ts";
import { log } from "./src/secure/log.ts";
import helmet from "helmet";
import { z } from "zod";
import mongoose from "mongoose";
import { pathToFileURL } from "node:url";
import { createCmsUploads } from "./src/secure/cmsUploads.ts";
import { createAdminOverview } from "./src/secure/adminOverview.ts";
import { createSeoAudit } from "./src/secure/seo/routes.ts";
import { createSeoAuditExtras } from "./src/secure/seo/extraRoutes.ts";
import { createSeoLocations, locationIndexes } from "./src/secure/seo/locations.ts";
import { createSeoPlaces } from "./src/secure/seo/placeRoutes.ts";
import { createSeoTopicPages } from "./src/secure/seo/topicRoutes.ts";
import { createSeoAreas } from "./src/secure/seo/areaRoutes.ts";
import { createSeoRemoval } from "./src/secure/seo/removalRoutes.ts";
import { createSeoLocationTexts } from "./src/secure/seo/textRoutes.ts";
import { topicReader } from "./src/secure/seo/topics.ts";
import { createSeoTools } from "./src/secure/seo/toolRoutes.ts";
import { configureSeo } from "./src/secure/seo/runtime.ts";
import { createSeoGenerate } from "./src/secure/seo/generateRoutes.ts";
import { createSeoAiSearch } from "./src/secure/seo/aiSearch.ts";
import { createSitemapPages } from "./src/secure/seo/sitemapPages.ts";
import { seoIndexes } from "./src/secure/seo/store.ts";
import { startSeoScheduler, stopSeoScheduler } from "./src/secure/seo/jobs.ts";
import { createContentLibrary, libraryIndexes } from "./src/secure/contentLibrary.ts";
import { createEditorial, editorialIndexes } from "./src/secure/editorial.ts";
import { createBlogPublic } from "./src/secure/blogPublic.ts";
import { blogCategoryIndexes, createBlogCategories } from "./src/secure/blogCategories.ts";
import { blogCommunityIndexes, createBlogCommunity } from "./src/secure/blogCommunity.ts";
import { blogNotificationIndexes, startBlogNotifications } from "./src/secure/blogNotifications.ts";
import { createPublicContent } from "./src/secure/publicContent.ts";
import { createHealth } from "./src/secure/health.ts";
import { createDeliveryWebhooks, deliveryWebhookIndexes } from "./src/secure/deliveryWebhooks.ts";
import { startRetentionPurgeJob } from "./src/secure/retentionPurge.ts";
import { registerShutdown } from "./src/secure/shutdown.ts";
import { loadConfig, trustedProxies } from "./src/secure/env.ts";
import { createUploads } from "./src/secure/uploads.ts";
import { startBoeNotifications } from "./src/secure/boeNotifications.ts";
import { startIhexNotifications } from "./src/secure/ihexNotifications.ts";
import { startPhweNotifications } from "./src/secure/phweNotifications.ts";
import { startMbmaNotifications } from "./src/secure/mbmaNotifications.ts";
import { startNgtFarmsNotifications } from "./src/secure/ngtFarmsNotifications.ts";
import { startIcaNotifications } from "./src/secure/icaNotifications.ts";
import { startAnnSewaNotifications } from "./src/secure/annSewaNotifications.ts";
import { startSsbsNotifications } from "./src/secure/ssbsNotifications.ts";
import { startAviralGangaNotifications } from "./src/secure/aviralGangaNotifications.ts";
import { startBdweNotifications } from "./src/secure/bdweNotifications.ts";
import { deliveryJobIndex } from "./src/secure/deliveryIndex.ts";
import { createIhweIntake } from "./src/secure/ihweIntake.ts";
import { createForms, formIndexes, turnstileSelfCheck } from "./src/secure/forms.ts";
import { createYogshalaJobsOps } from "./src/secure/yogshalaJobsOps.ts";
import { createEventTemplateRoutes } from "./src/secure/eventTemplateRoutes.ts";
import { createMessageTemplateRoutes } from "./src/secure/messageTemplates.ts";
import { createWhatsAppTemplates } from "./src/secure/whatsappTemplates.ts";
import { createDonations, donationIndexes } from "./src/secure/donations.ts";
import { createAuth } from "./src/secure/auth.ts";
import { createStaffRouter } from "./src/secure/staff.ts";
import { createSiteSettings } from "./src/secure/siteSettings.ts";
import { createRuntimeSettings, loadRuntimeSettings, noteWebsiteRead, startRuntimeSettingsRefresh, withRuntimeSettings } from "./src/secure/runtimeSettings.ts";
import { createCareers } from "./src/secure/careers/routes.ts";
import { careerIndexes } from "./src/secure/careers/store.ts";
import { createIpLimits, ipBlockGuard, ipLimitIndexes } from "./src/secure/ipLimits.ts";
import { createMedia } from "./src/secure/media/routes.ts";
import { createNotifications, notificationIndexes } from "./src/secure/notifications.ts";
import { createAdminSearch, adminSearchIndexes } from "./src/secure/adminSearch.ts";
import { mediaIndexes, warmPosts } from "./src/secure/media/store.ts";
import { startMediaFeedSchedule } from "./src/secure/media/sync.ts";
import { ip, isWebsiteRead, limit } from "./src/secure/rate.ts";
import { createPincode } from "./src/secure/pincode.ts";
import { ayushIndexes, createAyushOps } from "./src/secure/ayushOps.ts";
import { createTgmyOps, tgmyIndexes } from "./src/secure/tgmy/ops.ts";
import { createFormSettings } from "./src/secure/formSettingsAdmin.ts";
import { createFestivalPayments, festivalPaymentIndexes } from "./src/secure/festivalPayments.ts";
import { createKathaOps, kathaIndexes } from "./src/secure/katha/ops.ts";
import { secureIndexes } from "./src/secure/store.ts";
import { createChatbot, isPublicChatPath, startChatbot } from "./src/chatbot/index.ts";
import { rejectUnsafeKeys, reportError, requestId, HttpError, parse } from "./src/secure/http.ts";
import express from "express";
import cors from "cors";
import { createSeoRoutes, seoSource } from "./src/routes/seo/seo.routes.js";
import { createAboutPageRoutes } from "./src/routes/about_us/aboutPageRoutes.js";
import { createSitePageRoutes } from "./src/routes/site_pages/sitePageRoutes.js";
import { createSeoCodeRoutes } from "./src/routes/seo/seoCode.routes.js";
import { agritechIndexes, createAgritech, startAgritechNotifications } from "./src/secure/agritech.ts";

// Exact public reads retained for the existing website. Other legacy mutations stay closed
const publicReads = new Set(["/seo", "/about-page"]);

// Public read: GET /api/v1/site-pages/<key>
const sitePageKeyPattern = /^[a-z][a-zA-Z0-9]{0,30}$/;
// Authenticated CMS writes — each route is guarded by auth.authenticate + requirePermission
const authenticatedCmsRoutes = [
  ["PUT", /^\/about-page\/section\/[^/]+$/],
  ["PUT", /^\/about-page\/publish$/],
  ["POST", /^\/about-page\/upload-image$/],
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

export function createApp(config, deps = {}) {
  log.level = config.LOG_LEVEL;
  const app = express();
  const auth = createAuth(config);
  // Ayush Mitra operations and its registration fee (separate from donations: own orders, records, receipts and webhook)
  const ayush = createAyushOps(config, auth);
  // The Grand Master of Yoga 2027: entry fee, selection stages, enquiries and broadcasts (own orders and receipts; paid through the common Razorpay webhook)
  const tgmy = createTgmyOps(config, auth);
  // Arogya Film Festival 2027: the filmmaker registration fee (own orders and receipts; paid through the common Razorpay webhook)
  const festival = createFestivalPayments(config);
  const icoa = createIcoaPayments(config);
  // AcharyaJiOnline.com: the ₹2,500 provider registration fee and the staff milestones (paid through the common Razorpay webhook)
  const ajo = createAjoPayments(config, auth);
  // Donations own the account's single Razorpay webhook; the fees above settle their own orders through it
  const payments = createDonations(config, auth, [ayush.onPayment, tgmy.onPayment, festival.onPayment, icoa.onPayment, ajo.onPayment], [ayush.onRefund, tgmy.onRefund, festival.onRefund, icoa.onRefund, ajo.onRefund]);
  app.locals.startDonationReconciliation = payments.startDonationReconciliation;
  app.locals.startDonationReceiptWorker = payments.startDonationReceiptWorker;
  app.locals.startWebhookRetryWorker = payments.startWebhookRetryWorker;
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
    res.once("finish", () => log.info({
      event: "request", requestId: res.locals.requestId, userId: res.locals.actor?._id,
      route: req.route?.path ?? "unmatched", method: req.method, status: res.statusCode, elapsedMs: Date.now() - started,
    }));
    next();
  });
  app.use((deps.health ?? createHealth()).router);
  app.use(cors({
    origin(origin, callback) { callback(null, Boolean(origin && config.CORS_ORIGINS.includes(origin))); },
    credentials: true,
  }));
  // One Razorpay webhook for every payment: donations, Ayush Mitra, TGMY and the film festival fee
  app.use("/api/v1/payments/webhooks/razorpay", payments.webhook);
  const deliveryWebhooks = createDeliveryWebhooks(config);
  app.use("/api/v1", deliveryWebhooks.webhookRouter);
  app.use("/api/v1", async (req, _res, next) => {
    // The website chatbot's public routes have their own limits per visitor (its window asks for updates every few seconds)
    if (!await auth.loadIdentity(req, req.res) && !isPublicChatPath(req.originalUrl.split("?")[0])) {
      if (isWebsiteRead(req, config.NGT_SSR_READ_KEY)) {
        noteWebsiteRead(config);
        await limit(req, "website_read", ip(req), 1500, 60_000);
      } else await limit(req, "global", ip(req), 300, 15 * 60_000);
    }
    next();
  });
  app.use(ipBlockGuard(config));
  app.use("/api/v1", createCmsUploads(config, auth, deps.cmsUploads));
  app.use(express.json({ limit: "100kb" }));
  app.use("/api/v1", rejectUnsafeKeys);
  app.use("/api/v1/auth", auth.router);
  app.use("/api/v1", createStaffRouter(config, auth));
  app.use("/api/v1", createSiteSettings(config, auth).router);
  app.use("/api/v1", createRuntimeSettings(config, auth));
  // Media & Press: website feed, visitor counts and Admin → Media Feed (media.* permissions)
  app.use("/api/v1", createMedia(config, auth).router);
  app.use("/api/v1", createNotifications(auth).router);
  app.use("/api/v1", createAdminSearch(auth));
  app.use("/api/v1", deliveryWebhooks.unsubRouter);
  app.use("/api/v1", createEventTemplateRoutes(auth));
  app.use("/api/v1", createMessageTemplateRoutes(config, auth));
  app.use("/api/v1", createWhatsAppTemplates(config, auth));
  // Ayush Mitra: provider assignment, registration payment and activation (Admin → Ayush Mitra Requests / Providers)
  app.use("/api/v1", ayush.router);
  app.use("/api/v1", tgmy.router);
  app.use("/api/v1", festival.router);
  app.use("/api/v1", icoa.router);
  app.use("/api/v1", ajo.router);
  app.use("/api/v1", createFormSettings(config, auth));
  // The Yogshala Jobs: staff follow-ups, failed-message retries and the restricted concern text (Admin → The Yogshala Jobs Requests)
  app.use("/api/v1", createYogshalaJobsOps(config, auth));
  app.use("/api/v1", katha.router);
  app.use("/api/v1", createCareers(config, auth, intake));
  app.use("/api/v1", createIpLimits(auth));
  app.use("/api/v1", payments.router);
  app.use("/api/v1", createUploads(config, auth, intake));
  // IHWE 2027: the nine Expo, conference and awards forms (multipart; abstract and award files)
  app.use("/api/v1", createIhweIntake(config, intake));
  app.use("/api/v1", intake.router);
  app.use("/api/v1", createAgritech(config, auth, intake));
  // PIN code → city for the public forms (Ayush Mitra "City or PIN code")
  app.use("/api/v1", createPincode());
  // Website chatbot (Ganga)
  app.use("/api/v1", createChatbot(config));
  app.use("/api/v1", createBlogCategories(auth));
  app.use("/api/v1", createBlogPublic());
  app.use("/api/v1", createBlogCommunity(config, auth, intake));
  const readTopics = topicReader(seoSource);
  // Reads the list at server start, so the first visitor or editor does not wait for it
  app.locals.warmTopics = () => void readTopics("known").catch(() => undefined);
  app.use("/api/v1", createPublicContent(readTopics));
  app.use("/api/v1", createEditorial(auth));
  app.use("/api/v1", createContentLibrary(auth));
  app.use("/api/v1", createAdminOverview(auth, config));
  // Live SEO audit, fixes, Search Console and PageSpeed for the admin SEO pages
  configureSeo(config);
  app.use("/api/v1", createSeoAudit(config, auth));
  app.use("/api/v1", createSeoAuditExtras(config, auth));
  app.use("/api/v1", createSeoPlaces(config, auth, readTopics));
  app.use("/api/v1", createSeoTopicPages(config, auth, readTopics));
  app.use("/api/v1", createSeoAreas(auth, readTopics));
  app.use("/api/v1", createSeoRemoval(auth));
  app.use("/api/v1", createSeoLocationTexts(auth, readTopics, seoSource));
  app.use("/api/v1", createSeoLocations(auth));
  app.use("/api/v1", createSeoTools(config, auth));
  app.use("/api/v1", createSeoGenerate(auth, seoSource));
  app.use("/api/v1", createSeoAiSearch(auth, seoSource));
  app.use("/api/v1", createSitemapPages(seoSource, readTopics));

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
        parse(noQuery, req.query);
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
  app.use("/api/v1/seo", createSeoRoutes(auth, config));
  app.use("/api/v1/about-page", createAboutPageRoutes(auth));
  app.use("/api/v1/site-pages", createSitePageRoutes(auth));
  app.use("/api/v1/seo-code", createSeoCodeRoutes(auth));

  app.get("/", (req, res) => res.send("Server Running"));

  app.use((_req, _res, next) => next(new HttpError(404, "Route unavailable")));
  app.use(reportError);
  return app;
}

export async function start() {
  // Keys & integrations saved in the admin win over .env; the wrapper reads them live (src/secure/runtimeSettings.ts)
  const config = withRuntimeSettings(loadConfig());
  log.level = config.LOG_LEVEL;
  if (config.NODE_ENV === "production" && !config.TURNSTILE_SECRET) {
    log.warn({ event: "turnstile_not_configured" });
  }
  if (config.NODE_ENV === "production" && !config.OPUS_API_KEY) log.warn({ event: "opus_whatsapp_not_configured" });
  if (config.NODE_ENV === "production" && !config.ADMIN_WHATSAPP_NUMBERS.length) log.warn({ event: "admin_whatsapp_numbers_not_set" });
  await mongoose.connect(config.MONGO_URL, {
    serverSelectionTimeoutMS: 5000,
    socketTimeoutMS: config.MONGO_SOCKET_TIMEOUT_MS,
    maxPoolSize: config.MONGO_MAX_POOL_SIZE,
  });
  await loadRuntimeSettings(config.DATA_ENCRYPTION_KEY);
  await Promise.all([secureIndexes(), adminSearchIndexes(), libraryIndexes(), agritechIndexes(), editorialIndexes(), blogCategoryIndexes(), blogCommunityIndexes(), blogNotificationIndexes(), donationIndexes(), formIndexes(), mediaIndexes(), notificationIndexes(config.ADMIN_NOTIFICATION_TTL_DAYS), careerIndexes(), ipLimitIndexes(), ayushIndexes(), tgmyIndexes(), kathaIndexes(), festivalPaymentIndexes(), icoaPaymentIndexes(), ajoPaymentIndexes(), deliveryWebhookIndexes(), deliveryJobIndex(), seoIndexes(), locationIndexes()]);
  warmPosts();
  const stopMedia = startMediaFeedSchedule();
  const health = createHealth();
  const app = createApp(config, { health });
  app.locals.warmTopics();
  const stopDonationReconciliation = app.locals.startDonationReconciliation();
  const stopDonationReceiptWorker = app.locals.startDonationReceiptWorker();
  const stopWebhookRetryWorker = app.locals.startWebhookRetryWorker();
  startSeoScheduler();
  const stopTimers = [
    stopSeoScheduler,
    stopMedia,
    stopDonationReconciliation,
    stopDonationReceiptWorker,
    stopWebhookRetryWorker,
    startBoeNotifications(config),
    startIhexNotifications(config),
    startPhweNotifications(config),
    startMbmaNotifications(config),
    startNgtFarmsNotifications(config),
    startIcaNotifications(config),
    startAnnSewaNotifications(config),
    startBlogNotifications(config),
    startClinicNotifications(config),
    startSsbsNotifications(config),
    startAviralGangaNotifications(config),
    startBdweNotifications(config),
    startAgritechNotifications(config),
    startRetentionPurgeJob(),
    startRuntimeSettingsRefresh(config.DATA_ENCRYPTION_KEY),
  ];
  const server = app.listen(config.PORT, config.HOST, () => log.info({ event: "server_ready", port: config.PORT }));
  startChatbot(server);
  registerShutdown({ server, markNotReady: health.markShuttingDown, stopTimers, disconnect: () => mongoose.disconnect(), timeoutMs: config.SHUTDOWN_TIMEOUT_MS });
  return server;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  start().catch(error => {
    log.error(error instanceof Error && error.message.startsWith("Invalid environment:") ? error.message : "Backend startup failed");
    process.exitCode = 1;
    void mongoose.disconnect();
  });
}
