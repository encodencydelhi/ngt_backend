import { log } from "../../secure/log.ts";
import { loadConfig, websiteOrigin } from "../../secure/env.ts";
import { mainPage, pageShareImages } from "../../secure/sharedPages.ts";
import SitePage from "../../models/site_pages/sitePageModel.js";
import AboutPage from "../../models/about_us/aboutPageModel.js";
import { SITE_PAGE_DEFAULTS } from "../../models/site_pages/sitePageDefaults.js";

/**
 * POST /api/v1/seo/generate (seo.update)
 *
 * Writes a page's SEO from its own CMS content: meta title, description, keywords, H1, canonical,
 * Open Graph tags and JSON-LD. OpenAI writes the wording when OPENAI_API_KEY is set; without it, or when
 * OpenAI fails, the same fields are built from the page content so the admin always gets a usable result.
 * Nothing is saved here: the admin reviews the result and saves it with the page.
 */

// The SEO record's own limits (src/models/seo/seo.model.js): metaTitle 65, metaDescription 155
const TITLE_MAX = 65;
const DESCRIPTION_MAX = 155;
const ORG_NAME = "Namo Gange Trust";
const ALIASES = { home2: "home", aboutUs: "aboutUs" };

const clip = (text, max) => {
  const value = String(text ?? "").replace(/\s+/g, " ").trim();
  if (value.length <= max) return value;
  const cut = value.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max - 20)).trim()}…`;
};

const escapeAttr = (value) => String(value ?? "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

const SKIP_KEY = /(^_id$|^id$|image|icon|href|url|link|target|video|src$|alt$|color|isActive|order|key$|slug|^type$)/i;

/** Every readable sentence of a page's sections, in order, without URLs, ids or image fields */
function collectText(value, out = [], key = "") {
  if (out.join(" ").length > 7000 || value == null) return out;
  if (typeof value === "string") {
    const text = value.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (text.length > 2 && !SKIP_KEY.test(key) && !/^(https?:|\/|#|mailto:|tel:)/i.test(text)) out.push(text);
    return out;
  }
  if (Array.isArray(value)) {
    value.forEach((item) => collectText(item, out, key));
    return out;
  }
  if (typeof value === "object") {
    for (const [childKey, child] of Object.entries(value)) {
      if (childKey === "isActive" && child === false) return out;
      if (!SKIP_KEY.test(childKey)) collectText(child, out, childKey);
    }
  }
  return out;
}

function firstImage(value) {
  if (!value || typeof value !== "object") return "";
  for (const [key, child] of Object.entries(value)) {
    if (typeof child === "string" && /image/i.test(key) && /^https?:\/\//.test(child)) return child;
    if (child && typeof child === "object") {
      const found = firstImage(child);
      if (found) return found;
    }
  }
  return "";
}

async function loadPage(rawPage) {
  const page = String(rawPage ?? "").trim();
  if (!page) return null;

  if (page === "aboutUs" || page === "/about" || page === "about") {
    const doc = await AboutPage.findOne().lean();
    return { title: "About Us", path: "/about", sections: doc || {}, seo: {}, picture: doc?.hero?.backgroundImage || firstImage(doc) };
  }

  // A page key ("contactUs"), an alias ("home2") or a path with or without its slash ("/contact", "contact")
  const asPath = page.startsWith("/") ? page : `/${page}`;
  const byPath = mainPage(Object.entries(SITE_PAGE_DEFAULTS).filter(([, entry]) => entry.path === asPath).map(([key, entry]) => ({ ...entry, key })))?.key;
  const key = ALIASES[page] ?? (SITE_PAGE_DEFAULTS[page] ? page : byPath);
  const defaults = key ? SITE_PAGE_DEFAULTS[key] : null;
  if (!defaults) return null;
  const doc = await SitePage.findOne({ key }).lean();
  return {
    title: defaults.title || key,
    path: defaults.path === "/#" ? "/" : defaults.path,
    sections: doc?.sections || defaults.sections || {},
    seo: { ...(defaults.seo || {}), ...Object.fromEntries(Object.entries(doc?.seo || {}).filter(([, v]) => v != null && v !== "")) },
    picture: pageShareImages(doc ?? undefined, defaults).page_image,
  };
}

async function writeWithOpenAI(config, { title, path, text, current }) {
  const apiKey = config.OPENAI_API_KEY;
  if (!apiKey) return null;
  const system = [
    `You write search-engine metadata for one page of the ${ORG_NAME} website (a public charitable trust in India, est. 2015, working on wellness, environment and community service).`,
    "Use only facts found in the page content. Plain, specific wording; no hype, no emojis, no ALL CAPS.",
    "metaTitle: 50-60 characters (never more than 65), ends with \" | Namo Gange Trust\". metaDescription: 130-150 characters (never more than 155), one or two full sentences.",
    "metaKeywords: 5-8 comma-separated phrases people would search. h1Tag: the page's main heading. breadcrumbName: 1-3 words.",
    'Return JSON only: {"metaTitle":"","metaDescription":"","metaKeywords":"","h1Tag":"","breadcrumbName":""}',
  ].join("\n");
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: config.OPENAI_MODEL || "gpt-6.2-sol",
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: system },
        { role: "user", content: JSON.stringify({ page: title, path, currentTitle: current.metaTitle || "", currentDescription: current.metaDescription || "", content: clip(text, 6000) }) },
      ],
    }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`OpenAI answered ${res.status}`);
  const body = await res.json();
  const parsed = JSON.parse(body?.choices?.[0]?.message?.content || "{}");
  const pick = (k, max) => (typeof parsed[k] === "string" ? clip(parsed[k], max) : "");
  const result = {
    metaTitle: pick("metaTitle", TITLE_MAX),
    metaDescription: pick("metaDescription", DESCRIPTION_MAX),
    metaKeywords: pick("metaKeywords", 250),
    h1Tag: pick("h1Tag", 120),
    breadcrumbName: pick("breadcrumbName", 40),
  };
  return result.metaTitle && result.metaDescription ? result : null;
}

function writeFromContent({ title, text, seo }) {
  const sentences = text.match(/[^.!?]+[.!?]+/g) || [text];
  const description = clip(sentences.filter((s) => s.trim().length > 30).slice(0, 2).join(" ") || text, DESCRIPTION_MAX);
  const words = (text.toLowerCase().match(/[a-z][a-z-]{3,}/g) || []).filter((w) => !STOP.has(w));
  const counts = words.reduce((map, w) => map.set(w, (map.get(w) || 0) + 1), new Map());
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([w]) => w);
  return {
    metaTitle: clip(seo.metaTitle || `${title} | ${ORG_NAME}`, TITLE_MAX),
    metaDescription: clip(seo.metaDescription || description, DESCRIPTION_MAX),
    metaKeywords: seo.metaKeywords || [ORG_NAME, title, ...top].join(", "),
    h1Tag: seo.h1Tag || title,
    breadcrumbName: seo.breadcrumbName || title,
  };
}

const STOP = new Set("with that this from your have will they their about into more what when where which while there these those been were also each other them then than only over such some very just like make made help helps through across every after before being does done".split(" "));

export const generateSeo = async (req, res, next, config = loadConfig()) => {
  try {
    const envType = req.body?.envType === "local" ? "local" : "live";
    const page = await loadPage(req.body?.page);
    if (!page) return res.status(404).json({ success: false, message: "This page has no CMS content to write SEO from." });

    const text = collectText(page.sections).join(". ").replace(/\.\s*\./g, ".");
    const current = {
      metaTitle: typeof req.body?.metaTitle === "string" ? req.body.metaTitle : "",
      metaDescription: typeof req.body?.metaDescription === "string" ? req.body.metaDescription : "",
    };

    let source = "content";
    let written = null;
    try {
      written = await writeWithOpenAI(config, { title: page.title, path: page.path, text, current });
      if (written) source = "openai";
    } catch (error) {
      log.warn({ event: "seo_generation_fallback", err: error });
    }
    if (!written) written = writeFromContent({ title: page.title, text, seo: page.seo });

    const liveOrigin = websiteOrigin(config);
    const origin = envType === "local" && config.NODE_ENV !== "production" ? config.WEBSITE_URL_LOCAL ?? liveOrigin : liveOrigin;
    const canonicalUrl = `${origin}${page.path === "/" ? "" : page.path}` || origin;
    // No og:image tag: the website shares the hero the page has at that time, or the image the staff choose
    const openGraphTags = [
      ["og:title", written.metaTitle],
      ["og:description", written.metaDescription],
      ["og:type", "website"],
      ["og:url", canonicalUrl],
      ["og:site_name", ORG_NAME],
    ].map(([property, content]) => `<meta property="${property}" content="${escapeAttr(content)}" />`).join("");
    const schemaMarkup = JSON.stringify({
      "@context": "https://schema.org",
      "@type": "WebPage",
      name: written.metaTitle,
      description: written.metaDescription,
      url: canonicalUrl,
      ...(page.picture ? { primaryImageOfPage: page.picture } : {}),
      isPartOf: { "@type": "WebSite", name: ORG_NAME, url: origin },
      publisher: { "@type": "NGO", name: ORG_NAME, url: liveOrigin, foundingDate: "2015" },
      breadcrumb: {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Home", item: origin },
          ...(page.path === "/" ? [] : [{ "@type": "ListItem", position: 2, name: written.breadcrumbName, item: canonicalUrl }]),
        ],
      },
    }, null, 2);

    return res.json({
      success: true,
      data: {
        ...written,
        canonicalUrl,
        canonicalTag: `<link rel="canonical" href="${escapeAttr(canonicalUrl)}" />`,
        openGraphTags,
        ogTitle: written.metaTitle,
        ogDescription: written.metaDescription,
        schemaMarkup,
        source,
      },
    });
  } catch (error) {
    return next(error);
  }
};
