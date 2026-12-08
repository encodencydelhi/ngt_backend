import mongoose from "mongoose";

const MediaPressSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
    },
    section: {
      type: String,
      enum: [
        "featured",
        "tv_video",
        "digital_news",
        "newspaper",
        "business_media",
        "radio",
        "podcast",
        "social_reel",
        "faq",
      ],
      required: true,
      default: "featured",
    },
    programme: {
      type: String,
      enum: [
        "namogange",
        "moksha_sewa",
        "moksha_voyage",
        "health_wellness",
        "yogshala",
        "other",
      ],
      default: "namogange",
    },
    mediaType: {
      type: String,
      enum: [
        "article",
        "video",
        "short",
        "post",
        "clipping",
        "report",
        "audio",
        "faq",
      ],
      default: "article",
    },
    publisher: {
      type: String,
      trim: true,
      default: "Namo Gange Trust",
    },
    dateLabel: {
      type: String,
      trim: true,
      default: "",
    },
    summary: {
      type: String,
      trim: true,
      default: "",
    },
    url: {
      type: String,
      trim: true,
      default: "",
    },
    thumbnail: {
      type: String,
      trim: true,
      default: "",
    },
    duration: {
      type: String,
      trim: true,
      default: "",
    },
    language: {
      type: String,
      trim: true,
      default: "English",
    },
    platform: {
      type: String,
      trim: true,
      default: "",
    },
    transcript: {
      type: String,
      trim: true,
      default: "",
    },
    answer: {
      type: String,
      trim: true,
      default: "",
    },
    isPositive: {
      type: Boolean,
      default: true,
    },
    isFeatured: {
      type: Boolean,
      default: false,
    },
    orderBy: {
      type: Number,
      default: 0,
    },
    status: {
      type: String,
      enum: ["Active", "Inactive"],
      default: "Active",
    },
    createdBy: {
      type: String,
      default: null,
    },
    updatedBy: {
      type: String,
      default: null,
    },
  },
  { timestamps: true }
);

export default mongoose.model("MediaPress", MediaPressSchema);
