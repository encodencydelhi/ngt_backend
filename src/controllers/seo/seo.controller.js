// import Seo from "../../models/seo/seo.model.js";

// /* ================= CREATE ================= */

// export const createSeo = async (req, res) => {
//   try {
//     const { page_name, page_path, metaTitle, metaDescription } = req.body;

//     if (!page_name || !page_path || !metaTitle || !metaDescription) {
//       return res.status(400).json({
//         success: false,
//         message: "Page Name, Page Path, Meta Title and Meta Description are required",
//       });
//     }

//     const existing = await Seo.findOne({ page_path });

//     if (existing) {
//       return res.status(400).json({
//         success: false,
//         message: "SEO for this page already exists",
//       });
//     }

//     const seo = await Seo.create({
//       ...req.body,
//       created_by: req.userId,
//     });

//     res.status(201).json({
//       success: true,
//       message: "SEO created successfully",
//       data: seo,
//     });
//   } catch (error) {
//     res.status(500).json({
//       success: false,
//       message: error.message,
//     });
//   }
// };

// /* ================= GET ALL ================= */

// export const getAllSeo = async (req, res) => {
//   try {
//     const seoList = await Seo.find().sort({ createdAt: -1 });

//     res.json({
//       success: true,
//       count: seoList.length,
//       data: seoList,
//     });
//   } catch (error) {
//     res.status(500).json({
//       success: false,
//       message: error.message,
//     });
//   }
// };

// /* ================= GET BY ID ================= */

// export const getSeoById = async (req, res) => {
//   try {
//     const seo = await Seo.findById(req.params.id);

//     if (!seo) {
//       return res.status(404).json({
//         success: false,
//         message: "SEO not found",
//       });
//     }

//     res.json({
//       success: true,
//       data: seo,
//     });
//   } catch (error) {
//     res.status(500).json({
//       success: false,
//       message: error.message,
//     });
//   }
// };

// // GET SEO BY PAGE PATH
// export const getSeoByPath = async (req, res) => {
//   try {
//     const seo = await Seo.findOne({
//       page_path: req.params.path,
//       status: "Active",
//     });

//     if (!seo) {
//       return res.status(404).json({
//         success: false,
//         message: "SEO not found",
//       });
//     }

//     res.json({
//       success: true,
//       data: seo,
//     });
//   } catch (error) {
//     res.status(500).json({
//       success: false,
//       message: error.message,
//     });
//   }
// };

// /* ================= UPDATE ================= */

// export const updateSeo = async (req, res) => {
//   try {
//     const updated = await Seo.findByIdAndUpdate(
//       req.params.id,
//       {
//         ...req.body,
//         updated_by: req.userId,
//       },
//       { new: true }
//     );

//     if (!updated) {
//       return res.status(404).json({
//         success: false,
//         message: "SEO not found",
//       });
//     }

//     res.json({
//       success: true,
//       message: "SEO updated successfully",
//       data: updated,
//     });
//   } catch (error) {
//     res.status(400).json({
//       success: false,
//       message: error.message,
//     });
//   }
// };

// /* ================= DELETE ================= */

// export const deleteSeo = async (req, res) => {
//   try {
//     const deleted = await Seo.findByIdAndDelete(req.params.id);

//     if (!deleted) {
//       return res.status(404).json({
//         success: false,
//         message: "SEO not found",
//       });
//     }

//     res.json({
//       success: true,
//       message: "SEO deleted successfully",
//     });
//   } catch (error) {
//     res.status(500).json({
//       success: false,
//       message: error.message,
//     });
//   }
// };

import Seo from "../../models/seo/seo.model.js";
import SitePage from "../../models/site_pages/sitePageModel.js";
import AboutPage from "../../models/about_us/aboutPageModel.js";
import { SITE_PAGE_DEFAULTS } from "../../models/site_pages/sitePageDefaults.js";
import cloudinary from "../../config/cloudinary.js";
import { audit } from "../../secure/store.ts";
import { publishedLocationExists } from "../../secure/seo/locations.ts";
import { imageAlts, internalLinks } from "../../secure/seo/store.ts";
import { validateCloudinaryUrl, validateImageBuffer } from "../../secure/imageValidation.ts";
import { HttpError } from "../../secure/http.ts";
import { faviconOf } from "../../secure/seo/pageSeo.ts";
import { currentSearchText } from "../../secure/seo/searchText.ts";
import { SITE_ICON, chosenShareImage, chosenShareTags, mainPage, pageShareImages } from "../../secure/sharedPages.ts";
import { getDetailPageBy } from "../../models/site_pages/detailPageDefaults.js";

