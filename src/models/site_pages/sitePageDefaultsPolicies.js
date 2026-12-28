// Policy pages built from the approved "Final Desktop Mobile" policy designs.
// Shared with ngt_frontend/components/legal/policies/*Content.json (byte-identical).
import childSafeguardingSections from "./childSafeguardingPolicyContent.json" with { type: "json" };
import cookieSections from "./cookiePolicyContent.json" with { type: "json" };
import grievanceRedressalSections from "./grievanceRedressalPolicyContent.json" with { type: "json" };
import volunteerBeneficiaryProtectionSections from "./volunteerProtectionPolicyContent.json" with { type: "json" };

export const COOKIE_POLICY_PAGE_KEY = "cookiePolicy";
export const CHILD_SAFEGUARDING_POLICY_PAGE_KEY = "childSafeguardingPolicy";
export const VOLUNTEER_BENEFICIARY_PROTECTION_POLICY_PAGE_KEY = "volunteerProtectionPolicy";
export const GRIEVANCE_REDRESSAL_POLICY_PAGE_KEY = "grievanceRedressalPolicy";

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

function policyPage({ key, path, sections, description }) {
  const title = sections.hero.title;
  return {
    title,
    path,
    sections,
    seo: {
      metaTitle: title + " | Namo Gange Trust",
      metaDescription: description,
      h1Tag: title,
      breadcrumbName: title,
      ogTitle: title + " | Namo Gange Trust",
      ogDescription: description,
      robotsIndex: true,
      robotsFollow: true,
    },
    definition: {
      key,
      title,
      path,
      sections: Object.keys(sections).map((sectionKey) => ({
        key: sectionKey,
        name: sectionNames[sectionKey],
        fields: key === COOKIE_POLICY_PAGE_KEY && sectionKey === "document"
          ? [...fields.document, { key: "cookieSettingsLabel", max: 80 }]
          : fields[sectionKey],
        items: sectionKey === "policy" ? policyItems : null,
      })),
    },
  };
}

export const COOKIE_POLICY_PAGE_DEFAULT = policyPage({
  key: COOKIE_POLICY_PAGE_KEY,
  path: "/cookie-policy",
  sections: cookieSections,
  description: "How the Namo Gange Trust website uses essential cookies and optional analytics, and how you can review or change your cookie choices.",
});

export const CHILD_SAFEGUARDING_POLICY_PAGE_DEFAULT = policyPage({
  key: CHILD_SAFEGUARDING_POLICY_PAGE_KEY,
  path: "/child-safeguarding-policy",
  sections: childSafeguardingSections,
  description: "How Namo Gange Trust protects children in its programmes, seeks guardian permission, handles photos and stories, and receives safeguarding concerns.",
});

export const VOLUNTEER_BENEFICIARY_PROTECTION_POLICY_PAGE_DEFAULT = policyPage({
  key: VOLUNTEER_BENEFICIARY_PROTECTION_POLICY_PAGE_KEY,
  path: "/volunteer-beneficiary-protection-policy",
  sections: volunteerBeneficiaryProtectionSections,
  description: "How Namo Gange Trust protects volunteers and beneficiaries: fair eligibility, volunteer conduct, safety, free assistance limits and confidentiality.",
});

export const GRIEVANCE_REDRESSAL_POLICY_PAGE_DEFAULT = policyPage({
  key: GRIEVANCE_REDRESSAL_POLICY_PAGE_KEY,
  path: "/grievance-redressal-policy",
  sections: grievanceRedressalSections,
  description: "How to raise a grievance or accessibility request with Namo Gange Trust, how concerns are handled and escalated, and how confidentiality is protected.",
});
