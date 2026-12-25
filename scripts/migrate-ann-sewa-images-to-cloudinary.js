/**
 * One-time local CMS migration for Ann Sewa image fields.
 *
 * This script does not upload files. The selected assets already exist in
 * Cloudinary; it replaces legacy local image paths wherever they occur in
 * local Pages & CMS sections through the authenticated API.
 *
 * Dry run:
 *   node scripts/migrate-ann-sewa-images-to-cloudinary.js
 *
 * Apply changes:
 *   $env:ADMIN_AUTHORIZATION = "Bearer <admin-token>"
 *   node scripts/migrate-ann-sewa-images-to-cloudinary.js --apply
 *
 * By default every normal site page is scanned. To limit the run:
 *   $env:SITE_PAGE_KEYS = "home,annSewa"
 *
 * Cookie-authenticated admin sessions are also supported through ADMIN_COOKIE.
 * Never commit or share either credential.
 */

const API_BASE = (process.env.LOCAL_SITE_PAGES_API_BASE || "http://localhost:8000/api/v1").replace(/\/+$/, "");
const apiHost = new URL(API_BASE).hostname;
if (!["localhost", "127.0.0.1", "::1"].includes(apiHost)) {
  throw new Error("Local-only migration: use LOCAL_SITE_PAGES_API_BASE with localhost only.");
}
const requestedPageKeys = (process.env.SITE_PAGE_KEYS || process.env.SITE_PAGE_KEY || "")
  .split(",").map((key) => key.trim()).filter(Boolean);
const apply = process.argv.includes("--apply");
const cloudinaryBase = "https://res.cloudinary.com/dq8fqakjf/image/upload/f_auto,q_auto,c_limit/namo-gange/ann-sewa/";

