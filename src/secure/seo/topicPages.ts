import type { Filter, ObjectId } from "mongodb";
import { HttpError } from "../http.ts";
import { database, live } from "../store.ts";
import { lookOf, type PageLook, publicLook } from "./pageLook.ts";
import type { Level } from "./pinArea.ts";
import { DESCRIPTION_MAX, type DraftSeo, escapeRegex, insertedNew, isPlace, openPages, OWN_TEXT_MIN, ownTextKey, parentNames, type Place, places, STATE_FLAGS, savedOnce, slugOf, TITLE_MAX } from "./places.ts";
import type { Topic, TopicGroup, Topics } from "./topics.ts";

/** One mission, event, donation page, blog post, other page or name of the staff's own, in one place */
export interface TopicPage {
  _id: string;
  slug: string;
  /** The website address it is about, or "own:…" for a name that staff wrote */
  topic: string;
  /** The name when the page was made. While its topic is on the website, the name there is used */
  topicName: string;
  group: TopicGroup | "own";
  place: string;
  /** Staff's own title and description; empty means the automatic ones of topicSeo() */
  title: string;
  description: string;
  content: string;
  contentKey?: string;
  /** Written by AI and not read by a person yet. Visitors never see it. */
  draft?: string;
  /** The title and description that AI wrote with the draft. Empty means that the automatic one is better. */
  draftSeo?: DraftSeo;
  look?: PageLook;
  published: boolean;
  /** Published with enough text of its own: in the sitemap and open to search engines */
  listed: boolean;
  revision: number;
  createdAt: Date;
  updatedAt: Date;
  /** Set while the page is removed; see removal.ts */
  deletedAt?: Date | null;
  deletedBy?: ObjectId | null;
}
export type Subject = Pick<TopicPage, "topic" | "topicName" | "group">;

const SLUG_MAX = 120;
const RELATED_MAX = 24;
const IN_PLACE_MAX = 500;
export const isTopicPage = { topic: { $exists: true } } as const;
export const topicPages = () => database().collection<TopicPage>("ngt_seo_locations");

const PLACES_FOUND_MAX = 500;
/** Finds pages by a part of the topic's name or of the place's name */
export async function topicWords(search: string) {
  const words = new RegExp(escapeRegex(search), "i");
  const named = await places().find({ ...isPlace, name: words }, { projection: { _id: 1 } }).sort({ _id: 1 }).limit(PLACES_FOUND_MAX).toArray();
  return { $or: [{ topicName: words }, { place: { $in: named.map(({ _id }) => _id) } }] };
}

export async function topicPageIndexes() {
  await Promise.all([
    topicPages().createIndex({ topic: 1, place: 1 }, { unique: true, partialFilterExpression: isTopicPage }),
    topicPages().createIndex({ place: 1 }, { sparse: true }),
    topicPages().createIndex({ topicName: 1, group: 1, place: 1 }, { partialFilterExpression: isTopicPage }),
  ]);
}

/** "Donate: Ann Sewa" is Ann Sewa in a sentence that already says donate */
const plainName = (title: string) => title.replace(/^Donate:\s*/i, "");
export const subjectOf = ({ path, title, group }: Topic): Subject => ({ topic: path, topicName: plainName(title), group });
export const ownSubject = (name: string): Subject => ({ topic: "own:" + slugOf(name), topicName: name, group: "own" });
const nameOf = ({ topic, topicName }: Subject, topics: Topics) => plainName(topics.get(topic)?.title ?? topicName);
/** When a mission, event or post leaves the website, its pages in every place leave with it */
const isLive = ({ group, topic }: Subject, topics: Topics) => group === "own" || topics.has(topic);
/** What the cards of the location pages show of the website's own page */
const cardOf = ({ topic }: Subject, topics: Topics) => {
  const { picture, about } = topics.get(topic) ?? {};
  return { ...(picture && { picture }), ...(about && { about }) };
};
const chipName = (subject: Subject, topics: Topics) => (subject.group === "donate" ? "Donate: " : "") + nameOf(subject, topics);

// ---------- search text ----------

