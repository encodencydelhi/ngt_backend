import express from "express";
import { AROGYA_SANGOSHTHI_PAGE_KEY } from "../../models/site_pages/sitePageDefaultsArogyaSangoshthi.js";
import { GRAND_MASTER_OF_YOGA_PAGE_KEY } from "../../models/site_pages/sitePageDefaultsGrandMasterOfYoga.js";
import {
  getSiteDefaults,
  getDetailEditorPage,
  getPublicDetailPage,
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
  router.get("/detail-editor/:key", ...permit(), getDetailEditorPage);
  router.get("/:key/defaults", ...permit(), getSiteDefaults);
  router.put("/:key/section/:sectionKey", ...permit(), updateSection);
  router.put("/:key/publish", ...permit(), updatePublish);
  router.put("/:key/seo", ...permit(), updateSeo);
  router.post("/:key/reset", ...permit(), resetSitePage);
  router.get("/details/:kind/:slug", getPublicDetailPage);
  router.get("/:key", async (req, res, next) => {
    // event pages: staff with Pages & CMS access can preview a Draft or Private page
    if ((req.params.key === AROGYA_SANGOSHTHI_PAGE_KEY || req.params.key === GRAND_MASTER_OF_YOGA_PAGE_KEY) && req.get("Authorization")) {
      await auth.loadIdentity(req, res);
    }
    return getSitePage(req, res, next);
  });

  return router;
}

export default createSitePageRoutes;
