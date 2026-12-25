import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { publicPages } from "../src/secure/seo/publicPages.ts";
import test from "node:test";
import { auditPageRoutes, auditSitemapRoutes } from "../src/secure/seo/audit/sitemapRoutes.ts";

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
