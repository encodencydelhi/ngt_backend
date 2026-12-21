import sections from "./arogyaMantraContent.json" with { type: "json" };

export const AROGYA_MANTRA_PAGE_KEY = "arogyaMantra";
const title = "Arogya Mantra";
const path = "/activities/missions/arogya-mantra";
const description = sections.hero.description;

function fields(sample) {
  return Object.keys(sample)
    .filter(key => key !== "isActive" && key !== "items")
    .map(key => ({
      key,
      required: true,
      ...(key === "href"
        ? { options: sections.quickStrip.items.map(item => item.href) }
        : { max: /image$/i.test(key) ? 2048 : 1200 }),
    }));
}

export const AROGYA_MANTRA_PAGE_DEFAULT = {
  title,
  path,
  sections,
  seo: {
    metaTitle: `${title} | Wellness Initiative | Namo Gange Trust`,
    metaDescription: description,
    metaKeywords:
      "Arogya Mantra, AYUSH, Wellness, Namo Gange Trust",
    canonicalUrl: `https://namogange.org${path}`,
    ogTitle: `${title} | Namo Gange Trust`,
    ogDescription: description,
    ogImage: sections.hero.image,
    h1Tag: title,
    breadcrumbName: title,
    robotsIndex: true,
    robotsFollow: true,
    schemaMarkup: "",
    canonicalTag: "",
    openGraphTags: "",
  },
  definition: {
    key: AROGYA_MANTRA_PAGE_KEY,
    title,
    path,
    sections: Object.entries(sections).map(([key, section]) => {
      const fixed = ["about", "quickStrip", "gallery"].includes(key);
      const label = key.replace(/[A-Z]/g, letter => " " + letter);
      return {
        key,
        name: label[0].toUpperCase() + label.slice(1),
        fields: fields(section),
        items: section.items ? {
          label: "Items", addLabel: "Add item", canAdd: !fixed,
          min: fixed ? section.items.length : 1,
          max: fixed ? section.items.length : 24,
          fields: fields(section.items[0]),
        } : null,
      };
    }),
  },
};
