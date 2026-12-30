// Which pages one audit reads and keeps. Location pages are made from one design and there can be thousands of them,
// so an audit reads a part that covers every kind of place and every topic. All other pages of the website are read.
import { BSON } from "mongodb";

/** Location pages read in one audit */
export const LOCATION_PAGES_MAX = 100;
/** MongoDB refuses a document over 16 MB; the report, the link checks and the sitemap are in the same one */
export const CRAWLS_BYTES_MAX = 10 * 2 ** 20;

/** A location page as it is stored. The page of a place has a level, a page about a topic has its place. */
export interface LocationRow { _id: string; path: string; level?: string; topic?: string; place?: string; ancestors?: string[] }

/** One of each group in turn, so that a small group is not hidden behind a large one */
function inTurn<T>(groups: T[][]): T[] {
  const longest = Math.max(0, ...groups.map((group) => group.length));
  return Array.from({ length: longest }, (_, index) => groups.flatMap((group) => index < group.length ? [group[index] as T] : [])).flat();
}
function groupsOf<T>(rows: T[], keyOf: (row: T) => string): T[][] {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(keyOf(row));
    if (group) group.push(row);
    else groups.set(keyOf(row), [row]);
  }
  return [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([, group]) => group);
}

/** The same pages in every audit while nothing changes, so that two reports can be compared */
export function locationSample(rows: LocationRow[], max = LOCATION_PAGES_MAX): LocationRow[] {
  const sorted = [...rows].sort((a, b) => a._id.localeCompare(b._id));
  const byId = new Map(sorted.map((row) => [row._id, row]));
  const chosen = new Map<string, LocationRow>();
  const add = (row: LocationRow | undefined, limit: number) => { if (row && chosen.size < limit) chosen.set(row._id, row); };
  // The places above a place come with it: they hold the links to it
  const homes = inTurn(groupsOf(sorted.filter(({ topic }) => !topic), ({ level }) => level ?? ""));
  const topics = groupsOf(sorted.filter(({ topic }) => topic), ({ topic }) => topic ?? "");
  const addHomes = (limit: number) => { for (const row of homes) for (const id of [...(row.ancestors ?? []), row._id]) add(byId.get(id), limit); };
  addHomes(topics.length ? Math.ceil(max / 4) : max);
  // Of places whose own page is read, because that page links to them. Each topic starts at another place.
  const near = topics.map((group, index) => {
    const known = group.filter(({ place }) => place && chosen.has(place)), pages = known.length ? known : group, start = index % pages.length;
    return [...pages.slice(start), ...pages.slice(0, start)];
  });
  for (const row of inTurn(near)) add(row, max);
  addHomes(max);
  return [...chosen.values()];
}

/** The first pages that fit in one stored audit, always with the page that the report is about */
export function crawlsThatFit<T extends { requestedPath: string }>(crawls: T[], reportRoute: string, bytes = CRAWLS_BYTES_MAX): T[] {
  let size = 0;
  for (const crawl of crawls) if (crawl.requestedPath === reportRoute) size += BSON.calculateObjectSize(crawl);
  return crawls.filter((crawl) => crawl.requestedPath === reportRoute || (size += BSON.calculateObjectSize(crawl)) <= bytes);
}