const WORDS: Record<Subject["group"], { title: (name: string, where: string) => string; description: ((name: string, where: string) => string)[] }> = {
  mission: { title: (name, where) => `${name} in ${where}`, description: [
    (name, where) => `How people in ${where} can take part in ${name}: volunteer, donate online or contact Namo Gange Trust.`,
    (name, where) => `Take part in ${name} from ${where} with Namo Gange Trust.`,
  ] },
  // An event keeps its own venue: the page is for people who come from this place
  event: { title: (name, where) => `${name}: Take Part from ${where}`, description: [
    (name, where) => `How people from ${where} can take part in ${name}. See the dates, venue, registration and contact details of Namo Gange Trust.`,
    (name, where) => `Take part in ${name} from ${where}.`,
  ] },
  donate: { title: (name, where) => `Donate for ${name} from ${where}`, description: [
    (name, where) => `Donate online from ${where} for ${name}. Choose an amount and support the work of Namo Gange Trust.`,
    (name, where) => `Donate online from ${where} for ${name}.`,
  ] },
  blog: { title: (name, where) => `${name} – ${where}`, description: [
    (name, where) => `Read “${name}” from Namo Gange Trust, and see the missions and events that people in ${where} can join.`,
    (name, where) => `Read “${name}” in ${where}.`,
  ] },
  page: { title: (name, where) => `${name} in ${where}`, description: [
    (name, where) => `${name} for people in ${where}: see how to take part, donate online or contact Namo Gange Trust.`,
    (name, where) => `${name} for people in ${where}.`,
  ] },
  own: { title: (name, where) => `${name} in ${where}`, description: [
    (name, where) => `${name} for people in ${where}: see how to take part, donate online or contact Namo Gange Trust.`,
    (name, where) => `${name} for people in ${where}.`,
  ] },
};

export interface PlaceName { name: string; level: Level; parentName?: string }

/** The first wording that fits. When none does, the topic's name is cut and the place stays, so no two places share a text. */
function fit(wordings: ((name: string, where: string) => string)[], name: string, place: PlaceName, max: number) {
  const full = place.parentName ? `${place.name}, ${place.parentName}` : place.name;
  // Localities of two cities can have one name
  const where = place.level === "locality" ? [full] : [full, place.name];
  for (const words of wordings) for (const at of where) if (words(name, at).length <= max) return words(name, at);
  const words = wordings[wordings.length - 1], at = where[where.length - 1];
  const room = Math.max(10, max - words("", at).length);
  const short = name.slice(0, room), end = short.lastIndexOf(" ");
  return words(end > room / 2 ? short.slice(0, end) : short, at).slice(0, max).trim();
}

/** Every page has its own title and description from its first moment, and they follow a renamed topic or place */
export function topicSeo(page: Subject & Pick<TopicPage, "title" | "description">, name: string, place: PlaceName) {
  const words = WORDS[page.group];
  const automatic = { title: fit([words.title], name, place, TITLE_MAX), description: fit(words.description, name, place, DESCRIPTION_MAX) };
  return { title: page.title || automatic.title, description: page.description || automatic.description, automatic };
}

// ---------- making pages ----------

function addressesOf({ topic, topicName, group }: Subject, place: string) {
  const start = slugOf(group === "own" ? topicName : topic.slice(topic.lastIndexOf("/") + 1));
  const names = group === "donate" ? ["donate-" + start] : [start, `${group}-${start}`];
  return [...names, ...names.map((name) => name + "-2")].map((name) => `${name.slice(0, SLUG_MAX - place.length - 4).replace(/-$/, "")}-in-${place}`);
}

/** Makes one page for every topic in every place. A page that is there already is left as it is; a removed one comes back with its text. */
export async function createTopicPages(at: Pick<Place, "_id">[], subjects: Subject[]) {
  const wanted = at.flatMap(({ _id: place }) => subjects.map((subject) => ({ ...subject, place })));
  const key = ({ topic, place }: Pick<TopicPage, "topic" | "place">) => place + " " + topic;
  const readKnown = async () => new Set((await topicPages().find({ topic: { $in: subjects.map(({ topic }) => topic) }, place: { $in: at.map(({ _id }) => _id) } }, { projection: { topic: 1, place: 1 } }).toArray()).map(key));
  let created = await openPages({ topic: { $in: subjects.map(({ topic }) => topic) }, place: { $in: at.map(({ _id }) => _id) }, deletedAt: { $ne: null } });
  let known = await readKnown();
  const existing = known.size - created;
  // Again only when someone else took an address or made a page in the same moment
  for (let turn = 0; turn < 3; turn += 1) {
    const missing = wanted.filter((page) => !known.has(key(page)));
    if (!missing.length) break;
    const addresses = missing.map((page) => addressesOf(page, page.place));
    const taken = new Set((await topicPages().find({ _id: { $in: addresses.flat() } }, { projection: { _id: 1 } }).toArray()).map(({ _id }) => _id));
    const now = new Date();
    const pages = missing.flatMap(({ topic, topicName, group, place }, index): TopicPage[] => {
      const slug = addresses[index].find((address) => !taken.has(address));
      if (!slug) return [];
      taken.add(slug);
      return [{ _id: slug, slug, topic, topicName, group, place, title: "", description: "", content: "", published: true, listed: false, revision: 1, createdAt: now, updatedAt: now, deletedAt: null }];
    });
    if (!pages.length) break;
    created += await insertedNew(() => topicPages().insertMany(pages, { ordered: false }));
    known = await readKnown();
  }
  return { created, existing: existing + Math.max(0, known.size - existing - created), missing: wanted.filter((page) => !known.has(key(page))).length };
}

