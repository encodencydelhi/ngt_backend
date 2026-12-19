// Moksha Sewa mission page (/activities/missions/moksha-sewa): built-in content and the admin editor layout.
// Admin → Pages & CMS → "Moksha Sewa" edits every section's text, photos, links and lists. The website falls back to the
// same content when the CMS is unreachable (ngt_frontend/components/missions/moksha-sewa/mokshaSewaContent.json is a
// byte-identical copy of the JSON below).
//
// Direct redirection only (Moksha Sewa Direct Redirection Handoff): the page has no forms and sends no messages. Every
// request, donation, registration and enquiry link goes to mokshasewa.org or the 24×7 helpline (tel:), so each link
// field accepts only https:// addresses, site paths, page anchors, tel: and mailto: (format "link" in the CMS controller).
//
// Default photos are website files (ngt_frontend/public/missions/moksha-sewa); the admin can replace any of them with an upload.
// "highlights" takes one point per line.
import content from "./mokshaSewaContent.json" with { type: "json" };

export const MOKSHA_SEWA_PAGE_KEY = "mokshaSewa";

const title = "Moksha Sewa";
const path = "/activities/missions/moksha-sewa";

const SECTION_NAMES = {
  hero: "1. Hero Banner",
  quickLinks: "2. Quick Actions",
  about: "3. About Moksha Sewa",
  eligibility: "4. Who We Help",
  services: "5. Our Sewa",
  unclaimed: "6. Unclaimed Body Sewa",
  process: "7. How Sewa Works",
  serviceArea: "8. Service Area & Helpline",
  commitment: "9. Trust & Transparency",
  donation: "10. Give in Sewa",
  volunteer: "11. Volunteer",
  partnerships: "12. Partner in Sewa",
  ourWork: "13. Our Work & Updates",
  helpCentre: "14. Help & Information",
  faqs: "15. FAQs",
  join: "16. Join the Mission",
  helpBar: "17. Mobile Helpline Bar",
};

// Lists the admin may grow or shrink; the others keep the number of entries the design was built for
const LISTS = {
  quickLinks: { label: "Quick action", addLabel: "Add quick action", canAdd: false },
  eligibility: { label: "Group", addLabel: "Add group", canAdd: true, max: 5 },
  services: { label: "Service", addLabel: "Add service", canAdd: false },
  unclaimed: { label: "Point", addLabel: "Add point", canAdd: true, max: 5 },
  process: { label: "Step", addLabel: "Add step", canAdd: false },
  commitment: { label: "Commitment", addLabel: "Add commitment", canAdd: false },
  donation: { label: "Support area", addLabel: "Add support area", canAdd: false },
  volunteer: { label: "Point", addLabel: "Add point", canAdd: true, max: 5 },
  partnerships: { label: "Partner type", addLabel: "Add partner type", canAdd: true, max: 5 },
  ourWork: { label: "Update", addLabel: "Add update", canAdd: true, max: 5 },
  helpCentre: { label: "Help option", addLabel: "Add help option", canAdd: true, max: 6 },
  faqs: { label: "Question & answer", addLabel: "Add question", canAdd: true, max: 20, uniqueField: "question" },
};

const LONG = new Set(["description", "secondDescription", "text", "answer", "note"]);
const REQUIRED = new Set(["heading", "title", "question", "answer"]);

/** One editor field: images are validated by name in the CMS controller, links with format "link" */
function field(key) {
  if (/image$/i.test(key)) return { key };
  if (/(?:Href|Target)$/.test(key)) return { key, format: "link", max: 500 };
  return {
    key,
    max: key === "highlights" ? 300 : LONG.has(key) ? 900 : 200,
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
    fields: Object.keys(items[0]).map(field),
  };
}

const sections = Object.fromEntries(Object.entries(content.sections).map(([key, section]) => [key, { isActive: true, ...section }]));

export const MOKSHA_SEWA_PAGE_DEFAULT = {
  title,
  path,
  sections,
  seo: content.seo,
  definition: {
    key: MOKSHA_SEWA_PAGE_KEY,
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
