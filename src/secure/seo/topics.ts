import { database, live } from "../store.ts";
import { type CmsPage, type CmsSource, listSeoPages } from "./generate.ts";

export const TOPIC_GROUPS = ["mission", "event", "donate", "blog", "page"] as const;
export type TopicGroup = (typeof TOPIC_GROUPS)[number];
/** A page of the website that a place can have a page for */
export interface Topic {
  path: string;
  title: string;
  group: TopicGroup;
  /** The page's own hero picture and its text for search engines, shown on the cards of the location pages */
  picture?: string;
  about?: string;
  /** Another photo of the page, for beside the text */
  photo?: string;
}
export type Topics = ReadonlyMap<string, Topic>;
/** "fresh" waits for the present list, for staff who make pages from it. "known" gives the last list at once and reads a new one behind it, for the names in a list. */
export type ReadTopics = (need?: "fresh" | "known") => Promise<Topics>;

const GROUPS = [["mission", /^\/activities\/missions\/[^/]+$/], ["event", /^\/event\/[^/]+$/], ["donate", /^\/donate\/[^/]+$/]] as const;
// The home page of a place is the page of the place itself; a policy is the same everywhere
const NOT_A_TOPIC = /^\/$|policy$|^\/terms$/;
const POSTS_MAX = 1000;
const TOPICS_AGE = 60_000;
/** Until then a visitor gets the last list at once while a new one is read */
const TOPICS_KEPT = 5 * 60_000;
const isValues = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const isSlug = (value: unknown): value is string => typeof value === "string" && value.length <= 180 && /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/.test(value);
const titleOf = (value: unknown) => typeof value === "string" ? value.trim() : "";
const ABOUT_MAX = 170;
/** A photo that can stand behind a heading, which a logo cannot */
const pictureOf = (value: unknown) => typeof value === "string" && /^(?:https:\/)?\/[^/\s]\S*$/.test(value) && !/logo[^/]*$/i.test(value) ? value : undefined;
const extras = (hero: unknown, about: unknown, other?: unknown) => {
  const photo = pictureOf(other), picture = pictureOf(hero) ?? photo, text = titleOf(about).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  return { ...(picture && { picture }), ...(text && text.length <= ABOUT_MAX && { about: text }), ...(photo && photo !== picture && { photo }) };
};

/** Posts of the blog, and the stories kept in the CMS page blogDetail */
async function blogTopics(source: CmsSource): Promise<Topic[]> {
  const [posts, saved] = await Promise.all([
    database().collection<{ title?: string; slug?: string; image?: string; excerpt?: string }>("blogs")
      .find({ ...live, $or: [{ status: { $in: ["Active", "active"] } }, { status: { $exists: false } }] }, { projection: { _id: 0, title: 1, slug: 1, image: 1, excerpt: 1 } })
      .sort({ publishedAt: -1, createdAt: -1 }).limit(POSTS_MAX).toArray(),
    database().collection<CmsPage & { key: string }>("ngt_site_pages").findOne({ key: "blogDetail" }, { projection: { sections: 1, publish: 1 } }),
  ]);
  const topics: Topic[] = posts.flatMap(({ title, slug, image, excerpt }) => isSlug(slug) && titleOf(title) ? [{ path: "/blog/" + slug, title: titleOf(title), group: "blog", ...extras(image, excerpt) }] : []);
  const articles = (saved?.sections ?? source.defaults.blogDetail?.sections)?.articles;
  if (saved?.publish?.status === "Draft" || saved?.publish?.visibility === "Private" || !isValues(articles) || articles.isActive === false) return topics;
  for (const item of Array.isArray(articles.items) ? articles.items : []) {
    if (!isValues(item) || !isSlug(item.slug) || !titleOf(item.title) || item.status !== "Published" || item.visibility === "Private") continue;
    topics.push({ path: "/communication/blog/" + item.slug, title: titleOf(item.title), group: "blog", ...extras(item.image, item.cardText) });
  }
  return topics;
}

/** Everything the website shows now, so a new mission, event or post can be chosen without a change here. One list is shared, and read again after a minute. */
export function topicReader(source: CmsSource): ReadTopics {
  let known: { topics: Topics; readAt: number } | undefined;
  let reading: Promise<Topics> | undefined;
  const read = async () => {
    const [pages, posts] = await Promise.all([listSeoPages(source, { withLocations: false }), blogTopics(source)]);
    const topics = new Map<string, Topic>();
    for (const { path, title, picture, photo, seo, hidden } of pages) {
      if (hidden || NOT_A_TOPIC.test(path)) continue;
      topics.set(path, { path, title, group: GROUPS.find(([, pattern]) => pattern.test(path))?.[0] ?? "page", ...extras(picture, seo.metaDescription, photo) });
    }
    for (const post of posts) topics.set(post.path, post);
    known = { topics, readAt: Date.now() };
    return topics;
  };
  return async (need) => {
    const age = known ? Date.now() - known.readAt : Infinity;
    if (known && age < TOPICS_AGE) return known.topics;
    reading ??= read().finally(() => { reading = undefined; });
    if (!known || need === "fresh" || (need !== "known" && age > TOPICS_KEPT)) return reading;
    // A failed read is tried again by the next visitor
    reading.catch(() => {});
    return known.topics;
  };
}
