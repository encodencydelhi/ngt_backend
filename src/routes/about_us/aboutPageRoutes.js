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
    ...auth.requirePermission("content.update"),
    updateAboutSection,
  );
  router.put(
    "/publish",
    ...auth.requirePermission("content.manage"),
    updateAboutPublish,
  );
  router.post(
    "/upload-image",
    ...auth.requirePermission("content.update"),
    upload.single("image"),
    validateImageUpload,
    uploadAboutImage,
  );

  return router;
}
