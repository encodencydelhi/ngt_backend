import express from "express";
import upload from "../../utils/multer.js";
import {
  getAboutPage,
  updateAboutSection,
  uploadAboutImage,
} from "../../controllers/about_us/aboutPageController.js";

export function createAboutPageRoutes(auth) {
  const router = express.Router();

  router.get("/", getAboutPage);
  router.put(
    "/section/:sectionKey",
    ...auth.requirePermission("settings.update"),
    updateAboutSection,
  );
  router.post(
    "/upload-image",
    ...auth.requirePermission("settings.update"),
    upload.single("image"),
    uploadAboutImage,
  );

  return router;
}
