import { extraList } from "./extraList.js";
import sections from "./aviralGangaContent.json" with { type: "json" };

export const AVIRAL_GANGA_PAGE_KEY = "aviralGanga";
const title = "Aviral Ganga";
const path = "/activities/missions/aviral-ganga";
const description = "Aviral Ganga — Namo Gange Trust's Nature & Environment mission for clean Ganga, ghat care, water conservation, volunteering, CSR partnerships, and community action.";

function fields(keys, required) {
  return keys.map(key => ({
    key,
    max: ["image"].includes(key) ? 2048 : ["description", "paragraph1", "paragraph2", "answer", "note", "caption"].includes(key) ? 900 : 350,
    ...(required.includes(key) && { required: true }),
  }));
}

const arrayKeys = new Set(["items", "presets", "references"]);

const EXTRA_LISTS = {
  journey: [extraList("references", "References", sections.journey.references, { addLabel: "Add reference", required: ["label", "href"] })],
  donate: [extraList("presets", "Suggested amounts (₹)", sections.donate.presets, { plain: "amount", addLabel: "Add amount", max: 8 })],
};

export const AVIRAL_GANGA_PAGE_DEFAULT = {
  title,
  path,
  sections,
  seo: {
    metaTitle: title + " | Namo Gange Trust",
    metaDescription: description,
    metaKeywords: "Aviral Ganga, Clean Ganga, Namo Gange Trust, River Conservation, Ghat Care, Volunteer, CSR",
    ogTitle: title,
    ogDescription: description,
    h1Tag: title,
    breadcrumbName: title,
    robotsIndex: true,
    robotsFollow: true,
  },
  definition: {
    key: AVIRAL_GANGA_PAGE_KEY,
    title,
    path,
    sections: Object.entries(sections).map(([key, section], index) => ({
      key,
      name: String(index + 1).padStart(2, "0") + ". " + (key === "hero" ? title : (section.heading || key)),
      fields: fields(
        Object.keys(section).filter(field => field !== "isActive" && !arrayKeys.has(field)),
        ["heading", "image", "imageAlt"],
      ),
      items: section.items ? {
        label: key === "faq" ? "Questions & answers" : "Items",
        addLabel: key === "faq" ? "Add question" : "Add item",
        canAdd: ["faq", "gallery", "journey"].includes(key),
        min: ["faq", "gallery", "journey"].includes(key) ? 1 : section.items.length,
        max: ["faq", "gallery", "journey"].includes(key) ? Math.max(section.items.length, 20) : section.items.length,
        fields: fields([...new Set(section.items.flatMap(item => Object.keys(item)))], key === "faq" ? ["question", "answer"] : []),
      } : null,
      ...(EXTRA_LISTS[key] && { extraLists: EXTRA_LISTS[key] }),
    })),
  },
};
