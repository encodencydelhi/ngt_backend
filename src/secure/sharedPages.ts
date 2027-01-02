type Field = { key: string };
type SectionMeta = { key: string; fields?: Field[] | null; items?: { fields?: Field[] } | null };
type Values = Record<string, unknown>;
export type PageContent = {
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

/**
 * The pictures a page can be shared with. The full-width hero banner is left out: its left half is kept empty for the
 * page's text. It is the `bannerImage` that has a phone version; an album's own `bannerImage` has none and stays.
 */
function pagePhotos(fields: Field[] | null | undefined) {
  const hasFullBanner = fields?.some(({ key }) => key === "bannerMobileImage");
  return (fields ?? []).filter((field) => isPagePhoto(field) && !(hasFullBanner && field.key === "bannerImage"));
}

/** The first photo of the first visible section that has one: on almost every page, the hero */
function mainPhoto(page: PageContent | undefined, defaults: PageContent | undefined) {
  for (const meta of (defaults ?? page)?.definition?.sections ?? []) {
    const fallback = defaults?.sections?.[meta.key];
    const section = page?.sections?.[meta.key] ?? fallback;
    if (!section || section.isActive === false) continue;
    for (const { key } of pagePhotos(meta.fields)) {
      const photo = imageUrl(section[key] ?? fallback?.[key]);
      if (photo) return photo;
    }
    const items: unknown[] = Array.isArray(section.items) ? section.items : [];
    for (const { key } of pagePhotos(meta.items?.fields)) {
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

/** The website's logo, also its favicon: the staff can share a page with it instead of the hero */
export const SITE_ICON = "/logo.png";

/**
 * The OG image the staff chose, or "". The editors used to save a page's built-in picture along with the other SEO
 * fields: nobody chose it, its file may be deleted since, and it must not replace the hero the page has now.
 */
export function chosenShareImage(value: unknown, defaults: PageContent[] = []) {
  const url = text(value);
  const builtIn = /\/(?:site_pages|about_page)\/defaults\//i.test(url) || defaults.some(({ seo }) => text(seo?.ogImage) === url);
  return builtIn ? "" : url;
}

/** The same Open Graph Tags, without an og:image that nobody chose. Its width, height and alt go with it. */
export function chosenShareTags(tags: string, defaults: PageContent[] = []) {
  const metaTag = /<meta\b[^<>]*>/gi;
  const isImage = (tag: string) => /["']og:image\b/i.test(tag);
  const urls = (tags.match(metaTag) ?? []).filter(isImage).map((tag) => /\bcontent\s*=\s*["']([^"']*)/i.exec(tag)?.[1] ?? "");
  if (!urls.some((url) => url && !chosenShareImage(url, defaults))) return tags;
  return tags.replace(metaTag, (tag) => (isImage(tag) ? "" : tag));
}

/**
 * What a page is shared with when its OG image is empty: the Featured Image from Page Settings, then the page's hero.
 * Sent beside the SEO record, so an OG image the staff cleared still reads back as empty.
 */
export function pageShareImages(page: PageContent | undefined, defaults?: PageContent) {
  const featured = imageUrl(page?.publish?.featuredImage);
  const picture = mainPhoto(page, defaults);
  return { ...(featured ? { featured_image: featured } : {}), ...(picture ? { page_image: picture } : {}) };
}
