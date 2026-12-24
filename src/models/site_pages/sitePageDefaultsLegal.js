import donationSections from "./donationFundUtilisationPolicyContent.json" with { type: "json" };
import privacyContent from "./privacyPolicyContent.json" with { type: "json" };

export const TERMS_PAGE_KEY = "terms";
export const REFUND_POLICY_PAGE_KEY = "refundPolicy";

const legalSectionDef = (name = "2. Policy Sections") => ({
  key: "sections",
  name,
  fields: [],
  items: {
    label: "Section",
    addLabel: "Add section",
    canAdd: true,
    max: 20,
    fields: [
      { key: "heading", required: true, max: 140 },
      { key: "body", required: true, rich: true, max: 4000 },
    ],
  },
});

const headerSectionDef = () => ({
  key: "header",
  name: "1. Page Header & Intro",
  fields: [
    { key: "breadcrumbHome", max: 40 },
    { key: "organizationLabel", max: 80 },
    { key: "title", required: true, max: 120 },
    { key: "description", max: 300 },
    { key: "subtitle", rich: true, max: 600 },
  ],
  items: null,
});

const sidebarSectionDef = () => ({
  key: "sidebar",
  name: "4. Sidebar Navigation",
  fields: [
    { key: "policiesNavTitle", max: 60 },
    { key: "tocNavTitle", max: 60 },
  ],
  items: {
    label: "Policy link",
    addLabel: "Add link",
    canAdd: true,
    max: 10,
    fields: [
      { key: "label", required: true, max: 80 },
      { key: "href", required: true, format: "link", max: 200 },
    ],
  },
});

const defaultSidebar = () => ({
  isActive: true,
  policiesNavTitle: "Our policies",
  tocNavTitle: "On this page",
  items: privacyContent.ourPolicies.items.filter(({ href }) => href).map((item) => ({ ...item })),
});

const enquiriesSectionDef = () => ({
  key: "enquiries",
  name: "3. Enquiries Box",
  fields: [
    { key: "heading", max: 80 },
    { key: "organization", max: 100 },
    { key: "address", max: 250 },
    { key: "email", max: 120 },
    { key: "phone", max: 40 },
    { key: "ctaLabel", max: 60 },
    { key: "ctaHref", format: "link", max: 200 },
  ],
  items: null,
});

export const TERMS_PAGE_DEFAULT = {
  title: "Terms & Conditions",
  path: "/terms",
  sections: {
    header: {
      isActive: true,
      breadcrumbHome: "Home",
      organizationLabel: "Namo Gange Trust",
      title: "Terms & Conditions",
      description: "Understand the terms that apply when using our website, forms and services.",
      subtitle:
        "Guidelines and terms for using Namo Gange Trust digital services, donations, and event registrations.",
    },
    sections: {
      isActive: true,
      items: [
        {
          heading: "1. Acceptance of Terms",
          body: "By accessing this website, submitting a form, registering for an event, or making a donation to Namo Gange Trust, you agree to these Terms & Conditions and our Privacy Policy.",
        },
        {
          heading: "2. Donations & Receipts",
          body: "Online donations are processed in Indian Rupees (INR) through Razorpay. Receipts are issued after server-side confirmation of payment capture.\nWhere applicable under Indian tax regulations, donors must provide accurate PAN and address details to receive an 80G tax receipt.",
        },
        {
          heading: "3. Event Registrations & Participation",
          body: "Event, expo, and programme registrations are subject to eligibility criteria, seat availability, and verification rules published on the respective event pages.\nRegistration fees (where applicable) are governed by our Refund & Cancellation Policy.",
        },
        {
          heading: "4. Acceptable Use",
          body: "You agree not to submit false information, attempt unauthorized access, or use automated tools to disrupt forms, OTP verification, or payment endpoints.",
        },
        {
          heading: "5. Contact",
          body: "For questions regarding these terms, please write to info@namogange.org or visit our Contact page.",
        },
      ],
    },
    enquiries: {
      isActive: true,
      heading: "General enquiries",
      organization: "Namo Gange Trust®",
      address: "Plot No. 12/52, Site II Industrial Area, Mohan Nagar, Ghaziabad 201007, Uttar Pradesh, India",
      email: "info@namogange.org",
      phone: "+91 9654900525",
      ctaLabel: "Contact the Trust",
      ctaHref: "/contact",
    },
    sidebar: defaultSidebar(),
  },
  seo: {
    metaTitle: "Terms & Conditions | Namo Gange Trust",
    metaDescription:
      "Terms governing the use of the Namo Gange Trust website, online donations, event registrations, and community programmes.",
  },
  definition: {
    key: TERMS_PAGE_KEY,
    title: "Terms & Conditions",
    path: "/terms",
    sections: [
      headerSectionDef(),
      legalSectionDef("2. Terms Sections"),
      enquiriesSectionDef(),
      sidebarSectionDef(),
    ],
  },
};

