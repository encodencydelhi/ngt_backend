type Field = { key: string };
type SectionMeta = { key: string; fields?: Field[] | null; items?: { fields?: Field[] } | null };
type Values = Record<string, unknown>;
type PageContent = {
  key?: string;
  sections?: Record<string, Values | null | undefined> | null;
  definition?: { sections?: SectionMeta[] } | null;
  seo?: Values | null;
  publish?: Values | null;
};

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const imageUrl = (value: unknown) => (/^(?:https?:\/)?\//i.test(text(value)) ? text(value) : "");
/** A picture of the page itself: not its phone version, a logo, an icon or a map */
const isPagePhoto = ({ key }: Field) => /image$|photo$/i.test(key) && !/mobile|logo|icon|map/i.test(key);

/** The first photo of the first visible section that has one: on almost every page, the hero */
function mainPhoto(page: PageContent | undefined, defaults: PageContent | undefined) {
  for (const meta of (defaults ?? page)?.definition?.sections ?? []) {
    const fallback = defaults?.sections?.[meta.key];
    const section = page?.sections?.[meta.key] ?? fallback;
    if (!section || section.isActive === false) continue;
    for (const { key } of (meta.fields ?? []).filter(isPagePhoto)) {
      const photo = imageUrl(section[key] ?? fallback?.[key]);
      if (photo) return photo;
    }
    const items: unknown[] = Array.isArray(section.items) ? section.items : [];
    for (const { key } of (meta.items?.fields ?? []).filter(isPagePhoto)) {
      for (const item of items) {
        const photo = item && typeof item === "object" ? imageUrl((item as Values)[key]) : "";
        if (photo) return photo;
      }
    }
  }
  return "";
}

/**
 * Several CMS pages can share one address: /contact and its footer, or /donate/ann-sewa and the older "Annadaan Seva"
 * programme card (one hero, no other section). The page itself is the one with a hero and the most sections.
 */
export function mainPage<T extends PageContent>(pages: T[]): T | undefined {
  const size = ({ definition }: T) => {
    const sections = definition?.sections ?? [];
    return sections.length + (sections.some(({ key }) => /^hero/i.test(key)) ? 1000 : 0);
  };
  return pages.reduce<T | undefined>((best, page) => (!best || size(page) > size(best) ? page : best), undefined);
}

/**
 * What a page is shared with when its OG image is empty: the Featured Image from Page Settings, then the page's own
 * picture. Sent beside the SEO record, so an OG image the staff cleared still reads back as empty.
 */
export function pageShareImages(page: PageContent | undefined, defaults?: PageContent) {
  const featured = imageUrl(page?.publish?.featuredImage);
  const picture = imageUrl(page?.seo?.ogImage) || imageUrl(defaults?.seo?.ogImage) || mainPhoto(page, defaults);
  return { ...(featured ? { featured_image: featured } : {}), ...(picture ? { page_image: picture } : {}) };
}
