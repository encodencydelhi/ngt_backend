// Shared with ngt_frontend/components/missions/ann-sewa/annSewaContent.json (byte-identical)
import sections from "./annSewaContent.json" with { type: "json" };

export const ANN_SEWA_PAGE_KEY = "annSewa";
const title = "Ann Sewa";
const path = "/activities/missions/ann-sewa";
const description = "Ann Sewa is Namo Gange Trust’s humanitarian initiative for essential dry ration support. Request help, get an Ann Sewa bag, donate money or dry ration, volunteer or partner through CSR.";

const formKeys = sections.dialogs.items.map(({ form }) => form);
const bodyFields = new Set(["description", "lead", "text", "answer", "message", "intro"]);
// One bullet or highlight per line
const lineFields = new Set(["points", "highlights"]);
const editableLists = {
  gallery: { label: "Photos", addLabel: "Add photo", max: 8, uniqueField: "title" },
  faqs: { label: "Questions and answers", addLabel: "Add question", max: 20, uniqueField: "question" },
};
const sectionNames = { donationChoice: "Donate Popup (Money or Dry Ration)", dialogs: "Form and Confirmation Copy" };

const isImageKey = (key) => /^(?:image|\w+Image)$/.test(key);
const isAltKey = (key) => /^(?:imageAlt|\w+ImageAlt)$/.test(key);

function field(key) {
  if (key === "form") return { key, options: formKeys, required: true };
  if (isImageKey(key)) return { key, required: true };
  const max = lineFields.has(key) ? 600 : bodyFields.has(key) ? 900 : 250;
  return { key, max, required: !isAltKey(key) };
}

function listDefinition(key, items) {
  const editable = editableLists[key];
  return {
    label: editable?.label ?? (key === "dialogs" ? "Form copy" : key === "donationChoice" ? "Options" : "Cards"),
    addLabel: editable?.addLabel ?? "Add item",
    canAdd: Boolean(editable),
    min: editable ? 1 : items.length,
    max: editable?.max ?? items.length,
    uniqueField: editable?.uniqueField ?? (Object.hasOwn(items[0], "form") ? "form" : "title"),
    fields: Object.keys(items[0]).map(field),
  };
}

export const ANN_SEWA_PAGE_DEFAULT = {
  title,
  path,
  sections,
  seo: {
    metaTitle: title + " | Dry Ration Support | Namo Gange Trust",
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
    key: ANN_SEWA_PAGE_KEY,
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