function validateOpenGraphImage(url, pagePath) {
  // Only accept the site icon, and the built-in image on its own page. Uploaded images still need validation.
  if (url === SITE_ICON) return;
  if (Object.values(SITE_PAGE_DEFAULTS).some(({ path, seo }) => pagePath === path && url === seo?.ogImage)) return;
  validateCloudinaryUrl(url);
}

function validateSeoId(id) {
  if (typeof id !== "string" || !/^[a-f\d]{24}$/i.test(id)) throw new HttpError(400, "Invalid SEO record ID");
}

function validateSeoBody(body, fields) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "Invalid SEO request");
  for (const [key, value] of Object.entries(body)) {
    if (!fields.includes(key) || typeof value !== "string" || value.length > 100000) throw new HttpError(400, "Invalid SEO request field");
  }
}
const seoFields = ["page_name", "page_path", "h1tag", "page_banner", "metaTitle", "metaKeywords", "metaDescription", "banner_alt", "open_graph", "openGraphTags", "schemaMarkup", "status"];
function validateMetadata(body) {
  validateSeoBody(body, seoFields);
  if (body.page_path && !/^\/[\p{L}\p{N}/_-]*$/u.test(body.page_path)) throw new HttpError(400, "Invalid page path");
  if (body.status && !["Active", "Inactive"].includes(body.status)) throw new HttpError(400, "Invalid SEO status");
  if (body.metaTitle?.length > 65 || body.metaDescription?.length > 155) throw new HttpError(400, "SEO title or description is too long");
  const favicon = faviconOf(body.openGraphTags);
  if (favicon && favicon !== SITE_ICON) validateCloudinaryUrl(favicon);
}

/* ================= CLOUDINARY HELPER ================= */
const uploadToCloudinary = (buffer) =>
  new Promise((resolve, reject) => {
    cloudinary.uploader
      .upload_stream({ folder: "namo_gange/seo" }, (error, result) => {
        if (error) reject(error);
        else resolve(result);
      })
      .end(buffer);
  });

