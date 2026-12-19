import express from "express";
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

  router.get("/", ...auth.requirePermission("content.read"), listSitePages);
  router.get("/detail-editor/:key", ...auth.requirePermission("content.read"), getDetailEditorPage);
  router.get("/:key/defaults", ...auth.requirePermission("content.read"), getSiteDefaults);
  router.put("/:key/section/:sectionKey", ...auth.requirePermission("content.update"), updateSection);
  router.put("/:key/publish", ...auth.requirePermission("content.manage"), updatePublish);
  router.put("/:key/seo", ...auth.requirePermission("seo.update"), updateSeo);
  router.post("/:key/reset", ...auth.requirePermission("content.manage"), resetSitePage);
  router.get("/details/:kind/:slug", getPublicDetailPage);
  router.get("/:key", async (req, res, next) => {
    // Only staff with Pages & CMS permission may preview an unpublished page.
    if (req.get("Authorization")) {
      await auth.loadIdentity(req, res);
    }
    return getSitePage(req, res, next);
  });

  return router;
}

export default createSitePageRoutes;
