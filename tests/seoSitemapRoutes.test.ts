import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { publicPages } from "../src/secure/seo/publicPages.ts";
import test from "node:test";
import { crawlsThatFit, type LocationRow, locationSample } from "../src/secure/seo/audit/auditSample.ts";
import { auditPageRoutes, auditSitemapRoutes, sitemapRoutes } from "../src/secure/seo/audit/sitemapRoutes.ts";

const origin = "https://site.example.test";
const entry = (loc: string) => ({ loc, lastmod: null, priority: null, changefreq: null });

test("audit and selector include all 63 sitemap paths in order, including the last three", () => {
  const paths = ["/", ...Array.from({ length: 59 }, (_, i) => "/page-" + i),
    "/refund-policy", "/student-campus-engagement", "/terms"];
  const entries = paths.map(path => entry(origin + path));
  entries.push(entry("invalid"), entry("https://other.example.test/extra"), entry(origin + "/terms/"));
  assert.deepEqual(auditSitemapRoutes(entries, origin).map(route => route.path), paths);
  assert.deepEqual(auditSitemapRoutes([], origin), []);
});

test("the selector and audit share the existing 2000 unique route limit", () => {
  const entries = Array.from({ length: 2001 }, (_, i) => entry(origin + "/" + i));
  assert.equal(auditSitemapRoutes(entries, origin).length, 2000);
});

test("a partial sitemap exposes missing public paths for audit without claiming sitemap membership", () => {
  const routes = auditPageRoutes([entry(origin + "/terms"), entry(origin + "/donate/ann-sewa")], origin);
  assert.equal(routes.filter(row => row.path === "/terms").length, 1);
  assert.equal(routes[1].path, "/donate/ann-sewa");
  assert.ok(routes.some(row => row.path === "/event/punjab-health-wellness-expo" && "inSitemap" in row && !row.inSitemap));
  assert.ok(!routes.some(row => ["/auth/login", "/initiatives/icoa", "/event/grand-master-of-yoga/application"].includes(row.path)));
  assert.deepEqual(auditPageRoutes([], origin), []);
  assert.equal(auditPageRoutes(Array.from({ length: 2001 }, (_, i) => entry(origin + "/" + i)), origin).length, 2000);
});

test("every fixed public template in the release inventory is available before its first crawl", () => {
  const inventory = readFileSync(new URL("../NGT-SEO-ROUTES.csv", import.meta.url), "utf8");
  const paths = inventory.split(/\r?\n/).map(line => line.split(","))
    .filter(([, , policy]) => policy === "Review public indexability").map(([path]) => path);
  assert.deepEqual([...publicPages].sort(), paths.sort());
});

test("thousands of location pages leave every other page its place in the audit", () => {
  const places = Array.from({ length: 5000 }, (_, i) => "/place-" + i);
  const entries = [...places, "/", "/terms"].map((path) => entry(origin + path));
  const routes = auditPageRoutes(entries, origin, { all: new Set(places), chosen: new Set(["/place-7", "/not-in-the-sitemap"]) }).map(({ path }) => path);
  assert.deepEqual(routes.slice(0, 2), ["/", "/terms"]);
  assert.ok(routes.includes("/contact"), "a public page that the sitemap lacks");
  assert.equal(routes.at(-1), "/place-7");
  assert.equal(routes.filter((path) => path.includes("place")).length, 1);
  // Whether a page is in the sitemap is answered for all of them
  assert.equal(sitemapRoutes(entries, origin).length, 5002);
});

test("the location pages of an audit cover every kind of place and every topic, with the pages that link to them", () => {
  const rows: LocationRow[] = [
    { _id: "india", path: "/india", level: "country" }, { _id: "up", path: "/up", level: "state", ancestors: ["india"] },
    ...Array.from({ length: 75 }, (_, i) => ({ _id: "district-" + i, path: "/district-" + i, level: "district", ancestors: ["india", "up"] })),
    ...Array.from({ length: 3000 }, (_, i) => ({ _id: "area-" + i, path: "/area-" + i, level: "locality", ancestors: ["india", "up", "district-" + (i % 75)] })),
  ];
  const places = rows.slice(0, 400);
  for (const topic of Array.from({ length: 40 }, (_, i) => "/topic-" + i)) rows.push(...places.map(({ _id }) => ({ _id: `${topic.slice(1)}-in-${_id}`, path: `${topic}-in-${_id}`, topic, place: _id })));
  const chosen = locationSample(rows);
  const ids = new Set(chosen.map(({ _id }) => _id));
  assert.deepEqual([chosen.length, ids.size], [100, 100]);
  assert.deepEqual(new Set(chosen.flatMap(({ level }) => level ?? [])), new Set(["country", "state", "district", "locality"]));
  assert.equal(new Set(chosen.flatMap(({ topic }) => topic ?? [])).size, 40);
  for (const { ancestors = [], place, _id } of chosen) for (const id of place ? [...ancestors, place] : ancestors) assert.ok(ids.has(id), `${id} links to ${_id}`);
  assert.deepEqual(locationSample([...rows].reverse()).map(({ _id }) => _id), [...ids], "the same pages in every audit");

  assert.deepEqual(locationSample([]), []);
  assert.equal(locationSample(rows.slice(0, 5)).length, 5, "a few pages are all read");
  assert.equal(locationSample(rows.filter(({ topic }) => topic)).length, 100, "also when no place has text of its own yet");
});

test("an audit keeps the pages that fit in one record, and always the page of its report", () => {
  const crawls = ["/", "/a", "/b", "/report"].map((requestedPath) => ({ requestedPath, bodyText: "x".repeat(1000) }));
  assert.equal(crawlsThatFit(crawls, "/report").length, 4);
  assert.deepEqual(crawlsThatFit(crawls, "/report", 2500).map(({ requestedPath }) => requestedPath), ["/", "/report"]);
  assert.deepEqual(crawlsThatFit(crawls, "/report", 10).map(({ requestedPath }) => requestedPath), ["/report"]);
});