/* ================= CREATE ================= */
export const createSeo = async (req, res, next) => {
  try {
    validateMetadata(req.body);
    const { page_name, page_path, metaTitle, metaDescription } = req.body;

    const name = page_name || "Untitled Page";
    const path = page_path || "/";
    const title = metaTitle || name;
    const description = metaDescription || "";

    // Check if page path already exists
    const existing = await Seo.findOne({ page_path: path });
    if (existing) {
      throw new HttpError(400, "SEO for this page already exists");
    }

    // ✅ Handle file uploads with magic-byte validation
    let pageBannerUrl = "";
    let openGraphImageUrl = "";

    if (req.files) {
      if (req.files.page_banner) {
        const validated = await validateImageBuffer(req.files.page_banner[0].buffer);
        const uploadResult = await uploadToCloudinary(validated.buffer);
        pageBannerUrl = uploadResult.secure_url;
      } else if (typeof req.body.page_banner === "string" && req.body.page_banner) {
        validateCloudinaryUrl(req.body.page_banner);
        pageBannerUrl = req.body.page_banner;
      }
      if (req.files.open_graph) {
        const validated = await validateImageBuffer(req.files.open_graph[0].buffer);
        const uploadResult = await uploadToCloudinary(validated.buffer);
        openGraphImageUrl = uploadResult.secure_url;
      } else if (typeof req.body.open_graph === "string" && req.body.open_graph) {
        validateOpenGraphImage(req.body.open_graph, path);
        openGraphImageUrl = req.body.open_graph;
      }
    } else if (!req.file) {
      if (typeof req.body.page_banner === "string" && req.body.page_banner) {
        validateCloudinaryUrl(req.body.page_banner);
        pageBannerUrl = req.body.page_banner;
      }
      if (typeof req.body.open_graph === "string" && req.body.open_graph) {
        validateOpenGraphImage(req.body.open_graph, path);
        openGraphImageUrl = req.body.open_graph;
      }
    }

    // Create SEO entry with all fields
    const seoData = {
      page_name: name,
      page_path: path,
      h1tag: req.body.h1tag || "",
      page_banner: pageBannerUrl,
      metaTitle: title,
      metaKeywords: req.body.metaKeywords || "",
      metaDescription: description,
      banner_alt: req.body.banner_alt || "",
      open_graph: openGraphImageUrl,
      openGraphTags: req.body.openGraphTags || "",
      schemaMarkup: req.body.schemaMarkup || "",
      status: req.body.status || "Active",
      created_by: res.locals.actor?._id?.toString() ?? "system",
    };

    if (req.body.schemaMarkup && typeof req.body.schemaMarkup === "string" && req.body.schemaMarkup.trim()) {
      try {
        JSON.parse(req.body.schemaMarkup.trim());
      } catch {
        throw new HttpError(400, "schemaMarkup must be valid JSON");
      }
    }

    const seo = await Seo.create(seoData);

    await audit(req, "SEO_CREATE", "SEO", seo._id.toString(), undefined, {
      page_name: name,
      page_path: path,
      metaTitle: title,
      metaDescription: description,
      page_banner: pageBannerUrl,
      open_graph: openGraphImageUrl,
    });

    res.status(201).json({
      success: true,
      message: "SEO created successfully",
      data: seo,
    });
  } catch (error) {
    return next(error);
  }
};

/* ================= GET ALL ================= */
export const getAllSeo = async (req, res, next) => {
  try {
    const seoList = await Seo.find({ deletedAt: null }).sort({ createdAt: -1 });

    res.json({
      success: true,
      count: seoList.length,
      data: seoList,
    });
  } catch (error) {
    return next(error);
  }
};

/* ================= GET BY ID ================= */
export const getSeoById = async (req, res, next) => {
  try {
    validateSeoId(req.params.id);
    const seo = await Seo.findById(req.params.id);

    if (!seo || seo.deletedAt) {
      return res.status(404).json({
        success: false,
        message: "SEO not found",
      });
    }

    res.json({
      success: true,
      data: seo,
    });
  } catch (error) {
    return next(error);
  }
};

