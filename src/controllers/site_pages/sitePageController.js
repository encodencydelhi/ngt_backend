import { currentSearchText } from "../../secure/seo/searchText.ts";
import { ihweDates } from "../../secure/ihweSchedule.ts";
import { boeEventProblem, expoHeroProblem } from "../../secure/boeEvent.ts";
import { editorFestivalSections, festivalSectionProblem, publicFestivalSections } from "../../secure/festivalDetails.ts";
import { festivalSchedules, followPageDates } from "../../secure/formSettings.ts";
import { DONATION_POLICY_KEY } from "../../models/site_pages/sitePageDefaultsLegal.js";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { getDetailPageBy, getDetailPageDefaults, isDetailPageKey, listDetailPageDefaults, listDetailPageSummaries, sanitizeDetailHtml } from "../../models/site_pages/detailPageDefaults.js";
import SitePage from "../../models/site_pages/sitePageModel.js";
import AboutPage from "../../models/about_us/aboutPageModel.js";
import {
  PUBLISH_PROTECTED_SITE_PAGE_KEYS,
  SITE_PAGE_DEFAULTS,
  SITE_PAGE_KEYS,
} from "../../models/site_pages/sitePageDefaults.js";
import { originalSlide } from "../../models/site_pages/heroBannerFields.js";
import { AROGYA_FILM_FESTIVAL_PAGE_KEY } from "../../models/site_pages/sitePageDefaultsArogyaFilmFestival.js";
import { AROGYA_SANGOSHTHI_PAGE_KEY } from "../../models/site_pages/sitePageDefaultsArogyaSangoshthi.js";
import { THE_YOGSHALA_EXPO_PAGE_KEY } from "../../models/site_pages/sitePageDefaultsTheYogshalaExpo.js";
import { INDIAN_FOLK_TRIBAL_ART_PAGE_KEY } from "../../models/site_pages/sitePageDefaultsIndianFolkTribalArt.js";
import { ICOA_PAGE_KEY } from "../../models/site_pages/sitePageDefaultsIcoa.js";
import { CHILD_SAFEGUARDING_POLICY_PAGE_KEY, COOKIE_POLICY_PAGE_KEY, GRIEVANCE_REDRESSAL_POLICY_PAGE_KEY, VOLUNTEER_BENEFICIARY_PROTECTION_POLICY_PAGE_KEY } from "../../models/site_pages/sitePageDefaultsPolicies.js";
import { normalize } from "../../secure/validation.ts";
import { HttpError, parse } from "../../secure/http.ts";
import { audit } from "../../secure/store.ts";
import { sanitizeRichHtml } from "../../secure/richHtml.ts";

// Pages whose hidden sections are sent to the public site as { isActive: false } only
const HIDDEN_SECTION_PAGE_KEYS = new Set([INDIAN_FOLK_TRIBAL_ART_PAGE_KEY, ICOA_PAGE_KEY, COOKIE_POLICY_PAGE_KEY, CHILD_SAFEGUARDING_POLICY_PAGE_KEY, VOLUNTEER_BENEFICIARY_PROTECTION_POLICY_PAGE_KEY, GRIEVANCE_REDRESSAL_POLICY_PAGE_KEY]);

const sitePageKeyPattern = /^[a-z][a-zA-Z0-9]{0,30}$/;
const sectionKeyPattern = /^[a-zA-Z][a-zA-Z0-9_]{0,40}$/;

const pageKeySchema = z.string().regex(sitePageKeyPattern);
const sectionKeySchema = z.object({
  sectionKey: z.string().regex(sectionKeyPattern),
});

/** SEO field schema — strict keys, max lengths, Cloudinary-only images, safe links. */
const seoSchema = z.object({
  metaTitle: z.string().max(65).optional(),
  metaDescription: z.string().max(155).optional(),
  metaKeywords: z.string().optional(),
  canonicalUrl: z.string().refine(
    (v) => v === "" || (!v.startsWith("//") && (v.startsWith("https://") || v.startsWith("http://") || v.startsWith("/"))),
    { message: "canonicalUrl must be empty, a URL, or a relative path" },
  ).optional(),
  canonicalTag: z.string().optional(),
  openGraphTags: z.string().optional(),
  ogTitle: z.string().max(65).optional(),
  ogDescription: z.string().max(155).optional(),
  ogImage: z.string().refine(
    (v) => !v || (!v.startsWith("//") && (v.startsWith("https://res.cloudinary.com/") || v.startsWith("/"))),
    { message: "ogImage must be Cloudinary URL or relative path" },
  ).optional(),
  h1Tag: z.string().max(120).optional(),
  breadcrumbName: z.string().max(80).optional(),
  schemaMarkup: z.string().refine((v) => {
    const trimmed = v.trim();
    if (!trimmed) return true;
    try { JSON.parse(trimmed); return true; } catch { return false; }
  }, { message: "schemaMarkup must be valid JSON" }).optional(),
  robotsIndex: z.boolean().optional(),
  robotsFollow: z.boolean().optional(),
}).strict();

/** Fields that hold links; only these schemes are allowed. */
const LINK_FIELDS = new Set([
  "buttonHref", "ctaHref", "primaryCtaTarget", "secondaryCtaTarget",
  "href", "mapUrl", "url", "link", "ctaTarget",
]);
/** Fields that hold image URLs; only Cloudinary or relative / paths are allowed. */
const IMAGE_FIELDS = new Set([
  "image", "backgroundImage", "iconImage", "phoneIcon", "emailIcon", "officeIcon",
  "sendIcon", "mailIcon", "mapImage", "rightImage", "arrowIcon", "portraitImage",
  "ctaIcon", "bannerImage", "photo", "cardImage",
]);

// A backslash is read as "/" by browsers, so "/\evil.com" would leave the site like "//evil.com": refused
const linkSchema = z.string().refine((v) => {
  if (!v) return true;
  if (v.includes("\\")) return false;
  if (v.startsWith("http")) return /^https?:\/\//.test(v);
  if (v.startsWith("//")) return false;
  // "form:visitor" opens one of the page's own dialogs
  return /^\/#?[^ ]*/.test(v) || /^(#|tel:|mailto:)/.test(v) || /^form:[a-z][\w-]*(?::[^<>]*)?$/i.test(v);
}, { message: "Invalid link" });

