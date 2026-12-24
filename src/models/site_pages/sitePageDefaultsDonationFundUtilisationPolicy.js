import sections from "./donationFundUtilisationPolicyContent.json" with { type: "json" };

export const DONATION_FUND_UTILISATION_POLICY_PAGE_KEY = "donationFundUtilisationPolicy";
const path = "/donation-fund-utilisation-policy";
const description =
  "Read how Namo Gange Trust accepts donations, manages charitable funds and handles receipts, tax benefits, foreign contributions and refunds.";

const sectionNames = {
  hero: "01. Page Banner",
  document: "02. Effective Date & Introduction",
  policy: "03. Policy Sections",
  enquiry: "04. Enquiry Card",
};

const fields = {
  hero: [
    { key: "title", required: true, max: 120 },
    { key: "subtitle", required: true, max: 250 },
  ],
  document: [
    { key: "effectiveDate", required: true, max: 80 },
    { key: "updated", required: true, max: 80 },
    { key: "intro", required: true, max: 900 },
  ],
  policy: [],
  enquiry: [
    { key: "heading", required: true, max: 120 },
    { key: "organisation", required: true, max: 120 },
    { key: "address", required: true, max: 250 },
    { key: "email", required: true, max: 120 },
    { key: "phone", required: true, max: 40 },
    { key: "buttonLabel", required: true, max: 60 },
    { key: "emailSubject", required: true, max: 120 },
  ],
};

const policyItems = {
  label: "Policy sections",
  addLabel: "Add section",
  canAdd: true,
  min: 1,
  max: 15,
  // Each heading becomes an in-page link, so headings must differ
  uniqueField: "heading",
  fields: [
    { key: "heading", required: true, max: 120 },
    { key: "text", required: true, max: 1500 },
  ],
};

const title = sections.hero.title;

export const DONATION_FUND_UTILISATION_POLICY_PAGE_DEFAULT = {
  title,
  path,
  sections,
  seo: {
    metaTitle: `${title} | Namo Gange Trust`,
    metaDescription: description,
    metaKeywords: "donation policy, fund utilisation, Namo Gange Trust, CSR, 80G, tax receipts",
    h1Tag: title,
    breadcrumbName: title,
    ogTitle: `${title} | Namo Gange Trust`,
    ogDescription: description,
    robotsIndex: true,
    robotsFollow: true,
  },
  definition: {
    key: DONATION_FUND_UTILISATION_POLICY_PAGE_KEY,
    title,
    path,
    sections: Object.keys(sections).map((sectionKey) => ({
      key: sectionKey,
      name: sectionNames[sectionKey],
      fields: fields[sectionKey],
      items: sectionKey === "policy" ? policyItems : null,
    })),
  },
};
