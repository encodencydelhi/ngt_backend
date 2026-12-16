import sections from "./theYogshalaExpoContent.json" with { type: "json" };

export const THE_YOGSHALA_EXPO_PAGE_KEY = "theYogshalaExpo";
const title = "The Yogshala Expo (2016–2021)";
const path = "/event/the-yogshala-expo";
const description =
  "Exhibition archive for The Yogshala Expo (2016–2021) at Pragati Maidan, New Delhi — yoga, Ayurveda, seminars and past edition records.";

const IMAGE = /(^image$|Image$)/;
const LINK = /(Href|Url)$/;
const maxFor = (key, value) =>
  LINK.test(key) || IMAGE.test(key) || key === "href"
    ? 2048
    : Math.max(600, String(value ?? "").length * 2);

function fields(sample, required = [], options = {}) {
  return Object.keys(sample)
    .filter((key) => key !== "isActive" && !Array.isArray(sample[key]))
    .map((key) => ({
      key,
      ...(options[key] ? { options: options[key] } : { max: maxFor(key, sample[key]) }),
      ...(required.includes(key) && { required: true }),
    }));
}

function listMeta(label, addLabel, sample, required, options = {}, { min = 0, max = 24 } = {}) {
  return {
    label,
    addLabel,
    canAdd: true,
    min,
    max,
    fields: fields(sample, required, options),
  };
}

function section(key, name, required = [], { items = null, extraLists } = {}) {
  return {
    key,
    name,
    fields: fields(sections[key], required),
    items,
    ...(extraLists && { extraLists }),
  };
}

export const THE_YOGSHALA_EXPO_PAGE_DEFAULT = {
  title,
  path,
  sections,
  seo: {
    metaTitle: `${title} | Namo Gange Trust`,
    metaDescription: description,
    metaKeywords: "The Yogshala Expo, Yoga Ayurveda Exhibition, Pragati Maidan, Arogya Sangoshthi, Namo Gange Trust",
    canonicalUrl: `https://namogange.org${path}`,
    ogTitle: `${title} | Namo Gange Trust`,
    ogDescription: description,
    ogImage: "",
    h1Tag: title,
    breadcrumbName: title,
    robotsIndex: true,
    robotsFollow: true,
    schemaMarkup: "",
    canonicalTag: "",
    openGraphTags: "",
  },
  definition: {
    key: THE_YOGSHALA_EXPO_PAGE_KEY,
    title,
    path,
    sections: [
      section("hero", "01. Hero", ["titleLead", "titleAccent", "image", "imageAlt", "logoImage", "logoImageAlt"]),
      section("glance", "02. The Expo at a Glance", ["title", "venue", "spotlightImage", "spotlightImageAlt"]),
      section("about", "03. About The Yogshala Expo", ["title", "image", "imageAlt"]),
      section("missionVision", "04. Mission & Vision", ["title", "missionTitle", "visionTitle", "missionImage", "visionImage"]),
      section("legacy", "05. Our Legacy & Impact", ["title", "image", "imageAlt"], {
        items: listMeta("Impact Highlights", "Add Highlight", sections.legacy.items[0], ["num", "title", "copy"], {}, { min: 1, max: 8 }),
      }),
      section("milestones", "06. Milestones at Pragati Maidan", ["title"], {
        items: listMeta(
          "Milestone Cards",
          "Add Edition",
          sections.milestones.items[0],
          ["eyebrow", "year", "copy", "cardTheme"],
          { cardTheme: ["Light Card", "Dark Card"] },
          { min: 1, max: 10 },
        ),
      }),
      section("sectors", "07. Exhibition Sectors", ["title"], {
        items: listMeta("Sectors", "Add Sector", sections.sectors.items[0], ["eyebrow", "title", "copy", "image", "imageAlt"], {}, { min: 1, max: 9 }),
      }),
      section("highlights", "08. Expo Highlights & Activities", ["title"], {
        items: listMeta("Highlights", "Add Activity", sections.highlights.items[0], ["eyebrow", "title", "copy", "image", "imageAlt"], {}, { min: 1, max: 12 }),
      }),
      section("whoTookPart", "09. Who Took Part?", ["title"], {
        items: listMeta("Participant Groups", "Add Group", sections.whoTookPart.items[0], ["eyebrow", "title", "copy", "image", "imageAlt"], {}, { min: 1, max: 9 }),
      }),
      section("benefits", "10. Benefits of Participation", ["title", "spotlightImage", "spotlightImageAlt"], {
        items: listMeta("Benefits", "Add Benefit", sections.benefits.items[0], ["eyebrow", "title", "copy"], {}, { min: 1, max: 10 }),
      }),
      section("arogyaSangoshthi", "11. Arogya Sangoshthi", ["title", "spotlightImage", "spotlightImageAlt"], {
        items: listMeta("Seminar Points", "Add Point", sections.arogyaSangoshthi.items[0], ["num", "title", "copy"], {}, { min: 1, max: 8 }),
      }),
      section("buyerSeller", "12. Buyer–seller meetings", ["title", "image", "imageAlt"]),
      section("yogaCompetition", "13. Yoga Competition", ["title", "image", "imageAlt"]),
      section("partners", "14. Partners & institutions", ["title", "image", "imageAlt"]),
      section("pastGlimpses", "15. Past Editions & Glimpses", ["title"], {
        items: listMeta(
          "Archive Photos",
          "Add Archive Photo",
          sections.pastGlimpses.items[0],
          ["title", "caption", "image", "imageAlt", "layout", "fit"],
          { layout: ["Standard", "Wide Banner"], fit: ["Flush", "Padded Frame"] },
          { min: 1, max: 12 },
        ),
      }),
      section("pastRecords", "16. Past Editions & Records", ["title"], {
        items: listMeta("Edition Records", "Add Edition", sections.pastRecords.items[0], ["year", "dates", "subtitle"], {}, { min: 1, max: 12 }),
      }),
      section("faq", "17. Frequently asked questions", ["title"], {
        extraLists: [
          {
            key: "leftFaqs",
            ...listMeta("Left Column Questions", "Add Question", sections.faq.leftFaqs[0], ["q", "a"], {}, { min: 1, max: 15 }),
          },
          {
            key: "rightFaqs",
            ...listMeta("Right Column Questions", "Add Question", sections.faq.rightFaqs[0], ["q", "a"], {}, { min: 1, max: 15 }),
          },
        ],
      }),
      section("archiveEnquiries", "18. Archive enquiries", ["title"], {
        items: listMeta("Enquiry Topics", "Add Topic", sections.archiveEnquiries.items[0], ["num", "topic"], {}, { min: 1, max: 16 }),
      }),
      section("enquiryModal", "19. Archive Enquiry & Confirmation Modal", ["title", "submitLabel", "confirmTitle"]),
    ],
  },
};
