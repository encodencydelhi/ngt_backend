import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { crawlRoutes } from "../src/secure/seo/audit/crawler.service.ts";
import { configureSeoSite } from "../src/secure/seo/audit/seoSite.ts";

test("a page that fails in one busy moment is asked again before the audit calls it broken", async (t) => {
  const asked: Record<string, number> = {};
  const server = createServer((req, res) => {
    const path = req.url ?? "/";
    asked[path] = (asked[path] ?? 0) + 1;
    const status = path === "/down" || (path === "/busy" && asked[path] === 1) ? 500 : path === "/gone" ? 404 : 200;
    res.writeHead(status, { "Content-Type": "text/html" }).end(`<title>Page ${path}</title><h1>Page</h1>`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  configureSeoSite(origin);

  const paths = ["/busy", "/fine", "/down", "/gone"];
  const crawls = await crawlRoutes(origin, paths, { delayMs: 0, retryAfterMs: 0 });
  assert.deepEqual(crawls.map(({ requestedPath, httpStatus }) => [requestedPath, httpStatus]), [["/busy", 200], ["/fine", 200], ["/down", 500], ["/gone", 404]]);
  assert.equal(crawls[0].title, "Page /busy");
  assert.deepEqual(asked, { "/busy": 2, "/fine": 1, "/down": 2, "/gone": 1 });
});
