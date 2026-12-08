import express from "express";
import upload from "../../utils/multer.js";
import authMiddleware from "../../middlewares/authMiddleware.js";
import {
  getPublicMediaPress,
  getAllMediaPress,
  createMediaPress,
  updateMediaPress,
  setStatusMediaPress,
  deleteMediaPress,
} from "../../controllers/media_press/mediaPressController.js";

const router = express.Router();

// Public feed (grouped by section) — /api/v1/media-press/public
router.get("/public", getPublicMediaPress);

// Admin CRUD
router.get("/", authMiddleware, getAllMediaPress);
router.post("/", authMiddleware, upload.single("thumbnail"), createMediaPress);
router.put("/:id", authMiddleware, upload.single("thumbnail"), updateMediaPress);
router.patch("/:id/status", authMiddleware, setStatusMediaPress);
router.delete("/:id", authMiddleware, deleteMediaPress);

export default router;
