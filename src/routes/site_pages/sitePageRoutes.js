import express from "express";
import { PUBLISH_PROTECTED_SITE_PAGE_KEYS } from "../../models/site_pages/sitePageDefaults.js";
import {
  getSiteDefaults,
  getSitePage,
  listSitePages,
  resetSitePage,
  updatePublish,
  updateSection,
  updateSeo,
} from "../../controllers/site_pages/sitePageController.js";

export function createSitePageRoutes(auth) {
  const router = express.Router();
  const permit = () => auth.requirePermission("settings.update");

  router.get("/", ...permit(), listSitePages);
  router.get("/:key/defaults", ...permit(), getSiteDefaults);
  router.put("/:key/section/:sectionKey", ...permit(), updateSection);
  router.put("/:key/publish", ...permit(), updatePublish);
  router.put("/:key/seo", ...permit(), updateSeo);
  router.post("/:key/reset", ...permit(), resetSitePage);
  router.get("/:key", async (req, res, next) => {
    if (PUBLISH_PROTECTED_SITE_PAGE_KEYS.has(req.params.key) && req.get("Authorization")) {
      await auth.loadIdentity(req, res);
    }
    return getSitePage(req, res, next);
  });

  return router;
}

export default createSitePageRoutes;
