import sections from "./agritechInnovateIndiaContent.json" with { type: "json" };

export const AGRITECH_INNOVATE_INDIA_PAGE_KEY = "agritechInnovateIndia";
const title = "Agritech Innovate India 2027";
const path = "/event/agritech-innovate-india";
const description =
  "Explore Agritech Innovate India 2027 (21–23 September 2027, Pragati Maidan, New Delhi) — exhibition sectors, knowledge sessions, buyer–seller meets, agri-startup showcase and participation enquiries.";

function fields(keys, required) {
  return keys.map((key) => ({
    key,
    max: ["image", "logoImage"].includes(key)
      ? 2048
      : ["text", "description", "secondaryDescription"].includes(key)
      ? 900
      : 350,
    ...(required.includes(key) && { required: true }),
  }));
}

export const AGRITECH_INNOVATE_INDIA_PAGE_DEFAULT = {
  title,
  path,
  sections,
  seo: {
    metaTitle: `${title} | Namo Gange Trust`,
    metaDescription: description,
    metaKeywords:
      "Agritech Innovate India 2027, Pragati Maidan New Delhi, agritech exhibition, farm technology, Namo Gange Trust",
    ogTitle: title,
    ogDescription: description,
    h1Tag: title,
    breadcrumbName: title,
    robotsIndex: true,
    robotsFollow: true,
  },
  definition: {
    key: AGRITECH_INNOVATE_INDIA_PAGE_KEY,
    title,
    path,
    sections: Object.entries(sections).map(([key, section], index) => ({
      key,
      name:
        String(index + 1).padStart(2, "0") +
        ". " +
        (key === "hero" ? title : section.heading),
      fields: fields(
        Object.keys(section).filter(
          (field) =>
            ![
              "isActive",
              "items",
              "editions",
              "steps",
              "leftItems",
              "rightItems",
              "photos",
            ].includes(field)
        ),
        ["heading", "accent", "image", "imageAlt", "logoImage"]
      ),
      items: section.items
        ? {
            label: "Cards",
            addLabel: "Add card",
            canAdd: !["platform", "about", "missionVision", "whyMatters", "benefits", "knowledge", "partnerships", "upcoming", "connect"].includes(key),
            min: 1,
            max: Math.max(section.items.length, 16),
            fields: fields(
              [...new Set(section.items.flatMap((item) => Object.keys(item)))],
              ["title"]
            ),
          }
        : null,
    })),
  },
};
