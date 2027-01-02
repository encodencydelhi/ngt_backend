import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
// @ts-expect-error The site page controller is JavaScript.
import { syncDocWithDefaults } from "../src/controllers/site_pages/sitePageController.js";
// @ts-expect-error The About page model is JavaScript.
import AboutPage from "../src/models/about_us/aboutPageModel.js";
// @ts-expect-error The site page defaults are JavaScript.
import { SITE_PAGE_DEFAULTS } from "../src/models/site_pages/sitePageDefaults.js";

type Fields = Record<string, unknown> & { items?: Record<string, unknown>[] };
type Page = { sections: Record<string, Fields>; definition: { sections: { key: string; fields: { key: string; label?: string }[] }[] } };
type Banner = { image: string; mobileImage: string; alt: string };
const defaults = SITE_PAGE_DEFAULTS as Record<string, Page>;
const banners: Record<string, Banner> = JSON.parse(readFileSync(new URL("../src/models/site_pages/heroBanners.json", import.meta.url), "utf8"));
const FIELDS = ["bannerImage", "bannerMobileImage", "bannerImageAlt"];

/** A page as it was saved before the banners existed */
function oldPage(key: string, change: (sections: Page["sections"]) => void = () => undefined) {
  const { sections, definition } = structuredClone(defaults[key]);
  for (const section of Object.values(sections)) {
    for (const part of [section, ...(section.items ?? [])]) for (const field of FIELDS) delete part[field];
  }
  const before = structuredClone(sections);
  change(sections);
  return { key, sections, defaults: before, definition, seo: {}, markModified() {} };
}

test("every page with a banner can edit it, each field once, with a name", () => {
  for (const [key, banner] of Object.entries(banners)) {
    if (key.startsWith("home:") || key === "aboutUs" || key === "locations") continue;
    const hero = defaults[key].sections.hero;
    assert.deepEqual(FIELDS.map((field) => hero[field]), [banner.image, banner.mobileImage, banner.alt], key);
    const fields = defaults[key].definition.sections.find((section) => section.key === "hero")?.fields ?? [];
    for (const name of FIELDS) assert.equal(fields.filter((field) => field.key === name && field.label).length, 1, key + " " + name);
  }
});

test("a page saved earlier gets its banner when it is read, and keeps what staff choose", async () => {
  for (const key of ["annSewa", "donateAnnSewa", "eventLanding", "arogyaFilmFestival"]) {
    const page = await syncDocWithDefaults(oldPage(key, ({ hero }) => { hero.eyebrow = "Edited by staff"; }));
    assert.equal(page.sections.hero.bannerImage, banners[key].image, key);
    assert.equal(page.sections.hero.bannerMobileImage, banners[key].mobileImage, key);
    assert.equal(page.sections.hero.eyebrow, "Edited by staff");
  }
  const own = "https://res.cloudinary.com/demo/image/upload/own.webp";
  const edited = await syncDocWithDefaults(oldPage("annSewa", ({ hero }) => Object.assign(hero, { bannerImage: "", bannerMobileImage: own })));
  assert.equal(edited.sections.hero.bannerImage, "", "a removed banner stays removed");
  assert.equal(edited.sections.hero.bannerMobileImage, own);
});

test("a home slide keeps the banner of its subject when staff move or add slides", async () => {
  const slides = defaults.home.sections.heroSlider.items ?? [];
  assert.equal(slides[5].eyebrow?.toString().startsWith("MOKSHA SEWA"), true);
  assert.equal(slides[5].bannerImage, banners["home:moksha-sewa"].image);
  const page = await syncDocWithDefaults(oldPage("home", ({ heroSlider }) => {
    const items = heroSlider.items ?? [];
    heroSlider.items = [{ ...items[0], eyebrow: "NEW SUBJECT", titleLine1: "A new slide" }, items[5], items[0]];
  }));
  assert.deepEqual(page.sections.heroSlider.items.map((slide: Record<string, unknown>) => slide.bannerImage),
    ["", banners["home:moksha-sewa"].image, banners["home:humanitarian-services"].image]);
});

test("the two links taken out of the header leave a saved menu, until staff add one again", async () => {
  const links = defaults.siteLayout.sections.navigation.items ?? [];
  const old = [{ label: "Support the Trust", href: "/support", dropdownMenu: "GET INVOLVED" }, { label: "Apply for Membership", href: "/join/memberForm", dropdownMenu: "GET INVOLVED" }];
  const own = { label: "Donate", href: "/donate", dropdownMenu: "GET INVOLVED" };
  const menu = async (items: unknown[], previous: unknown[]) => {
    const page = oldPage("siteLayout", ({ navigation }) => { navigation.items = items as Record<string, unknown>[]; });
    page.defaults.navigation.items = previous as Record<string, unknown>[];
    return (await syncDocWithDefaults(page)).sections.navigation.items;
  };
  assert.equal(links.some(({ href }) => href === "/support" || href === "/join/memberForm"), false);
  assert.deepEqual(await menu([...links, ...old], [...links, ...old]), links);
  assert.deepEqual(await menu([...links, ...old, own], [...links, ...old]), [...links, own]);
  assert.deepEqual(await menu([...links, old[0]], links), [...links, old[0]], "added again after the change");
});

test("the About page saved earlier has its banner, and a removed one stays removed", () => {
  assert.equal(new AboutPage({ hero: { h1: "Saved" } }).toObject().hero.bannerImage, banners.aboutUs.image);
  assert.equal(new AboutPage({ hero: { bannerImage: "" } }).toObject().hero.bannerImage, "");
});