const legacyImages = {
  "/media/ann-sewa/ann-sewa-bag-poster.jpg": `${cloudinaryBase}ann-sewa-launch-01.jpg`,
  "/media/ann-sewa/ann-sewa-bag-poster.webp": `${cloudinaryBase}ann-sewa-launch-01.jpg`,
  "/media/ann-sewa/ann-sewa-community.jpg": `${cloudinaryBase}ann-sewa-hero-enhanced.png`,
  "/media/ann-sewa/ann-sewa-distribution.jpg": `${cloudinaryBase}ann-sewa-launch-01.jpg`,
  "/media/ann-sewa/ann-sewa-family.jpg": `${cloudinaryBase}ann-sewa-launch-06.jpg`,
  "/media/ann-sewa/ann-sewa-handover.jpg": `${cloudinaryBase}ann-sewa-handover-enhanced.png`,
  "/missions/ann-sewa/hero.webp": `${cloudinaryBase}ann-sewa-hero-enhanced.png`,
  "/missions/ann-sewa-hero.webp": `${cloudinaryBase}ann-sewa-hero-enhanced.png`,
  "/missions/ann-sewa.webp": `${cloudinaryBase}ann-sewa-launch-04.jpg`,
  "/missions/ann-sewa/ann-sewa-logo.webp": `${cloudinaryBase}missions/ann-sewa-logo.webp`,
  "/missions/ann-sewa/hq-household-bag-handover.webp": `${cloudinaryBase}ann-sewa-handover-enhanced.png`,
  "/missions/ann-sewa/empty-bag-delivery.webp": `${cloudinaryBase}ann-sewa-launch-01.jpg`,
  "/missions/ann-sewa/filling-the-bag.webp": `${cloudinaryBase}drive/ann-sewa-drive-26.jpg`,
  "/missions/ann-sewa/bag-collection.webp": `${cloudinaryBase}ann-sewa-handover-enhanced.png`,
  "/missions/ann-sewa/bag-distribution.webp": `${cloudinaryBase}ann-sewa-distribution-enhanced.png`,
  "/missions/ann-sewa/hq-dignity-first.webp": `${cloudinaryBase}ann-sewa-launch-02.jpg`,
  "/missions/ann-sewa/need-assessment.webp": `${cloudinaryBase}ann-sewa-family-enhanced.png`,
  "/missions/ann-sewa/hq-volunteers-packing.webp": `${cloudinaryBase}ann-sewa-launch-04.jpg`,
  "/missions/ann-sewa/ration-store.webp": `${cloudinaryBase}drive/ann-sewa-drive-26.jpg`,
  "/missions/ann-sewa/hq-elderly-support.webp": `${cloudinaryBase}ann-sewa-handover-enhanced.png`,
  "/missions/ann-sewa/families-in-crisis.webp": `${cloudinaryBase}ann-sewa-family-enhanced.png`,
  "/missions/ann-sewa/rice-and-flour.webp": `${cloudinaryBase}ann-sewa-launch-04.jpg`,
  "/missions/ann-sewa/pulses-and-legumes.webp": `${cloudinaryBase}drive/ann-sewa-drive-26.jpg`,
  "/missions/ann-sewa/cooking-essentials.webp": `${cloudinaryBase}drive/ann-sewa-drive-27.jpg`,
  "/missions/ann-sewa/packed-supplies.webp": `${cloudinaryBase}ann-sewa-launch-02.jpg`,
  "/missions/ann-sewa/volunteers-with-bags-hd.webp": `${cloudinaryBase}ann-sewa-launch-03.jpg`,
  "/missions/ann-sewa/join-volunteers-with-bags.webp": `${cloudinaryBase}ann-sewa-distribution-enhanced.png`,
  "/donate/hero-ann-sewa-clean.webp": `${cloudinaryBase}ann-sewa-hero-enhanced.png`,
  "/donate/mission-ann-sewa.webp": `${cloudinaryBase}ann-sewa-launch-04.jpg`,
  "/donate/missions/ann-dry-rations-hero.webp": `${cloudinaryBase}ann-sewa-hero-enhanced.png`,
  "/donate/missions/ann-dry-staples.webp": `${cloudinaryBase}drive/ann-sewa-drive-26.jpg`,
  "/donate/missions/ann-ration-kits.webp": `${cloudinaryBase}ann-sewa-launch-04.jpg`,
  "/donate/missions/ann-ration-distribution.webp": `${cloudinaryBase}ann-sewa-launch-06.jpg`,
  "/donate/missions/ann-sewa-hero-mobile.webp": `${cloudinaryBase}ann-sewa-hero-enhanced.png`,
  "/home/cause-ann.webp": `${cloudinaryBase}ann-sewa-launch-04.jpg`,
  "/home/area-01-hd.webp": `${cloudinaryBase}ann-sewa-launch-04.jpg`,
  "/ourActivities/ann_sewa.webp": `${cloudinaryBase}ann-sewa-launch-04.jpg`,
  "/volunteer/role-ann-sewa.webp": `${cloudinaryBase}ann-sewa-handover-enhanced.png`,
  "/student-campus-engagement/intro-ann-sewa.webp": `${cloudinaryBase}ann-sewa-handover-enhanced.png`,
  "/career/ann-sewa-team-hero.webp": `${cloudinaryBase}ann-sewa-handover-enhanced.png`,
  "/career/ann-sewa-coordinators.webp": `${cloudinaryBase}ann-sewa-launch-06.jpg`,
};

function authorizationHeaders() {
  const authorization = process.env.ADMIN_AUTHORIZATION?.trim() ||
    (process.env.ADMIN_ACCESS_TOKEN?.trim() ? `Bearer ${process.env.ADMIN_ACCESS_TOKEN.trim()}` : "");
  const cookie = process.env.ADMIN_COOKIE?.trim();
  if (!authorization && !cookie) {
    if (!apply) return {};
    throw new Error("Set ADMIN_AUTHORIZATION (or ADMIN_ACCESS_TOKEN) or ADMIN_COOKIE before using --apply.");
  }
  return {
    ...(authorization ? { Authorization: authorization } : {}),
    ...(cookie ? { Cookie: cookie } : {}),
  };
}

function isImageField(key) {
  return /image$/i.test(key) || /(?:photo|portrait|banner|thumbnail)$/i.test(key);
}

function migrateImage(value) {
  if (typeof value !== "string") return value;
  if (legacyImages[value]) return legacyImages[value];
  if (value.startsWith("/media/ann-sewa/")) {
    return `${cloudinaryBase}${value.slice("/media/ann-sewa/".length)}`;
  }
  return value;
}

function migrateValue(value, key = "") {
  if (Array.isArray(value)) return value.map((item) => migrateValue(item));
  if (!value || typeof value !== "object") return isImageField(key) ? migrateImage(value) : value;
  return Object.fromEntries(Object.entries(value).map(([childKey, childValue]) => [
    childKey,
    isImageField(childKey) ? migrateImage(childValue) : migrateValue(childValue, childKey),
  ]));
}