export type TopicEdit = Pick<TopicPage, "title" | "description" | "content" | "published" | "look">;

export async function saveTopicPage(slug: string, revision: number, { look, ...edit }: TopicEdit, topics: Topics) {
  const before = await topicPages().findOne({ ...isTopicPage, ...live, _id: slug });
  if (!before) throw new HttpError(404, "Page not found");
  const place = await places().findOne({ _id: before.place }, { projection: { name: 1, ancestors: 1 } });
  const above = place ? await places().find({ _id: { $in: place.ancestors } }, { projection: { name: 1 } }).toArray() : [];
  const names = [nameOf(before, topics), before.topicName, ...(place ? [place] : []).concat(above).map(({ name }) => name)];
  const contentKey = await ownTextKey(slug, edit.content, names);
  const next = { ...edit, ...(look && { look }), listed: edit.published && edit.content.length >= OWN_TEXT_MIN, revision: revision + 1, updatedAt: new Date() };
  const after = await savedOnce(() => topicPages().findOneAndUpdate({ ...isTopicPage, ...live, _id: slug, revision },
    contentKey ? { $set: { ...next, contentKey }, $unset: { draft: "", draftSeo: "" } } : { $set: next, $unset: { contentKey: "", draft: "", draftSeo: "" } }, { returnDocument: "after" }));
  if (!after) throw new HttpError(409, "This page has changed. Reload before editing.");
  return { before, after };
}

export async function showTopicPages(slugs: string[], published: boolean) {
  const chosen = { ...isTopicPage, ...live, _id: { $in: slugs } };
  if (published) return openPages(chosen);
  const { modifiedCount } = await topicPages().updateMany({ ...chosen, published: true }, { $set: { published: false, listed: false, updatedAt: new Date() }, $inc: { revision: 1 } });
  return modifiedCount;
}

// ---------- reading pages ----------

async function placesOf(pages: Pick<TopicPage, "place">[]) {
  const found = await places().find({ ...isPlace, _id: { $in: [...new Set(pages.map(({ place }) => place))] } }, { projection: { content: 0, draft: 0, look: 0 } }).toArray();
  const parents = await parentNames(found);
  return new Map(found.map((place) => [place._id, { ...place, parentName: parents.get(place.parent ?? "") }]));
}

export async function topicRows(pages: TopicPage[], topics: Topics) {
  const at = await placesOf(pages);
  return pages.flatMap((page) => {
    const place = at.get(page.place);
    if (!place) return [];
    const { slug, topic, group, title, description, content, draft, draftSeo, published, listed, revision, deletedAt } = page;
    const shown = isLive(page, topics);
    return [{ slug, topic, group, name: nameOf(page, topics), live: shown, place: place._id, placeName: place.name, level: place.level, parentName: place.parentName ?? null,
      title, description, content, draft: draft ?? "", draftSeo: draftSeo ?? { title: "", description: "" }, look: lookOf(page), published, listed: listed && shown, removed: Boolean(deletedAt), revision, automatic: topicSeo(page, nameOf(page, topics), place).automatic }];
  });
}

/** The pages of each status in one read */
export async function topicCounts() {
  const groups = await topicPages().aggregate<{ _id: { published: boolean; listed: boolean; removed: boolean; draft: boolean }; count: number }>([
    { $match: isTopicPage }, { $group: { _id: { published: "$published", listed: "$listed", ...STATE_FLAGS }, count: { $sum: 1 } } },
  ]).toArray();
  const sum = (test: (group: (typeof groups)[number]["_id"]) => boolean) => groups.reduce((total, { _id, count }) => total + (test(_id) ? count : 0), 0);
  const here = ({ removed }: { removed: boolean }) => !removed;
  return {
    total: sum(here), listed: sum((page) => here(page) && page.published && page.listed), text: sum((page) => here(page) && page.published && !page.listed),
    hidden: sum((page) => here(page) && !page.published), drafts: sum((page) => here(page) && page.draft), removed: sum(({ removed }) => removed),
  };
}

