import { z } from "zod";
import SitePage from "../../models/site_pages/sitePageModel.js";
import {
  SITE_PAGE_DEFAULTS,
  SITE_PAGE_KEYS,
} from "../../models/site_pages/sitePageDefaults.js";
import { HttpError, parse } from "../../secure/http.ts";
import { audit } from "../../secure/store.ts";

const sitePageKeyPattern = /^[a-z][a-zA-Z0-9]{0,30}$/;
const sectionKeyPattern = /^[a-zA-Z][a-zA-Z0-9_]{0,40}$/;

const pageKeySchema = z.string().regex(sitePageKeyPattern);
const sectionKeySchema = z.object({
  sectionKey: z.string().regex(sectionKeyPattern),
});

/** SEO field schema — strict keys, max lengths, Cloudinary-only images, safe links. */
const seoSchema = z.object({
  metaTitle: z.string().max(65).optional(),
  metaDescription: z.string().max(155).optional(),
  metaKeywords: z.string().optional(),
  canonicalUrl: z.string().url().optional().or(z.string().regex(/^\/[^ ]*/)),
  canonicalTag: z.string().optional(),
  openGraphTags: z.string().optional(),
  ogTitle: z.string().max(65).optional(),
  ogDescription: z.string().max(155).optional(),
  ogImage: z.string().refine(v => !v || v.startsWith("https://res.cloudinary.com/") || v.startsWith("/"), { message: "ogImage must be Cloudinary URL or relative path" }).optional(),
  h1Tag: z.string().max(120).optional(),
  breadcrumbName: z.string().max(80).optional(),
  schemaMarkup: z.string().optional(),
  robotsIndex: z.boolean().optional(),
  robotsFollow: z.boolean().optional(),
}).strict();

/** Fields that hold links; only these schemes are allowed. */
const LINK_FIELDS = new Set([
  "buttonHref", "ctaHref", "primaryCtaTarget", "secondaryCtaTarget",
  "href", "mapUrl", "url", "link", "ctaTarget",
]);
/** Fields that hold image URLs; only Cloudinary or relative / paths are allowed. */
const IMAGE_FIELDS = new Set([
  "image", "imageAlt", "backgroundImage", "backgroundImageAlt",
  "iconImage", "iconImageAlt", "phoneIcon", "phoneIconAlt",
  "emailIcon", "emailIconAlt", "officeIcon", "officeIconAlt",
  "sendIcon", "sendIconAlt", "mailIcon", "mailIconAlt",
  "mapImage", "mapImageAlt", "rightImage", "rightImageAlt",
  "arrowIcon", "arrowIconAlt", "portraitImage", "portraitImageAlt",
  "ctaIcon", "ctaIconAlt", "bannerImage", "bannerAlt", "photo",
  "cardImage", "photoAlt", "imageAlt", "icon",
]);

const linkSchema = z.string().url().refine((v) => v.startsWith("http")).or(
  z.string().regex(/^\/[^ ]*/),
).refine((v) => {
  if (v.startsWith("http")) return /^https?:\/\//.test(v);
  return /^\/#?[^ ]*/.test(v) || /^(#|tel:|mailto:)/.test(v);
}, { message: "Invalid link" });

const imageSchema = z.string().refine((v) => {
  return v.startsWith("http") && v.startsWith("https://res.cloudinary.com") || v.startsWith("/") || !v;
}, { message: "Image must be a Cloudinary URL or a relative path" });

const textSchema = (max) => z.string().max(max ?? 500);

const fieldValidator = (field) => {
  const key = field.key;
  let base;
  if (field.options) base = z.string().refine((v) => field.options.includes(v));
  else if (IMAGE_FIELDS.has(key)) base = imageSchema;
  else if (LINK_FIELDS.has(key)) base = linkSchema;
  else if (field.max) base = textSchema(field.max);
  else base = z.unknown();

  if (field.required) {
    return z.string().min(1).pipe(base);
  }
  return base.optional();
};

const sectionSchema = (sectionMeta) => {
  const shape = {
    isActive: z.boolean().optional(),
  };
  for (const field of sectionMeta.fields || []) {
    shape[field.key] = fieldValidator(field);
  }
  if (sectionMeta.items) {
    const itemShape = {};
    for (const itemField of sectionMeta.items.fields || []) {
      itemShape[itemField.key] = fieldValidator(itemField);
    }
    shape.items = z.array(z.object(itemShape).passthrough()).optional();
  }
  return z.object(shape).passthrough();
};

const clone = (value) => JSON.parse(JSON.stringify(value ?? {}));

const pageKey = (value) => {
  const result = pageKeySchema.safeParse(value);
  if (!result.success) throw new HttpError(404, "Site page not found");
  return result.data;
};

const actorId = (res) => res.locals.actor?._id?.toString() ?? null;

async function ensureSeeded() {
  for (const key of SITE_PAGE_KEYS) {
    const source = SITE_PAGE_DEFAULTS[key];
    if (!source) continue;
    try {
      await SitePage.updateOne(
        { key },
        {
          $setOnInsert: {
            key,
            title: source.title,
            path: source.path,
            sections: clone(source.sections),
            defaults: clone(source.sections),
            seo: clone(source.seo),
            publish: {},
            definition: clone(source.definition),
            updatedBy: null,
          },
        },
        { upsert: true },
      );
    } catch (error) {
      if (error?.code !== 11000) throw error;
    }
  }
}

