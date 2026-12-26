import { extraList } from "./extraList.js";
import sections from "./globalHealthcareAwardsContent.json" with { type: "json" };

export const GLOBAL_HEALTHCARE_AWARDS_PAGE_KEY = "globalHealthcareAwards";
const title = "Global Healthcare Excellence Awards";
const path = "/event/global-healthcare-excellence-awards";
const description =
  "Namo Gange Global Healthcare Excellence Award (4th Edition, 19–21 August 2027, Pragati Maidan, New Delhi alongside the 10th IHWE): ten award categories, eligibility, nomination process and past edition records.";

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

function listMeta(label, addLabel, sample, required = [], options = {}, { canAdd = true, min = 1, max = 24, uniqueField } = {}) {
  return {
    label,
    addLabel,
    canAdd,
    min,
    max,
    ...(uniqueField && { uniqueField }),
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

const FLOW_OPTIONS = [
  "nomination",
  "attendance",
  "sponsorship",
  "partnership",
  "media",
  "general",
  "archive",
];

export const GLOBAL_HEALTHCARE_AWARDS_PAGE_DEFAULT = {
  title,
  path,
  sections,
  seo: {
    metaTitle: `Namo Gange Global Healthcare Excellence Award 2027 | Namo Gange Trust`,
    metaDescription: description,
    metaKeywords:
      "Global Healthcare Excellence Awards, Namo Gange Trust, IHWE Awards, Healthcare Award India, AYUSH Excellence Awards",
    canonicalUrl: `https://namogange.org${path}`,
    ogTitle: `Namo Gange Global Healthcare Excellence Award 2027 | Namo Gange Trust`,
    ogDescription: description,
    ogImage: "",
    h1Tag: "Namo Gange Global Healthcare Excellence Award",
    breadcrumbName: title,
    robotsIndex: true,
    robotsFollow: true,
    schemaMarkup: "",
    canonicalTag: "",
    openGraphTags: "",
  },
  definition: {
    key: GLOBAL_HEALTHCARE_AWARDS_PAGE_KEY,
    title,
    path,
    sections: [
      section(
        "hero",
        "01. Hero & Anchor Navigation",
        ["accessibleTitle", "logoImage", "logoImageAlt", "trophyImage", "trophyImageAlt", "primaryCtaLabel", "secondaryCtaLabel"],
        {
          items: listMeta(
            "Anchor Navigation Links",
            "Add Anchor Link",
            sections.hero.items[0],
            ["label", "href"],
            {},
            { min: 1, max: 14 },
          ),
        },
      ),
      section("upcoming", "02. Upcoming Edition", ["heading", "days", "monthYear", "venue", "image", "imageAlt"]),
      section("about", "03. About the Awards", ["heading", "image", "imageAlt"], {
        items: listMeta(
          "Stat Cards",
          "Add Stat",
          sections.about.items[0],
          ["value", "label", "cardTheme"],
          { cardTheme: ["Normal", "Accent"] },
          { min: 1, max: 4 },
        ),
      }),
      section("missionVision", "04. Mission & Vision", ["heading", "missionTitle", "visionTitle", "missionImage", "visionImage"], {
        items: listMeta(
          "Bottom Pillars",
          "Add Pillar",
          sections.missionVision.items[0],
          ["title", "description"],
          {},
          { min: 1, max: 6 },
        ),
      }),
      section("categories", "05. Award Categories", ["heading", "ctaLabel"], {
        items: listMeta(
          "Award Categories",
          "Add Category",
          sections.categories.items[0],
          ["id", "title", "description"],
          {},
          { min: 1, max: 24, uniqueField: "id" },
        ),
      }),
      section("whoCanNominate", "06. Who Can Be Nominated?", ["heading"], {
        items: listMeta(
          "Eligible Participant Groups",
          "Add Group",
          sections.whoCanNominate.items[0],
          ["icon", "title", "description"],
          { icon: ["cross", "spark", "building", "flask", "heart", "globe"] },
          { min: 1, max: 12 },
        ),
      }),
      section("eligibility", "07. Eligibility & Supporting Evidence", ["heading", "image", "imageAlt"], {
        items: listMeta(
          "Checklist Requirements",
          "Add Requirement",
          sections.eligibility.items[0],
          ["text"],
          {},
          { min: 1, max: 12 },
        ),
      }),
      section("nominationProcess", "08. How to Express Nomination Interest", ["heading"], {
        items: listMeta(
          "Nomination Steps",
          "Add Step",
          sections.nominationProcess.items[0],
          ["step", "title", "description"],
          {},
          { min: 1, max: 6 },
        ),
        extraLists: [
          {
            key: "tags",
            ...listMeta(
              "Before You Begin Tags",
              "Add Tag",
              sections.nominationProcess.tags[0],
              ["label"],
              {},
              { min: 1, max: 8 },
            ),
          },
        ],
      }),
      section("assessment", "09. Assessment & Selection", ["heading"], {
        items: listMeta(
          "Assessment Stages",
          "Add Stage",
          sections.assessment.items[0],
          ["icon", "title", "description"],
          { icon: ["check", "clipboard", "target", "sparkle"] },
          { min: 1, max: 6 },
        ),
        extraLists: [
          {
            key: "tags",
            ...listMeta(
              "Proposed Review Focus Tags",
              "Add Focus Tag",
              sections.assessment.tags[0],
              ["label"],
              {},
              { min: 1, max: 8 },
            ),
          },
        ],
      }),
      section("jury", "10. Jury Panel and Distinguished Guests", ["heading", "cardTitle", "image", "imageAlt"]),
      section("ceremony", "11. Awards Ceremony (IHWE 2027)", ["heading", "dates", "venue", "image", "imageAlt"]),
      section("pastEditions", "12. Past Editions", ["heading"], {
        items: listMeta(
          "Edition Cards",
          "Add Edition",
          sections.pastEditions.items[0],
          ["ordinal", "title", "description"],
          {},
          { min: 1, max: 12 },
        ),
      }),
      section("glimpses", "13. Glimpses and Event Records", ["heading"], {
        items: listMeta(
          "Archive Photos",
          "Add Photo",
          sections.glimpses.items[0],
          ["image", "imageAlt", "imageCaption"],
          {},
          { min: 1, max: 12 },
        ),
      }),
      section("partnerships", "14. Partner With the Awards", ["heading", "image", "imageAlt"], {
        items: listMeta(
          "Partnership Routes",
          "Add Route",
          sections.partnerships.items[0],
          ["icon", "title", "description", "ctaLabel", "flow"],
          { icon: ["sparkle", "target", "media"], flow: FLOW_OPTIONS },
          { min: 1, max: 6 },
        ),
      }),
      section("faq", "15. Frequently Asked Questions", ["heading", "cardTitle", "image", "imageAlt"], {
        items: listMeta(
          "FAQ Questions & Answers",
          "Add FAQ",
          sections.faq.items[0],
          ["question", "answer"],
          {},
          { min: 1, max: 24 },
        ),
        extraLists: [extraList("enquiryTips", "What to include in an enquiry", sections.faq.enquiryTips, { addLabel: "Add tip", max: 8, required: ["text"] })],
      }),
      section("getInTouch", "16. Get in Touch With the Awards Team", ["heading", "phone", "email"], {
        items: listMeta(
          "Enquiry Route Cards",
          "Add Route Card",
          sections.getInTouch.items[0],
          ["title", "description", "ctaLabel", "flow"],
          { flow: FLOW_OPTIONS },
          { min: 1, max: 10 },
        ),
      }),
      section("enquiryModals", "17. Enquiry Modal Copy & Confirmation", ["noticeText", "submitLabel", "confirmTitle"], {
        items: listMeta(
          "Enquiry Dialog Headers",
          "Add Dialog",
          sections.enquiryModals.items[0],
          ["flow", "eyebrow", "title", "subtitle", "topicTag"],
          { flow: FLOW_OPTIONS },
          { canAdd: false, min: 7, max: 7 },
        ),
      }),
    ],
  },
};
