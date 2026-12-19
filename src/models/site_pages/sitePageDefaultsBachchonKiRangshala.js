import sections from "./bachchonKiRangshalaContent.json" with { type: "json" };

export const BACHCHON_KI_RANGSHALA_PAGE_KEY = "bachchonKiRangshala";
const title = "Bachchon Ki Rangshala";
const path = "/activities/missions/bachchon-ki-rangshala";
const description =
  "Bachchon Ki Rangshala brings Namo Gange Trust’s five missions to schools and colleges through themed painting competitions, awareness discussions, awards and certificates.";

const IMAGE = /(^image$|Image$)/;
const LINK = /(Href|Url)$/;
const FORM_OPTIONS = ["host", "participation", "volunteer", "csr", "support"];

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

function listMeta(
  label,
  addLabel,
  sample,
  required = [],
  options = {},
  { canAdd = true, min = 1, max = 24, uniqueField } = {},
) {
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

function section(key, name, required = [], { items = null } = {}) {
  return {
    key,
    name,
    fields: fields(sections[key], required),
    items,
  };
}

export const BACHCHON_KI_RANGSHALA_PAGE_DEFAULT = {
  title,
  path,
  sections,
  seo: {
    metaTitle: `${title} | Kala & Sanskriti Mission | Namo Gange Trust`,
    metaDescription: description,
    metaKeywords:
      "Bachchon Ki Rangshala, Painting Competition, Kala and Sanskriti, Namo Gange Trust, School Art Competition",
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
    key: BACHCHON_KI_RANGSHALA_PAGE_KEY,
    title,
    path,
    sections: [
      section("hero", "01. Hero & Quick Actions", ["titleLead", "titleAccent", "image", "imageAlt"], {
        items: listMeta(
          "Quick Action Bar",
          "Add Action",
          sections.hero.items[0],
          ["title", "subtitle", "form"],
          { form: FORM_OPTIONS },
          { canAdd: false, min: 3, max: 3 },
        ),
      }),
      section("about", "02. About Bachchon Ki Rangshala", ["heading", "mainImage", "leftImage", "rightImage"]),
      section("purpose", "03. Our Purpose", ["heading"], {
        items: listMeta(
          "Purpose Cards",
          "Add Card",
          sections.purpose.items[0],
          ["title", "description", "image", "imageAlt"],
          {},
          { min: 1, max: 6 },
        ),
      }),
      section("socialAwareness", "04. Social Awareness Through Art", ["heading", "mainImage", "leftImage", "rightImage"], {
        items: listMeta(
          "Awareness Points",
          "Add Point",
          sections.socialAwareness.items[0],
          ["text"],
          {},
          { min: 1, max: 10 },
        ),
      }),
      section("themes", "05. Five Missions & Themes", ["heading"], {
        items: listMeta(
          "Theme Cards",
          "Add Theme",
          sections.themes.items[0],
          ["title", "description", "image", "imageAlt"],
          {},
          { min: 1, max: 10 },
        ),
      }),
      section("howItWorks", "06. How It Works", ["heading"], {
        items: listMeta(
          "Steps",
          "Add Step",
          sections.howItWorks.items[0],
          ["num", "title", "description", "image", "imageAlt"],
          {},
          { min: 1, max: 12 },
        ),
      }),
      section("schoolsColleges", "07. Schools & Colleges", ["heading"], {
        items: listMeta(
          "Campus Cards",
          "Add Card",
          sections.schoolsColleges.items[0],
          ["title", "description", "ctaLabel", "leftImage", "rightImage"],
          {},
          { min: 1, max: 4 },
        ),
      }),
      section("guidelines", "08. Competition Guidelines", ["heading", "description", "leftImage", "rightImage"]),
      section("awards", "09. Awards & Recognition", ["heading", "mainImage", "leftImage", "rightImage"]),
      section("upcoming", "10. Upcoming Competitions", ["heading", "mainImage", "leftImage", "rightImage"]),
      section("impact", "11. Creating a Positive Impact", ["heading"], {
        items: listMeta(
          "Impact Cards",
          "Add Card",
          sections.impact.items[0],
          ["title", "description", "image", "imageAlt"],
          {},
          { min: 1, max: 8 },
        ),
      }),
      section("gallery", "12. Creative Concept Gallery", ["heading"], {
        items: listMeta(
          "Gallery Photos",
          "Add Photo",
          sections.gallery.items[0],
          ["id", "title", "description", "image", "imageAlt"],
          {},
          { min: 1, max: 12, uniqueField: "id" },
        ),
      }),
      section("volunteer", "13. Volunteer With Us", ["heading", "mainImage", "leftImage", "rightImage"], {
        items: listMeta(
          "Volunteer Roles",
          "Add Role",
          sections.volunteer.items[0],
          ["text"],
          {},
          { min: 1, max: 10 },
        ),
      }),
      section("csr", "14. CSR & Institutional Partnerships", ["heading"], {
        items: listMeta(
          "Partnership Cards",
          "Add Card",
          sections.csr.items[0],
          ["title", "description", "ctaLabel", "form", "leftImage", "rightImage"],
          { form: FORM_OPTIONS },
          { min: 1, max: 4 },
        ),
      }),
      section("faq", "15. Frequently Asked Questions", ["heading", "mainImage", "topImage", "bottomImage"], {
        items: listMeta(
          "FAQ Questions & Answers",
          "Add Question",
          sections.faq.items[0],
          ["question", "answer"],
          {},
          { min: 1, max: 24 },
        ),
      }),
      section("enquiryModals", "16. Enquiry Modals & Confirmation", ["submitLabel", "confirmHeading", "returnCtaLabel"], {
        items: listMeta(
          "Modal Copy",
          "Add Modal",
          sections.enquiryModals.items[0],
          ["form", "title", "subtitle", "topicTag", "confirmText"],
          { form: FORM_OPTIONS },
          { canAdd: false, min: 5, max: 5 },
        ),
      }),
    ],
  },
};