const imageSchema = z.string().refine((v) => {
  if (!v) return true;
  if (v.startsWith("//") || v.includes("\\")) return false;
  return v.startsWith("https://res.cloudinary.com/") || v.startsWith("/");
}, { message: "Image must be a Cloudinary URL or a relative path" });

const textSchema = (max) => z.string().max(max ?? 500);

const isLinkField = (key) => LINK_FIELDS.has(key) || /(?:Href|Target)$/i.test(key);
// Button and label text whose name only looks like an image field (career application form)
const TEXT_FIELDS = new Set(["profilePhoto", "yourProfilePhoto", "replacePhoto", "uploadPhoto", "checkingYourPhoto"]);
const isImageField = (key) => !TEXT_FIELDS.has(key) &&
  (IMAGE_FIELDS.has(key) || (/(?:image|photo|portrait|banner|thumbnail)$/i.test(key) && !/alt$/i.test(key)));

const fieldValidator = (field) => {
  const key = field.key;
  let base;
  if (field.options) base = z.string().refine((v) => (!field.required && v === "") || field.options.includes(v));
  else if (key === "audioUrl") base = z.string().max(2048).refine((value) =>
    /^\/audio\/[a-z0-9_.-]+\.(mp3|m4a|wav|ogg)$/i.test(value) ||
    /^https:\/\/res\.cloudinary\.com\/[a-z0-9_-]+\/video\/upload\//i.test(value),
    { message: "Use a website audio file or an uploaded Cloudinary recording" });
  else if (field.format === "date") base = z.union([z.iso.date(), z.literal("")]);
  else if (field.format === "indiaDateTime") base = z.union([z.iso.datetime({ offset: true }).refine(value => value.endsWith("+05:30")), z.literal("")]);
  else if (field.format === "slug") base = z.string().max(field.max).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  else if (field.format === "link" || field.format === "https") {
    base = linkSchema.refine((value) => {
      if (!value) return true;
      if (/[\\\s\u0000-\u001f\u007f]/u.test(value)) return false;
      if (field.format === "link" && /^(?:\/|#|mailto:|tel:)/.test(value)) return true;
      const url = URL.parse(value);
      return Boolean(url && !url.username && !url.password &&
        (url.protocol === "https:" || (field.format === "link" && url.protocol === "http:")));
    }, { message: "Invalid link" });
  }
  else if (isImageField(key)) base = imageSchema;
  else if (isLinkField(key)) base = linkSchema;
  else if (field.max) base = textSchema(field.max);
  else base = z.unknown();

  if (field.required) {
    return z.string().refine((value) => value.trim().length > 0, { message: "Required" }).pipe(base);
  }
  return base.optional();
};

/** One entry of a list of plain values: a whole amount, or the list's one field */
const plainValue = ({ plain, fields }) => plain === "number" ? z.number().int().min(1).max(10_000_000) : fieldValidator(fields[0]);

export const sectionSchema = (sectionMeta, strict) => {
  const shape = {
    isActive: z.boolean().optional(),
  };
  for (const field of sectionMeta.fields || []) {
    shape[field.key] = fieldValidator(field);
  }
  const addListShape = (listKey, listMeta) => {
    const itemShape = {};
    for (const itemField of listMeta.fields || []) {
      itemShape[itemField.key] = fieldValidator(itemField);
    }
    let list = z.array(listMeta.plain ? plainValue(listMeta) : strict ? z.strictObject(itemShape) : z.object(itemShape).passthrough());
    if (strict) list = list.min(listMeta.min ?? 0).max(listMeta.max);
    shape[listKey] = listMeta.uniqueField
      ? list.refine((items) => new Set(items.map((item) => normalize(item[listMeta.uniqueField] ?? "").toLowerCase())).size === items.length,
        { message: `${listMeta.label} must have unique ${listMeta.uniqueField === "title" ? "titles" : "IDs"}` }).optional()
      : list.optional();
  };
  if (sectionMeta.items) {
    addListShape("items", sectionMeta.items);
  }
  for (const extra of sectionMeta.extraLists || []) {
    if (extra?.key) addListShape(extra.key, extra);
  }
  let object = strict ? z.strictObject(shape) : z.object(shape).passthrough();
  // Each opening time must come before its closing time (form windows, and the festival's filmmaker registration)
  for (const [opens, closes] of [["opensAt", "closesAt"], ["registrationOpensAt", "registrationClosesAt"]]) {
    if (!shape[opens] || !shape[closes]) continue;
    object = object.refine((data) => !data[opens] || !data[closes] || Date.parse(data[opens]) < Date.parse(data[closes]), {
      path: [closes], message: "The closing time must be after the opening time",
    });
  }
  return object;
};

const clone = (value) => JSON.parse(JSON.stringify(value ?? {}));
const isLocalImagePath = (value) =>
  typeof value === "string" && /^\/[^/].*\.(png|jpe?g|webp|gif|svg|avif)$/i.test(value.trim());
const isCloudinaryUrl = (value) =>
  typeof value === "string" && value.startsWith("https://res.cloudinary.com/");
// Default image URLs that were saved into pages but never existed on Cloudinary (404).
// A page still holding one gets the current default on its next read.
const RETIRED_IMAGE_URLS = new Map([
  ["https://res.cloudinary.com/dq8fqakjf/image/upload/v1796991984/site_pages/defaults/volunteer_icons_ann-sewa.png", ""],
  ["https://res.cloudinary.com/dq8fqakjf/image/upload/v1796991984/site_pages/defaults/volunteer_icons_moksha-sewa.png", ""],
  ["https://res.cloudinary.com/dq8fqakjf/image/upload/v1796991984/site_pages/defaults/volunteer_icons_environment.png", ""],
  ["https://res.cloudinary.com/dq8fqakjf/image/upload/v1796991984/site_pages/defaults/volunteer_icons_health.png", ""],
  ["https://res.cloudinary.com/dq8fqakjf/image/upload/v1796991984/site_pages/defaults/volunteer_icons_learning.png", ""],
  ["https://res.cloudinary.com/dq8fqakjf/image/upload/v1796991984/site_pages/defaults/volunteer_icons_outreach.png", ""],
  ["https://res.cloudinary.com/dq8fqakjf/image/upload/v1797005328/site_pages/defaults/home/tanya-video-card.png", "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797005328/site_pages/defaults/site_pages/defaults/home/tanya-video-card.png"],
  ["https://res.cloudinary.com/dq8fqakjf/image/upload/v1797005329/site_pages/defaults/home/guruji-video-card.jpg", "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797005329/site_pages/defaults/site_pages/defaults/home/guruji-video-card.jpg"],
]);
const isRetiredImage = (currentVal, defaultVal) =>
  typeof currentVal === "string" && RETIRED_IMAGE_URLS.get(currentVal.trim()) === defaultVal;
// Whole lists saved from an earlier default that no longer matches the site. A page whose list
// still equals the retired value exactly (never edited) gets the current default on its next read.
const RETIRED_LIST_DEFAULTS = {
  "siteLayout.navigation.items": JSON.stringify([
    { label: "Home", href: "/" },
    { label: "About Us", href: "/about" },
    { label: "Initiatives", href: "/initiatives" },
    { label: "Events", href: "/activities/events" },
    { label: "Volunteer", href: "/join/volunteer" },
    { label: "Donate", href: "/donate" },
    { label: "Media & Press", href: "/media-press" },
    { label: "Blog", href: "/communication/blog" },
    { label: "Contact", href: "/contact" },
    { label: "Careers", href: "/career" },
  ]),
};
// Hashes of values that earlier versions of sitePageDefaults.js seeded (built from its git history by
// scripts/buildRetiredSiteDefaults.mjs). A stored value matching one was never edited in the admin,
// so it is replaced by the current default; edited content never matches and is left alone.
const RETIRED_DEFAULTS = JSON.parse(
  readFileSync(new URL("../../models/site_pages/retiredDefaults.json", import.meta.url), "utf8"),
);
const valueHash = (value) => createHash("sha1").update(JSON.stringify(value)).digest("hex").slice(0, 16);
const isRetiredDefault = (path, value) =>
  value !== undefined && Array.isArray(RETIRED_DEFAULTS[path]) && RETIRED_DEFAULTS[path].includes(valueHash(value));
const shouldFillOrMigrateImage = (currentVal, defaultVal) =>
  currentVal === undefined ||
  (isLocalImagePath(currentVal) && isCloudinaryUrl(defaultVal)) ||
  isRetiredImage(currentVal, defaultVal);
const normalizeLegacyPageLinks = (value) => {
  if (Array.isArray(value)) return value.map(normalizeLegacyPageLinks);
  if (!value || typeof value !== "object") return value;
  const missionLinks = {
    "/objectives/women-empowerment": "/activities/missions/meri-beti-mera-abhiman",
    "/objectives/health-wellness": "/event/arogya-sangoshthi",
    "/objectives/nature-environment": "/activities/missions/aviral-ganga",
    "/objectives/kala-sanskriti": "/activities/missions/bachchon-ki-rangshala",
  };
  return Object.fromEntries(Object.entries(value).map(([key, child]) => [
    key,
    key === "href" && typeof child === "string" && (missionLinks[child] || child === "/objectives/moksha-sewa" || child === "/initiatives")
      ? (missionLinks[child] || (child === "/initiatives" ? "/activities/missions" : "/activities/missions/moksha-sewa"))
      : normalizeLegacyPageLinks(child),
  ]));
};

/**
 * Header links taken out of the website's own menu. A saved menu drops them too, until an editor saves the menu again:
 * from then on a link the editor adds back stays.
 */
const RETIRED_HEADER_LINKS = new Set(["/support", "/join/memberForm"]);
const withoutRetiredHeaderLinks = (links, previous) => {
  const retired = (link) => link?.dropdownMenu === "GET INVOLVED" && RETIRED_HEADER_LINKS.has(link.href);
  return previous && !previous.some(retired) ? links : links.filter((link) => !retired(link));
};

/**
 * Header links added to the defaults since this page was last saved join an edited list, each at its place in its menu.
 * A link the editor removed was in those earlier defaults (`previous`), so it stays removed.
 */
function addNewHeaderLinks(links, defaults, previous) {
  const menuOf = (link) => String(link?.dropdownMenu ?? "").trim();
  // "All Missions" in a menu and the top-level "MISSIONS" share an address
  const address = (link) => `${menuOf(link) ? "menu" : "top"} ${String(link?.href ?? "").trim().replace(/\/$/, "")}`;
  const known = new Set([...links, ...previous].map(address));
  const result = [...links];
  defaults.forEach((link, index) => {
    const menu = menuOf(link);
    if (known.has(address(link))) return;
    const top = result.findIndex((item) => menu && !menuOf(item) && item?.label === menu);
    const first = result.findIndex((item) => menuOf(item) === menu);
    if (top < 0 && first < 0) return; // The editor removed or renamed this menu
    const earlier = defaults.slice(0, index).filter((item) => menuOf(item) === menu).map(address);
    const after = result.findLastIndex((item) => earlier.includes(address(item)));
    result.splice(after >= 0 ? after + 1 : first >= 0 ? first : top + 1, 0, clone(link));
  });
  return result;
}

const featuredMissionAddress = (item) => normalize(String(item?.href ?? "")).replace(/\/$/, "");

const pageKey = (value) => {
  const result = pageKeySchema.safeParse(value);
  if (!result.success) throw new HttpError(404, "Site page not found");
  return result.data;
};

const actorId = (res) => res.locals.actor?._id?.toString() ?? null;

/**
 * Brings a page up to date with the website's current defaults, in memory only: values never edited in the admin follow
 * the new default. Nothing is written here; a save stores only the part the editor changed (savePart).
 */
export async function syncDocWithDefaults(doc, source = SITE_PAGE_DEFAULTS[doc?.key]) {
  if (!doc || !source) return doc;

  if (isDetailPageKey(doc.key) && (doc.path !== source.path || doc.title !== source.title)) {
    doc.path = source.path;
    doc.title = source.title;
  }
  const nextDef = clone(source.definition);
  const nextDefaults = clone(source.sections);
  // The defaults this page was last synced with: a field still equal to its old default was never
  // edited in the admin, so it follows the new default. Edited fields are never touched.
  const prevDefaults = clone(doc.defaults);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  if (JSON.stringify(doc.definition) !== JSON.stringify(nextDef)) {
    doc.definition = nextDef;
    doc.markModified("definition");
  }
  if (JSON.stringify(doc.defaults) !== JSON.stringify(nextDefaults)) {
    doc.defaults = nextDefaults;
    doc.markModified("defaults");
  }

  const allowedKeys = new Set((nextDef?.sections || []).map((s) => s.key));
  const currentSections = normalizeLegacyPageLinks(
    doc.sections && typeof doc.sections === "object" ? doc.sections : {},
  );
  let sectionsChanged = JSON.stringify(currentSections) !== JSON.stringify(doc.sections || {});

  for (const existingKey of Object.keys(currentSections)) {
    if (!allowedKeys.has(existingKey)) {
      delete currentSections[existingKey];
      sectionsChanged = true;
    }
  }

  for (const sectionMeta of nextDef?.sections || []) {
    const sKey = sectionMeta.key;
    const defSection = nextDefaults[sKey] || { isActive: true };
    if (!currentSections[sKey] || typeof currentSections[sKey] !== "object") {
      currentSections[sKey] = clone(defSection);
      sectionsChanged = true;
    } else {
      const merged = { ...currentSections[sKey] };
      let fieldAdded = false;
      if (doc.key === "home" && sKey === "latestNewsMedia") {
        const aliases = {
          "resourceGalleryTitle": "resourceStrip1Title",
          "resourcePhotosLabel": "resourceStrip1Link1Label",
          "resourcePhotosHref": "resourceStrip1Link1Href",
          "resourceVideosLabel": "resourceStrip1Link2Label",
          "resourceVideosHref": "resourceStrip1Link2Href",
          "resourceDownloadsTitle": "resourceStrip2Title",
          "resourceBrochureLabel": "resourceStrip2Link1Label",
          "resourceBrochureHref": "resourceStrip2Link1Href",
          "resourceNewslettersLabel": "resourceStrip2Link2Label",
          "resourceNewslettersHref": "resourceStrip2Link2Href",
          "resourceExpoTitle": "resourceStrip3Title",
          "resourceExpoStoryLabel": "resourceStrip3Link1Label",
          "resourceExpoStoryHref": "resourceStrip3Link1Href",
          "resourceExpoPhotosLabel": "resourceStrip3Link2Label",
          "resourceExpoPhotosHref": "resourceStrip3Link2Href"
        };
        for (const [legacy, current] of Object.entries(aliases)) {
          if (!Object.hasOwn(merged, legacy)) continue;
          if (merged[legacy] && (!merged[current] || merged[current] === defSection[current])) merged[current] = merged[legacy];
          delete merged[legacy];
          fieldAdded = true;
        }
      }
      if (doc.key === THE_YOGSHALA_EXPO_PAGE_KEY && sKey === "hero" && Object.hasOwn(merged, "illustrationLabel")) {
        delete merged.illustrationLabel;
        fieldAdded = true;
      }
      if (doc.key === DONATION_POLICY_KEY && sKey === "enquiry") {
        // An earlier definition stored these two values under other names. Keep an edited value, drop the old field.
        for (const [oldField, field] of [["organisation", "orgName"], ["emailSubject", "mailtoSubject"]]) {
          if (!Object.hasOwn(merged, oldField)) continue;
          const value = merged[oldField];
          const edited = typeof value === "string" && value.trim() && value.toLowerCase() !== defSection[field].toLowerCase();
          if (edited && (!merged[field] || same(merged[field], defSection[field]))) merged[field] = value;
          delete merged[oldField];
          fieldAdded = true;
        }
      }
      const prevSection = prevDefaults?.[sKey];
      // Still exactly what an editor saved against these very defaults: a value that happens to equal an older default,
      // or a website image chosen over the uploaded one, is the editor's choice
      const editorsChoice = same(prevSection, defSection) && doc.saved?.[sKey] === valueHash(doc.sections[sKey]);
      if (prevSection && typeof prevSection === "object") {
        if (doc.key === AROGYA_SANGOSHTHI_PAGE_KEY) {
          for (const [field, previousValue] of Object.entries(prevSection)) {
            if (!(field in defSection) && field in merged && same(merged[field], previousValue)) {
              delete merged[field];
              fieldAdded = true;
            }
          }
        }
        for (const [k, v] of Object.entries(defSection)) {
          if (k in prevSection && same(merged[k], prevSection[k]) && !same(v, prevSection[k])) {
            merged[k] = clone(v);
            fieldAdded = true;
          }
        }
      }
      for (const [k, v] of Object.entries(defSection)) {
        if (!editorsChoice && !same(merged[k], v) && isRetiredDefault(`${doc.key}.${sKey}.${k}`, merged[k])) {
          merged[k] = clone(v);
          fieldAdded = true;
        }
      }
      for (const [k, v] of Object.entries(defSection)) {
        // The old visit section stored this label and the time together.
        if (doc.key === AROGYA_SANGOSHTHI_PAGE_KEY && sKey === "visitorInfo" &&
            k === "venueTiming" && typeof merged[k] === "string" && /^reporting time\s+/i.test(merged[k])) {
          merged[k] = merged[k].replace(/^reporting time\s+/i, "");
          fieldAdded = true;
        }
        if (merged[k] === undefined || (!editorsChoice && shouldFillOrMigrateImage(merged[k], v))) {
          merged[k] = clone(v);
          fieldAdded = true;
        }
      }
      for (const listKey of Object.keys(defSection)) {
        if (!Array.isArray(merged[listKey]) || !Array.isArray(defSection[listKey])) continue;
        if (!editorsChoice && RETIRED_LIST_DEFAULTS[`${doc.key}.${sKey}.${listKey}`] === JSON.stringify(merged[listKey])) {
          merged[listKey] = clone(defSection[listKey]);
          fieldAdded = true;
          continue;
        }
        const defList = defSection[listKey];
        if (doc.key === "siteLayout" && sKey === "navigation" && listKey === "items") {
          // Links have no id: matching them to the defaults by position, as below, would mix up an edited menu
          const previous = Array.isArray(prevSection?.items) ? prevSection.items : undefined;
          const current = withoutRetiredHeaderLinks(merged.items, previous);
          const links = previous ? addNewHeaderLinks(current, defList, previous) : current;
          if (!same(links, merged.items)) {
            merged.items = links;
            fieldAdded = true;
          }
          continue;
        }
        const featuredMissionList = doc.key === "home" && sKey === "featuredMissions" && listKey === "items";
        if (featuredMissionList && merged.items.length) {
          // Older records without a defaults snapshot predate Ayush Mitra and NGT Farms in this list.
          const previous = Array.isArray(prevSection?.items) ? prevSection.items : defList.filter(({ href }) =>
            href !== "/activities/missions/ayush-mitra" && href !== "/activities/missions/ngt-farms");
          const known = [...previous, ...merged.items];
          const titles = new Set(known.map((item) => normalize(String(item?.title ?? "")).toLowerCase()));
          const links = new Set(known.map(featuredMissionAddress));
          const available = Math.max(0, sectionMeta.items.max - merged.items.length);
          const additions = defList.filter((item) =>
            !titles.has(normalize(item.title).toLowerCase()) && !links.has(featuredMissionAddress(item))).slice(0, available);
          if (additions.length) {
            merged.items = [...merged.items, ...clone(additions)];
            fieldAdded = true;
          }
        }
        const findDefaultItem = (item, index) =>
          defList.find((d) =>
            (item?.id && d?.id && item.id === d.id) ||
            (item?.slug && d?.slug && item.slug === d.slug) ||
            (item?.title && d?.title && item.title === d.title) ||
            (featuredMissionList && d?.href && featuredMissionAddress(item) === featuredMissionAddress(d)),
          ) || (featuredMissionList ? undefined : defList[index]);
        merged[listKey] = merged[listKey].map((item, index) => {
          if (!item || typeof item !== "object") return item;
          let match = findDefaultItem(item, index);
          if (match && doc.key === "home" && sKey === "heroSlider") {
            // A slide gets the banner made for its own subject, not the one of the place it stands in
            const original = originalSlide(item, defList);
            match = { ...match, bannerImage: original?.bannerImage ?? "", bannerMobileImage: original?.bannerMobileImage ?? "", bannerImageAlt: original?.bannerImageAlt ?? "" };
          }
          if (!match) return item;
          let updatedItem = item;
          for (const [ik, iv] of Object.entries(match)) {
            if (!editorsChoice && !same(updatedItem[ik], iv) && isRetiredDefault(`${doc.key}.${sKey}.${listKey}[].${ik}`, updatedItem[ik])) {
              if (updatedItem === item) updatedItem = { ...item };
              updatedItem[ik] = clone(iv);
              fieldAdded = true;
              continue;
            }
            if (updatedItem[ik] === undefined || (!editorsChoice && shouldFillOrMigrateImage(updatedItem[ik], iv))) {
              if (updatedItem === item) updatedItem = { ...item };
              updatedItem[ik] = clone(iv);
              fieldAdded = true;
            }
          }
          return updatedItem;
        });
      }
      if (fieldAdded) {
        currentSections[sKey] = merged;
        sectionsChanged = true;
      }
    }
  }

  // Fill SEO fields that were never set (missing or blank) from the defaults; filled admin values stay
  if (source.seo && Object.keys(source.seo).length) {
    const saved = doc.seo || {};
    const seo = { ...currentSearchText(source.path, saved) };
    let seoFilled = !same(seo, saved);
    for (const [field, value] of Object.entries(source.seo)) {
      const current = seo[field];
      const missing = typeof value === "string" ? value && (current == null || current === "") : current == null;
      const retired = doc.key === AROGYA_SANGOSHTHI_PAGE_KEY && !same(current, value) && isRetiredDefault(`${doc.key}.seo.${field}`, current);
      if (missing || retired) {
        seo[field] = clone(value);
        seoFilled = true;
      }
    }
    if (seoFilled) {
      doc.seo = seo;
      doc.markModified("seo");
    }
  }

  if (doc.seo && isLocalImagePath(doc.seo.ogImage) && isCloudinaryUrl(source.seo?.ogImage)) {
    doc.seo.ogImage = source.seo.ogImage;
    doc.markModified("seo");
  }

  if (sectionsChanged) {
    doc.sections = currentSections;
    doc.markModified("sections");
  }
  return doc;
}

async function seedPage(key, source) {
  const { title, path, sections, seo, definition } = source;
  try {
    await SitePage.updateOne({ key }, {
      $setOnInsert: { key, title, path, sections: clone(sections), defaults: clone(sections),
        seo: clone(seo), publish: {}, definition: clone(definition), updatedBy: null },
    }, { upsert: true });
  } catch (error) {
    if (error?.code !== 11000) throw error;
  }
}

function defaultPage(key, source) {
  const { title, path, sections, seo, definition } = source;
  return new SitePage({ key, title, path, sections: clone(sections), defaults: clone(sections),
    seo: clone(seo), publish: {}, definition: clone(definition), updatedBy: null });
}

// Pages folded into another one. Their stored record stays (no hard delete) but is no longer served or edited.
// "grandMasterYoga" (hero and enquiry copy) duplicated "grandMasterOfYoga", which holds the whole championship page.
const RETIRED_SITE_PAGE_KEYS = new Set(["grandMasterYoga"]);

async function findPage(key, { write = false, sync = false } = {}) {
  if (RETIRED_SITE_PAGE_KEYS.has(key)) throw new HttpError(404, "Site page not found");
  let source = SITE_PAGE_DEFAULTS[key];
  if (isDetailPageKey(key)) {
    source = await getDetailPageDefaults(key);
    if (!source) throw new HttpError(404, "Site page not found");
  }
  let doc = await SitePage.findOne({ key });
  if (!doc && source) {
    if (write) {
      await seedPage(key, source);
      doc = await SitePage.findOne({ key });
    } else {
      doc = defaultPage(key, source);
    }
  }
  if (!doc) throw new HttpError(404, "Site page not found");
  return sync ? syncDocWithDefaults(doc, source) : doc;
}

/**
 * Stores only what this request changed (`set` holds dotted paths). Other sections, and SEO or publish settings the
 * editor did not touch, stay in the record exactly as they were.
 */
async function savePart(doc, set, res) {
  const saved = await SitePage.updateOne({ key: doc.key }, { $set: {
    ...set, title: doc.title, path: doc.path, definition: doc.definition, updatedBy: actorId(res),
  } });
  if (!saved.matchedCount) throw new HttpError(404, "Site page not found");
}

function summary(doc) {
  const sections = doc.sections || {};
  const keys = Object.keys(sections);
  return {
    key: doc.key,
    title: doc.title,
    path: doc.path,
    seo: doc.seo,
    publish: doc.publish,
    updatedAt: doc.updatedAt,
    sectionCount: keys.length,
    activeSectionCount: keys.filter((name) => sections[name]?.isActive !== false)
      .length,
  };
}

function inventoryRow(doc, source, key) {
  const defaults = source?.seo ?? {};
  const seo = { ...defaults, ...(doc?.seo ?? {}) };
  for (const [field, value] of Object.entries(defaults)) {
    if (seo[field] == null || seo[field] === "") seo[field] = value;
  }
  const sectionDefaults = source?.sections ?? {};
  const sections = Object.keys(sectionDefaults).length ? sectionDefaults : doc?.sections ?? {};
  const keys = Object.keys(sections);
  const savedSections = doc?.sections ?? {};
  return {
    key, title: source?.title ?? doc?.title ?? key, path: source?.path ?? doc?.path ?? "", seo,
    publish: doc?.publish ?? {}, updatedAt: doc?.updatedAt ?? null, updatedBy: doc?.updatedBy ?? null,
    sectionCount: keys.length,
    activeSectionCount: keys.filter((name) => sections[name]?.isActive !== false && savedSections[name]?.isActive !== false).length,
  };
}

async function paginatedSitePageInventory(query) {
  const [stored, detailSources, about] = await Promise.all([
    SitePage.aggregate([
      { $match: { key: { $not: /^ui/ } } },
      { $project: {
        key: 1, title: 1, path: 1, seo: 1, publish: 1, updatedAt: 1, updatedBy: 1,
        sectionCount: { $size: { $objectToArray: { $ifNull: ["$sections", {}] } } },
        activeSectionCount: { $size: { $filter: {
          input: { $objectToArray: { $ifNull: ["$sections", {}] } }, as: "section",
          cond: { $ne: ["$$section.v.isActive", false] },
        } } },
      } },
    ]).exec(),
    listDetailPageSummaries(),
    AboutPage.findOne().select("publish status updatedAt updated_by hero whoWeAre chairmansMessage visionMission whatWeDo ourImpact ourJourney leadership mokshaSewa workWithUs").lean(),
  ]);
  const saved = new Map(stored.filter((doc) => !RETIRED_SITE_PAGE_KEYS.has(doc.key)).map((doc) => [doc.key, doc]));
  const sources = new Map(detailSources.map((source) => [source.key, source]));
  for (const [key, source] of Object.entries(SITE_PAGE_DEFAULTS)) sources.set(key, source);
  const rows = new Map();
  for (const [key, doc] of saved) {
    const source = sources.get(key);
    if (isDetailPageKey(key) && !source) continue;
    const row = inventoryRow(doc, source, key);
    if (!source) row.sectionCount = doc.sectionCount ?? 0;
    row.activeSectionCount = doc.activeSectionCount ?? row.activeSectionCount;
    rows.set(key, row);
  }
  for (const key of SITE_PAGE_KEYS) {
    const source = SITE_PAGE_DEFAULTS[key];
    if (source && !RETIRED_SITE_PAGE_KEYS.has(key) && !rows.has(key)) rows.set(key, inventoryRow(null, source, key));
  }
  for (const [key, source] of sources) {
    if (isDetailPageKey(key) && !rows.has(key)) rows.set(key, inventoryRow(null, source, key));
  }
  const aboutSections = ["hero", "whoWeAre", "chairmansMessage", "visionMission", "whatWeDo", "ourImpact", "ourJourney", "leadership", "mokshaSewa", "workWithUs"]
    .filter((key) => about?.[key] && typeof about[key] === "object");
  rows.set("aboutUs", {
    key: "aboutUs", title: "About Namo Gange Trust", path: "/about", seo: {},
    publish: { ...(about?.publish ?? {}), status: about?.publish?.status ?? (about?.status === "Inactive" ? "Draft" : "Published") },
    updatedAt: about?.updatedAt ?? null, updatedBy: about?.updated_by ?? null,
    sectionCount: aboutSections.length, activeSectionCount: aboutSections.length,
  });

  const allRows = [...rows.values()].sort((a, b) => a.key.localeCompare(b.key));
  const page = query.page ?? 1;
  const limit = query.limit ?? 10;
  const needle = query.search?.toLocaleLowerCase() ?? "";
  const scoreOf = (row) => {
    const seo = row.seo ?? {};
    const checks = [Boolean(seo.metaTitle?.trim()), Boolean(seo.metaDescription?.trim()), Boolean(seo.h1Tag?.trim()),
      Boolean(seo.schemaMarkup?.trim()), seo.robotsIndex !== false, row.sectionCount > 0, row.activeSectionCount > 0];
    return Math.round(checks.filter(Boolean).length * 100 / checks.length);
  };
  const statusOf = (row) => row.publish?.status ?? "Published";
  const authorOf = (row) => row.updatedBy?.trim() || "Namo Gange Team";
  const authors = [...new Set(allRows.map(authorOf))].sort((a, b) => a.localeCompare(b));
  const filtered = allRows.filter((row) => {
    const matchesSearch = !needle || `${row.title} ${row.path} ${row.key}`.toLocaleLowerCase().includes(needle);
    const matchesType = !query.pageType || query.pageType === "all" || (query.pageType === "home" ? row.key === "home" : row.key !== "home");
    const matchesStatus = !query.status || query.status === "all" || statusOf(row) === query.status;
    const matchesAuthor = !query.author || query.author === "All Authors" || authorOf(row) === query.author;
    return matchesSearch && matchesType && matchesStatus && matchesAuthor;
  });
  if (query.sort === "title") filtered.sort((a, b) => a.title.localeCompare(b.title));
  if (query.sort === "updated") filtered.sort((a, b) => String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")));
  if (query.sort === "score") filtered.sort((a, b) => scoreOf(a) - scoreOf(b) || a.key.localeCompare(b.key));
  const published = allRows.filter((row) => statusOf(row) === "Published").length;
  const aboutScore = rows.has("aboutUs") ? 14 : 0;
  const seoScoreTotal = allRows.reduce((sum, row) => sum + (row.key === "aboutUs" ? 0 : scoreOf(row)), 0);
  return {
    success: true, count: allRows.length, data: filtered.slice((page - 1) * limit, page * limit),
    pagination: { page, limit, total: filtered.length, pages: Math.max(1, Math.ceil(filtered.length / limit)) },
    stats: { total: allRows.length, published, drafts: allRows.length - published,
      totalSections: allRows.reduce((sum, row) => sum + row.sectionCount, 0), seoScoreTotal, aboutScore, authors },
  };
}

export const listSitePages = async (req, res, next) => {
  try {
    const inventoryQuery = z.strictObject({
      page: z.coerce.number().int().min(1).max(100_000).optional(),
      limit: z.coerce.number().int().min(1).max(100).optional(),
      search: z.string().trim().max(120).optional(),
      pageType: z.enum(["all", "home", "inner"]).optional(),
      status: z.enum(["all", "Published", "Draft"]).optional(),
      author: z.string().trim().max(120).optional(),
      sort: z.enum(["default", "title", "updated", "score"]).optional(),
    });
    const query = parse(inventoryQuery, req.query);
    const paginated = Object.keys(req.query).length > 0;
    if (paginated) return res.json(await paginatedSitePageInventory(query));
    // Retired pages keep their stored record but are no longer listed or synced
    const [docs, details] = await Promise.all([SitePage.find({ key: { $not: /^ui/ } }).sort({ key: 1 }), listDetailPageDefaults()])
      .then(([all, sources]) => [all.filter((doc) => !RETIRED_SITE_PAGE_KEYS.has(doc.key)), sources]);
    const defaultsByKey = new Map(details.map((source) => [source.key, source]));
    const rows = [];
    await Promise.all(docs.map(async (doc) => {
      const source = defaultsByKey.get(doc.key);
      if (isDetailPageKey(doc.key) && !source) return;
      await syncDocWithDefaults(doc, source);
    }));
    const stored = new Map(docs.map((doc) => [doc.key, doc]));
    for (const doc of docs) if (!isDetailPageKey(doc.key)) rows.push(summary(doc));
    for (const key of SITE_PAGE_KEYS) {
      if (!stored.has(key) && !RETIRED_SITE_PAGE_KEYS.has(key) && SITE_PAGE_DEFAULTS[key]) rows.push(summary(defaultPage(key, SITE_PAGE_DEFAULTS[key])));
    }
    for (const source of details) rows.push(summary(stored.get(source.key) ?? source));
    rows.sort((a, b) => a.key.localeCompare(b.key));
    res.json({ success: true, count: rows.length, data: rows });
  } catch (error) {
    next(error);
  }
};

async function sendPage(doc, res, editor = false) {
  const data = doc.toObject();
  delete data.defaults;
  delete data.saved;
  for (const meta of data.definition?.sections ?? []) {
    const section = data.sections?.[meta.key];
    if (!editor && (data.key.startsWith("ui") || HIDDEN_SECTION_PAGE_KEYS.has(data.key)) && section?.isActive === false) {
      data.sections[meta.key] = { isActive: false };
      continue;
    }
    if (section) sanitizeSectionRichText(section, meta);
  }
  if (data.key === AROGYA_FILM_FESTIVAL_PAGE_KEY) {
    data.sections = (editor ? editorFestivalSections : publicFestivalSections)(data.sections, await festivalSchedules());
  }
  if (!editor) {
    if (data.key.startsWith("ui")) delete data.definition;
    delete data.updatedBy;
    delete data.__v;
  }
  res.json({ success: true, data });
}

export const getSitePage = async (req, res, next) => {
  try {
    const key = pageKey(req.params.key);
    if (isDetailPageKey(key)) throw new HttpError(404, "Site page not found");
    const doc = await findPage(key, { sync: true });
    const unpublished = doc.publish?.status === "Draft" || doc.publish?.visibility === "Private";
    const editor = Boolean(res.locals.permissions?.includes("content.read"));
    if (!editor && key.startsWith("ui") && SITE_PAGE_DEFAULTS[key.slice(2)]) {
      const parent = await SitePage.findOne({ key: key.slice(2) }).select("publish").lean();
      if (parent?.publish?.status === "Draft" || parent?.publish?.visibility === "Private") {
        return res.json({ success: true, data: { key, sections: {} } });
      }
    }
    if (unpublished && !editor) {
      return res.json({
        success: true,
        data: { key, path: doc.path, publish: { status: doc.publish.status, visibility: doc.publish.visibility }, sections: {} },
      });
    }
    await sendPage(doc, res, editor);
  } catch (error) {
    next(error);
  }
};

export const getDetailEditorPage = async (req, res, next) => {
  try {
    const key = pageKey(req.params.key);
    if (!isDetailPageKey(key)) throw new HttpError(404, "Site page not found");
    await sendPage(await findPage(key, { sync: true }), res, true);
  } catch (error) {
    next(error);
  }
};

export const getPublicDetailPage = async (req, res, next) => {
  try {
    const { kind, slug } = parse(z.object({
      kind: z.enum(["objective", "initiative", "album"]),
      slug: z.string().max(180).regex(/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/),
    }), req.params);
    const source = await getDetailPageBy(kind, { slug });
    if (!source) throw new HttpError(404, "Site page not found");
    const saved = await SitePage.findOne({ key: source.key });
    const doc = saved ? await syncDocWithDefaults(saved, source) : null;
    if (doc?.publish?.status === "Draft" || doc?.publish?.visibility === "Private") {
      res.json({ success: true, data: { key: source.key, publish: { status: "Draft" }, sections: {} } });
      return;
    }
    const sections = clone(doc?.sections ?? source.sections);
    for (const key of ["content", "photos"]) {
      if (typeof sections[key]?.description === "string") sections[key].description = sanitizeDetailHtml(sections[key].description);
    }
    if (Array.isArray(sections.related?.items)) {
      const paths = sections.related.items.map(item => item.href).filter(href => typeof href === "string" && href.startsWith("/initiatives/"));
      const hidden = paths.length ? new Set((await SitePage.find({ path: { $in: paths },
        $or: [{ "publish.status": "Draft" }, { "publish.visibility": "Private" }] }).select("path").lean()).map(page => page.path)) : new Set();
      sections.related.items = sections.related.items.filter(item => !hidden.has(item.href)).map((item) => ({ ...item, description: sanitizeDetailHtml(item.description) }));
    }
    res.json({ success: true, data: { key: source.key, title: source.title, path: source.path,
      sections, seo: doc?.seo ?? source.seo, publish: doc?.publish ?? {} } });
  } catch (error) {
    next(error);
  }
};

export const getSiteDefaults = async (req, res, next) => {
  try {
    const key = pageKey(req.params.key);
    const doc = await findPage(key, { sync: true });
    res.json({
      success: true,
      data: { sections: doc.defaults || {}, seo: doc.seo || {} },
    });
  } catch (error) {
    next(error);
  }
};

const definitionFor = (doc, sectionKey) => {
  const definition = doc.definition || {};
  return (definition.sections || []).find((s) => s.key === sectionKey) || null;
};

function sanitizeSectionRichText(section, meta) {
  for (const field of meta.fields ?? []) {
    if (field.rich && typeof section[field.key] === "string") section[field.key] = sanitizeRichHtml(section[field.key]);
  }
  for (const listMeta of meta.extraLists ?? []) {
    const listKey = listMeta.key;
    if (!Array.isArray(section[listKey])) continue;
    for (const item of section[listKey]) {
      if (!item || typeof item !== "object") continue;
      for (const field of listMeta.fields ?? []) {
        if (field.rich && typeof item[field.key] === "string") item[field.key] = sanitizeRichHtml(item[field.key]);
      }
    }
  }
  if (Array.isArray(section.items) && meta.items) {
    for (const item of section.items) {
      if (!item || typeof item !== "object") continue;
      for (const field of meta.items.fields ?? []) {
        if (field.rich && typeof item[field.key] === "string") item[field.key] = sanitizeRichHtml(item[field.key]);
      }
    }
  }
}

const validateSectionInput = (doc, sectionKey, input) => {
  const meta = definitionFor(doc, sectionKey);
  if (!meta) throw new HttpError(400, "Unknown section");
  const schema = sectionSchema(meta, PUBLISH_PROTECTED_SITE_PAGE_KEYS.has(doc.key) || ["support", "newsletterConfirm", "newsletterUnsubscribe", "yogaApplicationStatus"].includes(doc.key));
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new HttpError(400, "Invalid section data: " + result.error.issues.map((i) => i.message).join("; "));
  }
  return result.data;
};

export const updateSection = async (req, res, next) => {
  try {
    const key = pageKey(req.params.key);
    const { sectionKey } = parse(sectionKeySchema, req.params);
    const doc = await findPage(key, { write: true, sync: true });
    const existing = (doc.sections || {})[sectionKey];
    const input = validateSectionInput(doc, sectionKey, req.body ?? {});
    const meta = definitionFor(doc, sectionKey);
    const validated = { ...(existing || {}), ...input };
    if (key === "healthWellnessExpo" && sectionKey === "upcomingEvent" && !ihweDates(validated.dates).length) {
      throw new HttpError(400, "Use a valid expo date or a range of up to 31 days, e.g. 19–21 August 2027.");
    }
    const problem = key === AROGYA_FILM_FESTIVAL_PAGE_KEY ? festivalSectionProblem(sectionKey, validated)
      : sectionKey === "hero" && (key === "bharatOrganicExpo" ? boeEventProblem(validated) : expoHeroProblem(key, validated));
    if (problem) throw new HttpError(400, problem);
    sanitizeSectionRichText(validated, meta);
    if (isDetailPageKey(key) && typeof validated.description === "string" && meta.fields.some((field) => field.key === "description" && field.rich)) {
      validated.description = sanitizeDetailHtml(validated.description);
    }
    if (isDetailPageKey(key) && sectionKey === "related" && Array.isArray(validated.items)) {
      validated.items = validated.items.map((item) => ({ ...item, description: sanitizeDetailHtml(item.description) }));
    }
    if (key === "eventLanding" && sectionKey === "directory" && Array.isArray(validated.items)) {
      const slugs = validated.items.map(({ slug }) => slug);
      if (slugs.some((slug) => typeof slug !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) || new Set(slugs).size !== slugs.length) {
        throw new HttpError(400, "Event slugs must be unique and use lowercase letters, numbers and hyphens.");
      }
    }
    const before = JSON.parse(JSON.stringify(existing || {}));
    const after = JSON.parse(JSON.stringify(validated));
    await savePart(doc, {
      [`sections.${sectionKey}`]: after,
      [`defaults.${sectionKey}`]: clone(doc.defaults?.[sectionKey]),
      [`saved.${sectionKey}`]: valueHash(after),
    }, res);
    if (key === AROGYA_FILM_FESTIVAL_PAGE_KEY) await followPageDates(sectionKey, after, res.locals.actor._id);
    await audit(req, "SITE_PAGE_SECTION_UPDATE", "SitePage", key, before, after);
    res.json({ success: true, data: validated });
  } catch (error) {
    if (error instanceof HttpError) return next(error);
    next(error);
  }
};

export const updatePublish = async (req, res, next) => {
  try {
    const key = pageKey(req.params.key);
    const doc = await findPage(key, { write: true, sync: true });
    const merged = { ...(doc.publish || {}), ...(req.body ?? {}) };
    const publishSchema = z.object({
      status: z.enum(["Published", "Draft"]).optional(),
      visibility: z.enum(["Public", "Private"]).optional(),
      publishedAt: z.string().optional(),
      author: z.string().optional(),
      showInNavigation: z.boolean().optional(),
      menuOrder: z.number().int().optional(),
      featuredImage: imageSchema.optional(),
    }).strict();
    const result = publishSchema.safeParse(merged);
    if (!result.success) throw new HttpError(400, "Invalid publish data: " + result.error.issues.map((i) => i.message).join("; "));
    const publish = result.data;
    const before = JSON.parse(JSON.stringify(doc.publish || {}));
    await savePart(doc, { publish }, res);
    await audit(req, "SITE_PAGE_PUBLISH_UPDATE", "SitePage", key, before, publish);
    res.json({ success: true, data: publish });
  } catch (error) {
    if (error instanceof HttpError) return next(error);
    next(error);
  }
};

export const resetSitePage = async (req, res, next) => {
  try {
    const key = pageKey(req.params.key);
    const doc = await findPage(key, { write: true, sync: true });
    const before = JSON.parse(JSON.stringify(doc.sections || {}));
    const sections = clone(doc.defaults || {});
    const after = JSON.parse(JSON.stringify(sections));
    await savePart(doc, { sections, defaults: clone(doc.defaults), saved: {} }, res);
    await audit(req, "SITE_PAGE_RESET", "SitePage", key, before, after);
    res.json({ success: true, data: sections });
  } catch (error) {
    if (error instanceof HttpError) return next(error);
    next(error);
  }
};

export const updateSeo = async (req, res, next) => {
  try {
    const key = pageKey(req.params.key);
    const doc = await findPage(key, { write: true, sync: true });
    const input = parse(seoSchema, req.body ?? {});
    const before = JSON.parse(JSON.stringify(doc.seo || {}));
    const seo = { ...before, ...input };
    await savePart(doc, { seo }, res);
    await audit(req, "SITE_PAGE_SEO_UPDATE", "SitePage", key, before, seo);
    res.json({ success: true, data: seo });
  } catch (error) {
    if (error instanceof HttpError) return next(error);
    next(error);
  }
};
