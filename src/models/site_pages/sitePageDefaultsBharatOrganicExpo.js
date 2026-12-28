import sections from "./bharatOrganicExpoContent.json" with { type: "json" };

export const BHARAT_ORGANIC_EXPO_PAGE_KEY = "bharatOrganicExpo";
const title = "Bharat Organic Expo 2027";
const path = "/event/bharat-organic-expo-2027";
const description = "Visit Bharat Organic Expo on 19–21 August 2027 at Hall No. 12A, Pragati Maidan, New Delhi. Register, enquire about a stall or arrange a group visit.";

function fields(keys, required) {
  return keys.map(key => ({
    key,
    max: ["image", "logoImage"].includes(key) ? 2048 : ["text", "description"].includes(key) ? 900 : 350,
    ...(required.includes(key) && { required: true }),
  }));
}

export const BHARAT_ORGANIC_EXPO_PAGE_DEFAULT = {
  title, path, sections,
  seo: {
    metaTitle: title + " | Namo Gange Trust",
    metaDescription: description,
    metaKeywords: "Bharat Organic Expo 2027, organic food exhibition, organic farming, New Delhi, Pragati Maidan",
    ogTitle: title,
    ogDescription: description,
    h1Tag: title,
    breadcrumbName: title,
    robotsIndex: true,
    robotsFollow: true,
  },
  definition: {
    key: BHARAT_ORGANIC_EXPO_PAGE_KEY,
    title, path,
    sections: Object.entries(sections).map(([key, section], index) => ({
      key,
      name: String(index + 1).padStart(2, "0") + ". " + (key === "hero" ? title : section.heading),
      fields: fields(Object.keys(section).filter(field => field !== "isActive" && field !== "items"), ["heading", "accent", "dates", "venue", "phone", "email", "image", "imageAlt", "logoImage"]),
      items: section.items ? {
        label: key === "faq" ? "Questions & answers" : "Cards",
        addLabel: key === "faq" ? "Add question" : "Add card",
        canAdd: !["stats", "plan", "venue", "join"].includes(key),
        min: ["stats", "plan", "venue", "join"].includes(key) ? section.items.length : 1,
        max: ["stats", "plan", "venue", "join"].includes(key) ? section.items.length : Math.max(section.items.length, 12),
        fields: fields([...new Set(section.items.flatMap(item => Object.keys(item)))], ["title"]),
      } : null,
    })),
  },
};