/* ================= GET BY PAGE PATH ================= */
export const getSeoByPath = async (req, res, next) => {
  try {
    let rawPath = req.params.path || "/";
    try { rawPath = decodeURIComponent(rawPath); } catch { /* keep raw if undecodable */ }
    if (!rawPath.startsWith("/")) rawPath = "/" + rawPath;
    const candidates = rawPath === "/" ? ["/", "/home", ""] : [rawPath];
    // Pages sharing this address: the SEO and the images are those of the page itself
    const defaultPages = Object.entries(SITE_PAGE_DEFAULTS).filter(([, page]) => candidates.includes(page.path))
      .map(([key, page]) => ({ ...page, key }));
    const defaultEntry = mainPage(defaultPages);
    const sitePages = await SitePage.find({ path: { $in: candidates } }).lean();
    const sitePage = (defaultEntry ? sitePages.find(({ key }) => key === defaultEntry.key) : mainPage(sitePages)) ?? null;
    // A built-in heading was never chosen by staff (the editor used to save it along with other SEO fields). It must not
    // replace the title they edit in the page's Hero section.
    const chosenHeading = value => defaultPages.some(({ seo }) => seo?.h1Tag === value) ? "" : value || "";
    const about = rawPath === "/about" ? await AboutPage.findOne().select("status publish hero.backgroundImage").lean() : null;
    const hidden = page => page?.publish?.status === "Draft" || page?.publish?.visibility === "Private";
    const editor = res.locals.permissions?.includes("seo.read");
    if (!editor && rawPath.startsWith("/locations/") && !await publishedLocationExists(rawPath)) {
      throw new HttpError(404, "SEO not found for this path");
    }
    if (!editor && (hidden(sitePage) || hidden(about) || about?.status === "Inactive")) throw new HttpError(404, "SEO not found for this path");

    const seo = await Seo.findOne({
      page_path: { $in: candidates },
      status: "Active",
      deletedAt: null,
    });
    const searchText = value => currentSearchText(defaultEntry?.path, value);

    // An objective, an initiative or an album has its own content instead of a built-in page
    const [, group, slug] = /^\/(objectives|initiatives|gallery\/photos)\/([^/]+)$/.exec(rawPath) ?? [];
    const detail = slug && !defaultEntry
      ? await getDetailPageBy({ objectives: "objective", initiatives: "initiative", "gallery/photos": "album" }[group], { slug })
      : null;
    const images = about
      ? pageShareImages({
        publish: about.publish, sections: { hero: about.hero },
        definition: { sections: [{ key: "hero", fields: [{ key: "backgroundImage" }] }] },
      })
      : pageShareImages(sitePage, defaultEntry ?? detail ?? undefined);

    // Only publish approved fields on the exact source page. Never expose staff or audit data.
    const [alts, links] = editor ? [[], []] : await Promise.all([
      imageAlts().find({ route: rawPath, alt: { $ne: "" } }, { projection: { alt: 1 } }).limit(250).toArray(),
      internalLinks().find({ fromPath: rawPath, status: "applied" }, {
        projection: { _id: 0, toPath: 1, anchorText: 1 },
      }).sort({ appliedAt: -1 }).limit(50).toArray(),
    ]);
    const approved = links.filter(({ toPath, anchorText }) =>
      typeof toPath === "string" && /^\/(?!\/)[\p{L}\p{N}_/-]*$/u.test(toPath) &&
      toPath !== rawPath && typeof anchorText === "string" && anchorText.trim());
    const overrides = {
      // The website reads this page's FAQ from its content for the FAQ data search engines and AI assistants use
      ...(defaultEntry ? { page_key: defaultEntry.key } : {}),
      ...(alts.length ? { imageAlts: alts.map(({ _id, alt }) => ({ src: _id, alt })) } : {}),
      ...(approved.length ? { internalLinks: approved } : {}),
    };

    if (seo) {
      return res.json({
        success: true,
        data: {
          ...searchText(editor ? seo.toJSON() : Object.fromEntries(Object.entries(seo.toObject()).filter(([key]) => !["created_by", "updated_by", "deletedBy", "deletedAt", "__v"].includes(key)))),
          h1tag: chosenHeading(seo.h1tag),
          open_graph: chosenShareImage(seo.open_graph, defaultPages),
          openGraphTags: chosenShareTags(searchText({ openGraphTags: seo.openGraphTags || "" }).openGraphTags, defaultPages),
          ...images,
          ...overrides,
        },
      });
    }

    // Fallback to SitePage SEO (from DB or SITE_PAGE_DEFAULTS) so known routes don't 404 before manual SEO creation
    // Field by field: a blank stored value falls back to the page's default SEO
    const storedSeo = Object.fromEntries(
      Object.entries(searchText(sitePage?.seo) || {}).filter(([, value]) => value != null && value !== ""),
    );
    const fallbackSeo = sitePage?.seo || defaultEntry?.seo
      ? { ...(defaultEntry?.seo || {}), ...storedSeo }
      : null;

    if (fallbackSeo) {
      return res.json({
        success: true,
        data: {
          ...overrides,
          ...images,
          ...(chosenHeading(storedSeo.h1Tag) ? { headingOverride: storedSeo.h1Tag } : {}),
          page_name: sitePage?.title || defaultEntry?.title || rawPath,
          page_path: rawPath,
          metaTitle: fallbackSeo.metaTitle || "",
          metaDescription: fallbackSeo.metaDescription || "",
          metaKeywords: fallbackSeo.metaKeywords || "",
          canonicalUrl: fallbackSeo.canonicalUrl || "",
          canonicalTag: fallbackSeo.canonicalTag || "",
          openGraphTags: chosenShareTags(fallbackSeo.openGraphTags || "", defaultPages),
          ogTitle: fallbackSeo.ogTitle || fallbackSeo.metaTitle || "",
          ogDescription: fallbackSeo.ogDescription || fallbackSeo.metaDescription || "",
          open_graph: chosenShareImage(storedSeo.ogImage, defaultPages),
          h1tag: chosenHeading(fallbackSeo.h1Tag),
          breadcrumbName: fallbackSeo.breadcrumbName || "",
          schemaMarkup: fallbackSeo.schemaMarkup || "",
          robotsIndex: fallbackSeo.robotsIndex !== false,
          robotsFollow: fallbackSeo.robotsFollow !== false,
        },
      });
    }

    if (alts.length || approved.length || Object.keys(images).length) {
      return res.json({ success: true, data: { page_path: rawPath, ...overrides, ...images } });
    }
    return res.status(404).json({
      success: false,
      message: "SEO not found for this path",
    });
  } catch (error) {
    return next(error);
  }
};

