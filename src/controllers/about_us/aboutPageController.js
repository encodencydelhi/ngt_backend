import AboutPage from "../../models/about_us/aboutPageModel.js";
import cloudinary from "../../config/cloudinary.js";
import { audit } from "../../secure/store.ts";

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
    const before = JSON.parse(JSON.stringify(page[sectionKey] || {}));
    if (!page[sectionKey]) {
      page[sectionKey] = {};
    }
    page[sectionKey] = {
      ...page[sectionKey].toObject(),
      ...updateData,
    };
    page.updated_by =
      res.locals.actor?._id?.toString() ?? page.updated_by ?? null;
    page.status = req.body.status || page.status;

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