import type { ObjectId } from "mongodb";
import { sha256 } from "../crypto.ts";
import { HttpError } from "../http.ts";
import { database, live } from "../store.ts";
import { isOwnAddress } from "./locationPath.ts";
import type { PageLook } from "./pageLook.ts";
import { type AreaStep, type Level, LEVELS, nameKey, type PinArea } from "./pinArea.ts";

export const OWN_TEXT_MIN = 300;
export const LINKS_MAX = 12;
export const TITLE_MAX = 65;
export const DESCRIPTION_MAX = 155;

export interface DraftSeo { title: string; description: string }

export interface Place {
  _id: string;
  slug: string;
  level: Level;
  /** What this country calls the level, such as County. Empty means the usual name. */
  label?: string;
  name: string;
  /** The first name in one spelling. It never changes, so the PIN code still finds a renamed place */
  nameKey: string;
  /** The present name in one spelling, when staff renamed the place */
  renamedKey?: string;
  parent: string | null;
  /** Slugs from the country down to the parent */
  ancestors: string[];
  pincodes: string[];
  /** Staff's own title and description; empty means the automatic ones of placeSeo() */
  title: string;
  description: string;
  content: string;
  /** Tells apart texts that differ in more than the name of the place */
  contentKey?: string;
  /** Written by AI and not read by a person yet. Visitors never see it. */
  draft?: string;
  /** The title and description that AI wrote with the draft. Empty means that the automatic one is better. */
  draftSeo?: DraftSeo;
  look?: PageLook;
  /** Missions, events and donation pages shown here and on every place below */
  links: string[];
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

export const isPlace = { level: { $exists: true } } as const;
export const places = () => database().collection<Place>("ngt_seo_locations");
/** A place can be saved without a page, only as the way to the places inside it. It was never shown or edited, or its page was removed. */
export const hasPage = { ...live, $or: [{ published: true }, { revision: { $gt: 1 } }] };
export const isMade = ({ deletedAt, published, revision }: Pick<Place, "deletedAt" | "published" | "revision">) => !deletedAt && (published || revision > 1);

/** What a list leaves out: it can be a hundred times longer than the rest of a page */
export const LONG_FIELDS = { content: 0, draft: 0, draftSeo: 0, look: 0 } as const;
/** For the counts of a list: whether a page was removed, and whether a text of AI waits to be read */
export const STATE_FLAGS = { removed: { $gt: ["$deletedAt", null] }, draft: { $ne: [{ $type: "$draft" }, "missing"] } } as const;

export async function placeIndexes() {
  await Promise.all([
    places().createIndex({ parent: 1, nameKey: 1 }, { unique: true, partialFilterExpression: isPlace }),
    places().createIndex({ parent: 1, renamedKey: 1 }, { unique: true, partialFilterExpression: { renamedKey: { $exists: true } } }),
    places().createIndex({ ancestors: 1, nameKey: 1 }),
    places().createIndex({ removal: 1 }, { sparse: true }),
    places().createIndex({ contentKey: 1 }, { name: "one_text_one_page", unique: true, partialFilterExpression: { contentKey: { $exists: true } } }),
  ]);
}

export const isDuplicate = (error: unknown) => Boolean(error && typeof error === "object" && "code" in error && error.code === 11000);
export const slugOf = (name: string) => name.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Finds places by a part of the name or by a whole PIN code */
export const placeWords = (search: string) => ({ $or: [{ name: new RegExp(escapeRegex(search), "i") }, { pincodes: search }] });
export const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const called = (name: string) => ({ $or: [{ nameKey: nameKey(name) }, { renamedKey: nameKey(name) }] });
const inOneState = ({ level }: AreaStep, parent: Place | null) => parent && (level === "district" || level === "city") ? (parent.level === "state" ? parent._id : parent.ancestors[1]) : undefined;

/** The widest place around an area in which a name with the same PIN code is the same place */
const districtOf = ({ _id, level, ancestors }: Pick<Place, "_id" | "level" | "ancestors">) => level === "city" && ancestors.length > 2 ? ancestors[2] : _id;

/** The record of a place under this parent. A district and its city of the same name are one place when one head office serves both, which the first three digits of a PIN code tell. */
async function existingPlace(step: AreaStep, parent: Place | null, pincode?: string): Promise<Place | null> {
  const same = await places().findOne({ ...isPlace, parent: parent?._id ?? null, ...called(step.name) });
  // An area can be in its district or in a town of that district: its PIN code tells that it is one place
  if (!same && step.level === "locality" && parent && pincode) return places().findOne({ ...isPlace, ancestors: districtOf(parent), pincodes: pincode, ...called(step.name) });
  const state = inOneState(step, parent);
  if (same || !state || !pincode) return same;
  return places().findOne({ ancestors: state, level: step.level === "city" ? "district" : "city", pincodes: new RegExp("^" + pincode.slice(0, 3)), ...called(step.name) });
}

/** Another district or city of the state with the same name, so that staff see it before they make a second one */
async function namesake(step: AreaStep, parent: Place | null) {
  const state = inOneState(step, parent);
  const twin = state && await places().findOne({ ancestors: state, level: { $in: ["district", "city"] }, $and: [hasPage, called(step.name)] });
  return twin ? (await parentNames([twin])).get(twin.parent ?? "") ?? "" : undefined;
}

function automaticSeo({ name, level, pincodes }: Pick<Place, "name" | "level" | "pincodes">, parentName?: string) {
  const where = parentName ? `${name}, ${parentName}` : name;
  const pincode = level === "locality" ? pincodes[0] : undefined;
  const title = [`${where} – Missions, Events & Donation`, where].find((text) => text.length <= TITLE_MAX) ?? name;
  const about = (place: string) => `How people in ${place} can take part in Namo Gange Trust's missions and events, volunteer or donate online.`;
  const description = [about(pincode ? `${where} (${pincode})` : where), about(where)].find((text) => text.length <= DESCRIPTION_MAX) ?? about(name);
  return { title, description };
}

/** Every place page has a title and a description from its first moment, and they follow a renamed place */
export function placeSeo(place: Pick<Place, "name" | "level" | "pincodes" | "title" | "description">, parentName?: string) {
  const automatic = automaticSeo(place, parentName);
  return { title: place.title || automatic.title, description: place.description || automatic.description, automatic };
}

export async function parentNames(rows: Pick<Place, "parent">[]) {
  const parents = rows.flatMap(({ parent }) => parent ?? []);
  return new Map((await places().find({ _id: { $in: parents } }, { projection: { name: 1 } }).toArray()).map(({ _id, name }) => [_id, name]));
}

export async function listedPlacePages() {
  const rows = await places().find({ ...isPlace, listed: true }).sort({ _id: 1 }).limit(500).toArray();
  const names = await parentNames(rows);
  return rows.map((place) => {
    const { title, description } = placeSeo(place, names.get(place.parent ?? ""));
    return { slug: place.slug, title, description, content: place.content };
  });
}

/** The addresses a new place can get, the shortest first */
function addressesOf({ level, name }: AreaStep, parent: Place | null, pincode?: string) {
  const base = slugOf(name), under = parent?._id ?? "country";
  return [...(level === "locality" ? [] : [base]), `${base}-${under}`, `${base}-${under}-${pincode ?? "page"}`].filter((slug) => base && slug.length <= 120 && !isOwnAddress(slug));
}

function newPlace(slug: string, { level, name, label }: AreaStep & { label?: string }, parent: Place | null, published: boolean, pincodes: string[]): Place {
  const now = new Date();
  return {
    _id: slug, slug, level, ...(label && { label }), name, nameKey: nameKey(name), parent: parent?._id ?? null, ancestors: parent ? [...parent.ancestors, parent._id] : [], pincodes,
    title: "", description: "", content: "", links: [], published, listed: false, revision: 1, createdAt: now, updatedAt: now, deletedAt: null,
  };
}

async function addPlace(step: AreaStep & { label?: string }, parent: Place | null, published: boolean, pincode?: string): Promise<{ place: Place; created: boolean }> {
  for (const slug of addressesOf(step, parent, pincode)) {
    const place = newPlace(slug, step, parent, published, pincode ? [pincode] : []);
    try {
      await places().insertOne(place);
      return { place, created: true };
    } catch (error) {
      if (!isDuplicate(error)) throw error;
      // Someone else made this place a moment ago, or another page has the address
      const existing = await existingPlace(step, parent, pincode);
      if (existing) return { place: existing, created: false };
    }
  }
  throw new HttpError(409, `No free page address for ${step.name}.`);
}

export interface StepState extends AreaStep {
  /** Empty when the place has no page */
  slug: string | null;
  published: boolean;
  /** Where another place of this name is, when this one would be new */
  namesake?: string;
}
const stateOf = (step: AreaStep, place: Place | null): StepState => ({ level: step.level, name: place?.name ?? step.name, slug: place && isMade(place) ? place._id : null, published: Boolean(place?.published) });

/** Which pages of a PIN code exist and which would be new. Changes nothing. */
export async function previewArea(area: PinArea) {
  const chain: StepState[] = [];
  let parent: Place | null = null;
  for (const [index, step] of area.chain.entries()) {
    const known: boolean = index === 0 || parent !== null;
    const place: Place | null = known ? await existingPlace(step, parent, area.pincode) : null;
    const twin: string | undefined = place || !known ? undefined : await namesake(step, parent);
    chain.push({ ...stateOf(step, place), ...(twin !== undefined && { namesake: twin }) });
    parent = place;
  }
  const keys = area.localities.map(({ name }) => nameKey(name));
  const known = parent ? await places().find({ ...isPlace, $and: [{ $or: [{ parent: parent._id }, { ancestors: districtOf(parent), pincodes: area.pincode }] }, { $or: [{ nameKey: { $in: keys } }, { renamedKey: { $in: keys } }] }] }).toArray() : [];
  const byName = new Map(known.flatMap((place) => [place.nameKey, place.renamedKey ?? place.nameKey].map((key) => [key, place] as const)));
  return {
    pincode: area.pincode, city: area.city, cities: area.cities, chain,
    // The name of the directory, also for a renamed place: staff choose an area by it
    localities: area.localities.map(({ name, suggested }) => ({ ...stateOf({ level: "locality", name }, byName.get(nameKey(name)) ?? null), name, suggested })),
  };
}

export interface MadePlaces { created: StepState[]; existing: StepState[]; picked: string[] }
interface PlaceVisit {
  /** Staff chose this place, so it counts for the pages that are made next */
  isPicked: boolean;
  /** Whether a chosen place gets a page of its own, or is only there for the pages about a mission, an event and so on */
  home: boolean;
  /** Hidden pages that staff chose to open again. The others stay hidden */
  open: string[];
  pincode?: string;
}

/** One place: made, opened again or left as it is. Doing it a second time changes nothing. `made` is filled at once, so a stop halfway can be reported. */
export async function visitPlace(step: AreaStep & { label?: string }, parent: Place | null, { isPicked, home, open, pincode }: PlaceVisit, made: MadePlaces) {
  const show = isPicked && home;
  const found = await existingPlace(step, parent, pincode);
  const { place, created } = found ? { place: found, created: false } : await addPlace(step, parent, show, pincode);
  if (!created && pincode && !place.pincodes.includes(pincode)) await places().updateOne({ _id: place._id }, { $addToSet: { pincodes: pincode } });
  let opened = false;
  if (!created && show && !place.published && (!isMade(place) || open.includes(place._id))) {
    opened = (await openPages({ _id: place._id })) > 0;
  }
  (created || opened ? made.created : made.existing).push(stateOf(step, opened ? { ...place, published: true, deletedAt: null } : place));
  if (isPicked) made.picked.push(place._id);
  return place;
}

export interface AreaPlace { level: "city" | "locality"; name: string; pincodes: string[] }

/** The same for all the areas of a district at once: a few reads and writes, however many they are. Areas without an address left are skipped. */
export async function visitAreas(areas: AreaPlace[], parent: Place, home: boolean): Promise<{ picked: string[]; created: number }> {
  const keys = areas.map(({ name }) => nameKey(name));
  const readKnown = async () => {
    const found = await places().find({ ...isPlace, ancestors: parent._id, $or: [{ nameKey: { $in: keys } }, { renamedKey: { $in: keys } }] },
      { projection: { nameKey: 1, renamedKey: 1, parent: 1, pincodes: 1, published: 1, revision: 1, deletedAt: 1 } }).toArray();
    return new Map(areas.flatMap((area, index) => {
      const called = found.filter((place) => place.nameKey === keys[index] || place.renamedKey === keys[index]);
      const place = called.find((place) => place.parent === parent._id) ?? called.find(({ pincodes }) => pincodes.some((pin) => area.pincodes.includes(pin)));
      return place ? [[area, place] as const] : [];
    }));
  };
  let known = await readKnown();
  const more = [...known].filter(([{ pincodes }, place]) => pincodes.some((pin) => !place.pincodes.includes(pin)));
  if (more.length) await places().bulkWrite(more.map(([{ pincodes }, { _id }]) => ({ updateOne: { filter: { _id }, update: { $addToSet: { pincodes: { $each: pincodes } } } } })), { ordered: false });
  const closed = home ? [...known.values()].filter((place) => !place.published && !isMade(place)).map(({ _id }) => _id) : [];
  let created = closed.length ? await openPages({ _id: { $in: closed } }) : 0;
  // Again only when someone else took an address or made a place in the same moment
  for (let turn = 0; turn < 3; turn += 1) {
    const missing = areas.filter((area) => !known.has(area));
    if (!missing.length) break;
    const addresses = missing.map((area) => addressesOf(area, parent, area.pincodes[0]));
    const taken = new Set((await places().find({ _id: { $in: addresses.flat() } }, { projection: { _id: 1 } }).toArray()).map(({ _id }) => _id));
    const added = missing.flatMap((area, index) => {
      const slug = addresses[index].find((address) => !taken.has(address));
      if (!slug) return [];
      taken.add(slug);
      return [newPlace(slug, area, parent, home, area.pincodes)];
    });
    if (!added.length) break;
    created += await insertedNew(() => places().insertMany(added, { ordered: false }));
    known = await readKnown();
  }
  return { picked: [...known.values()].map(({ _id }) => _id), created };
}

/** How many of the new pages were added. Someone else may have added some of them a moment ago. */
export async function insertedNew(write: () => Promise<{ insertedCount: number }>): Promise<number> {
  try {
    return (await write()).insertedCount;
  } catch (error) {
    if (!isDuplicate(error)) throw error;
    return error && typeof error === "object" && "insertedCount" in error && typeof error.insertedCount === "number" ? error.insertedCount : 0;
  }
}

export interface AreaChoice extends Pick<PlaceVisit, "home" | "open"> {
  /** The levels above the localities that get a page. The others are only kept as the way to the places inside them */
  levels: Level[];
  localities: string[];
}

/** Makes the missing pages of a PIN code. Running it again, or twice at once, adds nothing a second time. */
export async function createArea(area: PinArea, { levels, localities, home, open }: AreaChoice, made: MadePlaces) {
  const wanted = new Set(localities.map(nameKey));
  const chosen = area.localities.filter(({ name }) => wanted.has(nameKey(name)));
  if (chosen.length !== wanted.size) throw new HttpError(400, "This PIN code has no such place. Search the PIN code again.");
  let parent: Place | null = null;
  for (const step of area.chain) {
    const pincode = step.level === "country" || step.level === "state" ? undefined : area.pincode;
    parent = await visitPlace(step, parent, { isPicked: levels.includes(step.level), home, open, pincode }, made);
  }
  for (const { name } of chosen) await visitPlace({ level: "locality", name }, parent, { isPicked: true, home, open, pincode: area.pincode }, made);
}

export interface NamedPlaces { parent: string | null; level: Level; label: string; names: string[]; home: boolean }

/** Places of any country, by name: a country, or places inside one that is there */
export async function createNamed({ parent: slug, level, label, names, home }: NamedPlaces, made: MadePlaces) {
  const parent = slug === null ? null : await places().findOne({ ...isPlace, _id: slug });
  if (slug !== null && !parent) throw new HttpError(400, "The place around these places does not exist. Reload the list.");
  if (parent ? LEVELS.indexOf(level) <= LEVELS.indexOf(parent.level) : level !== "country") {
    throw new HttpError(400, parent ? `${parent.name} cannot have a place of this type inside it. Choose a smaller type.` : "Choose the country or state these places are in.");
  }
  for (const name of names) await visitPlace({ level, label, name }, parent, { isPicked: true, home, open: [] }, made);
}

/** The text without the names in it, so "… in Noida …" and "… in Hapur …" count as one text */
function contentKeyOf(content: string, names: string[]) {
  let text = content.toLowerCase();
  for (const name of [...names].sort((a, b) => b.length - a.length)) text = text.replaceAll(name.toLowerCase(), " ");
  const words = text.replace(/[^\p{L}\p{M}\p{N}]+/gu, "");
  return words ? sha256(words) : undefined;
}

const sameText = (twin?: { _id: string; name?: string } | null) =>
  new HttpError(409, twin ? `The page ${twin.name ? "for " + twin.name : "/" + twin._id} already has this text. Write what is different here.` : "Another page already has this text. Write what is different here.");

/** The key of a page's own text. Refuses a text that another page already has with other names in it. */
export async function ownTextKey(slug: string, content: string, names: string[]) {
  const contentKey = contentKeyOf(content, names);
  const twin = contentKey && await places().findOne({ contentKey, _id: { $ne: slug } }, { projection: { name: 1 } });
  if (twin) throw sameText(twin);
  return contentKey;
}

/** Two people can save the same text or name in one moment. The index lets only the first of them through. */
export async function savedOnce<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (!isDuplicate(error)) throw error;
    if (error instanceof Error && error.message.includes("renamedKey")) throw sameName();
    throw sameText();
  }
}
const sameName = () => new HttpError(409, "A place with this name is already there. Choose another name.");