/* ================= UPDATE ================= */
export const updateSeo = async (req, res, next) => {
  try {
    validateSeoId(req.params.id);
    validateMetadata(req.body);
    const seo = await Seo.findById(req.params.id);

    if (!seo) {
      return res.status(404).json({
        success: false,
        message: "SEO not found",
      });
    }

    const { page_path } = req.body;

    // Check if page_path is being changed and if it already exists
    if (page_path && page_path !== seo.page_path) {
      const existing = await Seo.findOne({
        page_path,
        _id: { $ne: req.params.id },
      });

      if (existing) {
        return res.status(400).json({
          success: false,
          message: "Another SEO entry with this page path already exists",
        });
      }
    }

    // Capture before state
    const before = {
      page_name: seo.page_name,
      page_path: seo.page_path,
      h1tag: seo.h1tag,
      page_banner: seo.page_banner,
      metaTitle: seo.metaTitle,
      metaKeywords: seo.metaKeywords,
      metaDescription: seo.metaDescription,
      banner_alt: seo.banner_alt,
      open_graph: seo.open_graph,
      openGraphTags: seo.openGraphTags,
      schemaMarkup: seo.schemaMarkup,
      status: seo.status,
    };

    // ✅ Handle file uploads for update with magic-byte validation
    let pageBannerUrl = seo.page_banner;
    let openGraphImageUrl = req.body.open_graph === "" ? "" : seo.open_graph;

    if (req.files) {
      if (req.files.page_banner) {
        const validated = await validateImageBuffer(req.files.page_banner[0].buffer);
        // Delete old image from Cloudinary if exists
        if (seo.page_banner) {
          const publicId = seo.page_banner
            .split("/")
            .slice(-1)[0]
            .split(".")[0];
          await cloudinary.uploader
            .destroy(`namo_gange/seo/${publicId}`)
            .catch(() => {});
        }
        const uploadResult = await uploadToCloudinary(validated.buffer);
        pageBannerUrl = uploadResult.secure_url;
      } else if (typeof req.body.page_banner === "string" && req.body.page_banner) {
        validateCloudinaryUrl(req.body.page_banner);
        pageBannerUrl = req.body.page_banner;
      }

      if (req.files.open_graph) {
        const validated = await validateImageBuffer(req.files.open_graph[0].buffer);
        // Delete old image from Cloudinary if exists
        if (seo.open_graph?.startsWith("https://res.cloudinary.com/")) {
          const publicId = seo.open_graph.split("/").slice(-1)[0].split(".")[0];
          await cloudinary.uploader
            .destroy(`namo_gange/seo/${publicId}`)
            .catch(() => {});
        }
        const uploadResult = await uploadToCloudinary(validated.buffer);
        openGraphImageUrl = uploadResult.secure_url;
      } else if (typeof req.body.open_graph === "string" && req.body.open_graph) {
        validateOpenGraphImage(req.body.open_graph, req.body.page_path || seo.page_path);
        openGraphImageUrl = req.body.open_graph;
      }
    } else if (!req.file) {
      if (typeof req.body.page_banner === "string" && req.body.page_banner) {
        validateCloudinaryUrl(req.body.page_banner);
        pageBannerUrl = req.body.page_banner;
      }
      if (typeof req.body.open_graph === "string" && req.body.open_graph) {
        validateOpenGraphImage(req.body.open_graph, req.body.page_path || seo.page_path);
        openGraphImageUrl = req.body.open_graph;
      }
    }

    // Prepare update data
    const updateData = {
      page_name: req.body.page_name || seo.page_name,
      page_path: req.body.page_path || seo.page_path,
      h1tag: req.body.h1tag !== undefined ? req.body.h1tag : seo.h1tag,
      page_banner: pageBannerUrl,
      metaTitle: req.body.metaTitle || seo.metaTitle,
      metaKeywords:
        req.body.metaKeywords !== undefined
          ? req.body.metaKeywords
          : seo.metaKeywords,
      metaDescription: req.body.metaDescription || seo.metaDescription,
      banner_alt:
        req.body.banner_alt !== undefined
          ? req.body.banner_alt
          : seo.banner_alt,
      open_graph: openGraphImageUrl,
      openGraphTags:
        req.body.openGraphTags !== undefined
          ? req.body.openGraphTags
          : seo.openGraphTags,
      schemaMarkup:
        req.body.schemaMarkup !== undefined
          ? req.body.schemaMarkup
          : seo.schemaMarkup,
      status: req.body.status || seo.status,
      updated_by:
        res.locals.actor?._id?.toString() ?? seo.updated_by ?? null,
    };

    if (req.body.schemaMarkup !== undefined && typeof req.body.schemaMarkup === "string" && req.body.schemaMarkup.trim()) {
      try {
        JSON.parse(req.body.schemaMarkup.trim());
      } catch {
        throw new HttpError(400, "schemaMarkup must be valid JSON");
      }
    }

    const updated = await Seo.findByIdAndUpdate(req.params.id, updateData, {
      new: true,
      runValidators: true,
    });

    // Capture after state
    const after = {
      page_name: updated.page_name,
      page_path: updated.page_path,
      h1tag: updated.h1tag,
      page_banner: updated.page_banner,
      metaTitle: updated.metaTitle,
      metaKeywords: updated.metaKeywords,
      metaDescription: updated.metaDescription,
      banner_alt: updated.banner_alt,
      open_graph: updated.open_graph,
      openGraphTags: updated.openGraphTags,
      schemaMarkup: updated.schemaMarkup,
      status: updated.status,
    };

    await audit(req, "SEO_UPDATE", "SEO", req.params.id, before, after);

    res.json({
      success: true,
      message: "SEO updated successfully",
      data: updated,
    });
  } catch (error) {
    return next(error);
  }
};

