import express from "express";
import upload from "../../utils/multer.js";
import {
  getAboutPage,
  updateAboutSection,
  uploadAboutImage,
} from "../../controllers/about_us/aboutPageController.js";
import authMiddleware from "../../middlewares/authMiddleware.js";

const router = express.Router();

router.get("/", getAboutPage);
router.put("/section/:sectionKey", authMiddleware, updateAboutSection);
router.post("/upload-image", authMiddleware, upload.single("image"), uploadAboutImage);

export default router;