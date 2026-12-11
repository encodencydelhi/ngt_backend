import express from "express";
import upload, { validateImageUpload } from "../../utils/multer.js";
import { createSeoCode, getAllSeoCode, getSeoCodeById, updateSeoCode, deleteSeoCode } from "../../controllers/seo/seoCodeController.js";

export function createSeoCodeRoutes(auth) {
  const router = express.Router();

  // Create - with file uploads and image validation
  router.post(
    "/create",
    ...auth.requirePermission("settings.update"),
    validateImageUpload,
    upload.fields([
      { name: "google_search_console", maxCount: 1 },
      { name: "report", maxCount: 1 },
      { name: "sitemap", maxCount: 1 },
    ]),
    createSeoCode,
  );

  // Read
  router.get("/", ...auth.requirePermission("settings.update"), getAllSeoCode);
  router.get("/:id", ...auth.requirePermission("settings.update"), getSeoCodeById);

  // Update - with file uploads and image validation, requires fresh authenticator
  router.put(
    "/:id",
    ...auth.requirePermission("settings.update", true),
    validateImageUpload,
    upload.fields([
      { name: "google_search_console", maxCount: 1 },
      { name: "report", maxCount: 1 },
      { name: "sitemap", maxCount: 1 },
    ]),
    updateSeoCode,
  );

  // Delete - requires fresh authenticator since it removes Cloudinary assets
  router.delete(
    "/:id",
    ...auth.requirePermission("settings.update", true),
    deleteSeoCode,
  );

  return router;
}