import mongoose from "mongoose";

const SearchQuerySchema = new mongoose.Schema({
  query: {
    type: String,
    required: true,
    trim: true,
  },
  language: {
    type: String,
    enum: ["en", "hi", "both"],
    default: "en",
  },
  brands: {
    type: [String],
    enum: ["namo gange", "moksha sewa", "moksha voyage", "health & wellness", "yogshala"],
    default: [],
  },
  sources: {
    type: [String],
    enum: ["gdelt", "youtube", "rss", "linkedin", "manual"],
    default: [],
  },
  enabled: {
    type: Boolean,
    default: true,
  },
  frequency: {
    type: String,
    enum: ["once", "daily", "weekly"],
    default: "daily",
  },
  lastRun: {
    type: Date,
    default: null,
  },
  nextRun: {
    type: Date,
    default: null,
  },
  createdAt: {
    type: Date,
    default: Date.now,
  },
});

export default mongoose.model("SearchQuery", SearchQuerySchema);