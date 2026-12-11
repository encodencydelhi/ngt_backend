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

export function createSeoRoutes(auth) {
  const router = express.Router();

  // Create - with file uploads and image validation
  router.post(
    "/create",
    ...auth.requirePermission("settings.update"),
    upload.fields([
      { name: "page_banner", maxCount: 1 },
      { name: "open_graph", maxCount: 1 },
    ]),
    validateImageUpload,
    createSeo,
  );

  // Read
  router.get("/", ...auth.requirePermission("settings.update"), getAllSeo);
  router.get("/page/:path", getSeoByPath);
  router.get("/:id", ...auth.requirePermission("settings.update"), getSeoById);

  // Update - with file uploads and image validation
  router.put(
    "/:id",
    ...auth.requirePermission("settings.update"),
    upload.fields([
      { name: "page_banner", maxCount: 1 },
      { name: "open_graph", maxCount: 1 },
    ]),
    validateImageUpload,
    updateSeo,
  );

  // Delete
  router.delete("/:id", ...auth.requirePermission("settings.update"), deleteSeo);

  return router;
}
