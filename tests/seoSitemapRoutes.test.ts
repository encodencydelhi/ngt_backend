import assert from "node:assert/strict";
import test from "node:test";
import { auditSitemapRoutes } from "../src/secure/seo/audit/sitemapRoutes.ts";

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
