import mongoose from "mongoose";

const sitePageSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      match: /^[a-z][a-zA-Z0-9]{0,30}$/,
    },
    title: { type: String, default: "" },
    path: { type: String, default: "" },
    sections: { type: mongoose.Schema.Types.Mixed, default: {} },
    defaults: { type: mongoose.Schema.Types.Mixed, default: {} },
    // Hash of each section exactly as an editor last saved it
    saved: { type: mongoose.Schema.Types.Mixed, default: {} },
    seo: { type: mongoose.Schema.Types.Mixed, default: {} },
    publish: { type: mongoose.Schema.Types.Mixed, default: {} },
    definition: { type: mongoose.Schema.Types.Mixed, default: {} },
    updatedBy: { type: String, default: null },
  },
  { timestamps: true, collection: "ngt_site_pages" }
);

export default mongoose.model("SitePage", sitePageSchema);
