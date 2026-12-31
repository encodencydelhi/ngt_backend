import { test } from "node:test";
import assert from "node:assert/strict";
import { load } from "cheerio";
import { parseHtml } from "../src/secure/seo/audit/crawler.service.ts";
import { rssFeeds } from "../src/secure/media/sources.ts";

test("SEO crawler reads title, canonical, robots and headings from fetched HTML", () => {
  const parsed = parseHtml("/news", {
    requestedUrl: "https://site.example/news",
    finalUrl: "https://site.example/news",
    status: 200,
    headers: {},
    body: '<html lang="en"><head><title>River cleanup</title><link rel="canonical" href="/news"><meta name="description" content="A community cleanup"><meta name="robots" content="index,follow"></head><body><h1>River <span>cleanup</span></h1><a href="/about">About us</a></body></html>',
    transferredBytes: 350,
    uncompressedBytes: 350,
    encoding: "identity",
    ttfbMs: 1,
    totalMs: 2,
    redirects: [],
    httpVersion: "1.1",
  });

  assert.equal(parsed.title, "River cleanup");
  assert.equal(parsed.canonical, "/news");
  assert.equal(parsed.canonicalStatus, "self");
  assert.equal(parsed.indexable, true);
  assert.ok(parsed.h1.includes("River cleanup"));
  assert.ok(parsed.links.some((link) => link.href === "https://site.example/about" && link.anchorText === "About us"));
});

test("media RSS ingestion preserves article and podcast fields", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(
    '<?xml version="1.0"?><rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/"><channel><title>Trust updates</title><item><title>Ganga cleanup</title><link>https://news.example/cleanup</link><description>Community volunteers joined.</description><pubDate>Wed, 24 Dec 2025 10:00:00 GMT</pubDate><media:thumbnail url="https://news.example/cleanup.jpg"/></item><item><title>Episode 4</title><link>https://podcast.example/4</link><enclosure url="https://podcast.example/4.mp3" type="audio/mpeg"/></item></channel></rss>',
    { headers: { "content-type": "application/rss+xml" } },
  );

  try {
    const result = await rssFeeds(["https://feed.example/updates.xml"]);
    assert.equal(result.items.length, 2);
    assert.equal(result.items[0].rawTitle, "Ganga cleanup");
    assert.equal(result.items[0].image, "https://news.example/cleanup.jpg");
    assert.equal(result.items[0].sourceName, "Trust updates");
    assert.equal(result.items[1].platform, "podcast");
    assert.equal(result.items[1].format, "post");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("a page with thousands of nested elements does not stop the HTML parser", () => {
  const $ = load("<a>" + "<div>".repeat(20_000) + "river" + "</div>".repeat(20_000) + "</a>", { xml: true });
  assert.equal($("a:contains('river')").length, 1);
  assert.equal($("a:has(p)").length, 0);
  assert.equal($("a").prop("textContent"), "river");
});
