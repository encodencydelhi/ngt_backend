import { z } from "zod";
import AboutPage from "../../models/about_us/aboutPageModel.js";
import cloudinary from "../../config/cloudinary.js";
import { audit } from "../../secure/store.ts";
import { HttpError } from "../../secure/http.ts";
import { sanitizeRichHtml, safeRichUrl } from "../../secure/richHtml.ts";
import { ObjectId } from "mongodb";
import { log } from "../../secure/log.ts";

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
    log.warn({ event: "about_image_delete_failed", err: error });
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

function checkSectionLinks(value) {
  if (Array.isArray(value)) {
    for (const item of value) checkSectionLinks(item);
    return;
  }
  if (!value || typeof value !== "object") return;
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === "string" && entry) {
      if (isImageField(key) && (!safeRichUrl(entry, true) || !imageSchema.safeParse(entry).success)) throw new HttpError(400, "Invalid image URL");
      if (!isImageField(key) && isLinkField(key) && (!safeRichUrl(entry) || !linkSchema.safeParse(entry).success)) throw new HttpError(400, "Invalid link");
    } else if (entry && typeof entry === "object") checkSectionLinks(entry);
  }
}


const sectionSchema = z.object({
  isActive: z.boolean().optional(),
}).passthrough();

const defaultAbout = () => ({ ...getDefaultAboutPage(), created_by: "system" });
const singletonId = new ObjectId("000000000000000000000001");
async function aboutForWrite() {
  const existing = await AboutPage.findOne();
  if (existing) return existing;
  return AboutPage.findOneAndUpdate({ _id: singletonId }, { $setOnInsert: defaultAbout() },
    { upsert: true, returnDocument: "after", setDefaultsOnInsert: true });
}

function cleanAboutRichText(sectionKey, section) {
  if (sectionKey === "chairmansMessage" && Array.isArray(section.paragraphs)) {
    section.paragraphs = section.paragraphs.map(value => sanitizeRichHtml(value));
  }
  if (sectionKey === "visionMission" && typeof section.introText === "string") section.introText = sanitizeRichHtml(section.introText);
  if (sectionKey === "visionMission" && Array.isArray(section.cards)) {
    section.cards = section.cards.map(card => ({ ...card, desc: sanitizeRichHtml(card?.desc) }));
  }
}

export const getAboutPage = async (req, res, next) => {
  try {
    const page = await AboutPage.findOne() ?? new AboutPage(defaultAbout());
    const editor = res.locals.permissions?.includes("settings.update");
    if (!editor && (page.status === "Inactive" || page.publish?.status === "Draft" || page.publish?.visibility === "Private")) {
      return res.json({ success: true, data: { status: "Inactive", publish: { status: "Draft", visibility: page.publish?.visibility } } });
    }
    const data = page.toObject();
    for (const key of ["chairmansMessage", "visionMission"]) cleanAboutRichText(key, data[key] ?? {});
    if (!editor) {
      delete data.created_by;
      delete data.updated_by;
      delete data.__v;
    }
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
};

export const updateAboutSection = async (req, res, next) => {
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

    const page = await aboutForWrite();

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
    checkSectionLinks(validated.data);
    cleanAboutRichText(sectionKey, validated.data);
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
    next(error);
  }
};

export const updateAboutPublish = async (req, res, next) => {
  try {
    const page = await aboutForWrite();
    const imageSchema = z.string().refine(
      (v) => !v || (safeRichUrl(v, true) && (v.startsWith("https://res.cloudinary.com/") || v.startsWith("/"))),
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
    next(error);
  }
};

export const uploadAboutImage = async (req, res, next) => {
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
    next(error);
  }
};