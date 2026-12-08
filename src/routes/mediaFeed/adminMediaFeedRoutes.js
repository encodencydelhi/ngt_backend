import express from "express";
import upload from "../../utils/multer.js";
import authMiddleware from "../../middlewares/authMiddleware.js";
import cloudinary from "../../config/cloudinary.js";
import {
  listPosts,
  createPost,
  updatePost,
  setPostStatus,
  removePost,
} from "../../services/mediaFeedService.js";

const router = express.Router();

// Upload helpers for memory storage (multer.memoryStorage())
const uploadToCloudinary = (buffer, folder, resourceType = "auto") =>
  new Promise((resolve, reject) => {
    if (!buffer) return resolve("");
    const stream = cloudinary.uploader.upload_stream(
      { folder, resource_type: resourceType },
      (err, result) => (err ? reject(err) : resolve(result.secure_url))
    );
    stream.end(buffer);
  });

// Admin: list all posts
router.get("/", authMiddleware, async (req, res) => {
  try {
    const items = await listPosts();
    res.status(200).json({ success: true, data: items });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Admin: create post with optional thumbnail/media/archive uploads
router.post(
  "/",
  authMiddleware,
  upload.fields([
    { name: "thumbnail", maxCount: 1 },
    { name: "media", maxCount: 1 },
    { name: "archive", maxCount: 1 },
  ]),
  async (req, res) => {
    try {
      const files = req.files || {};
      const thumbnailFile = files.thumbnail?.[0];
      const mediaFile = files.media?.[0];
      const archiveFile = files.archive?.[0];

      const [thumbnailUrl, mediaUrl, archiveUrl] = await Promise.all([
        uploadToCloudinary(thumbnailFile?.buffer, "ngt_media_feed/thumbnails", "image"),
        uploadToCloudinary(mediaFile?.buffer, "ngt_media_feed/media", "auto"),
        uploadToCloudinary(archiveFile?.buffer, "ngt_media_feed/archive", "auto"),
      ]);

      const payload = {
        ...req.body,
        thumbnail: thumbnailUrl || req.body.thumbnail || "",
        mediaUrl: mediaUrl || req.body.mediaUrl || "",
        archiveUrl: archiveUrl || req.body.archiveUrl || "",
        // boolean coercion for checkbox fields
        featured:
          req.body.featured === true || req.body.featured === "true",
        official:
          req.body.official === true || req.body.official === "true",
        pinned: req.body.pinned === true || req.body.pinned === "true",
        rank: Number(req.body.rank) || 0,
        brandMatches:
          typeof req.body.brandMatches === "string"
            ? JSON.parse(req.body.brandMatches)
            : Array.isArray(req.body.brandMatches)
            ? req.body.brandMatches
            : [],
        aiVerdict:
          typeof req.body.aiVerdict === "string"
            ? JSON.parse(req.body.aiVerdict)
            : req.body.aiVerdict,
      };

      if (!payload.title) {
        return res
          .status(400)
          .json({ success: false, message: "Title is required" });
      }

      const created = await createPost(payload);
      res.status(201).json({
        success: true,
        message: "Media feed item created",
        data: created,
      });
    } catch (error) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
);

// Admin: update post
router.put(
  "/:id",
  authMiddleware,
  upload.fields([
    { name: "thumbnail", maxCount: 1 },
    { name: "media", maxCount: 1 },
    { name: "archive", maxCount: 1 },
  ]),
  async (req, res) => {
    try {
      const files = req.files || {};
      const thumbnailFile = files.thumbnail?.[0];
      const mediaFile = files.media?.[0];
      const archiveFile = files.archive?.[0];

      const [thumbnailUrl, mediaUrl, archiveUrl] = await Promise.all([
        uploadToCloudinary(thumbnailFile?.buffer, "ngt_media_feed/thumbnails", "image"),
        uploadToCloudinary(mediaFile?.buffer, "ngt_media_feed/media", "auto"),
        uploadToCloudinary(archiveFile?.buffer, "ngt_media_feed/archive", "auto"),
      ]);

      const updates = { ...req.body };
      if (thumbnailUrl) updates.thumbnail = thumbnailUrl;
      if (mediaUrl) updates.mediaUrl = mediaUrl;
      if (archiveUrl) updates.archiveUrl = archiveUrl;

      // boolean coercion
      if (updates.featured !== undefined)
        updates.featured = updates.featured === true || updates.featured === "true";
      if (updates.official !== undefined)
        updates.official = updates.official === true || updates.official === "true";
      if (updates.pinned !== undefined)
        updates.pinned = updates.pinned === true || updates.pinned === "true";
      if (updates.rank !== undefined) updates.rank = Number(updates.rank) || 0;
      if (updates.brandMatches !== undefined) {
        updates.brandMatches =
          typeof updates.brandMatches === "string"
            ? JSON.parse(updates.brandMatches)
            : Array.isArray(updates.brandMatches)
            ? updates.brandMatches
            : [];
      }
      if (updates.aiVerdict !== undefined) {
        updates.aiVerdict =
          typeof updates.aiVerdict === "string"
            ? JSON.parse(updates.aiVerdict)
            : updates.aiVerdict;
      }

      const updated = await updatePost(req.params.id, updates);
      if (!updated) {
        return res
          .status(404)
          .json({ success: false, message: "Item not found" });
      }

      res.status(200).json({
        success: true,
        message: "Media feed item updated",
        data: updated,
      });
    } catch (error) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
);

// Admin: change status (approve/publish/hide)
router.patch("/:id/status", authMiddleware, async (req, res) => {
  try {
    const { status } = req.body;
    const updated = await setPostStatus(req.params.id, status);
    if (!updated) {
      return res
        .status(404)
        .json({ success: false, message: "Item not found" });
    }
    res.status(200).json({
      success: true,
      message: `Status changed to ${status}`,
      data: updated,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Admin: delete post
router.delete("/:id", authMiddleware, async (req, res) => {
  try {
    const deleted = await removePost(req.params.id);
    if (!deleted) {
      return res
        .status(404)
        .json({ success: false, message: "Item not found" });
    }
    res.status(200).json({
      success: true,
      message: "Media feed item deleted",
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

export default router;
