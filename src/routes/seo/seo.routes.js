import express from "express";
import upload from "../../utils/multer.js";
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

  // Create - with file uploads
  router.post(
    "/create",
    ...auth.requirePermission("settings.update"),
    upload.fields([
      { name: "page_banner", maxCount: 1 },
      { name: "open_graph", maxCount: 1 },
    ]),
    createSeo,
  );

  // Read
  router.get("/", ...auth.requirePermission("settings.update"), getAllSeo);
  router.get("/page/:path", getSeoByPath);
  router.get("/:id", ...auth.requirePermission("settings.update"), getSeoById);

  // Update - with file uploads
  router.put(
    "/:id",
    ...auth.requirePermission("settings.update"),
    upload.fields([
      { name: "page_banner", maxCount: 1 },
      { name: "open_graph", maxCount: 1 },
    ]),
    updateSeo,
  );

  // Delete
  router.delete("/:id", ...auth.requirePermission("settings.update"), deleteSeo);

  return router;
}
