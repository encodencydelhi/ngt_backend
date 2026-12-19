// NGT Farms mission page (/activities/missions/ngt-farms): built-in content and the admin editor layout.
// Admin → Pages & CMS → "NGT Farms" edits every section's text, photos, links and lists, and the wording of the
// shared request dialog. The website falls back to the same content when the CMS is unreachable
// (ngt_frontend/components/missions/ngt-farms/ngtFarmsContent.json is a byte-identical copy of the JSON below).
//
// Not editable here, on purpose: the request forms' fields, options and consent statement. The backend validates submissions
// against them and stores the consent wording with each request (src/secure/ngtFarmsForms.json, src/secure/ngtFarmsIntake.ts).
//
// Default photos are website files (ngt_frontend/public/missions/ngt-farms); the admin can replace any of them with an upload.
// "highlights" takes one point per line. A card's "form" opens that request form; leave it empty to use the card's link instead.
import content from "./ngtFarmsContent.json" with { type: "json" };

export const NGT_FARMS_PAGE_KEY = "ngtFarms";

const title = "NGT Farms";
const path = "/activities/missions/ngt-farms";
const FORM_KEYS = ["farmer", "activity", "csr", "market", "donation"];

const SECTION_NAMES = {
  hero: "1. Hero Banner",
  about: "2. About NGT Farms",
  vision: "3. Vision, Mission & Commitment",
  why: "4. Why NGT Farms Matters",
  work: "5. Our Core Work",
  training: "6. Modern Agriculture & Training",
  approach: "7. Farmer Empowerment Journey",
  firstStep: "8. Take the First Step",
  growers: "9. For Farmers, FPOs & Grower Groups",
  community: "10. Awareness, Camps & Workshops",
  partners: "11. Farmer–Corporate Connect",
  expo: "12. Bharat Organic Expo",
  gallery: "13. Mission Visuals",
  faqs: "14. FAQs",
  join: "15. Join the Movement",
  forms: "16. Request Dialog Text",
};

// Lists the admin may grow or shrink; the others keep the number of entries the design was built for
const LISTS = {
  vision: { label: "Card", addLabel: "Add card", canAdd: false },
  why: { label: "Card", addLabel: "Add card", canAdd: false },
  work: { label: "Work area", addLabel: "Add work area", canAdd: true, max: 6 },
  training: { label: "Training area", addLabel: "Add training area", canAdd: true, max: 6 },
  approach: { label: "Step", addLabel: "Add step", canAdd: false },
  firstStep: { label: "Point", addLabel: "Add point", canAdd: true, max: 5 },
  growers: { label: "Point", addLabel: "Add point", canAdd: true, max: 5 },
  community: { label: "Activity", addLabel: "Add activity", canAdd: true, max: 6 },
  partners: { label: "Point", addLabel: "Add point", canAdd: true, max: 5 },
  expo: { label: "Point", addLabel: "Add point", canAdd: true, max: 5 },
  gallery: { label: "Photo", addLabel: "Add photo", canAdd: true, max: 9 },
  faqs: { label: "Question & answer", addLabel: "Add question", canAdd: true, max: 20, uniqueField: "question" },
  join: { label: "Point", addLabel: "Add point", canAdd: true, max: 5 },
  forms: { label: "Request form", addLabel: "Add form", canAdd: false },
};

const LONG = new Set(["description", "secondDescription", "text", "answer", "notice", "successText", "intro", "quote"]);
const REQUIRED = new Set(["heading", "title", "question", "answer", "label"]);

/** One editor field: images and links are validated by name in the CMS controller, "form" is a choice of request form */
function field(key) {
  if (key === "form") return { key, options: FORM_KEYS };
  if (/image$/i.test(key)) return { key };
  return {
    key,
    max: key === "highlights" ? 600 : LONG.has(key) ? 900 : /(?:Href|Target)$/.test(key) ? 500 : 200,
    ...(REQUIRED.has(key) && { required: true }),
  };
}

const sectionFields = (section) => Object.keys(section).filter((key) => key !== "items" && key !== "isActive").map(field);

function listDefinition(key, items) {
  const list = LISTS[key];
  const fixed = !list.canAdd;
  return {
    label: list.label,
    addLabel: list.addLabel,
    canAdd: list.canAdd,
    min: fixed ? items.length : 1,
    max: fixed ? items.length : Math.max(list.max, items.length),
    ...(list.uniqueField && { uniqueField: list.uniqueField }),
    // A card's "form" may be left empty (it then follows its link); the dialog's form key must name a form
    fields: Object.keys(items[0]).map((itemKey) => (itemKey === "form" && key === "forms" ? { ...field(itemKey), required: true } : field(itemKey))),
  };
}

const sections = Object.fromEntries(Object.entries(content.sections).map(([key, section]) => [key, { isActive: true, ...section }]));

export const NGT_FARMS_PAGE_DEFAULT = {
  title,
  path,
  sections,
  seo: content.seo,
  definition: {
    key: NGT_FARMS_PAGE_KEY,
    title,
    path,
    sections: Object.entries(content.sections).map(([key, section]) => ({
      key,
      name: SECTION_NAMES[key],
      fields: sectionFields(section),
      items: section.items ? listDefinition(key, section.items) : null,
    })),
  },
};
