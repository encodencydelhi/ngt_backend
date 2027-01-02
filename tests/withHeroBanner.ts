import { readFileSync } from "node:fs";

type Banner = { image: string; mobileImage: string; alt: string };
const banners: Record<string, Banner> = JSON.parse(readFileSync(new URL("../src/models/site_pages/heroBanners.json", import.meta.url), "utf8"));

/** A page's content file with the full-width hero banner that every page gets on top of it */
export function withHeroBanner<T extends { hero: object }>(key: string, content: T): T {
  const { image, mobileImage, alt } = banners[key];
  return { ...content, hero: { ...content.hero, bannerImage: image, bannerMobileImage: mobileImage, bannerImageAlt: alt } };
}
