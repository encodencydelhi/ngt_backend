// Static guards for the rules in AGENTS.md. They read the source, not a running server, so they run in a few milliseconds.
// When one fails, fix the code it points to. Change an expected list in this file only in a reviewed pull request that explains why.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, posix, relative } from "node:path";

const root = join(import.meta.dirname, "..");
// Windows checkouts may use CRLF; compare with LF everywhere
const read = (file: string) => readFileSync(join(root, file), "utf8").replace(/\r\n/g, "\n");
const server = read("server.js");
const sources = [
  "server.js",
  ...readdirSync(join(root, "src/secure"), { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith(".ts"))
    .map(entry => relative(root, join(entry.parentPath, entry.name)).replaceAll("\\", "/")),
].map(file => ({ file, lines: read(file).split("\n") }));

function mountedSources(entry: string, seen = new Set<string>()) {
  if (seen.has(entry)) return seen;
  seen.add(entry);
  const imports = /(?:^|\n)[ \t]*(?:import|export)\s[^;]*?from\s+["'](\.{1,2}\/[^"']+\.(?:js|ts|mjs|cjs))["']|\b(?:require|import)\(\s*["'](\.{1,2}\/[^"']+\.(?:js|ts|mjs|cjs))["']\s*\)/g;
  for (const match of read(entry).matchAll(imports)) {
    mountedSources(posix.join(dirname(entry).replaceAll("\\", "/"), match[1] ?? match[2]), seen);
  }
  return seen;
}

function offenders(pattern: RegExp) {
  return sources.flatMap(({ file, lines }) => lines.flatMap((line, index) => (pattern.test(line) ? [`${file}:${index + 1}  ${line.trim()}`] : [])));
}

function block(start: RegExp) {
  const match = start.exec(server);
  assert.ok(match, "server.js no longer contains " + start);
  return match[1];
}

test("records are archived with deletedAt, never hard-deleted", () => {
  const methods = "deleteOne|deleteMany|findOneAndDelete|findByIdAndDelete|findOneAndRemove|findByIdAndRemove|remove|drop|dropCollection|dropDatabase";
  const hardDelete = new RegExp(String.raw`(?:\.\s*(${methods})|\[\s*["'](${methods})["']\s*\])\s*\(`, "g");
  const found: string[] = [];
  for (const file of new Set([...mountedSources("server.js"), ...sources.map(source => source.file)])) {
    const source = read(file).replace(/^[ \t]*\/\/[^\n]*/gm, "");
    for (const match of source.matchAll(hardDelete)) {
      const line = source.slice(0, match.index).split("\n");
      if (file === "src/models/site_pages/detailPageDefaults.js" && (match[1] ?? match[2]) === "remove"
        && /^\s*\$\("[^"]+"\)$/.test(line.at(-1) ?? "")) continue;
      found.push(file + ":" + line.length + " " + match[0].trim());
    }
  }
  assert.deepEqual(found, [], "Hard delete found. Set deletedAt/deletedBy instead (AGENTS.md → Data rules).");
});

test("no dynamic code execution or $where queries", () => {
  assert.deepEqual(offenders(/\beval\s*\(|\bnew Function\s*\(|\$where/), [], "eval, new Function and $where are forbidden.");
});

test("secure code logs through log.ts, never console", () => {
  assert.deepEqual(offenders(/\bconsole\.(log|info|warn|error|debug|trace)\s*\(/), [], "Use log from src/secure/log.ts.");
});

test("server.js imports no new legacy JavaScript", () => {
  const legacy = [...server.matchAll(/from "\.\/src\/(?:routes|controllers|models|middlewares|utils|config)\/([^"]+)"/g)].map(match => match[1]).sort();
  assert.deepEqual(
    legacy,
    ["about_us/aboutPageRoutes.js", "seo/seo.routes.js", "seo/seoCode.routes.js", "site_pages/sitePageRoutes.js"],
    "New routes are TypeScript routers in src/secure, mounted before the gate (AGENTS.md → Adding an API route).",
  );
});

test("nothing new is mounted after the gate", () => {
  const afterGate = block(/\/\/ Routes\n([\s\S]*?)\n\s*return app;/);
  const mounts = [...afterGate.matchAll(/app\.use\("([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(mounts, ["/api/v1/seo", "/api/v1/about-page", "/api/v1/site-pages", "/api/v1/seo-code"], "Mount new routers before the gate.");
});

test("the gate's pass lists do not grow without review", () => {
  const publicReads = [...block(/const publicReads = new Set\(\[([^\]]*)\]\)/).matchAll(/"([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(publicReads, ["/seo", "/about-page"], "Do not expose legacy reads; write a secure router instead.");
  const cms = block(/const authenticatedCmsRoutes = \[\n([\s\S]*?)\n\];/)
    .split("\n")
    .map(line => line.trim())
    .filter(line => line.startsWith("["));
  assert.deepEqual(
    cms,
    [
      '["PUT", /^\\/about-page\\/section\\/[^/]+$/],',
      '["PUT", /^\\/about-page\\/publish$/],',
      '["POST", /^\\/about-page\\/upload-image$/],',
      '["POST", /^\\/seo\\/create$/],',
      '["POST", /^\\/seo\\/generate$/],',
      '["PUT", /^\\/seo\\/[^/]+$/],',
      '["DELETE", /^\\/seo\\/[^/]+$/],',
      '["GET", /^\\/seo-code$/],',
      '["GET", /^\\/seo-code\\/[^/]+$/],',
      '["POST", /^\\/seo-code\\/create$/],',
      '["PUT", /^\\/seo-code\\/[^/]+$/],',
      '["DELETE", /^\\/seo-code\\/[^/]+$/],',
      '["GET", /^\\/site-pages$/],',
      '["GET", /^\\/site-pages\\/detail-editor\\/[^/]+$/],',
      '["GET", /^\\/site-pages\\/[^/]+\\/defaults$/],',
      '["PUT", /^\\/site-pages\\/[^/]+\\/section\\/[^/]+$/],',
      '["PUT", /^\\/site-pages\\/[^/]+\\/publish$/],',
      '["PUT", /^\\/site-pages\\/[^/]+\\/seo$/],',
      '["POST", /^\\/site-pages\\/[^/]+\\/reset$/],',
    ],
    "A new CMS route belongs in a secure router; change this list only in a reviewed pull request.",
  );
});

test("one Razorpay webhook for every payment", () => {
  const webhooks = offenders(/["'`][^"'`]*\/webhooks?\/[^"'`]*["'`]/);
  assert.equal(webhooks.length, 1, "Register an onPayment handler with createDonations; never add a webhook URL.\n" + webhooks.join("\n"));
  assert.match(webhooks[0], /^server\.js:\d+ .*"\/api\/v1\/payments\/webhooks\/razorpay"/);
});

test("environment files stay out of git", context => {
  assert.match(read(".gitignore"), /^\.env\*$/m, ".gitignore must keep ignoring .env*");
  let tracked: string[];
  try {
    tracked = execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8" }).split("\n");
  } catch {
    context.skip("git is not available");
    return;
  }
  assert.deepEqual(
    tracked.filter(file => /(^|\/)\.env(?!\.example$)/.test(file)),
    [],
    "Remove the .env file from git and rotate every key in it.",
  );
});
