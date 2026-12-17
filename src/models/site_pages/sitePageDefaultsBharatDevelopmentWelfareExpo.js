import sections from "./bharatDevelopmentWelfareExpoContent.json" with { type: "json" };

/**
 * Bharat Development & Govt. Welfare Schemes Expo (/event/bharat-development-welfare-schemes-expo).
 * Same content as ngt_frontend/components/event/bharat-development-welfare-schemes-expo/bdweContent.json.
 * The 2025 edition was held at Hall No. 12, Pragati Maidan (with IHWE); the next edition's dates and venue are not
 * announced, so no future date, venue, ministry or benefit is stated anywhere in these defaults.
 */
export const BHARAT_DEVELOPMENT_WELFARE_EXPO_PAGE_KEY = "bharatDevelopmentWelfareExpo";
const title = "Bharat Development & Govt. Welfare Schemes Expo";
const path = "/event/bharat-development-welfare-schemes-expo";
const description =
  "Development & welfare focus areas, the 2025 edition at Pragati Maidan with IHWE, and participation enquiries. Next edition to be announced.";

/** Where a card button may go: a section of the page (#s2–#s18) or one of the nine enquiry forms */
export const BDWE_CARD_ACTIONS = [
  ...Array.from({ length: 17 }, (_, index) => "#s" + (index + 2)),
  ...["exhibitor", "visitor", "partnership", "institutional", "group", "general", "knowledge", "speaker", "startup"].map((form) => "form:" + form),
];

function fields(keys, required) {
  return keys.map((key) => ({
    key,
    ...(key === "action"
      ? { options: BDWE_CARD_ACTIONS }
      : { max: key === "image" ? 2048 : ["text", "description", "secondaryDescription"].includes(key) ? 900 : 350 }),
    ...(required.includes(key) && { required: true }),
  }));
}

/** Sections whose card count is fixed by the layout (lists, 2 × 2 grids, two-column cards) */
const FIXED = ["about", "missionVision", "whyMatters", "benefits", "innovation", "upcoming"];

export const BHARAT_DEVELOPMENT_WELFARE_EXPO_PAGE_DEFAULT = {
  title,
  path,
  sections,
  seo: {
    metaTitle: "Bharat Development & Welfare Schemes Expo | NGT",
    metaDescription: description,
    metaKeywords:
      "Bharat Development Expo, Govt Welfare Schemes Expo, development exhibition, welfare awareness, Pragati Maidan, IHWE, Namo Gange Trust",
    ogTitle: "Bharat Development & Welfare Schemes Expo | NGT",
    ogDescription: description,
    h1Tag: title,
    breadcrumbName: "Bharat Development & Welfare Schemes Expo",
    robotsIndex: true,
    robotsFollow: true,
  },
  definition: {
    key: BHARAT_DEVELOPMENT_WELFARE_EXPO_PAGE_KEY,
    title,
    path,
    sections: Object.entries(sections).map(([key, section], index) => ({
      key,
      name: String(index + 1).padStart(2, "0") + ". " + (key === "hero" ? title : section.heading),
      fields: fields(
        Object.keys(section).filter((field) => !["isActive", "items"].includes(field)),
        ["heading", "title", "image", "imageAlt"],
      ),
      items: section.items
        ? {
            label: key === "faqs" ? "Questions" : "Cards",
            addLabel: key === "faqs" ? "Add question" : "Add card",
            canAdd: !FIXED.includes(key),
            min: 1,
            max: FIXED.includes(key) ? section.items.length : Math.max(section.items.length, 12),
            fields: fields(
              [...new Set(section.items.flatMap((item) => Object.keys(item)))],
              ["title", "text", ...(section.items.some((item) => item.image) ? ["image", "imageAlt"] : [])],
            ),
          }
        : null,
    })),
  },
};
