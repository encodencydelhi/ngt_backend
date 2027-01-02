import HERO_BANNERS from "./heroBanners.json" with { type: "json" };

/** The home slides have no id. Their banners are listed in the order of the slides. */
const SLIDE_BANNERS = Object.keys(HERO_BANNERS).filter((key) => key.startsWith("home:")).map((key) => HERO_BANNERS[key]);

/** Names and help the admin shows for the three banner fields */
const BANNER_FIELDS = [
  {
    key: "bannerImage", label: "Full-width banner",
    help: "One wide photo behind the whole hero, about 2400 × 1160 px. Keep the left half dark and empty, because the text stands there. Remove it to go back to the older hero photo below.",
  },
  {
    key: "bannerMobileImage", label: "Phone banner (4:5)",
    help: "Shown on phones instead of the wide banner, about 1200 × 1500 px. Keep the lower half dark and empty for the text. Change it together with the wide banner. Without it, phones show the wide banner above the text.",
  },
  { key: "bannerImageAlt", label: "Banner alt text", max: 200, help: "Describe the banner for screen readers. Update this when you replace the banner." },
];

const bannerValues = ({ image, mobileImage, alt }) => ({ bannerImage: image, bannerMobileImage: mobileImage, bannerImageAlt: alt });

const sameText = (a, b) => typeof a === "string" && a.trim() !== "" && a.trim().toLowerCase() === String(b ?? "").trim().toLowerCase();

/** The original of a saved home slide, found by its text: staff can move, add and remove slides */
export const originalSlide = (slide, originals) =>
  originals.find(({ eyebrow }) => sameText(slide?.eyebrow, eyebrow)) ??
  originals.find(({ titleLine1, titleLine2 }) => sameText(slide?.titleLine1, titleLine1) && sameText(slide?.titleLine2, titleLine2));

/** The banner fields go before the older hero photo. Some pages share one list of fields, so it is copied, never changed. */
function withBannerFields(fields) {
  if (fields.some(({ key }) => key === "bannerImage")) return fields;
  const firstImage = fields.findIndex(({ key }) => /image$/i.test(key) && !/logo/i.test(key));
  const at = firstImage < 0 ? fields.length : firstImage;
  return [...fields.slice(0, at), ...BANNER_FIELDS.map((field) => ({ ...field })), ...fields.slice(at)];
}

/**
 * Gives every page with a hero its full-width banner, and every slide of the home slider its own.
 * A page saved before this gets the fields when it is read (syncDocWithDefaults), so nothing has to be seeded.
 */
export function addHeroBanners(pages) {
  for (const [key, banner] of Object.entries(HERO_BANNERS)) {
    const page = pages[key];
    if (!page?.sections.hero) continue; // home slides are below; About Us has its own model
    page.sections = { ...page.sections, hero: { ...page.sections.hero, ...bannerValues(banner) } };
    page.definition = {
      ...page.definition,
      sections: page.definition.sections.map((section) =>
        section.key === "hero" ? { ...section, fields: withBannerFields(section.fields) } : section),
    };
  }

  const { home } = pages;
  const slider = home.sections.heroSlider;
  home.sections = {
    ...home.sections,
    heroSlider: {
      ...slider,
      items: slider.items.map((slide, index) => ({ ...slide, ...bannerValues(SLIDE_BANNERS[index]) })),
    },
  };
  home.definition = {
    ...home.definition,
    sections: home.definition.sections.map((section) =>
      section.key === "heroSlider" ? { ...section, items: { ...section.items, fields: withBannerFields(section.items.fields) } } : section),
  };
}
