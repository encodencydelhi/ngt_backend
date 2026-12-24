import sections from "./privacyPolicyContent.json" with { type: "json" };

export const PRIVACY_POLICY_PAGE_KEY = "privacyPolicy";
const title = "Privacy Policy";
const path = "/privacy-policy";
const description =
  "How Namo Gange Trust collects, uses and protects your personal information.";

const IMAGE = /(^image$|Image$)/;
const LINK = /(Href|Url)$/;

const maxFor = (key, value) =>
  LINK.test(key) || IMAGE.test(key) || key === "href"
    ? 2048
    : key === "body"
      ? Math.max(5000, String(value ?? "").length * 2)
      : Math.max(600, String(value ?? "").length * 2);

function fields(sample, required = []) {
  return Object.keys(sample)
    .filter((key) => key !== "isActive" && !Array.isArray(sample[key]))
    .map((key) => ({
      key,
      max: maxFor(key, sample[key]),
      ...(required.includes(key) && { required: true }),
    }));
}

function listMeta(label, addLabel, sample, required = [], { canAdd = true, min = 1, max = 24, uniqueField } = {}) {
  return {
    label,
    addLabel,
    canAdd,
    min,
    max,
    ...(uniqueField && { uniqueField }),
    fields: fields(sample, required),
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

export const PRIVACY_POLICY_PAGE_DEFAULT = {
  title,
  path,
  sections,
  seo: {
    metaTitle: "Privacy Policy | Namo Gange Trust",
    metaDescription: description,
    metaKeywords:
      "Privacy Policy, Namo Gange Trust, Personal Information, Data Protection, Donor Privacy",
    canonicalUrl: `https://namogange.org${path}`,
    ogTitle: "Privacy Policy | Namo Gange Trust",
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
    key: PRIVACY_POLICY_PAGE_KEY,
    title,
    path,
    sections: [
      section("hero", "01. Hero Banner", ["title", "subtitle"]),
      section("ourPolicies", "02. Sidebar: Our Policies", ["heading"], {
        items: listMeta(
          "Policy Links",
          "Add Policy Link",
          sections.ourPolicies.items[0],
          ["label", "href"],
          { min: 1, max: 16 },
        ),
      }),
      section("toolbar", "03. Metadata Toolbar & Actions", [
        "tocHeading",
        "effectiveDateLabel",
        "effectiveDateValue",
        "draftUpdatedLabel",
        "draftUpdatedValue",
        "printLabel",
        "downloadPdfLabel",
      ]),
      section("introCallout", "04. Introduction Callout", ["body"]),
      section("policySections", "05. Policy Sections (01–09)", [], {
        items: listMeta(
          "Policy Sections",
          "Add Policy Section",
          sections.policySections.items[0],
          ["num", "id", "title", "body"],
          { min: 1, max: 24, uniqueField: "id" },
        ),
      }),
      section("enquiries", "06. Privacy Enquiries Card", [
        "eyebrow",
        "heading",
        "orgName",
        "address",
        "email",
        "phone",
        "ctaLabel",
        "ctaHref",
      ]),
    ],
  },
};
