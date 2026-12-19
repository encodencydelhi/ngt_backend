import sections from "./indianFolkTribalArtContent.json" with { type: "json" };

export const INDIAN_FOLK_TRIBAL_ART_PAGE_KEY = "indianFolkTribalArt";
const title = "Indian Folk & Tribal Art (ICA)";
const path = "/activities/missions/indian-folk-tribal-art";
const description = "Namo Gange Trust’s Kala & Sanskriti mission to preserve Indian folk and tribal art, honour artists and strengthen traditional livelihoods.";

const formKeys = sections.dialogs.items.map(({ form }) => form);
const bodyFields = new Set(["description", "lead", "text", "answer", "message", "intro", "note", "lightboxNote"]);
const editableLists = {
  gallery: { label: "Photos", addLabel: "Add photo", max: 9, uniqueField: "title" },
  faqs: { label: "Questions and answers", addLabel: "Add question", max: 20, uniqueField: "question" },
};

// Photo mosaics use image, secondImage and thirdImage, each with its own optional alt text
const isImageKey = (key) => /^(?:image|\w+Image)$/.test(key);
const isAltKey = (key) => /^(?:imageAlt|\w+ImageAlt)$/.test(key);

function field(key) {
  if (key === "form") return { key, options: formKeys, required: true };
  if (isImageKey(key)) return { key, required: true };
  // "points" holds one bullet per line
  const max = key === "points" ? 600 : bodyFields.has(key) || /^description\d+$/.test(key) ? 900 : 250;
  return { key, max, required: !isAltKey(key) };
}

function listDefinition(key, items) {
  const editable = editableLists[key];
  return {
    label: editable?.label ?? (key === "dialogs" ? "Form copy" : key === "quickActions" ? "Quick actions" : "Cards"),
    addLabel: editable?.addLabel ?? "Add item",
    canAdd: Boolean(editable),
    min: editable ? 1 : items.length,
    max: editable?.max ?? items.length,
    uniqueField: editable?.uniqueField ?? (Object.hasOwn(items[0], "form") ? "form" : "title"),
    fields: Object.keys(items[0]).map(field),
  };
}

export const INDIAN_FOLK_TRIBAL_ART_PAGE_DEFAULT = {
  title,
  path,
  sections,
  seo: {
    metaTitle: title + " | Namo Gange Trust",
    metaDescription: description,
    h1Tag: title,
    breadcrumbName: title,
    ogTitle: title,
    ogDescription: description,
    ogImage: sections.hero.image,
    robotsIndex: true,
    robotsFollow: true,
  },
  definition: {
    key: INDIAN_FOLK_TRIBAL_ART_PAGE_KEY,
    title,
    path,
    sections: Object.entries(sections).map(([key, section], index) => ({
      key,
      name: String(index + 1).padStart(2, "0") + ". " + (key === "hero" ? title : section.eyebrow ?? {
        quickActions: "Quick Actions",
        dialogs: "Form and Confirmation Copy",
      }[key] ?? title),
      fields: Object.keys(section).filter((fieldKey) => fieldKey !== "items" && fieldKey !== "isActive").map(field),
      items: section.items ? listDefinition(key, section.items) : null,
    })),
  },
};
