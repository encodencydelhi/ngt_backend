import { Router } from "express";
import { z } from "zod";
import { HttpError, parse } from "../http.ts";
import { limit } from "../rate.ts";
import { audit, live } from "../store.ts";
import type { CmsSource } from "./generate.ts";
import { triggerLocationTexts } from "./jobs.ts";
import { OWN_TEXT_MIN, places, savePlace } from "./places.ts";
import { matching, PAGE_KINDS, type PageMatch } from "./removal.ts";
import { locationSlug, locationSlugs, pageMatch } from "./removalRoutes.ts";
import { actorOf, type Auth } from "./routes.ts";
import { seoConfig } from "./runtime.ts";
import { draftText, TextProblem } from "./textWriter.ts";
import { isTopicPage, saveTopicPage, topicPages } from "./topicPages.ts";
import type { ReadTopics, Topics } from "./topics.ts";

/** One run writes at most this many texts */
const RUN_MAX = 1000;
const empty = z.strictObject({});
/** "empty": pages that have neither a text of their own nor a draft. "all": also pages that have one; it stays until the draft is approved. */
const choice = { match: pageMatch, only: z.enum(["empty", "all"]) };
type Choice = { match: PageMatch; only: "empty" | "all" };

async function wanted({ match, only }: Choice) {
  const kinds = (match.kinds ?? [...PAGE_KINDS]).filter((kind) => kind !== "service");
  if (!kinds.length) throw new HttpError(400, "Older service pages are written by hand.");
  return { $and: [await matching({ ...match, kinds }),
    only === "empty" ? { draft: { $exists: false }, $expr: { $lt: [{ $strLenCP: { $ifNull: ["$content", ""] } }, OWN_TEXT_MIN] } } : {}] };
}

const needsKey = () => {
  if (!seoConfig().OPENAI_API_KEY) throw new HttpError(503, "No OpenAI key is saved. Add it in Settings → Keys & integrations first.");
};

/** Makes the draft of a page its own text, with the same checks as the editor */
async function approve(slug: string, topics: Topics) {
  const topic = await topicPages().findOne({ ...isTopicPage, ...live, _id: slug });
  if (topic) {
    // What staff wrote themselves stays
    if (topic.draft) await saveTopicPage(slug, topic.revision, { title: topic.title || topic.draftSeo?.title || "", description: topic.description || topic.draftSeo?.description || "", content: topic.draft, published: topic.published }, topics);
    return Boolean(topic.draft);
  }
  const place = await places().findOne({ ...live, _id: slug });
  if (!place?.draft) return false;
  const { name, draft, draftSeo, links, published } = place;
  const title = place.title || draftSeo?.title || "", description = place.description || draftSeo?.description || "";
  await savePlace(slug, place.revision, { name, title, description, content: draft, links, published });
  return true;
}

/** AI writes the own text of location pages. Staff read each text before visitors see it. */
export function createSeoLocationTexts(auth: Auth, readTopics: ReadTopics, source: CmsSource) {
  const router = Router();

  router.post("/seo-audit/location-texts/count", ...auth.requirePermission("seo.read"), async (req, res) => {
    parse(empty, req.query);
    const count = await places().countDocuments(await wanted(parse(z.strictObject(choice), req.body)));
    res.json({ success: true, data: { count, ready: Boolean(seoConfig().OPENAI_API_KEY) } });
  });

  router.post("/seo-audit/location-texts/draft", ...auth.requirePermission("seo.manage"), async (req, res) => {
    parse(empty, req.query);
    const { slug, notes } = parse(z.strictObject({ slug: locationSlug, notes: z.string().trim().max(3000).default("") }), req.body);
    needsKey();
    await limit(req, "location-text", res.locals.actor._id.toHexString(), 60, 60 * 60_000);
    try {
      res.json({ success: true, data: await draftText(slug, notes, await readTopics(), source) });
    } catch (error) {
      if (error instanceof TextProblem) throw new HttpError(422, error.message);
      throw error;
    }
  });

  router.post("/seo-audit/location-texts/run", ...auth.requirePermission("seo.manage"), async (req, res) => {
    parse(empty, req.query);
    const { expected, ...input } = parse(z.strictObject({ ...choice, expected: z.number().int().min(1).max(RUN_MAX, `Choose up to ${RUN_MAX} pages for one run.`) }), req.body);
    needsKey();
    // One place after the other: pages about one topic are far apart, so each sees the texts of the others
    const found = await places().find(await wanted(input), { projection: { place: 1 } }).limit(RUN_MAX + 1).toArray() as { _id: string; place?: string }[];
    if (found.length !== expected) throw new HttpError(409, `This choice has ${found.length} ${found.length === 1 ? "page" : "pages"} now, not ${expected}. Check it again.`);
    const slugs = found.sort((a, b) => (a.place ?? "").localeCompare(b.place ?? "") || a._id.localeCompare(b._id)).map(({ _id }) => _id);
    const result = await triggerLocationTexts(actorOf(res), slugs, await readTopics(), source);
    if (!result.started) throw new HttpError(409, "Another audit or SEO job is already running.");
    await audit(req, "SEO_LOCATION_TEXTS_STARTED", "seo_job", result.jobId, undefined, { pages: slugs.length, only: input.only });
    res.status(202).json({ success: true, data: { jobId: result.jobId } });
  });

  router.post("/seo-audit/location-texts/approve", ...auth.requirePermission("seo.manage"), async (req, res) => {
    parse(empty, req.query);
    const { slugs } = parse(z.strictObject({ slugs: locationSlugs }), req.body);
    if (slugs.length > 100) throw new HttpError(400, "Approve up to 100 texts at a time.");
    const topics = await readTopics();
    const approved: string[] = [], failed: { slug: string; note: string }[] = [];
    // In turn: each text is compared with the ones approved before it
    for (const slug of slugs) {
      try {
        if (await approve(slug, topics)) approved.push(slug);
      } catch (error) {
        if (!(error instanceof HttpError)) throw error;
        failed.push({ slug, note: error.message });
      }
    }
    if (approved.length) await audit(req, "SEO_LOCATION_TEXTS_APPROVED", "seo_place", approved.length === 1 ? approved[0] : `${approved.length} pages`, undefined, { slugs: approved });
    res.json({ success: true, data: { approved: approved.length, failed } });
  });

  router.post("/seo-audit/location-texts/discard", ...auth.requirePermission("seo.manage"), async (req, res) => {
    parse(empty, req.query);
    const { slugs } = parse(z.strictObject({ slugs: locationSlugs }), req.body);
    const { modifiedCount } = await places().updateMany({ _id: { $in: slugs }, ...live, draft: { $exists: true } }, { $unset: { draft: "", draftSeo: "" } });
    if (modifiedCount) await audit(req, "SEO_LOCATION_TEXTS_DISCARDED", "seo_place", slugs.length === 1 ? slugs[0] : `${slugs.length} pages`, undefined, { slugs });
    res.json({ success: true, data: { discarded: modifiedCount } });
  });
  return router;
}
