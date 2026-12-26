// Shared with ngt_frontend/components/missions/the-yogshala-clinic/yogshalaClinicContent.json (byte-identical)
import sections from "./yogshalaClinicContent.json" with { type: "json" };

export const YOGSHALA_CLINIC_PAGE_KEY = "theYogshalaClinic";
const title = "The Yogshala Clinic";
const path = "/activities/missions/the-yogshala-clinic";
const description =
  "Explore Ayurveda and Yoga consultations, traditional therapies and Panchakarma assessment at The Yogshala Clinic — a no-profit, no-loss initiative by Namo Gange Trust.";

const actionKeys = ["choice", "ayurveda", "yoga", "therapy", "panch", "enquiry"];
const bodyFields = new Set(["description", "lead", "answer"]);
const lineFields = new Set(["points"]);
const editableLists = {
  gallery: { label: "Photos", addLabel: "Add photo", max: 8, uniqueField: "title" },
  faq: { label: "Questions and answers", addLabel: "Add question", max: 20, uniqueField: "question" },
};
const sectionNames = {
  appointmentChoice: "Appointment Popup Cards",
};

const isImageKey = (key) => /^(?:image|\w+Image|logo)$/.test(key);
const isAltKey = (key) => /^(?:imageAlt|\w+ImageAlt|logoAlt)$/.test(key);

function field(key) {
  if (key === "action") return { key, options: actionKeys, required: true };
  if (isImageKey(key)) return { key, required: key !== "mobileImage" };
  const max = lineFields.has(key) ? 900 : bodyFields.has(key) ? 900 : 250;
  return { key, max, required: !isAltKey(key) };
}

function listDefinition(key, items) {
  const editable = editableLists[key];
  return {
    label: editable?.label ?? (key === "appointmentChoice" ? "Popup options" : "Cards"),
    addLabel: editable?.addLabel ?? "Add item",
    canAdd: Boolean(editable),
    min: editable ? 1 : items.length,
    max: editable?.max ?? items.length,
    uniqueField: editable?.uniqueField ?? (key === "faq" ? "question" : "title"),
    fields: Object.keys(items[0]).map(field),
  };
}

export const YOGSHALA_CLINIC_PAGE_DEFAULT = {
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
    key: YOGSHALA_CLINIC_PAGE_KEY,
    title,
    path,
    sections: Object.entries(sections).map(([key, section], index) => ({
      key,
      name:
        String(index + 1).padStart(2, "0") +
        ". " +
        (key === "hero" ? title : section.eyebrow ?? sectionNames[key] ?? title),
      fields: Object.keys(section)
        .filter((fieldKey) => fieldKey !== "items" && fieldKey !== "isActive")
        .map(field),
      items: section.items ? listDefinition(key, section.items) : null,
    })),
  },
};
