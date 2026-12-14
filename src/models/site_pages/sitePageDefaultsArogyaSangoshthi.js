import sections from "./arogyaSangoshthiContent.json" with { type: "json" };

export const AROGYA_SANGOSHTHI_PAGE_KEY = "arogyaSangoshthi";
const title = "Arogya Sangoshthi";
const path = "/event/arogya-sangoshthi";
const description = "Explore the 19–21 August 2027 Arogya Sangoshthi seminar, delegate registration, abstract submissions and the 18th edition gallery.";

function fields(keys, required = []) {
  return keys.map((key) => ({
    key,
    max: key.endsWith("Href") ? 2048 : 600,
    ...(required.includes(key) && { required: true }),
    ...(["deadlineDate", "dateStart"].includes(key) && { format: "date" }),
  }));
}

function list(label, addLabel, max, itemFields, min = 0) {
  return { label, addLabel, canAdd: true, min, max, fields: itemFields };
}

function section(key, name, required, items = null) {
  const keys = Object.keys(sections[key]).filter((field) => field !== "isActive" && field !== "items");
  return { key, name, fields: fields(keys, required), items };
}

export const AROGYA_SANGOSHTHI_PAGE_DEFAULT = {
  title,
  path,
  sections,
  seo: {
    metaTitle: `${title} | Namo Gange Trust`,
    metaDescription: description,
    metaKeywords: "Arogya Sangoshthi, AYUSH conference, integrated healthcare, Namo Gange Trust",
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
    key: AROGYA_SANGOSHTHI_PAGE_KEY,
    title,
    path,
    sections: [
      section("hero", "1. Conference Hero", ["title", "image", "imageAlt"]),
      section("upcomingSeminar", "2. Upcoming Seminar & Day-wise Programme", ["heading", "venue"],
        list("Programme Days", "Add Day", 7, fields(["dayLabel", "title", "description"], ["dayLabel", "title"]), 1)),
      section("visitorInfo", "3. Before You Visit", ["heading"]),
      section("officialWebsite", "4. Seminar Spotlight", ["heading", "logoImage", "logoImageAlt", "spotlightImage", "spotlightImageAlt"]),
      section("participation", "5. Participation & Abstract Deadline", ["heading", "delegateHeading", "presenterHeading"]),
      section("aboutAndMilestones", "6. About, Mission & Vision", ["aboutHeading", "aboutImage", "aboutImageAlt"]),
      section("impact", "7. Purpose, Impact & Past Editions", ["heading", "image", "imageAlt"],
        list("Documented Examples", "Add Example", 12, fields(["year", "edition", "title", "description", "linkLabel", "href"], ["year", "title"]))),
      section("galleryRecap", "8. 18th Edition Photo Gallery", ["heading"],
        list("Gallery Photos", "Add Photo", 24, fields(["title", "image", "imageAlt"], ["title", "image"]), 1)),
      section("faq", "9. Frequently Asked Questions", ["heading", "image", "imageAlt"],
        list("Questions", "Add Question", 30, [
          { key: "category", options: ["Registration", "Abstracts"], required: true },
          ...fields(["question", "answer"], ["question", "answer"]),
        ], 1)),
      section("enquiries", "10. Conference & Trust Enquiries", ["heading", "archiveImage", "archiveImageAlt", "conferenceHeading", "trustHeading"]),
    ],
  },
};
