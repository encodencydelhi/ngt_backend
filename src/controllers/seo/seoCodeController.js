import { log } from "../../secure/log.ts";
import SeoCode from "../../models/seo/seocodeModel.js";
import cloudinary from "../../config/cloudinary.js";
import { audit } from "../../secure/store.ts";
import { HttpError } from "../../secure/http.ts";
import { sanitizeSeoCode } from "../../secure/imageValidation.ts";

function validateSeoId(id) {
  if (typeof id !== "string" || !/^[a-f\d]{24}$/i.test(id)) throw new HttpError(400, "Invalid SEO record ID");
}

function validateSeoBody(body, fields) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "Invalid SEO request");
  for (const [key, value] of Object.entries(body)) {
    if (!fields.includes(key) || typeof value !== "string" || value.length > 100000) throw new HttpError(400, "Invalid SEO request field");
  }
}
const seoCodeFields = ["seo_header_code", "seo_footer_code", "google_search_console", "report", "sitemap", "status"];

/* ================= CLOUDINARY HELPER ================= */
const uploadToCloudinary = (buffer, folder, resourceType = "auto") =>
  new Promise((resolve, reject) => {
    cloudinary.uploader
      .upload_stream(
        { folder: folder, resource_type: resourceType },
        (error, result) => {
          if (error) reject(error);
          else resolve(result);
        },
      )
      .end(buffer);
  });

const deleteFromCloudinary = async (url, folder, resourceType = "image") => {
  if (!url) return;
  try {
    const parts = url.split("/");
    const filenameWithExt = parts[parts.length - 1];

    let publicId;
    if (resourceType === "raw") {
      publicId = `${folder}/${filenameWithExt}`;
    } else {
      const filename = filenameWithExt.split(".")[0];
      publicId = `${folder}/${filename}`;
    }

    await cloudinary.uploader.destroy(publicId, {
      resource_type: resourceType,
    });
  } catch (error) {
    log.warn({ event: "seo_asset_delete_failed", err: error });
  }
};

/* ================= CREATE ================= */
export const createSeoCode = async (req, res, next) => {
  try {
    validateSeoBody(req.body, seoCodeFields);
    const { seo_header_code, seo_footer_code, status } = req.body;

    // Strictly allow only GTM/GA tracking IDs and generate canonical snippets in code
    const sanitizedHeader = sanitizeSeoCode(seo_header_code, "header");
    const sanitizedFooter = sanitizeSeoCode(seo_footer_code, "footer");

    // Handle file uploads
    let googleSearchConsoleUrl = "";
    let reportUrl = "";
    let sitemapUrl = "";

    if (req.files) {
      if (req.files.google_search_console) {
        const result = await uploadToCloudinary(
          req.files.google_search_console[0].buffer,
          "namo_gange/seo_code",
          "raw", // .html
        );
        googleSearchConsoleUrl = result.secure_url;
      }
      if (req.files.report) {
        const result = await uploadToCloudinary(
          req.files.report[0].buffer,
          "namo_gange/seo_code",
          "raw", // .txt
        );
        reportUrl = result.secure_url;
      }
      if (req.files.sitemap) {
        const result = await uploadToCloudinary(
          req.files.sitemap[0].buffer,
          "namo_gange/seo_code",
          "raw", // .xml
        );
        sitemapUrl = result.secure_url;
      }
    }

    const newSeoCode = await SeoCode.create({
      seo_header_code: sanitizedHeader,
      seo_footer_code: sanitizedFooter,
      google_search_console: googleSearchConsoleUrl,
      report: reportUrl,
      sitemap: sitemapUrl,
      status: status || "Active",
      created_by: res.locals.actor?._id?.toString() ?? "system",
    });

    await audit(req, "SEO_CODE_CREATE", "SeoCode", newSeoCode._id.toString(), undefined, {
      seo_header_code: sanitizedHeader,
      seo_footer_code: sanitizedFooter,
    });

    res.status(201).json({
      success: true,
      message: "SEO Code created successfully",
      data: newSeoCode,
    });
  } catch (error) {
    return next(error);
  }
};

/* ================= GET ALL ================= */
export const getAllSeoCode = async (req, res, next) => {
  try {
    const list = await SeoCode.find({ deletedAt: null }).sort({ createdAt: -1 });
    res.json({ success: true, count: list.length, data: list });
  } catch (error) {
    return next(error);
  }
};

