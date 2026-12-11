import { hostname } from "node:os";
import { ObjectId, type UpdateFilter } from "mongodb";
import { database } from "../store.ts";
import type { IMediaFeedSettings, IMediaPost } from "./model.ts";
import {
  DEFAULT_AI_INSTRUCTIONS, DEFAULT_BLOCKED_SOURCES, DEFAULT_BRAND_TERMS, DEFAULT_BUSINESS_OUTLETS, DEFAULT_CHANNELS, DEFAULT_NEWSPAPER_OUTLETS,
  DEFAULT_OTHER_BRAND_TERMS, DEFAULT_SEARCH_QUERIES, DEFAULT_TV_OUTLETS,
} from "./text.ts";

/*
 * Where the Media Feed lives: one document per item (ngt_media_posts) and one settings document (ngt_media_settings,
 * _id "feed"). Every change is one atomic update, so a sync and an admin editing at the same time never overwrite each
 * other. Nothing is ever hard-deleted: a removed item gets deletedAt and is left out of every read.
 */

type StoredSettings = IMediaFeedSettings & { _id: string };

export const posts = () => database().collection<IMediaPost>("ngt_media_posts");
const settings = () => database().collection<StoredSettings>("ngt_media_settings");
const FEED = "feed";
const live = { deletedAt: null };

export async function mediaIndexes() {
  await Promise.all([
    posts().createIndex({ key: 1 }),
    posts().createIndex({ status: 1, deletedAt: 1 }),
  ]);
}

export const DEFAULT_FEED_SETTINGS: IMediaFeedSettings = {
  enabled: true,
  intervalHours: 6,
  brandTerms: DEFAULT_BRAND_TERMS,
  otherBrandTerms: DEFAULT_OTHER_BRAND_TERMS,
  searchQueries: DEFAULT_SEARCH_QUERIES,
  blockedTerms: [],
  blockedSources: DEFAULT_BLOCKED_SOURCES,
  youtubeChannels: DEFAULT_CHANNELS,
  sources: { youtubeChannels: true, youtubeSearch: true, googleNews: true, bingNews: true, instagram: true, facebook: true, reddit: true, podcasts: true, rss: true },
  rssFeeds: [],
  tvOutlets: DEFAULT_TV_OUTLETS,
  businessOutlets: DEFAULT_BUSINESS_OUTLETS,
  newspaperOutlets: DEFAULT_NEWSPAPER_OUTLETS,
  // nothing goes on the website until an admin approves it
  autoPublishOfficial: false,
  autoPublishMentions: false,
  maxAgeDays: 730,
  ai: { enabled: true, instructions: DEFAULT_AI_INSTRUCTIONS, version: 1, history: [], lessons: [] },
  runs: [],
};

/*
 * The settings are read on nearly every media request (and every second or two while the admin waits for a sync),
 * so a copy is kept: a change made through this server drops it at once; a change made elsewhere (a sync on another
 * machine) arrives within SETTINGS_FRESH_MS through a refresh in the background. The sync's lease never uses it.
 */
const SETTINGS_FRESH_MS = 10_000;
let settingsCopy: { at: number; value: IMediaFeedSettings } | null = null;
let settingsLoading: Promise<IMediaFeedSettings> | null = null;

function loadFeedSettings(): Promise<IMediaFeedSettings> {
  settingsLoading ??= readFeedSettingsFromDatabase()
    .then((value) => { settingsCopy = { at: Date.now(), value }; return value; })
    .finally(() => { settingsLoading = null; });
  return settingsLoading;
}

/** The feed's settings (written with the defaults the first time); each caller gets its own copy */
export async function readFeedSettings(): Promise<IMediaFeedSettings> {
  if (!settingsCopy) return structuredClone(await loadFeedSettings());
  if (Date.now() - settingsCopy.at > SETTINGS_FRESH_MS) void loadFeedSettings().catch(() => undefined);
  return structuredClone(settingsCopy.value);
}

/** Drops the kept settings (tests that write to the collection directly) */
export function forgetFeedSettings(): void {
  settingsCopy = null;
}

