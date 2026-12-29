import { loadConfig, websiteOrigin } from "../../secure/env.ts";
import { SITE_PAGE_DEFAULTS } from "../../models/site_pages/sitePageDefaults.js";
import { listDetailPageDefaults } from "../../models/site_pages/detailPageDefaults.js";
import { findSeoPage, seoFieldsFor, seoTextFromContent, writeSeoText } from "../../secure/seo/generate.ts";

/** The CMS pages the SEO writer reads (src/secure/seo/generate.ts) */
export const seoSource = { defaults: SITE_PAGE_DEFAULTS, detailPages: listDetailPageDefaults };

/**
 * POST /api/v1/seo/generate (seo.update)
 *
 * Writes one page's SEO from its own CMS content. OpenAI writes the wording when OPENAI_API_KEY is set; without it, or
 * when OpenAI fails, the same fields are built from the page content so the admin always gets a usable result.
 * Nothing is saved here: the admin reviews the result and saves it with the page.
 */
export const generateSeo = async (req, res, next, config = loadConfig()) => {
  try {
    const page = await findSeoPage(seoSource, req.body?.page);
    if (!page) return res.status(404).json({ success: false, message: "This page has no CMS content to write SEO from." });
    const written = await writeSeoText(page);
    const text = written ?? seoTextFromContent(page);
    const liveOrigin = websiteOrigin(config);
    const local = req.body?.envType === "local" && config.NODE_ENV !== "production";
    const origin = (local && config.WEBSITE_URL_LOCAL) || liveOrigin;
    return res.json({ success: true, data: { ...text, ...seoFieldsFor(page, text, origin, liveOrigin), source: written ? "openai" : "content" } });
  } catch (error) {
    return next(error);
  }
};
