import express from "express";
import { publicFeed } from "../../services/mediaFeedService.js";

const router = express.Router();

// Public feed (alias for /api/v1/media-press/public)
router.get("/", async (req, res) => {
  try {
    const { groups } = await publicFeed();
    res.status(200).json({
      success: true,
      data: groups,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

router.get("/public", async (req, res) => {
  try {
    const { groups } = await publicFeed();
    res.status(200).json({
      success: true,
      data: groups,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

export default router;