async function findPage(key) {
  let doc = await SitePage.findOne({ key });
  if (!doc && SITE_PAGE_KEYS.includes(key)) {
    await ensureSeeded();
    doc = await SitePage.findOne({ key });
  }
  if (!doc) throw new HttpError(404, "Site page not found");
  return doc;
}

function summary(doc) {
  const sections = doc.sections || {};
  const keys = Object.keys(sections);
  return {
    key: doc.key,
    title: doc.title,
    path: doc.path,
    seo: doc.seo,
    publish: doc.publish,
    updatedAt: doc.updatedAt,
    sectionCount: keys.length,
    activeSectionCount: keys.filter((name) => sections[name]?.isActive !== false)
      .length,
  };
}

export const listSitePages = async (req, res, next) => {
  try {
    await ensureSeeded();
    const docs = await SitePage.find({}).sort({ key: 1 });
    res.json({ success: true, count: docs.length, data: docs.map(summary) });
  } catch (error) {
    next(error);
  }
};

export const getSitePage = async (req, res, next) => {
  try {
    const key = pageKey(req.params.key);
    const doc = await findPage(key);
    const data = doc.toObject();
    delete data.defaults;
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
};

export const getSiteDefaults = async (req, res, next) => {
  try {
    const key = pageKey(req.params.key);
    const doc = await findPage(key);
    res.json({
      success: true,
      data: { sections: doc.defaults || {}, seo: doc.seo || {} },
    });
  } catch (error) {
    next(error);
  }
};

const definitionFor = (doc, sectionKey) => {
  const definition = doc.definition || {};
  return (definition.sections || []).find((s) => s.key === sectionKey) || null;
};

const validateSectionInput = (doc, sectionKey, input) => {
  const meta = definitionFor(doc, sectionKey);
  if (!meta) throw new HttpError(400, "Unknown section");
  const schema = sectionSchema(meta);
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new HttpError(400, "Invalid section data: " + result.error.issues.map((i) => i.message).join("; "));
  }
  return result.data;
};

export const updateSection = async (req, res, next) => {
  try {
    const key = pageKey(req.params.key);
    const { sectionKey } = parse(sectionKeySchema, req.params);
    const doc = await findPage(key);
    const existing = (doc.sections || {})[sectionKey];
    const merged = { ...(existing || {}), ...(req.body ?? {}) };
    const validated = validateSectionInput(doc, sectionKey, merged);
    const sections = { ...(doc.sections || {}) };
    sections[sectionKey] = validated;
    const before = JSON.parse(JSON.stringify(existing || {}));
    const after = JSON.parse(JSON.stringify(validated));
    doc.sections = sections;
    doc.markModified("sections");
    doc.updatedBy = actorId(res);
    await doc.save();
    audit(req, "SITE_PAGE_SECTION_UPDATE", "SitePage", key, before, after);
    res.json({ success: true, data: validated });
  } catch (error) {
    if (error instanceof HttpError) return next(error);
    next(error);
  }
};

export const updatePublish = async (req, res, next) => {
  try {
    const key = pageKey(req.params.key);
    const doc = await findPage(key);
    const merged = { ...(doc.publish || {}), ...(req.body ?? {}) };
    const publishSchema = z.object({
      status: z.enum(["Published", "Draft"]).optional(),
      visibility: z.enum(["Public", "Private"]).optional(),
      publishedAt: z.string().optional(),
      author: z.string().optional(),
      showInNavigation: z.boolean().optional(),
      menuOrder: z.number().int().optional(),
    }).strict();
    const result = publishSchema.safeParse(merged);
    if (!result.success) throw new HttpError(400, "Invalid publish data: " + result.error.issues.map((i) => i.message).join("; "));
    const publish = result.data;
    const before = JSON.parse(JSON.stringify(doc.publish || {}));
    doc.publish = publish;
    doc.markModified("publish");
    doc.updatedBy = actorId(res);
    await doc.save();
    audit(req, "SITE_PAGE_PUBLISH_UPDATE", "SitePage", key, before, publish);
    res.json({ success: true, data: publish });
  } catch (error) {
    if (error instanceof HttpError) return next(error);
    next(error);
  }
};

export const resetSitePage = async (req, res, next) => {
  try {
    const key = pageKey(req.params.key);
    const doc = await findPage(key);
    const before = JSON.parse(JSON.stringify(doc.sections || {}));
    const sections = clone(doc.defaults || {});
    const after = JSON.parse(JSON.stringify(sections));
    doc.sections = sections;
    doc.markModified("sections");
    doc.updatedBy = actorId(res);
    await doc.save();
    audit(req, "SITE_PAGE_RESET", "SitePage", key, before, after);
    res.json({ success: true, data: sections });
  } catch (error) {
    if (error instanceof HttpError) return next(error);
    next(error);
  }
};

export const updateSeo = async (req, res, next) => {
  try {
    const key = pageKey(req.params.key);
    const doc = await findPage(key);
    const input = parse(seoSchema, req.body ?? {});
    const before = JSON.parse(JSON.stringify(doc.seo || {}));
    doc.seo = { ...(doc.seo || {}), ...input };
    doc.updatedBy = actorId(res);
    await doc.save();
    const after = JSON.parse(JSON.stringify(doc.seo));
    audit(req, "SITE_PAGE_SEO_UPDATE", "SitePage", key, before, after);
    res.json({ success: true, data: doc.seo });
  } catch (error) {
    if (error instanceof HttpError) return next(error);
    next(error);
  }
};
