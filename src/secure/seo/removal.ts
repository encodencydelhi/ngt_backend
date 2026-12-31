import { ObjectId } from "mongodb";
import { HttpError } from "../http.ts";
import { live } from "../store.ts";
import { LEVELS, type Level } from "./pinArea.ts";
import { hasPage, isPlace, openPages, places, placeWords } from "./places.ts";
import { isTopicPage, topicPages, topicWords } from "./topicPages.ts";
import { TOPIC_GROUPS } from "./topics.ts";

/** What a location page is about: "home" is the page of the place itself, "service" an older page written by hand */
export const PAGE_KINDS = ["home", ...TOPIC_GROUPS, "own", "service"] as const;
export type PageKind = (typeof PAGE_KINDS)[number];
/** Which pages. What is left out does not narrow the choice, so an empty match means every location page. */
export interface PageMatch { slugs?: string[]; inside?: string[]; levels?: Level[]; kinds?: PageKind[]; status?: PageStatus; search?: string }

/** The filters of the staff's lists. Removed pages are never in a match. */
const STATUS = { listed: { published: true, listed: true }, text: { published: true, listed: false }, hidden: { published: false }, draft: { draft: { $exists: true } } } as const;
export type PageStatus = keyof typeof STATUS;
export const PAGE_STATUSES = Object.keys(STATUS) as PageStatus[];

const isService = { level: { $exists: false }, topic: { $exists: false } };
const homePage = { ...isPlace, ...hasPage };

/** Records of three kinds share the collection, and only a place knows its level and where it is */
export async function matching({ slugs, inside, levels, kinds = [...PAGE_KINDS], status, search }: PageMatch): Promise<object> {
  const byPlace = inside || levels;
  const at = byPlace && await places().distinct("_id", {
    ...isPlace, ...(levels && { level: { $in: levels } }), ...(inside && { $or: [{ _id: { $in: inside } }, { ancestors: { $in: inside } }] }),
  });
  const topics = kinds.filter((kind) => kind !== "home" && kind !== "service");
  const parts: object[] = [
    ...(kinds.includes("home") ? [{ $and: [homePage, at ? { _id: { $in: at } } : {}, search ? placeWords(search) : {}] }] : []),
    ...(topics.length ? [{ ...isTopicPage, ...live, group: { $in: topics }, $and: [at ? { place: { $in: at } } : {}, search ? await topicWords(search) : {}] }] : []),
    ...(kinds.includes("service") && !byPlace && !status && !search ? [{ ...isService, ...live }] : []),
  ];
  if (!parts.length) throw new HttpError(400, "Choose at least one kind of page.");
  return { $and: [{ $or: parts }, slugs ? { _id: { $in: slugs } } : {}, status ? STATUS[status] : {}] };
}

export const countPages = async (match: PageMatch) => places().countDocuments(await matching(match));

/** Takes pages off the website and out of the lists. They are kept with their text, and the removal can be undone. */
export async function removePages(match: PageMatch, expected: number, by: ObjectId) {
  const filter = await matching(match);
  const count = await places().countDocuments(filter);
  if (count !== expected) throw new HttpError(409, `This choice has ${count} ${count === 1 ? "page" : "pages"} now, not ${expected}. Check it again.`);
  const removal = new ObjectId();
  const { modifiedCount } = await places().updateMany(filter, [
    // Another page may use the text while this one is away
    { $set: { wasPublished: "$published", keptKey: "$contentKey", published: false, listed: false, deletedAt: "$$NOW", deletedBy: by, removal, revision: { $add: ["$revision", 1] }, updatedAt: "$$NOW" } },
    { $unset: "contentKey" },
  ]);
  return { removal: removal.toHexString(), count: modifiedCount };
}

/** Brings removed pages back as they were, chosen one by one or all of one removal */
export const restorePages = (chosen: { slugs: string[] } | { removal: string }) =>
  openPages({ deletedAt: { $ne: null }, ...("slugs" in chosen ? { _id: { $in: chosen.slugs } } : { removal: new ObjectId(chosen.removal) }) }, { $ifNull: ["$wasPublished", false] });

export interface PageGroup { level: Level | null; kind: PageKind; count: number }

/** How many pages there are of each kind at each level, everywhere or inside some places */
export async function pageGroups(inside?: string[]): Promise<{ groups: PageGroup[]; removed: number }> {
  const match = await matching(inside ? { inside } : {});
  const [own, topics, removed] = await Promise.all([
    places().aggregate<PageGroup>([
      { $match: { $and: [match, { topic: { $exists: false } }] } },
      { $group: { _id: { $ifNull: ["$level", null] }, count: { $sum: 1 } } },
      { $project: { _id: 0, level: "$_id", kind: { $cond: ["$_id", "home", "service"] }, count: 1 } },
    ]).toArray(),
    topicPages().aggregate<PageGroup>([
      { $match: { $and: [match, isTopicPage] } },
      { $group: { _id: { place: "$place", kind: "$group" }, count: { $sum: 1 } } },
      // Each place is looked up once, however many pages it has
      { $group: { _id: "$_id.place", kinds: { $push: { kind: "$_id.kind", count: "$count" } } } },
      { $lookup: { from: "ngt_seo_locations", localField: "_id", foreignField: "_id", as: "at", pipeline: [{ $project: { level: 1 } }] } },
      { $unwind: "$kinds" },
      { $group: { _id: { level: { $first: "$at.level" }, kind: "$kinds.kind" }, count: { $sum: "$kinds.count" } } },
      { $project: { _id: 0, level: { $ifNull: ["$_id.level", null] }, kind: "$_id.kind", count: 1 } },
    ]).toArray(),
    places().countDocuments({ deletedAt: { $ne: null } }),
  ]);
  return { groups: [...own, ...topics].sort((a, b) => LEVELS.indexOf(a.level ?? "locality") - LEVELS.indexOf(b.level ?? "locality") || PAGE_KINDS.indexOf(a.kind) - PAGE_KINDS.indexOf(b.kind)), removed };
}

/** Places without a page of their own, without a page about a topic and without either below them. A list leaves them out. They are few, however many places there are. */
export async function placesUnused(): Promise<string[]> {
  const without = await places().distinct("_id", { ...isPlace, $nor: [hasPage] });
  if (!without.length) return [];
  const withTopics = await topicPages().distinct("place", { ...isTopicPage, ...live, place: { $in: without } });
  const named = new Set(withTopics);
  const left = without.filter((id) => !named.has(id));
  const around = left.length ? await Promise.all([places().distinct("ancestors", { ...homePage, ancestors: { $in: left } }), places().distinct("ancestors", { _id: { $in: withTopics } })]) : [];
  const used = new Set(around.flat());
  return left.filter((id) => !used.has(id));
}
