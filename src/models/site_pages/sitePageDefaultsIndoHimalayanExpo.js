import { extraList } from "./extraList.js";
import sections from "./indoHimalayanExpoContent.json" with { type: "json" };

export const INDO_HIMALAYAN_EXPO_PAGE_KEY = "indoHimalayanExpo";
const title = "Indo Himalayan Expo 2027";
const path = "/event/indo-himalayan-expo";
const description = "Explore the 3rd Indo Himalayan Expo (19–21 Oct 2027, Haridwar) — exhibition sectors, buyer–seller meets, visitor registration and stall enquiries.";

function fields(keys, required) {
  return keys.map(key => ({
    key,
    max: ["image", "logoImage"].includes(key) ? 2048 : ["text", "description"].includes(key) ? 900 : 350,
    ...(required.includes(key) && { required: true }),
  }));
}

const EXTRA_LISTS = {
  highlights: [extraList("proposedItems", "Proposed programme", sections.highlights.proposedItems, { canAdd: false, required: ["title"] })],
  gallery: [extraList("photos", "Photo archive", sections.gallery.photos, { plain: "image", addLabel: "Add photo", max: 100 })],
};

export const INDO_HIMALAYAN_EXPO_PAGE_DEFAULT = {
  title,
  path,
  sections,
  seo: {
    metaTitle: title + " | Namo Gange Trust",
    metaDescription: description,
    metaKeywords: "Indo Himalayan Expo 2027, Haridwar exhibition, Himalayan products, handicraft expo, Namo Gange Trust",
    ogTitle: title,
    ogDescription: description,
    h1Tag: title,
    breadcrumbName: title,
    robotsIndex: true,
    robotsFollow: true,
  },
  definition: {
    key: INDO_HIMALAYAN_EXPO_PAGE_KEY,
    title,
    path,
    sections: Object.entries(sections).map(([key, section], index) => ({
      key,
      name: String(index + 1).padStart(2, "0") + ". " + (key === "hero" ? title : section.heading),
      fields: fields(
        Object.keys(section).filter(field => field !== "isActive" && field !== "items" && field !== "proposedItems" && field !== "photos"),
        ["heading", "accent", "image", "imageAlt", "logoImage"],
      ),
      items: section.items ? {
        label: key === "faq" ? "Questions & answers" : "Cards",
        addLabel: key === "faq" ? "Add question" : "Add card",
        canAdd: !["history", "about", "missionVision", "whyMatters", "region", "participation", "benefits", "forum", "buyerSeller", "awards", "partnerships", "planVisit", "enquiries"].includes(key),
        min: ["history", "about", "missionVision", "whyMatters", "region", "participation", "benefits", "forum", "buyerSeller", "awards", "partnerships", "planVisit", "enquiries"].includes(key) ? section.items.length : 1,
        max: ["history", "about", "missionVision", "whyMatters", "region", "participation", "benefits", "forum", "buyerSeller", "awards", "partnerships", "planVisit", "enquiries"].includes(key) ? section.items.length : Math.max(section.items.length, 16),
        fields: fields([...new Set(section.items.flatMap(item => Object.keys(item)))], ["title"]),
      } : null,
      ...(EXTRA_LISTS[key] && { extraLists: EXTRA_LISTS[key] }),
    })),
  },
};
