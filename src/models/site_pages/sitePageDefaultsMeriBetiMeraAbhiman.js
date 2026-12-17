// Meri Beti Mera Abhiman mission page (/activities/missions/meri-beti-mera-abhiman): built-in content and the admin editor layout.
// Admin → Pages & CMS → "Meri Beti Mera Abhiman" edits every section's text, photos, links and lists, and the wording of the
// shared request dialog. The website falls back to the same content when the CMS is unreachable
// (ngt_frontend/app/activities/missions/meri-beti-mera-abhiman/meriBetiContent.json is a byte-identical copy of the JSON below).
//
// Not editable here, on purpose: the request forms' fields, options and consent statement. The backend validates submissions
// against them and stores the consent wording with each request (src/secure/mbmaForms.json, src/secure/mbmaIntake.ts).
//
// Default photos are on Cloudinary (folder site_pages/defaults/meri-beti-mera-abhiman), so the admin shows them and can replace them.
// "bullets" fields take one point per line. A card's "form" opens that request form; leave it empty to use the card's link instead.
import content from "./meriBetiMeraAbhimanContent.json" with { type: "json" };

export const MERI_BETI_MERA_ABHIMAN_PAGE_KEY = "meriBetiMeraAbhiman";

const title = "Meri Beti Mera Abhiman";
const path = "/activities/missions/meri-beti-mera-abhiman";
const FORM_KEYS = ["join", "institution", "programme", "volunteer", "csr", "donation", "enquiry"];

const SECTION_NAMES = {
  hero: "1. Hero Banner",
  quickNav: "2. Section Quick Links",
  about: "3. Our Purpose",
  vision: "4. Vision, Mission & Commitment",
  focus: "5. Six Areas of Focus",
  programmes: "6. Our Programmes",
  schools: "7. School & College Partnerships",
  journey: "8. Journey & Reach",
  impact: "9. Outcomes & Accountability",
  involved: "10. Get Involved",
  volunteer: "11. Volunteer With Us",
  csr: "12. CSR & Institutional Partnerships",
  donate: "13. Support the Mission",
  participation: "14. How to Participate",
  safety: "15. Dignity & Safeguarding",
  gallery: "16. Campaign Gallery",
  media: "17. Public Records & Updates",
  faqs: "18. FAQs",
  closing: "19. Closing Banner",
  forms: "20. Request Dialog Text",
};

// Lists the admin may grow or shrink; the others keep the number of entries the design was built for
const LISTS = {
  quickNav: { label: "Quick link", addLabel: "Add quick link", canAdd: false },
  vision: { label: "Card", addLabel: "Add card", canAdd: false },
  focus: { label: "Focus area", addLabel: "Add focus area", canAdd: true, max: 9 },
  programmes: { label: "Programme", addLabel: "Add programme", canAdd: true, max: 6 },
  journey: { label: "Milestone", addLabel: "Add milestone", canAdd: true, max: 8 },
  involved: { label: "Way to get involved", addLabel: "Add card", canAdd: false },
  donate: { label: "Support area", addLabel: "Add support area", canAdd: true, max: 6 },
  participation: { label: "Step", addLabel: "Add step", canAdd: false },
  gallery: { label: "Photo", addLabel: "Add photo", canAdd: true, max: 9 },
  media: { label: "Public record", addLabel: "Add public record", canAdd: true, max: 6 },
  faqs: { label: "Question & answer", addLabel: "Add question", canAdd: true, max: 20, uniqueField: "question" },
  forms: { label: "Request form", addLabel: "Add form", canAdd: false },
};

const LONG = new Set(["description", "secondDescription", "thirdDescription", "text", "answer", "statNote", "bandText", "notice", "successText", "intro"]);
const REQUIRED = new Set(["heading", "title", "question", "answer", "label"]);

/** One editor field: images and links are validated by name in the CMS controller, "form" is a choice of request form */
function field(key) {
  if (key === "form") return { key, options: FORM_KEYS };
  if (/image$/i.test(key)) return { key };
  return {
    key,
    max: key === "bullets" ? 1500 : LONG.has(key) ? 900 : /(?:Href|Target)$/.test(key) || key === "target" ? 500 : 200,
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
    // A card's "form" may be left empty (it then follows its link); the dialog's form key names the form and is required
    fields: Object.keys(items[0]).map((itemKey) => (itemKey === "form" && key === "forms" ? { ...field(itemKey), required: true } : field(itemKey))),
  };
}

const sections = Object.fromEntries(Object.entries(content.sections).map(([key, section]) => [key, { isActive: true, ...section }]));

export const MERI_BETI_MERA_ABHIMAN_PAGE_DEFAULT = {
  title,
  path,
  sections,
  seo: content.seo,
  definition: {
    key: MERI_BETI_MERA_ABHIMAN_PAGE_KEY,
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
