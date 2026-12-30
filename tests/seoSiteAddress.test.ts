import assert from "node:assert/strict";
import { test } from "node:test";
import { buildCanonicalizationTest } from "../src/secure/seo/audit/reportBuilder.service.ts";
import { OUR_CHECKS } from "../src/secure/seo/audit/semrushOurChecks.ts";
import { isSubdomain } from "../src/secure/seo/audit/siteChecks.service.ts";

test("a missing www address is an issue on a main domain and not on a subdomain", () => {
  for (const [host, expected] of [
    ["example.org", false], ["www.example.org", false], ["example.co.in", false], ["www.example.co.in", false],
    ["web.example.org", true], ["web.example.co.in", true],
  ] as const) assert.equal(isSubdomain(host), expected, host);

  const report = (host: string, www: { wwwStatus: number | null; wwwNeeded?: boolean }) => {
    const siteChecks = { canonicalization: { apexStatus: 200, wwwRedirectsToApex: false, wwwError: "ENOTFOUND", ...www }, headers: { cdnIndicators: [] } } as never;
    return [buildCanonicalizationTest(siteChecks, host).status, OUR_CHECKS[10]?.({ siteChecks } as never)?.found];
  };
  assert.deepEqual(report("web.example.org", { wwwStatus: null, wwwNeeded: false }), ["passed", 0]);
  assert.deepEqual(report("example.org", { wwwStatus: null, wwwNeeded: true }), ["failed", 1]);
  assert.deepEqual(report("example.org", { wwwStatus: null }), ["failed", 1], "an audit saved before this check");
  assert.equal(report("web.example.org", { wwwStatus: 200, wwwNeeded: false })[0], "warning", "the same site on two addresses");
});
