import { extraList } from "./extraList.js";
import sections from "./punjabHealthWellnessExpoContent.json" with { type: "json" };

export const PUNJAB_HEALTH_WELLNESS_EXPO_PAGE_KEY = "punjabHealthWellnessExpo";
const title = "Punjab Health & Wellness Expo 2018";
const path = "/event/punjab-health-wellness-expo";
const description = "Explore the Punjab Health & Wellness Expo 2018 (12–14 Oct 2018, LPU Phagwara) — archive records, 6th Arogya Sangoshthi, yoga auditions and enquiries.";

function fields(keys, required) {
  return keys.map(key => ({
    key,
    max: ["image", "logoImage", "focusImage1", "focusImage2"].includes(key) ? 2048 : ["text", "description", "secondaryText", "caption", "note1Text", "note2Text", "note3Text"].includes(key) ? 900 : 350,
    ...(required.includes(key) && { required: true }),
  }));
}

const arrayKeys = new Set(["items", "pillars", "focusImages", "notes"]);

const EXTRA_LISTS = {
  spotlight: [extraList("pillars", "Pillars", sections.spotlight.pillars, { canAdd: false, required: ["title"] })],
  reach: [
    extraList("focusImages", "Focus photos", sections.reach.focusImages, { canAdd: false, required: ["image", "imageAlt"] }),
    extraList("notes", "Notes", sections.reach.notes, { canAdd: false, required: ["title", "text"] }),
  ],
  yoga: [extraList("notes", "Notes", sections.yoga.notes, { canAdd: false, required: ["text"] })],
};

export const PUNJAB_HEALTH_WELLNESS_EXPO_PAGE_DEFAULT = {
  title,
  path,
  sections,
  seo: {
    metaTitle: title + " | Namo Gange Trust",
    metaDescription: description,
    metaKeywords: "Punjab Health Wellness Expo 2018, LPU Phagwara, 6th Arogya Sangoshthi, Namo Gange Trust, AYUSH",
    ogTitle: title,
    ogDescription: description,
    h1Tag: title,
    breadcrumbName: title,
    robotsIndex: true,
    robotsFollow: true,
  },
  definition: {
    key: PUNJAB_HEALTH_WELLNESS_EXPO_PAGE_KEY,
    title,
    path,
    sections: Object.entries(sections).map(([key, section], index) => ({
      key,
      name: String(index + 1).padStart(2, "0") + ". " + (key === "hero" ? title : section.heading),
      fields: fields(
        Object.keys(section).filter(field => field !== "isActive" && !arrayKeys.has(field)),
        ["heading", "accent", "image", "imageAlt", "logoImage"],
      ),
      items: section.items ? {
        label: key === "faq" ? "Questions & answers" : "Cards",
        addLabel: key === "faq" ? "Add question" : "Add card",
        canAdd: !["spotlight", "about", "missionVision", "whyMatters", "reach", "sectors", "highlights", "participants", "yoga", "activities", "partnerships", "programme", "enquiries"].includes(key),
        min: ["spotlight", "about", "missionVision", "whyMatters", "reach", "sectors", "highlights", "participants", "yoga", "activities", "partnerships", "programme", "enquiries"].includes(key) ? section.items.length : 1,
        max: ["spotlight", "about", "missionVision", "whyMatters", "reach", "sectors", "highlights", "participants", "yoga", "activities", "partnerships", "programme", "enquiries"].includes(key) ? section.items.length : Math.max(section.items.length, 24),
        fields: fields([...new Set(section.items.flatMap(item => Object.keys(item)))], ["title"]),
      } : null,
      ...(EXTRA_LISTS[key] && { extraLists: EXTRA_LISTS[key] }),
    })),
  },
};
