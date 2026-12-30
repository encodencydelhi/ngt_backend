import { load } from "cheerio";
import Objective from "../objective/objectiveModel.js";
import Initiative from "../initiative/initiativeModel.js";
import GalleryImage from "../GalleryImageModel.js";

const sources = {
  objective: { model: Objective, prefix: "obj", path: "/objectives" },
  initiative: { model: Initiative, prefix: "ini", path: "/initiatives" },
  album: { model: GalleryImage, prefix: "alb", path: "/gallery/photos" },
};
const recordKeyPattern = /^(obj|ini|alb)([a-f0-9]{24})$/;
const displayTitle = (slug) => slug.replace(/-/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
const objectiveSlug = (value) => String(value ?? "").toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
const asText = (value) => typeof value === "string" ? value : "";

export function sanitizeDetailHtml(value) {
  const $ = load(asText(value), {}, false);
  $("script, style, svg, math, iframe, object, embed, template, noscript, form").remove();
  const allowed = new Set(["a", "b", "blockquote", "br", "div", "em", "h2", "h3", "h4", "hr", "i", "li", "ol", "p", "s", "span", "strong", "u", "ul"]);
  $("*").each((_, node) => {
    const element = $(node);
    if (!allowed.has(node.name)) {
      element.replaceWith(element.contents());
      return;
    }
    const href = element.attr("href");
    for (const name of Object.keys(node.attribs)) element.removeAttr(name);
    if (node.name === "a" && href && /^(?:https?:\/\/|mailto:|tel:|#|\/(?!\/))/i.test(href) && !/[\s\\]/.test(href)) {
      element.attr("href", href);
    }
  });
  return $.html();
}

export const isDetailPageKey = (key) => recordKeyPattern.test(key ?? "");
const textField = (key, max = 240) => ({ key, max });
const rich = (key) => ({ key, rich: true, max: 20000 });
const section = (key, name, fields, items = null) => ({ key, name, fields, items });
const list = (label, addLabel, fields, length) => ({ label, addLabel, canAdd: true, max: Math.max(100, length), fields });

function buildPage(kind, record, initiatives) {
  const source = sources[kind];
  const key = source.prefix + record._id;
  const slug = asText(record.slug);
  const path = source.path + "/" + slug;
  const fallbackTitle = displayTitle(slug);
  const title = kind === "album" ? fallbackTitle : asText(record.title) || fallbackTitle;
  const sections = { hero: { isActive: true, heading: "", bannerImage: "", bannerAlt: "" } };
  const definitions = [section("hero", "Banner and Heading", [
    textField("heading"), { key: "bannerImage" }, ...(kind === "album" ? [textField("bannerAlt")] : []),
  ])];

  if (kind === "objective") {
    sections.content = {
      isActive: true, title: fallbackTitle, image: asText(record.image),
      intro: "“The embodies the spirit of selfless service, guiding individuals toward inner peace, spiritual growth, and compassionate living.”",
      description: sanitizeDetailHtml(record.desc),
    };
    const items = initiatives.filter((row) => objectiveSlug(row.objective_catagory) === slug).map((row) => ({
      title: asText(row.title), description: sanitizeDetailHtml(row.desc), image: asText(row.image),
      imageAlt: asText(row.image_alt), href: row.slug ? "/initiatives/" + row.slug : "#",
    }));
    sections.related = {
      isActive: true, items, readMoreLabel: "Read More", emptyMessage: "No initiatives available for this category.",
    };
    definitions.push(
      section("content", "Objective Overview", [textField("title"), textField("intro", 1500), rich("description"), { key: "image" }]),
      section("related", "Related Initiatives", [textField("readMoreLabel"), textField("emptyMessage", 500)], list("Initiatives", "Add initiative", [
        textField("title"), rich("description"), { key: "image" }, textField("imageAlt"), { key: "href" },
      ], items.length)),
    );
  } else if (kind === "initiative") {
    sections.content = {
      isActive: true, title, image: asText(record.image), imageAlt: asText(record.image_alt),
      description: sanitizeDetailHtml(record.page_description), overviewLabel: "Overview",
    };
    definitions.push(section("content", "Initiative Overview", [
      textField("title"), textField("overviewLabel"), { key: "image" }, textField("imageAlt"), rich("description"),
    ]));
  } else {
    sections.content = { isActive: true, title, galleryLabel: "Gallery" };
    definitions.push(section("content", "Album Title", [textField("title"), textField("galleryLabel")]));
  }

  if (kind !== "objective") {
    const images = kind === "album" ? record.images : record.pages_images;
    const items = (images ?? []).map((entry) => ({
      image: asText(typeof entry === "string" ? entry : entry?.url),
      imageAlt: asText(entry?.alt) || (kind === "album" ? asText(record.category) || asText(record.image_alt) : ""),
    })).filter(({ image }) => image);
    sections.photos = { isActive: true, items };
    if (kind === "initiative") {
      sections.photos.heading = "Initiative";
      sections.photos.headingAccent = "Glimpses";
      sections.photos.description = "A glimpse of <strong>impactful moments</strong> and <strong>meaningful efforts</strong> captured during this initiative, reflecting our continuous commitment towards <strong>positive change</strong>, social responsibility, and overall community development. These visuals highlight the dedication, planning, and execution behind every step taken to bring real transformation and create a meaningful difference. Each moment showcases how collective efforts and strong values can lead to sustainable progress and inspire others to contribute towards a better tomorrow.";
    }
    definitions.push(section("photos", "Gallery Photos", kind === "initiative" ? [
      textField("heading"), textField("headingAccent"), rich("description"),
    ] : [], list("Photos", "Add photo", [{ key: "image", required: true }, textField("imageAlt")], items.length)));
  }

  return {
    key, title, path, sections,
    seo: { metaTitle: (title + " | Namo Gange Trust").slice(0, 65), metaDescription: (title + " on the Namo Gange Trust website.").slice(0, 155) },
    definition: { key, title, path, sections: definitions },
  };
}

const active = { status: "Active", deletedAt: null, slug: { $type: "string", $ne: "" } };
const orderedInitiatives = () => Initiative.find(active).sort({ createdAt: -1 }).lean();

export async function listDetailPageDefaults() {
  const [objectives, initiatives, albums] = await Promise.all([
    Objective.find(active).lean(), orderedInitiatives(), GalleryImage.find(active).lean(),
  ]);
  return [
    ...objectives.map((record) => buildPage("objective", record, initiatives)),
    ...initiatives.map((record) => buildPage("initiative", record, [])),
    ...albums.map((record) => buildPage("album", record, [])),
  ];
}

/** Lightweight inventory rows for the paginated admin list; do not assemble full page content here. */
export async function listDetailPageSummaries() {
  const [objectives, initiatives, albums] = await Promise.all([
    Objective.find(active).select("_id slug title").lean(),
    Initiative.find(active).select("_id slug title").lean(),
    GalleryImage.find(active).select("_id slug").lean(),
  ]);
  const make = (kind, record) => {
    const source = sources[kind];
    const slug = asText(record.slug);
    const fallback = displayTitle(slug);
    const title = kind === "album" ? fallback : asText(record.title) || fallback;
    return {
      key: source.prefix + record._id, title, path: source.path + "/" + slug,
      seo: { metaTitle: (title + " | Namo Gange Trust").slice(0, 65), metaDescription: (title + " on the Namo Gange Trust website.").slice(0, 155) },
      sections: { hero: { isActive: true }, content: { isActive: true }, ...(kind === "objective" ? { related: { isActive: true } } : { photos: { isActive: true } }) },
    };
  };
  return [
    ...objectives.map((record) => make("objective", record)),
    ...initiatives.map((record) => make("initiative", record)),
    ...albums.map((record) => make("album", record)),
  ];
}

export async function getDetailPageDefaults(key) {
  const match = recordKeyPattern.exec(key);
  if (!match) return null;
  const kind = Object.keys(sources).find((name) => sources[name].prefix === match[1]);
  return getDetailPageBy(kind, { _id: match[2] });
}

export async function getDetailPageBy(kind, filter) {
  const source = Object.hasOwn(sources, kind) ? sources[kind] : null;
  if (!source) return null;
  const record = await source.model.findOne({ ...active, ...filter }).lean();
  if (!record) return null;
  return buildPage(kind, record, kind === "objective" ? await orderedInitiatives() : []);
}