function hasLegacyImage(value, key = "", path = "root", found = []) {
  if (Array.isArray(value)) {
    value.forEach((item, index) => hasLegacyImage(item, "", `${path}[${index}]`, found));
    return found;
  }
  if (!value || typeof value !== "object") {
    if (isImageField(key) && typeof value === "string" && (legacyImages[value] || value.startsWith("/media/ann-sewa/") || value.startsWith("/missions/ann-sewa/"))) {
      found.push(`${path}.${key}=${value}`);
    }
    return found;
  }
  Object.entries(value).forEach(([childKey, childValue]) => hasLegacyImage(childValue, childKey, `${path}.${childKey}`, found));
  return found;
}

async function request(path, options = {}) {
  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: {
      Accept: "application/json",
      ...authorizationHeaders(),
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {}),
    },
  });
  const text = await response.text();
  let body;
  try { body = text ? JSON.parse(text) : {}; } catch { body = { raw: text }; }
  if (!response.ok) {
    throw new Error(`${options.method || "GET"} ${path} failed (${response.status}): ${text.slice(0, 500)}`);
  }
  return body;
}

async function pageKeys() {
  if (requestedPageKeys.length) return requestedPageKeys;
  const listing = await request("/site-pages");
  const keys = (listing?.data || []).map((row) => row?.key).filter(Boolean);
  if (!keys.length) throw new Error("The local Pages & CMS API returned no site-page keys.");
  return keys;
}

async function migratePage(pageKey) {
  let page;
  try {
    page = await request(`/site-pages/${encodeURIComponent(pageKey)}`);
  } catch (error) {
    if (error.message.includes("failed (404)")) {
      console.log(`- ${pageKey}: skipped (not a normal editable site page)`);
      return { changed: 0, skipped: true };
    }
    throw error;
  }
  const sections = page?.data?.sections;
  if (!sections || typeof sections !== "object" || Array.isArray(sections)) {
    console.log(`- ${pageKey}: skipped (no editable sections)`);
    return { changed: 0, skipped: true };
  }

  const changes = Object.entries(sections)
    .map(([sectionKey, section]) => ({ sectionKey, before: section, after: migrateValue(section) }))
    .filter(({ before, after }) => JSON.stringify(before) !== JSON.stringify(after));

  console.log(`- ${pageKey}: ${changes.length} section(s) need migration.`);
  for (const { sectionKey, before, after } of changes) {
    const oldImages = hasLegacyImage(before);
    console.log(`- ${sectionKey}: ${oldImages.length} legacy image field(s)`);
    if (oldImages.length) console.log(`  ${oldImages[0]}`);
    if (apply) {
      await request(`/site-pages/${encodeURIComponent(pageKey)}/section/${encodeURIComponent(sectionKey)}`, {
        method: "PUT",
        body: JSON.stringify(after),
      });
      console.log(`  saved ${sectionKey}`);
    }
  }
  return { changed: changes.length, skipped: false };
}

async function verifyPage(pageKey) {
  const verify = await request(`/site-pages/${encodeURIComponent(pageKey)}`);
  const remaining = hasLegacyImage(verify?.data?.sections || {});
  if (remaining.length) throw new Error(`${pageKey}: verification found ${remaining.length} legacy image field(s): ${remaining[0]}`);
}

async function main() {
  const keys = await pageKeys();
  console.log(`${apply ? "APPLY" : "DRY RUN"}: scanning ${keys.length} local site page(s).`);
  let changedPages = 0;
  let changedSections = 0;
  for (const key of keys) {
    const result = await migratePage(key);
    if (result.changed) changedPages++;
    changedSections += result.changed;
  }
  console.log(`${apply ? "Saved" : "Found"} ${changedSections} section(s) across ${changedPages} page(s).`);
  if (!apply) {
    console.log("No local data was changed. Re-run with --apply to save these sections.");
    return;
  }
  for (const key of keys) {
    try {
      await verifyPage(key);
    } catch (error) {
      if (!error.message.includes("failed (404)")) throw error;
    }
  }
  console.log("Migration verified: no mapped legacy Ann Sewa image URLs remain in local CMS sections.");
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
