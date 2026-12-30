import { Router } from "express";
import { z } from "zod";
import type { Config } from "../env.ts";
import { HttpError, parse } from "../http.ts";
import { ip, isWebsiteRead, limit } from "../rate.ts";
import { audit, live } from "../store.ts";
import { pagination, text } from "../validation.ts";
import { pageLook } from "./pageLook.ts";
import { isPlace, LONG_FIELDS, OWN_TEXT_MIN, places, slugOf } from "./places.ts";
import type { Auth } from "./routes.ts";
import { createTopicPages, isTopicPage, ownSubject, publicTopicPage, saveTopicPage, showTopicPages, type Subject, subjectOf, topicCounts, topicPages, topicRows } from "./topicPages.ts";
import { type ReadTopics, TOPIC_GROUPS } from "./topics.ts";

/** One request makes at most this many pages: places times topics */
const PAGES_MAX = 1000;
const empty = z.strictObject({});
const slug = z.string().max(120).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const unique = (values: string[]) => [...new Set(values)];
const ownName = text(2, 60).refine((name) => slugOf(name).length >= 2, "Use English letters or numbers in the name: the page address is made from it.");
/** What pages can be about: addresses of the website, and names of the staff's own */
export const topicChoice = { topics: z.array(z.string().max(200)).max(300).transform(unique), own: z.array(ownName).max(20).transform(unique) };
const createBody = z.strictObject({ places: z.array(slug).min(1).max(500).transform(unique), ...topicChoice });

/** Reads the website's own list first, so a page that is gone is refused */
export async function subjectsOf({ topics, own }: { topics: string[]; own: string[] }, readTopics: ReadTopics): Promise<Subject[]> {
  if (!topics.length && !own.length) return [];
  const known = await readTopics("fresh");
  const chosen = topics.flatMap((path) => known.get(path) ?? []);
  if (chosen.length !== topics.length) throw new HttpError(400, "One of these pages is no longer on the website. Reload the list.");
  return [...chosen.map(subjectOf), ...new Map(own.map((name) => [slugOf(name), ownSubject(name)])).values()];
}
const editBody = z.strictObject({
  title: z.union([z.literal(""), text(2, 65)]), description: z.union([z.literal(""), text(10, 155)]), content: z.string().trim().max(8000), look: pageLook.optional(),
  published: z.boolean(), revision: z.number().int().min(1).max(1_000_000),
});
const showBody = z.strictObject({ slugs: z.array(slug).min(1).max(100).transform(unique), published: z.boolean() });
const STATUS = { listed: { published: true, listed: true }, text: { published: true, listed: false }, hidden: { ...live, published: false }, draft: { ...live, draft: { $exists: true } }, removed: { deletedAt: { $ne: null } } } as const;
const listQuery = z.strictObject({ ...pagination, place: slug.optional(), group: z.enum([...TOPIC_GROUPS, "own"]).optional(), search: text(2, 60).optional(), status: z.enum(["listed", "text", "hidden", "draft", "removed"]).optional() });
const PLACES_FOUND_MAX = 500;

