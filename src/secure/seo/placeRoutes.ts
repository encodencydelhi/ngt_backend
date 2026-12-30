import { Router } from "express";
import { z } from "zod";
import type { Config } from "../env.ts";
import { HttpError, parse } from "../http.ts";
import type { PostOffice } from "../pincode.ts";
import { ip, isWebsiteRead, limit } from "../rate.ts";
import { audit, database, live } from "../store.ts";
import { pagination, text } from "../validation.ts";
import { lookOf, pageLook, publicLook } from "./pageLook.ts";
import { isPlaceName, LEVELS, pinArea } from "./pinArea.ts";
import { officesOf } from "./pinDirectory.ts";
import { createArea, createNamed, isMade, isPlace, LINKS_MAX, LONG_FIELDS, type MadePlaces, OWN_TEXT_MIN, openPlaces, parentNames, type Place, placeSeo, places, previewArea, STATE_FLAGS, savePlace, slugOf } from "./places.ts";
import { placesUnused } from "./removal.ts";
import type { Auth } from "./routes.ts";
import { pagesInPlace, topicPlaces } from "./topicPages.ts";
import type { ReadTopics } from "./topics.ts";

const empty = z.strictObject({});
const slug = z.string().max(120).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const pin = z.string().regex(/^[1-9]\d{5}$/);
const placeName = z.string().trim().min(1).max(60);
const createBody = z.strictObject({
  pincode: pin, city: placeName, localities: z.array(placeName).max(100),
  // Without them every level gets a page, and so does every place
  levels: z.array(z.enum(LEVELS)).max(LEVELS.length).default([...LEVELS]), home: z.boolean().default(true), open: z.array(slug).max(105).default([]),
});
/** Places of a country without Indian PIN codes, or places the PIN code directory does not have */
const namedBody = z.strictObject({
  parent: slug.nullable(), level: z.enum(LEVELS), label: z.union([z.literal(""), text(2, 30)]).default(""), home: z.boolean().default(true),
  names: z.array(text(2, 60).refine((name) => isPlaceName(name) && /[a-z].*[a-z]/.test(slugOf(name)), "Use English letters in the name: the page address is made from it.")).min(1).max(100)
    .transform((names) => names.filter((name, index) => names.findIndex((other) => slugOf(other) === slugOf(name)) === index)),
});
const editBody = z.strictObject({
  name: text(2, 60).refine(isPlaceName, "Use letters and numbers in the name."), title: z.union([z.literal(""), text(2, 65)]), description: z.union([z.literal(""), text(10, 155)]), content: z.string().trim().max(8000),
  // Left out: the look stays as it is
  look: pageLook.optional(),
  links: z.array(z.string().max(200)).max(LINKS_MAX).transform((paths) => [...new Set(paths)]),
  published: z.boolean(), revision: z.number().int().min(1).max(1_000_000),
});
/** Open to search engines, open to visitors only until it has its own text, not on the website, with a text of AI to read, or removed */
const STATUS = {
  listed: { published: true, listed: true },
  text: { published: true, listed: false },
  hidden: { ...live, published: false, revision: { $gt: 1 } },
  draft: { ...live, draft: { $exists: true } },
  removed: { deletedAt: { $ne: null } },
} as const;
const listQuery = z.strictObject({ ...pagination, parent: slug.optional(), search: text(2, 60).optional(), level: z.enum(LEVELS).optional(), status: z.enum(["listed", "text", "hidden", "draft", "removed"]).optional() });
/** Places and older service pages one page of the website names. The answer also says how many there are. */
const INSIDE_MAX = 500;
const SERVICES_MAX = 500;
/** Links in the strip at the end of a page of the website */
const STRIP_MAX = 12;
const MISSIONS_MAX = 15;
/** The group of words in websiteText.json */
const STRIP_WORDS = "Stripattheendofotherpages";
const pagePath = z.string().max(200).regex(/^\/[A-Za-z0-9/_-]*$/);
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

async function adminRows(found: Place[], unused: string[]) {
  const [names, counts] = await Promise.all([
    parentNames(found),
    places().aggregate<{ _id: string; count: number }>([
      { $match: { parent: { $in: found.map(({ _id }) => _id) }, _id: { $nin: unused } } }, { $group: { _id: "$parent", count: { $sum: 1 } } },
    ]).toArray(),
  ]);
  const children = new Map(counts.map(({ _id, count }) => [_id, count]));
  return found.map((place) => {
    const { slug, level, label = "", name, parent, pincodes, title, description, content, draft = "", links, published, listed, revision, deletedAt } = place;
    return { slug, level, label, name, parent, parentName: names.get(parent ?? "") ?? null, pincodes: [...pincodes].sort(), title, description, content, draft, look: lookOf(place), links, published, listed, revision,
      made: isMade(place), removed: Boolean(deletedAt),
      automatic: placeSeo(place, names.get(parent ?? "")).automatic, children: children.get(slug) ?? 0 };
  });
}

