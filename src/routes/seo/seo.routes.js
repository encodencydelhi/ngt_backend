import express from "express";
import upload, { validateImageUpload } from "../../utils/multer.js";
import {
  createSeo,
  getAllSeo,
  getSeoByPath,
  getSeoById,
  updateSeo,
  deleteSeo,
} from "../../controllers/seo/seo.controller.js";
import { generateSeo } from "../../controllers/seo/seoGenerate.controller.js";

export { seoSource } from "../../controllers/seo/seoGenerate.controller.js";

export function createSeoRoutes(auth, config) {
  const router = express.Router();

  // Create - with file uploads and image validation
  router.post(
    "/create",
    ...auth.requirePermission("seo.create"),
    upload.fields([
      { name: "page_banner", maxCount: 1 },
      { name: "open_graph", maxCount: 1 },
    ]),
    validateImageUpload,
    createSeo,
  );

  // Auto-generate SEO from the page's CMS content (OpenAI when configured); nothing is saved
  router.post("/generate", ...auth.requirePermission("seo.update"), express.json({ limit: "64kb" }), (req, res, next) => generateSeo(req, res, next, config));

  // Read
  router.get("/", ...auth.requirePermission("seo.read"), getAllSeo);
  router.get("/page/:path", async (req, res, next) => {
    if (req.get("Authorization")) await auth.loadIdentity(req, res);
    return getSeoByPath(req, res, next);
  });
  router.get("/:id", ...auth.requirePermission("seo.read"), getSeoById);

  // Update - with file uploads and image validation
  router.put(
    "/:id",
    ...auth.requirePermission("seo.update"),
    upload.fields([
      { name: "page_banner", maxCount: 1 },
      { name: "open_graph", maxCount: 1 },
    ]),
    validateImageUpload,
    updateSeo,
  );

  // Delete
  router.delete("/:id", ...auth.requirePermission("seo.archive"), deleteSeo);

  return router;
}
