import express from "express";
import upload, { validateImageUpload } from "../../utils/multer.js";
import {
  getAboutPage,
  updateAboutPublish,
  updateAboutSection,
  uploadAboutImage,
} from "../../controllers/about_us/aboutPageController.js";

export function createAboutPageRoutes(auth) {
  const router = express.Router();

  router.get("/", async (req, res, next) => {
    if (req.get("Authorization")) await auth.loadIdentity(req, res);
    return getAboutPage(req, res, next);
  });
  router.put(
    "/section/:sectionKey",
    ...auth.requirePermission("settings.update"),
    updateAboutSection,
  );
  router.put(
    "/publish",
    ...auth.requirePermission("settings.update"),
    updateAboutPublish,
  );
  router.post(
    "/upload-image",
    ...auth.requirePermission("settings.update"),
    upload.single("image"),
    validateImageUpload,
    uploadAboutImage,
  );

  return router;
}