async function readFeedSettingsFromDatabase(): Promise<IMediaFeedSettings> {
  const saved = await settings().findOne({ _id: FEED });
  if (saved) {
    const { _id, ...rest } = saved;
    return { ...DEFAULT_FEED_SETTINGS, ...rest, sources: { ...DEFAULT_FEED_SETTINGS.sources, ...rest.sources }, ai: { ...DEFAULT_FEED_SETTINGS.ai, ...rest.ai } };
  }
  await settings().updateOne({ _id: FEED }, { $setOnInsert: { ...DEFAULT_FEED_SETTINGS } }, { upsert: true }).catch((error: unknown) => {
    if (!(typeof error === "object" && error && "code" in error && error.code === 11000)) throw error;
  });
  return structuredClone(DEFAULT_FEED_SETTINGS);
}

/** Changes some settings fields ("ai.instructions", "lastRun", …); `extra` adds other operators ($push …) */
export async function setFeedSettings(set: Record<string, unknown>, extra: UpdateFilter<StoredSettings> = {}): Promise<void> {
  await readFeedSettings();
  const update: UpdateFilter<StoredSettings> = { ...extra };
  if (Object.keys(set).length) update.$set = set as UpdateFilter<StoredSettings>["$set"];
  await settings().updateOne({ _id: FEED }, update);
  settingsCopy = null;
}

/** This server process ("host:pid"): written with the lease, so a lease left by a process that stopped can be taken */
const ME = `${hostname()}:${process.pid}`;

/**
 * Takes the "a sync is running" lease; false when another sync holds it. A lease left behind by a process on this
 * machine that has stopped (a restart in the middle of a sync) does not block the next one.
 */
export async function takeLease(ms: number): Promise<boolean> {
  const now = new Date();
  await readFeedSettings();
  const doc = await settings().findOne({ _id: FEED }, { projection: { runningBy: 1 } });
  const holder = doc?.runningBy;
  const free: object[] = [{ runningUntil: { $exists: false } }, { runningUntil: null }, { runningUntil: { $lt: now } }];
  if (holderGone(holder)) free.push({ runningBy: holder });
  const res = await settings().updateOne({ _id: FEED, $or: free }, { $set: { runningUntil: new Date(now.getTime() + ms), runningBy: ME } });
  settingsCopy = null;
  return res.modifiedCount === 1;
}

function holderGone(holder: string | undefined): boolean {
  const [host, pid] = (holder ?? "").split(":");
  return Boolean(holder && host === hostname() && Number(pid) !== process.pid && !processAlive(Number(pid)));
}

/** Whether a sync is running now (a lease left by a stopped process does not count) */
export function syncRunning(s: Pick<IMediaFeedSettings, "runningUntil" | "runningBy">): boolean {
  return Boolean(s.runningUntil && new Date(s.runningUntil).getTime() > Date.now() && !holderGone(s.runningBy));
}

function processAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

const objectId = (id: string) => (ObjectId.isValid(id) && /^[a-f\d]{24}$/i.test(id) ? new ObjectId(id) : null);

/*
 * All saved items, kept in memory. Reading every item from the database is slow (the admin list and the sync need
 * all of them), so the list is read once and kept: a change made through this server updates only the item changed;
 * changes made elsewhere (another server, another developer's machine) arrive when the copy is refreshed in the
 * background, at most POSTS_FRESH_MS after it was read. A caller never waits for a refresh once a copy exists.
 */
const POSTS_FRESH_MS = 60_000;
let postsCopy: { at: number; list: IMediaPost[] } | null = null;
let postsLoading: Promise<IMediaPost[]> | null = null;

function loadPosts(): Promise<IMediaPost[]> {
  postsLoading ??= posts().find(live).toArray()
    .then((list) => { postsCopy = { at: Date.now(), list }; return list; })
    .finally(() => { postsLoading = null; });
  return postsLoading;
}

/** Puts one item's current state (or its removal) into the kept copy */
async function refreshPost(_id: ObjectId): Promise<void> {
  if (!postsCopy) return;
  const fresh = await posts().findOne({ _id, ...live });
  if (!postsCopy) return;
  // in its place: the list's order is the order items were saved in
  const list = fresh ? postsCopy.list.map((p) => (p._id.equals(_id) ? fresh : p)) : postsCopy.list.filter((p) => !p._id.equals(_id));
  if (fresh && !postsCopy.list.some((p) => p._id.equals(_id))) list.push(fresh);
  postsCopy = { ...postsCopy, list };
}