/** Shows hidden pages, and brings removed ones back with the text they had. `published` can be an expression, for pages that return to how they were. */
export async function openPages(filter: object, published: true | object = true) {
  const pages = { ...filter, published: false };
  // A text that another page got in the meantime stays in the editor, but does not open this page to search engines
  const kept = (await places().distinct("keptKey", pages)).filter((key) => typeof key === "string");
  const used = await places().distinct("contentKey", { contentKey: { $in: kept } });
  const { modifiedCount } = await savedOnce(() => places().updateMany(pages, [
    { $set: { published, contentKey: { $cond: [{ $in: ["$keptKey", used] }, "$$REMOVE", { $ifNull: ["$contentKey", "$keptKey", "$$REMOVE"] }] },
      revision: { $add: ["$revision", 1] }, updatedAt: "$$NOW", deletedAt: null, deletedBy: null } },
    { $set: { listed: { $and: ["$published", { $eq: [{ $type: "$contentKey" }, "string"] }, { $gte: [{ $strLenCP: { $ifNull: ["$content", ""] } }, OWN_TEXT_MIN] }] } } },
    { $unset: ["wasPublished", "keptKey", "removal"] },
  ]));
  return modifiedCount;
}

export type PlaceEdit = Pick<Place, "name" | "title" | "description" | "content" | "links" | "published" | "look">;