async function placeCounts() {
  type Group = Pick<Place, "level" | "published" | "listed"> & { removed: boolean; draft: boolean; edited: boolean };
  const groups = await places().aggregate<{ _id: Group; count: number }>([
    { $match: isPlace }, { $group: { _id: { level: "$level", published: "$published", listed: "$listed", edited: { $gt: ["$revision", 1] }, ...STATE_FLAGS }, count: { $sum: 1 } } },
  ]).toArray();
  const all = (test: (group: Group) => boolean) => groups.reduce((total, { _id, count }) => total + (test(_id) ? count : 0), 0);
  // A place without a page is only the way to the pages inside it
  const sum = (test: (group: Group) => boolean) => all((group) => !group.removed && (group.published || group.edited) && test(group));
  return {
    drafts: all(({ removed, draft }) => !removed && draft), removed: all(({ removed }) => removed), total: sum(() => true), cities: sum(({ level }) => level === "district" || level === "city"), localities: sum(({ level }) => level === "locality"),
    listed: sum(({ published, listed }) => published && listed), text: sum(({ published, listed }) => published && !listed), hidden: sum(({ published }) => !published),
  };
}

/** The words around the strip, as staff wrote them under Pages & CMS. The website has the first ones itself. */
async function stripWords() {
  const page = await database().collection<{ key: string; sections?: Record<string, Record<string, unknown>> }>("ngt_site_pages").findOne({ key: "uilocations" }, { projection: { [`sections.${STRIP_WORDS}`]: 1 } });
  const { isActive, ...words } = page?.sections?.[STRIP_WORDS] ?? {};
  return isActive === false ? {} : Object.fromEntries(Object.entries(words).filter(([, value]) => typeof value === "string" && value.trim()));
}

/** The pages of places themselves, larger places first: the strip of the home page */
async function placeStrip() {
  const filter = { ...isPlace, published: true };
  const [pages, total] = await Promise.all([
    places().aggregate<{ slug: string; name: string }>([
      { $match: filter }, { $set: { depth: { $size: "$ancestors" } } }, { $sort: { depth: 1, name: 1, _id: 1 } }, { $limit: STRIP_MAX }, { $project: { _id: 0, slug: 1, name: 1 } },
    ]).toArray(),
    places().countDocuments(filter),
  ]);
  return { pages, total };
}

/** The places above, from the country down */
async function above(place: Place) {
  if (!place.ancestors.length) return [];
  const found = new Map((await places().find({ ...isPlace, _id: { $in: place.ancestors } }).toArray()).map((item) => [item._id, item]));
  return place.ancestors.flatMap((id) => found.get(id) ?? []);
}

async function areaOf(pincode: string, city?: string) {
  let offices: PostOffice[];
  try {
    offices = await officesOf(pincode);
  } catch {
    throw new HttpError(503, "The PIN code directory is not answering. Try again in a minute.");
  }
  const area = pinArea(pincode, offices, city);
  if (!area) throw new HttpError(404, city ? "This PIN code has no such city. Search the PIN code again." : `India Post has no place for PIN code ${pincode}.`);
  return area;
}

/** Making places takes several writes. When it stops halfway, staff learn what is there already; the same request again makes only the rest. */
async function madeOrSaid(req: Parameters<typeof audit>[0], subject: string, work: (made: MadePlaces) => Promise<void>): Promise<MadePlaces> {
  const made: MadePlaces = { created: [], existing: [], picked: [] };
  const record = (stopped: boolean) => audit(req, "SEO_PLACES_CREATED", "seo_place", subject, undefined, { created: made.created.map(({ slug, name }) => slug ?? name), existing: made.existing.length, ...(stopped && { stopped }) });
  try {
    await work(made);
  } catch (error) {
    if (!made.created.length) throw error;
    await record(true);
    const reason = error instanceof HttpError ? " " + error.message : "";
    throw new HttpError(error instanceof HttpError ? error.status : 503, `${made.created.length} ${made.created.length === 1 ? "place was" : "places were"} made, then the work stopped.${reason} Try again: nothing is made twice.`);
  }
  await record(false);
  return made;
}