/* ================= GET BY ID ================= */
export const getSeoCodeById = async (req, res, next) => {
  try {
    validateSeoId(req.params.id);
    const data = await SeoCode.findOne({ _id: req.params.id, deletedAt: null });
    if (!data)
      return res.status(404).json({ success: false, message: "Not found" });
    res.json({ success: true, data });
  } catch (error) {
    return next(error);
  }
};

/* ================= UPDATE ================= */
export const updateSeoCode = async (req, res, next) => {
  try {
    validateSeoId(req.params.id);
    validateSeoBody(req.body, seoCodeFields);
    const seoCode = await SeoCode.findOne({ _id: req.params.id, deletedAt: null });
    if (!seoCode)
      return res.status(404).json({ success: false, message: "Not found" });

    // Capture before state
    const before = {
      seo_header_code: seoCode.seo_header_code,
      seo_footer_code: seoCode.seo_footer_code,
      google_search_console: seoCode.google_search_console,
      report: seoCode.report,
      sitemap: seoCode.sitemap,
      status: seoCode.status,
    };

    let { google_search_console, report, sitemap } = seoCode;
    let seo_header_code = seoCode.seo_header_code;
    let seo_footer_code = seoCode.seo_footer_code;

    // Strictly allow only GTM/GA tracking IDs and generate canonical snippets in code
    if (req.body.seo_header_code !== undefined) {
      seo_header_code = sanitizeSeoCode(req.body.seo_header_code, "header");
    }
    if (req.body.seo_footer_code !== undefined) {
      seo_footer_code = sanitizeSeoCode(req.body.seo_footer_code, "footer");
    }

    if (req.files) {
      if (req.files.google_search_console) {
        await deleteFromCloudinary(
          seoCode.google_search_console,
          "namo_gange/seo_code",
          "raw",
        );
        const result = await uploadToCloudinary(
          req.files.google_search_console[0].buffer,
          "namo_gange/seo_code",
          "raw",
        );
        google_search_console = result.secure_url;
      }
      if (req.files.report) {
        await deleteFromCloudinary(
          seoCode.report,
          "namo_gange/seo_code",
          "raw",
        );
        const result = await uploadToCloudinary(
          req.files.report[0].buffer,
          "namo_gange/seo_code",
          "raw",
        );
        report = result.secure_url;
      }
      if (req.files.sitemap) {
        await deleteFromCloudinary(
          seoCode.sitemap,
          "namo_gange/seo_code",
          "raw",
        );
        const result = await uploadToCloudinary(
          req.files.sitemap[0].buffer,
          "namo_gange/seo_code",
          "raw",
        );
        sitemap = result.secure_url;
      }
    }

    const updated = await SeoCode.findByIdAndUpdate(
      req.params.id,
      {
        seo_header_code,
        seo_footer_code,
        google_search_console,
        report,
        sitemap,
        status: req.body.status || seoCode.status,
        updated_by: res.locals.actor?._id?.toString() ?? seoCode.updated_by ?? null,
      },
      { new: true },
    );

    // Capture after state
    const after = {
      seo_header_code: updated.seo_header_code,
      seo_footer_code: updated.seo_footer_code,
      google_search_console: updated.google_search_console,
      report: updated.report,
      sitemap: updated.sitemap,
      status: updated.status,
    };

    await audit(req, "SEO_CODE_UPDATE", "SeoCode", req.params.id, before, after);

    res.json({ success: true, message: "Updated successfully", data: updated });
  } catch (error) {
    return next(error);
  }
};

/* ================= DELETE ================= */
export const deleteSeoCode = async (req, res, next) => {
  try {
    validateSeoId(req.params.id);
    const seoCode = await SeoCode.findById(req.params.id);
    if (!seoCode)
      return res.status(404).json({ success: false, message: "Not found" });

    const before = {
      seo_header_code: seoCode.seo_header_code,
      seo_footer_code: seoCode.seo_footer_code,
      google_search_console: seoCode.google_search_console,
      report: seoCode.report,
      sitemap: seoCode.sitemap,
      status: seoCode.status,
    };

    // Soft delete: preserve Cloudinary assets, set deletedAt/deletedBy
    await SeoCode.findByIdAndUpdate(req.params.id, {
      deletedAt: new Date(),
      deletedBy: res.locals.actor?._id?.toString(),
      status: "Deleted",
    });

    await audit(req, "SEO_CODE_DELETE", "SeoCode", req.params.id, before, {
      deletedAt: new Date(),
      status: "Deleted",
    });

    res.json({ success: true, message: "Soft deleted successfully" });
  } catch (error) {
    return next(error);
  }
};