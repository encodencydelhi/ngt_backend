import { z } from "zod";
import SitePage from "../../models/site_pages/sitePageModel.js";
import {
  SITE_PAGE_DEFAULTS,
  SITE_PAGE_KEYS,
} from "../../models/site_pages/sitePageDefaults.js";
import { HttpError, parse } from "../../secure/http.ts";

const sitePageKeyPattern = /^[a-z][a-zA-Z0-9]{0,30}$/;
const sectionKeyPattern = /^[a-zA-Z][a-zA-Z0-9_]{0,40}$/;

const pageKeySchema = z.string().regex(sitePageKeyPattern);
const sectionKeySchema = z.object({
  sectionKey: z.string().regex(sectionKeyPattern),
});
const recordSchema = z.record(z.string().max(60), z.unknown());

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

export const updateSection = async (req, res, next) => {
  try {
    const key = pageKey(req.params.key);
    const { sectionKey } = parse(sectionKeySchema, req.params);
    const input = parse(recordSchema, req.body ?? {});
    const doc = await SitePage.findOne({ key });
    if (!doc) throw new HttpError(404, "Site page not found");
    const sections = { ...(doc.sections || {}) };
    sections[sectionKey] = { ...(sections[sectionKey] || {}), ...input };
    doc.sections = sections;
    doc.markModified("sections");
    doc.updatedBy = actorId(res);
    await doc.save();
    res.json({ success: true, data: sections[sectionKey] });
  } catch (error) {
    next(error);
  }
};

export const updatePublish = async (req, res, next) => {
  try {
    const key = pageKey(req.params.key);
    const input = parse(recordSchema, req.body ?? {});
    const doc = await SitePage.findOne({ key });
    if (!doc) throw new HttpError(404, "Site page not found");
    const publish = { ...(doc.publish || {}), ...input };
    doc.publish = publish;
    doc.markModified("publish");
    doc.updatedBy = actorId(res);
    await doc.save();
    res.json({ success: true, data: publish });
  } catch (error) {
    next(error);
  }
};

export const resetSitePage = async (req, res, next) => {
  try {
    const key = pageKey(req.params.key);
    const doc = await SitePage.findOne({ key });
    if (!doc) throw new HttpError(404, "Site page not found");
    const sections = clone(doc.defaults || {});
    doc.sections = sections;
    doc.markModified("sections");
    doc.updatedBy = actorId(res);
    await doc.save();
    res.json({ success: true, data: sections });
  } catch (error) {
    next(error);
  }
};