export const REFUND_POLICY_PAGE_DEFAULT = {
  title: "Refund & Cancellation Policy",
  path: "/refund-policy",
  sections: {
    header: {
      isActive: true,
      breadcrumbHome: "Home",
      organizationLabel: "Namo Gange Trust",
      title: "Refund & Cancellation Policy",
      description: "How refunds, cancellations and payment queries are handled by the Trust.",
      subtitle:
        "Clear rules for handling duplicate donations, payment errors, and event fee cancellations.",
    },
    sections: {
      isActive: true,
      items: [
        {
          heading: "1. Voluntary Donations",
          body: "Donations made to Namo Gange Trust support charitable and humanitarian programmes and are generally non-refundable once processed.",
        },
        {
          heading: "2. Duplicate or Erroneous Transactions",
          body: "If a donation was debited more than once due to a technical error or an incorrect amount was charged, please contact us within 7 days of the transaction with your payment reference and receipt number.\nVerified duplicate or erroneous charges are refunded to the original payment method through Razorpay within standard banking timelines.",
        },
        {
          heading: "3. Event & Programme Fees",
          body: "Event registration fees (such as filmmaker or competition entry fees) are non-refundable once the application has been submitted for review, unless an event is cancelled by the organizers.",
        },
        {
          heading: "4. How to Request a Review",
          body: "Email info@namogange.org with your full name, date of transaction, amount, and Razorpay payment/receipt ID.",
        },
      ],
    },
    enquiries: {
      isActive: true,
      heading: "Refund enquiries",
      organization: "Namo Gange Trust®",
      address: "Plot No. 12/52, Site II Industrial Area, Mohan Nagar, Ghaziabad 201007, Uttar Pradesh, India",
      email: "info@namogange.org",
      phone: "+91 9654900525",
      ctaLabel: "Email refund request",
      ctaHref: "mailto:info@namogange.org?subject=Refund%20Request",
    },
    sidebar: defaultSidebar(),
  },
  seo: {
    metaTitle: "Refund & Cancellation Policy | Namo Gange Trust",
    metaDescription:
      "Policy for donation refunds, duplicate transactions, and event registration fee cancellations at Namo Gange Trust.",
  },
  definition: {
    key: REFUND_POLICY_PAGE_KEY,
    title: "Refund & Cancellation Policy",
    path: "/refund-policy",
    sections: [
      headerSectionDef(),
      legalSectionDef("2. Refund Policy Sections"),
      enquiriesSectionDef(),
      sidebarSectionDef(),
    ],
  },
};

export const DONATION_POLICY_KEY = "donationFundUtilisationPolicy";
const donationPath = "/donation-fund-utilisation-policy";
const donationTitle = donationSections.hero.title;
const donationDescription =
  "Read how Namo Gange Trust accepts donations, manages charitable funds and handles receipts, tax benefits, foreign contributions and refunds.";
const donationFields = (section) => Object.keys(section).map((key) => ({
  key, required: true, max: 1000,
}));

export const DONATION_POLICY_DEFAULT = {
  title: donationTitle,
  path: donationPath,
  sections: donationSections,
  seo: {
    metaTitle: `${donationTitle} | Namo Gange Trust`,
    metaDescription: donationDescription,
    metaKeywords: "donation policy, fund utilisation, Namo Gange Trust, CSR, 80G, tax receipts",
    h1Tag: donationTitle,
    breadcrumbName: donationTitle,
    ogTitle: `${donationTitle} | Namo Gange Trust`,
    ogDescription: donationDescription,
    robotsIndex: true,
    robotsFollow: true,
  },
  definition: {
    key: DONATION_POLICY_KEY,
    title: donationTitle,
    path: donationPath,
    sections: [
      { key: "hero", name: "1. Page header", fields: donationFields(donationSections.hero), items: null },
      { key: "meta", name: "2. Dates and introduction", fields: donationFields(donationSections.meta), items: null },
      {
        key: "sections", name: "3. Policy sections", fields: [],
        items: {
          label: "Section", addLabel: "Add section", canAdd: true, min: 1, max: 20,
          fields: [
            { key: "id", max: 120 },
            { key: "number", max: 10 },
            { key: "title", required: true, max: 180 },
            { key: "text", required: true, max: 4000 },
          ],
        },
      },
      { key: "enquiry", name: "4. Donation enquiries", fields: donationFields(donationSections.enquiry), items: null },
    ],
  },
};
