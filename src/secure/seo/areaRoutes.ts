import { Router } from "express";
import { z } from "zod";
import { HttpError, parse } from "../http.ts";
import { limit } from "../rate.ts";
import { audit } from "../store.ts";
import { text } from "../validation.ts";
import { planAreas, RUN_PAGES_MAX } from "./areaPages.ts";
import { triggerAreaPages } from "./jobs.ts";
import { nameKey } from "./pinArea.ts";
import { areasIn, directoryStates, findDistrict, findState, pinOf, searchDirectory } from "./pinDirectory.ts";
import { hasPage, isMade, isPlace, type Place, places } from "./places.ts";
import { actorOf, type Auth } from "./routes.ts";
import { subjectsOf, topicChoice } from "./topicRoutes.ts";
import type { ReadTopics } from "./topics.ts";

const FOUND_MAX = 20;
const empty = z.strictObject({});
const name = z.string().trim().min(2).max(60);
const runBody = z.strictObject({
  state: name, districts: z.array(name).min(1).max(100).optional(), pins: z.array(z.string().regex(/^[1-9]\d{5}$/)).min(1).max(200).optional(),
  levels: z.array(z.enum(["state", "district", "town"])).max(3), areas: z.enum(["none", "main", "all"]), home: z.boolean(), ...topicChoice,
  expected: z.number().int().min(1).max(RUN_PAGES_MAX, `Choose up to ${RUN_PAGES_MAX} pages for one run.`),
});

type Known = Pick<Place, "_id" | "nameKey" | "renamedKey" | "published" | "revision" | "deletedAt">;
const KNOWN = { projection: { nameKey: 1, renamedKey: 1, published: 1, revision: 1, deletedAt: 1 } } as const;
const withPage = (known: Known[]) => {
  const keys = new Set(known.filter(isMade).flatMap(({ nameKey, renamedKey }) => [nameKey, renamedKey ?? nameKey]));
  return (name: string) => keys.has(nameKey(name));
};
const placesIn = (parent: string) => places().find({ ...isPlace, parent }, KNOWN).toArray();

/** The record of a state or district, if a page was ever made in it */
async function recordOf(state: string, district?: string) {
  const found = async (name: string, parent: string | null) => places().findOne({ ...isPlace, parent, $or: [{ nameKey: nameKey(name) }, { renamedKey: nameKey(name) }] }, KNOWN);
  const country = await found("India", null);
  const top = country && await found(state, country._id);
  // A state and its only district can be one place, such as Chandigarh
  return !top || !district || nameKey(district) === nameKey(state) ? top : found(district, top._id);
}

/** The states, districts and PIN codes of India, and pages for many of them in one run */
export function createSeoAreas(auth: Auth, readTopics: ReadTopics) {
  const router = Router();

  router.get("/seo-audit/areas", ...auth.requirePermission("seo.read"), async (req, res) => {
    const { search } = parse(z.strictObject({ search: text(2, 60).optional() }), req.query);
    if (search) {
      res.json({ success: true, data: { found: await searchDirectory(search, FOUND_MAX) } });
      return;
    }
    const states = await directoryStates();
    res.json({ success: true, data: { states: states.map(({ name, districts }) => ({ name, districts: districts.length, pins: new Set(districts.flatMap(({ lines }) => lines.map((line) => line.slice(0, 6)))).size })) } });
  });

  router.get("/seo-audit/areas/:state", ...auth.requirePermission("seo.read"), async (req, res) => {
    parse(empty, req.query);
    const state = await findState(parse(z.strictObject({ state: name }), req.params).state);
    if (!state) throw new HttpError(404, "This state is not in the directory.");
    const record = await recordOf(state.name);
    const [known, inside] = record ? await Promise.all([
      placesIn(record._id),
      // The third place from the top is the district
      places().aggregate<{ _id: string; count: number }>([{ $match: { ...isPlace, ...hasPage, ancestors: record._id } }, { $group: { _id: { $arrayElemAt: ["$ancestors", 2] }, count: { $sum: 1 } } }]).toArray(),
    ]) : [[], []];
    const has = withPage(known);
    const counts = new Map(inside.map(({ _id, count }) => [_id, count]));
    const idOf = (name: string) => known.find((place) => [place.nameKey, place.renamedKey].includes(nameKey(name)))?._id ?? "";
    res.json({ success: true, data: { name: state.name, made: Boolean(record && isMade(record)), districts: state.districts.map((district) => ({
      name: district.name, also: district.also, pins: district.lines.length, towns: areasIn(district, { towns: true, areas: "none" }).length,
      main: areasIn(district, { towns: true, areas: "main" }).length, all: areasIn(district, { towns: true, areas: "all" }).length,
      made: has(district.name), pages: counts.get(idOf(district.name)) ?? 0,
    })) } });
  });

  router.get("/seo-audit/areas/:state/:district", ...auth.requirePermission("seo.read"), async (req, res) => {
    parse(empty, req.query);
    const params = parse(z.strictObject({ state: name, district: name }), req.params);
    const state = await findState(params.state);
    const district = state && findDistrict(state, params.district);
    if (!district) throw new HttpError(404, "This district is not in the directory.");
    const record = await recordOf(state.name, district.name);
    const has = withPage(record ? await places().find({ ...isPlace, ancestors: record._id }, KNOWN).toArray() : []);
    res.json({ success: true, data: { state: state.name, name: district.name, made: Boolean(record && isMade(record)), pins: district.lines.map(pinOf).map(({ pin, main, areas }) => ({
      pin, main: main?.name ?? null, areas: areas.map(({ name, isTown }) => ({ name, isTown, made: has(name) })),
    })) } });
  });

  router.post("/seo-audit/areas/run", ...auth.requirePermission("seo.manage"), async (req, res) => {
    parse(empty, req.query);
    const { home, topics, own, expected, ...wanted } = parse(runBody, req.body);
    await limit(req, "place-areas", res.locals.actor._id.toHexString(), 60, 15 * 60_000);
    const [plan, subjects] = await Promise.all([planAreas(wanted), subjectsOf({ topics, own }, readTopics)]);
    const pages = plan.places * (subjects.length + Number(home));
    if (!pages) throw new HttpError(400, "Choose at least one place, and what its pages are about.");
    if (pages !== expected) throw new HttpError(409, `This choice makes ${pages} pages now, not ${expected}. Choose the state again.`);
    const result = await triggerAreaPages(actorOf(res), plan, home, subjects);
    if (!result.started) throw new HttpError(409, "Another audit or SEO job is already running.");
    await audit(req, "SEO_AREA_PAGES_STARTED", "seo_job", result.jobId, undefined, { state: plan.state.name, districts: plan.districts.length, places: plan.places, pages, home, topics: subjects.map(({ topic }) => topic).slice(0, 50) });
    res.status(202).json({ success: true, data: { jobId: result.jobId } });
  });
  return router;
}