/** What a visitor sees at one address, or null when the page or its topic is not on the website */
export async function publicTopicPage(page: TopicPage, topics: Topics) {
  const place = page.published && isLive(page, topics) ? (await placesOf([page])).get(page.place) : undefined;
  if (!place) return null;
  const [above, here, elsewhere] = await Promise.all([
    places().find({ ...isPlace, _id: { $in: place.ancestors } }).toArray(),
    pagesBeside(page, topics),
    topicPlaces(page.topic, RELATED_MAX, page.slug),
  ]);
  const byId = new Map(above.map((item) => [item._id, item]));
  const path = [...place.ancestors.flatMap((id) => byId.get(id) ?? []), place];
  const name = nameOf(page, topics), photo = topics.get(page.topic)?.photo;
  const { title, description } = topicSeo(page, name, place);
  return {
    kind: "topic", group: page.group, topic: { name, path: page.group === "own" ? null : page.topic, ...cardOf(page, topics), ...(photo && { photo }) }, place: { name: place.name, level: place.level, ...(place.label && { label: place.label }) },
    title, description, content: page.content, ...publicLook(page), listed: page.listed,
    crumbs: path.map((item) => ({ name: item.name, level: item.level, ...(item.label && { label: item.label }), slug: item.published ? item.slug : null })),
    here, elsewhere: elsewhere.pages,
  };
}

/** Missions come first, posts and other pages last. `first` puts one kind before the others. */
const orderOf = (first: TopicPage["group"] = "mission") => ({ $indexOfArray: [[first, "mission", "event", "donate", "own", "blog", "page"], "$group"] });
const withPlace = [
  { $lookup: { from: "ngt_seo_locations", localField: "place", foreignField: "_id", as: "at", pipeline: [{ $project: { name: 1, depth: { $size: "$ancestors" } } }] } }, { $unwind: "$at" },
];
const inOrder = (filter: Filter<TopicPage>, first?: TopicPage["group"]) => topicPages().aggregate<TopicPage>([
  { $match: { ...isTopicPage, ...filter, published: true } },
  { $set: { order: orderOf(first) } }, { $sort: { order: 1, topicName: 1, _id: 1 } }, { $limit: IN_PLACE_MAX }, { $unset: "order" },
]).toArray();

/** The pages about missions, events and so on in one place */
export async function pagesInPlace(place: string, topics: Topics) {
  const pages = await inOrder({ place });
  return pages.filter((page) => isLive(page, topics)).map((page) => ({ slug: page.slug, service: chipName(page, topics), group: page.group, ...cardOf(page, topics) }));
}

/** Some of the other pages in the place of one topic page, its own kind first */
async function pagesBeside({ _id, place, group }: TopicPage, topics: Topics) {
  const pages = await inOrder({ place, _id: { $ne: _id } }, group);
  return pages.filter((page) => isLive(page, topics)).slice(0, RELATED_MAX).map((page) => ({ slug: page.slug, service: chipName(page, topics), group: page.group, ...cardOf(page, topics) }));
}

/** The places one page of the website has pages for, larger places first */
export async function topicPlaces(topic: string, max: number, except = "") {
  const filter = { topic, published: true, _id: { $ne: except } };
  const pages = await topicPages().aggregate<{ slug: string; name: string }>([
    { $match: filter }, ...withPlace, { $sort: { "at.depth": 1, "at.name": 1, _id: 1 } }, { $limit: max }, { $project: { _id: 0, slug: 1, name: "$at.name" } },
  ]).toArray();
  return { pages, total: pages.length < max ? pages.length : await topicPages().countDocuments(filter) };
}

/** Pages with enough text of their own, for the SEO writer */
export async function listedTopicPages() {
  const pages = await topicPages().find({ ...isTopicPage, listed: true }).sort({ _id: 1 }).limit(500).toArray();
  const at = await placesOf(pages);
  return pages.flatMap((page) => {
    const place = at.get(page.place);
    if (!place) return [];
    const { title, description } = topicSeo(page, page.topicName, place);
    return [{ slug: page.slug, title, description, content: page.content }];
  });
}
