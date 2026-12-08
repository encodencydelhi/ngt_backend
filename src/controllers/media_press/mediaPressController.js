import cloudinary from "../../config/cloudinary.js";
import {
  publicFeed,
  listPosts,
  createPost,
  updatePost,
  setPostStatus,
  removePost,
} from "../../services/mediaFeedService.js";

const uploadBufferToCloudinary = (buffer, folder, resourceType = "auto") =>
  new Promise((resolve, reject) => {
    if (!buffer) return resolve("");
    const stream = cloudinary.uploader.upload_stream(
      { folder, resource_type: resourceType },
      (err, result) => (err ? reject(err) : resolve(result.secure_url))
    );
    stream.end(buffer);
  });

const coerceBoolean = (value, fallback = false) => {
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value === "boolean") return value;
  return value === true || value === "true";
};

const parseMaybeJson = (value) => {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
};

export const getPublicMediaPress = async (req, res) => {
  try {
    const { groups } = await publicFeed();
    res.status(200).json({ success: true, data: groups });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getAllMediaPress = async (req, res) => {
  try {
    const items = await listPosts();
    res.status(200).json({ success: true, data: items });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const createMediaPress = async (req, res) => {
  try {
    const uploadedThumb = await uploadBufferToCloudinary(
      req.file?.buffer,
      "ngt_media_feed/thumbnails",
      "image"
    );

    const payload = {
      ...req.body,
      thumbnail: uploadedThumb || req.body.thumbnail || "",
      featured: coerceBoolean(req.body.featured),
      official: coerceBoolean(req.body.official),
      pinned: coerceBoolean(req.body.pinned),
      rank: Number(req.body.rank) || 0,
      brandMatches: parseMaybeJson(req.body.brandMatches) || [],
      aiVerdict: parseMaybeJson(req.body.aiVerdict),
    };

    if (!payload.title) {
      return res
        .status(400)
        .json({ success: false, message: "Title is required" });
    }

    const created = await createPost(payload);
    res.status(201).json({
      success: true,
      message: "Media & Press item created",
      data: created,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const updateMediaPress = async (req, res) => {
  try {
    const uploadedThumb = await uploadBufferToCloudinary(
      req.file?.buffer,
      "ngt_media_feed/thumbnails",
      "image"
    );

    const updates = { ...req.body };
    if (uploadedThumb) updates.thumbnail = uploadedThumb;
    if (updates.featured !== undefined)
      updates.featured = coerceBoolean(updates.featured);
    if (updates.official !== undefined)
      updates.official = coerceBoolean(updates.official);
    if (updates.pinned !== undefined)
      updates.pinned = coerceBoolean(updates.pinned);
    if (updates.rank !== undefined) updates.rank = Number(updates.rank) || 0;
    if (updates.brandMatches !== undefined)
      updates.brandMatches = parseMaybeJson(req.body.brandMatches) || [];
    if (updates.aiVerdict !== undefined)
      updates.aiVerdict = parseMaybeJson(req.body.aiVerdict);

    const updated = await updatePost(req.params.id, updates);
    if (!updated) {
      return res
        .status(404)
        .json({ success: false, message: "Media & Press item not found" });
    }

    res.status(200).json({
      success: true,
      message: "Media & Press item updated",
      data: updated,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const setStatusMediaPress = async (req, res) => {
  try {
    const updated = await setPostStatus(req.params.id, req.body.status);
    if (!updated) {
      return res
        .status(404)
        .json({ success: false, message: "Media & Press item not found" });
    }
    res.status(200).json({
      success: true,
      message: `Status changed to ${req.body.status}`,
      data: updated,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const deleteMediaPress = async (req, res) => {
  try {
    const deleted = await removePost(req.params.id);
    if (!deleted) {
      return res
        .status(404)
        .json({ success: false, message: "Media & Press item not found" });
    }
    res.status(200).json({
      success: true,
      message: "Media & Press item deleted",
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