export async function savePlace(slug: string, revision: number, { look, ...edit }: PlaceEdit): Promise<{ before: Place; after: Place }> {
  const before = await places().findOne({ ...isPlace, ...live, _id: slug });
  if (!before) throw new HttpError(404, "Place page not found");
  const key = nameKey(edit.name);
  const twin = key !== before.nameKey && await places().findOne({ ...isPlace, parent: before.parent, _id: { $ne: slug }, ...called(edit.name) }, { projection: { _id: 1 } });
  if (twin) throw sameName();
  const above = await places().find({ _id: { $in: before.ancestors } }, { projection: { name: 1 } }).toArray();
  const contentKey = await ownTextKey(slug, edit.content, [edit.name, before.name, ...above.map(({ name }) => name)]);
  const set = { ...edit, listed: edit.published && edit.content.length >= OWN_TEXT_MIN, revision: revision + 1, updatedAt: new Date(),
    ...(look && { look }), ...(contentKey && { contentKey }), ...(key !== before.nameKey && { renamedKey: key }) };
  const unset = { draft: "" as const, draftSeo: "" as const, ...(!contentKey && { contentKey: "" as const }), ...(key === before.nameKey && { renamedKey: "" as const }) };
  const after = await savedOnce(() => places().findOneAndUpdate({ ...isPlace, ...live, _id: slug, revision }, { $set: set, $unset: unset }, { returnDocument: "after" }));
  if (!after) throw new HttpError(409, "This page has changed. Reload before editing.");
  return { before, after };
}