export function createSeoTopicPages(config: Config, auth: Auth, readTopics: ReadTopics) {
  const router = Router();

  router.get("/public/locations/:slug", async (req, res, next) => {
    const params = parse(z.strictObject({ slug }), req.params);
    const found = await topicPages().findOne({ ...isTopicPage, _id: params.slug });
    if (!found) return next();
    if (!isWebsiteRead(req, config.NGT_SSR_READ_KEY)) await limit(req, "place-page", ip(req), 120, 15 * 60_000);
    parse(empty, req.query);
    const page = await publicTopicPage(found, await readTopics());
    if (!page) throw new HttpError(404, "Location page not found");
    res.set("Cache-Control", "no-store").json({ success: true, data: page });
  });

  router.get("/seo-audit/topic-pages", ...auth.requirePermission("seo.read"), async (req, res) => {
    const { page, limit: size, place, group, search, status } = parse(listQuery, req.query);
    const words = search && new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    const named = words ? (await places().find({ ...isPlace, name: words }, { projection: { _id: 1 } }).limit(PLACES_FOUND_MAX).toArray()).map(({ _id }) => _id) : [];
    const filter = {
      ...isTopicPage, ...(status ? STATUS[status] : live), ...(group && { group }), ...(place && { place }),
      ...(words && { $or: [{ topicName: words }, { place: { $in: named } }] }),
    };
    const [found, total, counts, topics] = await Promise.all([
      topicPages().find(filter, { projection: LONG_FIELDS }).sort({ topicName: 1, group: 1, place: 1 }).skip((page - 1) * size).limit(size).toArray(),
      topicPages().countDocuments(filter), topicCounts(), readTopics("known"),
    ]);
    // The texts come with one page, when staff open it
    const rows = (await topicRows(found, topics)).map(({ content: _content, draft: _draft, look: _look, ...row }) => row);
    res.json({ success: true, data: { rows, total, counts } });
  });

  router.get("/seo-audit/topic-pages/:slug", ...auth.requirePermission("seo.read"), async (req, res) => {
    parse(empty, req.query);
    const page = await topicPages().findOne({ ...isTopicPage, _id: parse(z.strictObject({ slug }), req.params).slug });
    const [row] = page ? await topicRows([page], await readTopics()) : [];
    if (!row) throw new HttpError(404, "Page not found");
    res.json({ success: true, data: { ...row, ownTextMin: OWN_TEXT_MIN } });
  });

  router.post("/seo-audit/topic-pages", ...auth.requirePermission("seo.manage"), async (req, res) => {
    parse(empty, req.query);
    const input = parse(createBody, req.body);
    const pages = input.places.length * (input.topics.length + input.own.length);
    if (!pages) throw new HttpError(400, "Choose at least one mission, event, donation page or post.");
    if (pages > PAGES_MAX) throw new HttpError(400, `This would make ${pages} pages. Choose fewer places or topics: up to ${PAGES_MAX} pages at a time.`);
    await limit(req, "topic-pages", res.locals.actor._id.toHexString(), 60, 15 * 60_000);
    const [subjects, at] = await Promise.all([subjectsOf(input, readTopics), places().find({ ...isPlace, _id: { $in: input.places } }, { projection: { _id: 1 } }).toArray()]);
    if (at.length !== input.places.length) throw new HttpError(400, "One of these places does not exist. Reload the list of places.");
    const result = await createTopicPages(at, subjects);
    await audit(req, "SEO_TOPIC_PAGES_CREATED", "seo_place", at.length === 1 ? at[0]._id : `${at.length} places`, undefined,
      { created: result.created, existing: result.existing, topics: subjects.map(({ topic }) => topic).slice(0, 50) });
    res.status(result.created ? 201 : 200).json({ success: true, data: result });
  });

  router.put("/seo-audit/topic-pages/:slug", ...auth.requirePermission("seo.manage"), async (req, res) => {
    parse(empty, req.query);
    const params = parse(z.strictObject({ slug }), req.params);
    const { revision, ...edit } = parse(editBody, req.body);
    const topics = await readTopics();
    const { before, after } = await saveTopicPage(params.slug, revision, edit, topics);
    await audit(req, "SEO_TOPIC_PAGE_SAVED", "seo_place", params.slug,
      { revision, published: before.published, listed: before.listed }, { revision: after.revision, published: after.published, listed: after.listed });
    res.json({ success: true, data: { ...(await topicRows([after], topics))[0], ownTextMin: OWN_TEXT_MIN } });
  });

  router.post("/seo-audit/topic-pages/visibility", ...auth.requirePermission("seo.manage"), async (req, res) => {
    parse(empty, req.query);
    const { slugs, published } = parse(showBody, req.body);
    const changed = await showTopicPages(slugs, published);
    if (changed) await audit(req, published ? "SEO_TOPIC_PAGES_SHOWN" : "SEO_TOPIC_PAGES_HIDDEN", "seo_place", slugs.length === 1 ? slugs[0] : `${slugs.length} pages`, undefined, { slugs });
    res.json({ success: true, data: { changed } });
  });
  return router;
}