/* ================= DELETE ================= */
export const deleteSeo = async (req, res, next) => {
  try {
    validateSeoId(req.params.id);
    const seo = await Seo.findById(req.params.id);

    if (!seo) {
      return res.status(404).json({
        success: false,
        message: "SEO not found",
      });
    }

    const before = {
      page_name: seo.page_name,
      page_path: seo.page_path,
      h1tag: seo.h1tag,
      page_banner: seo.page_banner,
      metaTitle: seo.metaTitle,
      metaKeywords: seo.metaKeywords,
      metaDescription: seo.metaDescription,
      banner_alt: seo.banner_alt,
      open_graph: seo.open_graph,
      openGraphTags: seo.openGraphTags,
      schemaMarkup: seo.schemaMarkup,
      status: seo.status,
      deletedAt: seo.deletedAt,
      deletedBy: seo.deletedBy,
    };

    // ✅ Soft delete: mark as deleted instead of removing from DB
    seo.deletedAt = new Date();
    seo.deletedBy = res.locals.actor?._id?.toString() ?? null;
    await seo.save();

    await audit(req, "SEO_DELETE", "SEO", req.params.id, before, { deletedAt: seo.deletedAt, deletedBy: seo.deletedBy });

    res.json({
      success: true,
      message: "SEO soft deleted successfully",
    });
  } catch (error) {
    return next(error);
  }
};