// ---------- the way from a country to its areas ----------

export interface PlaceCard {
  slug: string;
  name: string;
  level: Level;
  label?: string;
  /** Where it is, when a place without a page is between */
  parentName?: string;
  /** Pages of places in it */
  inside: number;
}
/** Places of one level that are looked through for one page */
const INSIDE_MAX = 5000;

/** The pages directly inside a place, or the topmost ones. A place without a page is passed through to the places in it. */
export async function placesInside(parent: string | null, max: number): Promise<{ places: PlaceCard[]; total: number }> {
  const shown: Pick<Place, "_id" | "name" | "level" | "label" | "parent">[] = [];
  let parents: (string | null)[] = [parent];
  // No place is deeper than the levels there are
  for (let depth = 0; parents.length && depth < LEVELS.length; depth += 1) {
    const found = await places().find({ ...isPlace, parent: { $in: parents } }, { projection: { name: 1, level: 1, label: 1, parent: 1, published: 1 } }).sort({ name: 1, _id: 1 }).limit(INSIDE_MAX).toArray();
    shown.push(...found.filter(({ published }) => published));
    parents = found.filter(({ published }) => !published).map(({ _id }) => _id);
  }
  const rows = shown.sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level) || a.name.localeCompare(b.name)).slice(0, max);
  const names = await parentNames(rows.filter((row) => row.parent !== parent));
  const counts = new Map((await places().aggregate<{ _id: string; count: number }>([
    { $match: { ...isPlace, ancestors: { $in: rows.map(({ _id }) => _id) }, published: true } }, { $unwind: "$ancestors" }, { $group: { _id: "$ancestors", count: { $sum: 1 } } },
  ]).toArray()).map(({ _id, count }) => [_id, count]));
  const cards = rows.map(({ _id, name, level, label, parent: above }): PlaceCard => {
    const parentName = names.get(above ?? "");
    return { slug: _id, name, level, ...(label && { label }), ...(parentName && above !== parent && { parentName }), inside: counts.get(_id) ?? 0 };
  });
  return { places: cards, total: shown.length };
}

const OPENED_MAX = 2;
const BELOW_MAX = 12;
/** The same for a visitor. One or two places are shown large, with the first places inside each. */
export async function openPlaces(parent: string | null, max: number) {
  const inside = await placesInside(parent, max);
  if (inside.places.length > OPENED_MAX) return inside;
  const below = await Promise.all(inside.places.map((place) => place.inside ? placesInside(place.slug, BELOW_MAX) : undefined));
  return { ...inside, places: inside.places.map((place, index) => ({ ...place, below: below[index]?.places.map(({ slug, name }) => ({ slug, name })) ?? [] })) };
}
