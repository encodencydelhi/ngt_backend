import { z } from "zod";
import AboutPage from "../../models/about_us/aboutPageModel.js";
import cloudinary from "../../config/cloudinary.js";
import { audit } from "../../secure/store.ts";
import { HttpError } from "../../secure/http.ts";

const uploadToCloudinary = (buffer, folder = "about_page") =>
  new Promise((resolve, reject) => {
    cloudinary.uploader
      .upload_stream({ folder }, (err, result) => {
        if (err) reject(err);
        else resolve(result);
      })
      .end(buffer);
  });

const deleteFromCloudinary = async (url) => {
  if (!url) return;
  try {
    const publicIdWithFolder = url.split("/").slice(-2).join("/").split(".")[0];
    await cloudinary.uploader.destroy(publicIdWithFolder);
  } catch (error) {
    console.error("Error deleting image from cloudinary:", error);
  }
};

const getDefaultAboutPage = () => ({
  hero: {},
  whoWeAre: {},
  chairmansMessage: {},
  visionMission: {},
  whatWeDo: {},
  ourImpact: {},
  ourJourney: {},
  leadership: {},
  mokshaSewa: {},
  workWithUs: {},
  status: "Active",
});

const LINK_FIELD_RE = /(?:Href|Target|Url|Link)$/i;
const IMAGE_FIELD_RE = /(?:Image|Photo|Portrait|Banner|Thumbnail)$/i;
const ALT_FIELD_RE = /Alt$/i;

const isLinkField = (key) => LINK_FIELD_RE.test(key);
const isImageField = (key) => IMAGE_FIELD_RE.test(key) && !ALT_FIELD_RE.test(key);

const linkSchema = z.string().refine((v) => {
  if (!v) return true;
  if (v.startsWith("//")) return false;
  if (v.startsWith("http")) return /^https?:\/\//.test(v);
  return /^\/#?[^ ]*/.test(v) || /^(#|tel:|mailto:)/.test(v);
}, { message: "Invalid link" });

const imageSchema = z.string().refine((v) => {
  if (!v) return true;
  if (v.startsWith("//")) return false;
  return v.startsWith("https://res.cloudinary.com/") || v.startsWith("/");
}, { message: "Image must be a Cloudinary URL or a relative path" });

const textSchema = z.string().max(500);

const sectionValueSchema = z.lazy(() =>
  z.union([
    textSchema,
    z.array(textSchema).max(50),
    z.array(z.lazy(() => sectionValueSchema)).max(50),
    z.record(z.lazy(() => sectionValueSchema)),
    z.boolean(),
    z.number(),
    z.null(),
  ]),
);

const sectionSchema = z.strictObject({
  isActive: z.boolean().optional(),
}).catchall((key) => {
  if (isLinkField(key)) return linkSchema.optional();
  if (isImageField(key)) return imageSchema.optional();
  return sectionValueSchema.optional();
});

export const getAboutPage = async (req, res) => {
  try {
    let page = await AboutPage.findOne();
    if (!page) {
      const defaults = getDefaultAboutPage();
      defaults.created_by = "system";
      page = await AboutPage.create(defaults);
    }
    res.status(200).json({ success: true, data: page });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const updateAboutSection = async (req, res) => {
  try {
    const { sectionKey } = req.params;
    const allowedSections = [
      "hero",
      "whoWeAre",
      "chairmansMessage",
      "visionMission",
      "whatWeDo",
      "ourImpact",
      "ourJourney",
      "leadership",
      "mokshaSewa",
      "workWithUs",
    ];

    if (!allowedSections.includes(sectionKey)) {
      return res.status(400).json({ success: false, message: "Invalid section key" });
    }

    const page = await AboutPage.findOne();
    if (!page) {
      return res.status(404).json({ success: false, message: "About page not found" });
    }

    const updateData = req.body;
    if (updateData === null || typeof updateData !== "object" || Array.isArray(updateData)) {
      throw new HttpError(400, "Section data must be a JSON object");
    }
    if ("status" in updateData || "publish" in updateData) {
      throw new HttpError(400, "Status can only be changed via the publish route");
    }

    const validated = sectionSchema.safeParse(updateData);
    if (!validated.success) {
      throw new HttpError(400, "Invalid section data: " + validated.error.issues.map((i) => i.message).join("; "));
    }

    const before = JSON.parse(JSON.stringify(page[sectionKey] || {}));
    if (!page[sectionKey]) {
      page[sectionKey] = {};
    }
    page[sectionKey] = {
      ...page[sectionKey].toObject(),
      ...validated.data,
    };
    page.updated_by =
      res.locals.actor?._id?.toString() ?? page.updated_by ?? null;

    const updatedPage = await page.save();

    // ✅ Audit log
    await audit(req, "ABOUT_SECTION_UPDATE", "AboutPage", page._id.toString(), before, {
      sectionKey,
      updatedFields: updateData,
    });

    res.status(200).json({
      success: true,
      message: `${sectionKey} updated successfully`,
      data: updatedPage,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const updateAboutPublish = async (req, res) => {
  try {
    const page = await AboutPage.findOne();
    if (!page) {
      return res.status(404).json({ success: false, message: "About page not found" });
    }
    const imageSchema = z.string().refine(
      (v) => !v || (!v.startsWith("//") && (v.startsWith("https://res.cloudinary.com/") || v.startsWith("/"))),
      { message: "Image must be a Cloudinary URL or a relative path" },
    );
    const publishSchema = z.object({
      status: z.enum(["Published", "Draft"]).optional(),
      visibility: z.enum(["Public", "Private"]).optional(),
      publishedAt: z.string().optional(),
      author: z.string().optional(),
      showInNavigation: z.boolean().optional(),
      menuOrder: z.number().int().optional(),
      featuredImage: imageSchema.optional(),
    }).strict();
    const merged = { ...(page.publish || {}), ...(req.body ?? {}) };
    const parsed = publishSchema.safeParse(merged);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: "Invalid publish data: " + parsed.error.issues.map((i) => i.message).join("; "),
      });
    }
    const before = JSON.parse(JSON.stringify(page.publish || {}));
    page.publish = parsed.data;
    page.markModified("publish");
    if (parsed.data.status) {
      page.status = parsed.data.status === "Draft" ? "Inactive" : "Active";
    }
    page.updated_by = res.locals.actor?._id?.toString() ?? page.updated_by ?? null;
    await page.save();
    await audit(req, "ABOUT_PUBLISH_UPDATE", "AboutPage", page._id.toString(), before, parsed.data);
    res.status(200).json({ success: true, data: parsed.data });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const uploadAboutImage = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: "No image file provided" });
    }

    const uploadResult = await uploadToCloudinary(req.file.buffer, "about_page");

    res.status(200).json({
      success: true,
      url: uploadResult.secure_url,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};