// Swachh & Swasth Bharat Sankalp mission page (/activities/missions/swachh-swasth-bharat-sankalp): built-in content and the
// admin editor layout. Admin → Pages & CMS → "Swachh & Swasth Bharat Sankalp" edits every section's text, photos, links and
// lists, the donation amount choices and the wording around the shared request dialog. The website falls back to the same
// content when the CMS is unreachable (ngt_frontend/components/missions/swachh-swasth-bharat/swachhSwasthBharatContent.json
// is a byte-identical copy of the JSON below).
//
// Not editable here, on purpose: the request forms' fields, options and consent statements. The backend validates
// submissions against them and stores the consent wording with each request (src/secure/ssbsForms.json, ssbsIntake.ts).
//
// Default photos are website files (ngt_frontend/public/missions/swachh-swasth-bharat-sankalp); the admin can replace any of
// them with an upload. "points" and "amounts" take one entry per line. A card's "form" opens that request form; "activity"
// preselects the activity type in the Community Activity form.
import content from "./swachhSwasthBharatContent.json" with { type: "json" };
import forms from "../../secure/ssbsForms.json" with { type: "json" };

export const SWACHH_SWASTH_BHARAT_PAGE_KEY = "swachhSwasthBharat";

const title = "Swachh & Swasth Bharat Sankalp";
const path = "/activities/missions/swachh-swasth-bharat-sankalp";
const FORM_KEYS = Object.keys(forms);
const ACTIVITY_TYPES = forms.activity.fields.find((field) => field.key === "type").options;

const SECTION_NAMES = {
  hero: "1. Hero Banner",
  quickLinks: "2a. Quick Links Band",
  about: "2b. About the Campaign",
  purpose: "3. Our Purpose",
  objectives: "4. Core Objectives",
  activities: "5. Field Activities",
  awareness: "6. Continuous Awareness Drives",
  mainHoonMali: "7. Main Hoon Mali",
  pledge: "8. Green Sankalp Banner",
  volunteer: "9. Volunteer With Us",
  community: "10. Community Participation",
  csr: "11. CSR & Institutional Partnerships",
  support: "12. Support the Campaign",
  gallery: "13. Campaign Inspiration",
  faqs: "14. FAQs",
  join: "15. Final Call to Action",
  forms: "16. Request Dialog Text",
};

// Lists the admin may grow or shrink; the others keep the number of entries the design was built for
const LISTS = {
  quickLinks: { label: "Quick link", addLabel: "Add link", canAdd: false },
  purpose: { label: "Card", addLabel: "Add card", canAdd: false },
  objectives: { label: "Objective", addLabel: "Add objective", canAdd: false },
  activities: { label: "Activity", addLabel: "Add activity", canAdd: true, max: 6 },
  awareness: { label: "Awareness method", addLabel: "Add method", canAdd: true, max: 6 },
  mainHoonMali: { label: "Step", addLabel: "Add step", canAdd: true, max: 5 },
  volunteer: { label: "Volunteer role", addLabel: "Add role", canAdd: true, max: 6 },
  community: { label: "Audience card", addLabel: "Add card", canAdd: true, max: 6 },
  csr: { label: "Partnership area", addLabel: "Add area", canAdd: true, max: 5 },
  support: { label: "Captioned photo", addLabel: "Add photo", canAdd: false },
  gallery: { label: "Gallery photo", addLabel: "Add photo", canAdd: false },
  faqs: { label: "Question & answer", addLabel: "Add question", canAdd: true, max: 20, uniqueField: "question" },
  forms: { label: "Request form", addLabel: "Add form", canAdd: false },
};

const LONG = new Set(["description", "secondDescription", "thirdDescription", "text", "answer", "notice", "successText", "pledgeSuccessText", "intro", "quote", "keepText", "donationNote", "points"]);
const REQUIRED = new Set(["heading", "title", "question", "answer"]);

/** One editor field: images and links are validated by name in the CMS controller; "form" and "activity" are choices */
function field(key) {
  if (key === "form") return { key, options: FORM_KEYS };
  if (key === "activity") return { key, options: ACTIVITY_TYPES };
  if (/image$/i.test(key)) return { key };
  return {
    key,
    max: key === "amounts" ? 120 : LONG.has(key) ? 900 : /(?:Href|Target)$/.test(key) ? 500 : 200,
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
    // A card's "form" may be left empty; the dialog text's form key must name a form
    fields: Object.keys(items[0]).map((itemKey) => (itemKey === "form" && key === "forms" ? { ...field(itemKey), required: true } : field(itemKey))),
  };
}

const sections = Object.fromEntries(Object.entries(content.sections).map(([key, section]) => [key, { isActive: true, ...section }]));

export const SWACHH_SWASTH_BHARAT_PAGE_DEFAULT = {
  title,
  path,
  sections,
  seo: content.seo,
  definition: {
    key: SWACHH_SWASTH_BHARAT_PAGE_KEY,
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