/** Drops the kept copy: the next read comes from the database (tests that write to the collection directly) */
export function forgetPosts(): void {
  postsCopy = null;
}

/** Reads the items at server start, so the first admin visit does not wait for them */
export function warmPosts(): void {
  void loadPosts().catch(() => undefined);
}

export async function readPosts(): Promise<IMediaPost[]> {
  if (!postsCopy) return [...(await loadPosts())];
  if (Date.now() - postsCopy.at > POSTS_FRESH_MS) void loadPosts().catch(() => undefined);
  return [...postsCopy.list];
}

/** Only what the website shows: published and not removed (uses the status+deletedAt index, so the
 * public feed never pulls the review queue across the network). */
export async function readPublishedPosts(): Promise<IMediaPost[]> {
  return posts().find({ status: "published", ...live }).toArray();
}

/** Only the keys (the sync's last duplicate check): a few bytes per item instead of the whole item */
export async function readPostKeys(): Promise<Set<string>> {
  const rows = await posts().find(live, { projection: { _id: 0, key: 1 } }).toArray();
  return new Set(rows.map((r) => r.key as string));
}

/** Items matching a filter (the link check reads only the items it can check, not the review queue) */
export async function readPostsWhere(filter: Record<string, unknown>): Promise<IMediaPost[]> {
  return posts().find({ ...filter, ...live }).toArray();
}

export async function readPost(id: string): Promise<IMediaPost | undefined> {
  const _id = objectId(id);
  return _id ? (await posts().findOne({ _id, ...live })) ?? undefined : undefined;
}

export async function pushPosts(docs: Partial<IMediaPost>[]): Promise<void> {
  if (!docs.length) return;
  const now = new Date();
  const rows = docs.map((p) => ({ ...p, _id: new ObjectId(), createdAt: now, updatedAt: now, deletedAt: null }) as IMediaPost);
  await posts().insertMany(rows);
  if (postsCopy) postsCopy = { ...postsCopy, list: [...postsCopy.list, ...rows] };
}

/** Changes one item; false when it no longer exists */
export async function setPost(id: string, set: Record<string, unknown>, unset: string[] = []): Promise<boolean> {
  const _id = objectId(id);
  if (!_id) return false;
  const update: UpdateFilter<IMediaPost> = { $set: { ...set, updatedAt: new Date() } };
  if (unset.length) update.$unset = Object.fromEntries(unset.map((k) => [k, ""]));
  const res = await posts().updateOne({ _id, ...live }, update);
  if (res.matchedCount === 1) await refreshPost(_id);
  return res.matchedCount === 1;
}

/** +n on an item's counters (engagement) */
export async function incPost(id: string, inc: Record<string, number>): Promise<void> {
  const _id = objectId(id);
  if (!_id) return;
  const res = await posts().updateOne({ _id, ...live }, { $inc: inc });
  // the same counters in the kept copy (no read back: a visitor's click must stay cheap)
  if (res.matchedCount !== 1 || !postsCopy) return;
  postsCopy = { ...postsCopy, list: postsCopy.list.map((p) => (p._id.equals(_id) ? withIncrements(p, inc) : p)) };
}

function withIncrements(post: IMediaPost, inc: Record<string, number>): IMediaPost {
  // copies only the objects on each counter's path, so the rest of the item (ids, dates) stays as it is
  const copy = { ...post } as unknown as Record<string, unknown>;
  for (const [path, n] of Object.entries(inc)) {
    const keys = path.split(".");
    let at = copy;
    for (const k of keys.slice(0, -1)) {
      const inner = at[k];
      at[k] = inner && typeof inner === "object" ? { ...(inner as Record<string, unknown>) } : {};
      at = at[k] as Record<string, unknown>;
    }
    const last = keys[keys.length - 1];
    at[last] = (typeof at[last] === "number" ? (at[last] as number) : 0) + n;
  }
  return copy as unknown as IMediaPost;
}

/** Removes an item from the feed: it is kept, marked deleted (and hidden), never erased */
export async function pullPost(id: string, by?: ObjectId): Promise<void> {
  const _id = objectId(id);
  if (!_id) return;
  await posts().updateOne({ _id, ...live }, { $set: { deletedAt: new Date(), deletedBy: by ?? null, status: "hidden", pinned: false, featured: false, updatedAt: new Date() } });
  await refreshPost(_id);
}
