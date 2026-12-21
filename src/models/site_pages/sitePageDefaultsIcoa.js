// Shared with ngt_frontend/components/missions/icoa/icoaContent.json (byte-identical)
import sections from "./icoaContent.json" with { type: "json" };

export const ICOA_PAGE_KEY = "icoa";
const title = "International Council of AYUSH (ICOA)";
const path = "/activities/missions/icoa";
const description = "Explore ICOA lifetime membership, AYUSH training, career support, research partnerships and industry networking with Namo Gange Trust.";

// Form keys handled by POST /icoa/submissions; the forms themselves are validated in src/secure/icoaForms.json
const formKeys = ["membership", "partnership", "learning", "trade", "general"];
// In-page sections a quick link may scroll to
const anchorTargets = ["about", "purpose", "systems", "focus", "learning", "global", "connect", "audience", "membership", "partners", "industry", "gallery", "faq", "join"];
const bodyFields = new Set(["lead", "text", "answer"]);
const editableLists = {
  faqs: { label: "Questions and answers", addLabel: "Add question", max: 20, uniqueField: "question" },
  learning: { label: "Points", addLabel: "Add point", max: 6, uniqueField: "title" },
  support: { label: "Points", addLabel: "Add point", max: 6, uniqueField: "title" },
  membership: { label: "Points", addLabel: "Add point", max: 6, uniqueField: "title" },
  research: { label: "Points", addLabel: "Add point", max: 6, uniqueField: "title" },
  industry: { label: "Points", addLabel: "Add point", max: 6, uniqueField: "title" },
};
const sectionNames = { quickLinks: "Quick Links" };

const isImageKey = (key) => /^(?:image|\w+Image)$/.test(key);
const isAltKey = (key) => /^(?:imageAlt|\w+ImageAlt)$/.test(key);

function field(key) {
  if (key === "form") return { key, options: formKeys, required: true };
  if (key === "target") return { key, options: anchorTargets, required: true };
  if (isImageKey(key)) return { key, required: true };
  return { key, max: bodyFields.has(key) ? 900 : 250, required: !isAltKey(key) };
}

function listDefinition(key, items) {
  const editable = editableLists[key];
  const first = items[0];
  return {
    label: editable?.label ?? (key === "about" ? "Facts" : key === "quickLinks" ? "Links" : "Cards"),
    addLabel: editable?.addLabel ?? "Add item",
    canAdd: Boolean(editable),
    min: editable ? 1 : items.length,
    max: editable?.max ?? items.length,
    uniqueField: editable?.uniqueField ?? (Object.hasOwn(first, "form") ? "form" : Object.hasOwn(first, "title") ? "title" : "label"),
    fields: Object.keys(first).map(field),
  };
}

export const ICOA_PAGE_DEFAULT = {
  title,
  path,
  sections,
  seo: {
    metaTitle: title + " | Namo Gange Trust",
    metaDescription: description,
    h1Tag: title,
    breadcrumbName: title,
    ogTitle: title + " | Namo Gange Trust",
    ogDescription: description,
    ogImage: sections.hero.image,
    robotsIndex: true,
    robotsFollow: true,
  },
  definition: {
    key: ICOA_PAGE_KEY,
    title,
    path,
    sections: Object.entries(sections).map(([key, section], index) => ({
      key,
      name: String(index + 1).padStart(2, "0") + ". " + (key === "hero" ? title : section.eyebrow ?? sectionNames[key] ?? title),
      fields: Object.keys(section).filter((fieldKey) => fieldKey !== "items" && fieldKey !== "isActive").map(field),
      items: section.items ? listDefinition(key, section.items) : null,
    })),
  },
};