export function createSeoPlaces(config: Config, auth: Auth, readTopics: ReadTopics) {
  const router = Router();

  // The website's own server asks for every visitor, so it has its own limit (server.js)
  const publicRead = async (req: Parameters<typeof ip>[0]) => {
    if (!isWebsiteRead(req, config.NGT_SSR_READ_KEY)) await limit(req, "place-page", ip(req), 120, 15 * 60_000);
  };

  router.get("/public/locations", async (req, res) => {
    await publicRead(req);
    const { page } = parse(z.strictObject({ page: pagePath.optional() }), req.query);
    if (page) {
      const topic = page === "/" ? undefined : (await readTopics()).get(page);
      const [{ pages, total }, words] = page === "/" || topic
        ? await Promise.all([topic ? topicPlaces(topic.path, STRIP_MAX) : placeStrip(), stripWords()]) : [{ pages: [], total: 0 }, {}];
      res.set("Cache-Control", "no-store").json({ success: true, data: { name: topic?.title.replace(/^Donate:\s*/i, "") ?? "", pages, total, words } });
      return;
    }
    const [{ places: top, total }, services, topics, ready] = await Promise.all([
      // Only the topmost places: each page leads to the places inside it, and to the missions, events and so on there
      openPlaces(null, INSIDE_MAX),
      database().collection<{ service: string }>("ngt_seo_locations").find({ published: true, service: { $exists: true } }, { projection: { _id: 0, slug: 1, service: 1, city: 1 } })
        .sort({ service: 1, city: 1 }).limit(SERVICES_MAX).toArray(),
      readTopics(),
      places().findOne({ listed: true }, { projection: { _id: 1 } }),
    ]);
    const missions = [...topics.values()].filter(({ group }) => group === "mission").slice(0, MISSIONS_MAX);
    res.set("Cache-Control", "no-store").json({ success: true, data: {
      places: top, total, services,
      missions: missions.map(({ path, title, picture, about }) => ({ path, title, ...(picture && { picture }), ...(about && { about }) })), listed: services.length > 0 || Boolean(ready),
    } });
  });

  router.get("/public/locations/:slug", async (req, res, next) => {
    const params = parse(z.strictObject({ slug }), req.params);
    const place = await places().findOne({ ...isPlace, _id: params.slug, published: true });
    if (!place) return next(); // a page about a topic (topicRoutes.ts), a service in a city (locations.ts) or no page at all
    await publicRead(req);
    parse(empty, req.query);
    const options = await readTopics();
    const [parents, inside, services, about] = await Promise.all([
      above(place),
      openPlaces(place._id, INSIDE_MAX),
      place.level === "district" || place.level === "city"
        ? database().collection("ngt_seo_locations").find({ published: true, city: place.name, service: { $exists: true } }, { projection: { _id: 0, slug: 1, service: 1 } }).sort({ service: 1 }).limit(24).toArray()
        : [],
      pagesInPlace(place._id, options),
    ]);
    const paths = new Set([place, ...parents.toReversed()].flatMap(({ links }) => links));
    const { level, label, name, content, pincodes, listed } = place;
    const { title, description } = placeSeo(place, parents.find(({ _id }) => _id === place.parent)?.name);
    res.set("Cache-Control", "no-store").json({ success: true, data: {
      kind: "place", level, ...(label && { label }), name, title, description, content, ...publicLook(place), pincodes: [...pincodes].sort().slice(0, 60), listed,
      // An unpublished parent is named without a link
      crumbs: parents.map((parent) => ({ name: parent.name, level: parent.level, ...(parent.label && { label: parent.label }), slug: parent.published ? parent.slug : null })),
      children: inside.places, childrenTotal: inside.total, services: [...services, ...about], links: [...paths].flatMap((path) => options.get(path) ?? []).slice(0, LINKS_MAX),
    } });
  });

  router.get("/seo-audit/place-links", ...auth.requirePermission("seo.read"), async (req, res) => {
    const { fresh } = parse(z.strictObject({ fresh: z.literal("true").optional() }), req.query);
    res.json({ success: true, data: [...(await readTopics(fresh ? "fresh" : "known")).values()].map(({ path, title, group }) => ({ path, title, group })) });
  });

  router.get("/seo-audit/pincodes/:pin", ...auth.requirePermission("seo.read"), async (req, res) => {
    const params = parse(z.strictObject({ pin }), req.params);
    const { city } = parse(z.strictObject({ city: placeName.optional() }), req.query);
    await limit(req, "place-pincode", res.locals.actor._id.toHexString(), 300, 15 * 60_000);
    res.json({ success: true, data: await previewArea(await areaOf(params.pin, city)) });
  });

  router.get("/seo-audit/places", ...auth.requirePermission("seo.read"), async (req, res) => {
    const { page, limit: size, parent, search, status, level } = parse(listQuery, req.query);
    // A search, a type or a status looks through every place; without them the list goes from a place to the places in it
    const everywhere = Boolean(search || status || level);
    const words = search && { $or: [{ name: new RegExp(escapeRegex(search), "i") }, { pincodes: search }] };
    // A place without a page is in the list only as the way to the pages inside it
    const inList = async () => {
      const unused = await placesUnused();
      const filter = { $and: [{ ...isPlace, ...(level && { level }), ...(!everywhere && { parent: parent ?? null }) }, status ? STATUS[status] : { _id: { $nin: unused } }, words || {}] };
      const [found, total] = await Promise.all([
        places().find(filter, { projection: LONG_FIELDS }).sort({ name: 1, _id: 1 }).skip((page - 1) * size).limit(size).toArray(), places().countDocuments(filter),
      ]);
      // The texts come with one page, when staff open it
      return { rows: (await adminRows(found as Place[], unused)).map(({ content: _content, draft: _draft, look: _look, ...row }) => row), total };
    };
    const wayTo = async (slug: string) => {
      const current = await places().findOne({ ...isPlace, _id: slug }, { projection: LONG_FIELDS }) as Place | null;
      if (!current) throw new HttpError(404, "Place page not found");
      return [...await above(current), current].map(({ slug, name }) => ({ slug, name }));
    };
    const [list, crumbs, counts] = await Promise.all([inList(), parent && !everywhere ? wayTo(parent) : [], placeCounts()]);
    res.json({ success: true, data: { ...list, crumbs, counts } });
  });

  router.get("/seo-audit/places/:slug", ...auth.requirePermission("seo.read"), async (req, res) => {
    parse(empty, req.query);
    const place = await places().findOne({ ...isPlace, _id: parse(z.strictObject({ slug }), req.params).slug });
    if (!place) throw new HttpError(404, "Place page not found");
    res.json({ success: true, data: { ...(await adminRows([place], await placesUnused()))[0], ownTextMin: OWN_TEXT_MIN } });
  });

  router.post("/seo-audit/places", ...auth.requirePermission("seo.manage"), async (req, res) => {
    parse(empty, req.query);
    const { pincode, city, ...choice } = parse(createBody, req.body);
    await limit(req, "place-pincode", res.locals.actor._id.toHexString(), 300, 15 * 60_000);
    const area = await areaOf(pincode, city);
    const result = await madeOrSaid(req, pincode, (made) => createArea(area, choice, made));
    res.status(result.created.length ? 201 : 200).json({ success: true, data: result });
  });

  router.post("/seo-audit/places/named", ...auth.requirePermission("seo.manage"), async (req, res) => {
    parse(empty, req.query);
    const input = parse(namedBody, req.body);
    await limit(req, "place-named", res.locals.actor._id.toHexString(), 60, 15 * 60_000);
    const result = await madeOrSaid(req, input.parent ?? slugOf(input.names[0]), (made) => createNamed(input, made));
    res.status(result.created.length ? 201 : 200).json({ success: true, data: result });
  });

  router.put("/seo-audit/places/:slug", ...auth.requirePermission("seo.manage"), async (req, res) => {
    parse(empty, req.query);
    const params = parse(z.strictObject({ slug }), req.params);
    const { revision, name, title, description, content, look, links, published } = parse(editBody, req.body);
    const options = await readTopics();
    const saved = await places().findOne({ ...isPlace, _id: params.slug }, { projection: { links: 1 } });
    // A page that was chosen earlier and is a draft now stays chosen; it is only not shown
    const unknown = links.find((path) => !options.has(path) && !saved?.links.includes(path));
    if (unknown) throw new HttpError(400, "Choose only missions, events, donation pages and posts that are on the website.");
    const { before, after } = await savePlace(params.slug, revision, { name, title, description, content, look, links, published });
    await audit(req, "SEO_PLACE_SAVED", "seo_place", params.slug,
      { revision, published: before.published, listed: before.listed }, { revision: after.revision, published: after.published, listed: after.listed });
    res.json({ success: true, data: { ...(await adminRows([after], await placesUnused()))[0], ownTextMin: OWN_TEXT_MIN } });
  });
  return router;
}
