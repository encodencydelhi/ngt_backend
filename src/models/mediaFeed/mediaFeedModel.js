import mongoose from "mongoose";

const MEDIA_KINDS = ["social", "news"];
const MEDIA_PLATFORMS = [
  "youtube",
  "instagram",
  "facebook",
  "x",
  "linkedin",
  "reddit",
  "podcast",
  "news",
  "web",
];
const MEDIA_FORMATS = ["short", "video", "post", "thread", "article"];
const MEDIA_STATUSES = ["published", "review", "hidden"];
const MEDIA_SECTIONS = [
  "featured",
  "tv",
  "digital",
  "newspaper",
  "business",
  "radio",
  "podcast",
  "social",
  "",
];
const MEDIA_TABS = ["short", "youtube", "x", "linkedin", "community", "official", ""];
const MEDIA_AI_TONES = ["positive", "neutral", "negative"];
const MEDIA_BRANDS = [
  "namo gange",
  "moksha sewa",
  "moksha voyage",
  "health & wellness",
  "yogshala",
];

const MediaFeedSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },

    kind: {
      type: String,
      enum: MEDIA_KINDS,
      required: true,
      default: "news",
    },

    platform: {
      type: String,
      enum: MEDIA_PLATFORMS,
      default: "web",
    },

    format: {
      type: String,
      enum: MEDIA_FORMATS,
      default: "post",
    },

    section: {
      type: String,
      enum: MEDIA_SECTIONS,
      default: "",
    },

    tab: {
      type: String,
      enum: MEDIA_TABS,
      default: "",
    },

    featured: {
      type: Boolean,
      default: false,
    },

    official: {
      type: Boolean,
      default: false,
    },

    pinned: {
      type: Boolean,
      default: false,
    },

    rank: {
      type: Number,
      default: 0,
    },

    status: {
      type: String,
      enum: MEDIA_STATUSES,
      default: "review",
    },

    origin: {
      type: String,
      enum: ["auto", "manual"],
      default: "manual",
    },

    brandMatches: {
      type: [String],
      enum: MEDIA_BRANDS,
      default: [],
    },

    aiVerdict: {
      relevant: {
        type: Boolean,
        default: true,
      },
      tone: {
        type: String,
        enum: MEDIA_AI_TONES,
        default: "positive",
      },
      note: {
        type: String,
        default: "",
      },
      at: {
        type: Date,
        default: Date.now,
      },
    },

    mediaUrl: {
      type: String,
      default: "",
    },

    mediaType: {
      type: String,
      enum: ["audio", "video"],
      default: null,
    },

    durationSec: {
      type: Number,
      default: null,
    },

    language: {
      type: String,
      default: "en",
    },

    archiveUrl: {
      type: String,
      default: "",
    },

    // presentation fields used by the Media & Press frontend
    title: {
      type: String,
      required: true,
      trim: true,
    },

    summary: {
      type: String,
      default: "",
    },

    url: {
      type: String,
      default: "",
    },

    thumbnail: {
      type: String,
      default: "",
    },

    publishedAt: {
      type: Date,
      default: Date.now,
    },

    // --- Discovery Engine fields (added for Automated Media Discovery) ---
    discoverySource: {
      type: String,
      default: "", // "gdelt" | "youtube" | "rss" | "manual"
    },
    discoveryQuery: {
      type: String,
      default: "",
    },
    discoveredAt: {
      type: Date,
      default: null,
    },
    verificationStatus: {
      type: String,
      enum: ["pending", "verified", "rejected"],
      default: "pending",
    },
    relevanceStatus: {
      type: String,
      enum: ["relevant", "possibly_relevant", "irrelevant", "needs_review"],
      default: "needs_review",
    },
    relevanceConfidence: {
      type: Number,
      default: null, // 0-100
    },
    relevanceReason: {
      type: String,
      default: "",
    },
    canonicalUrl: {
      type: String,
      default: "",
    },
    duplicateGroupId: {
      type: String,
      default: "",
    },
    publisher: {
      type: String,
      default: "",
      trim: true,
    },
  },
  { timestamps: true }
);

const MediaFeed = mongoose.model("MediaFeed", MediaFeedSchema);

export default MediaFeed;
