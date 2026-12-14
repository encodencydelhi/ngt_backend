// Contact Us Footer page (admin /pages/contact-us-footer, frontend /contact bottom footer).
export const CONTACT_US_FOOTER_PAGE_KEY = "contactUsFooter";

const title = "Contact Us Footer";
const path = "/contact";
const description = "Manage the footer content, links and bottom bar displayed on the Contact Us page.";

const linkListSection = (key, name, max = 12) => ({
  key,
  name,
  fields: [{ key: "title", required: true }],
  items: {
    label: "Link",
    addLabel: "Add link",
    canAdd: true,
    max,
    fields: [
      { key: "label", required: true },
      { key: "href", required: true },
    ],
  },
});

export const CONTACT_US_FOOTER_PAGE_DEFAULT = {
  title,
  path,
  sections: {
    footerBrand: {
      isActive: true,
      companyName: "Namo Gange Trust",
      tagline: "PUBLIC CHARITABLE TRUST · EST. 2015",
      description:
        "We support communities through health and wellness, women’s empowerment, environmental care, arts and culture, and humanitarian sewa.",
      initiativesHeading: "OUR INITIATIVES INCLUDE",
      initiativesText: "Ann Sewa, Aviral Ganga and Moksha Sewa",
    },
    footerExplore: {
      isActive: true,
      title: "Explore",
      items: [
        { label: "Home", href: "/" },
        { label: "About Us", href: "/about" },
        { label: "Our Journey", href: "/about" },
        { label: "Missions", href: "/activities/missions" },
        { label: "Our Impact", href: "/about#our-impact" },
        { label: "Events", href: "/event" },
        { label: "Media & Press", href: "/media-press" },
      ],
    },
    footerGetInvolved: {
      isActive: true,
      title: "Get Involved",
      items: [
        { label: "Become a Volunteer", href: "/join/volunteer" },
        { label: "CSR & Partnerships", href: "/support" },
        { label: "Support a Cause", href: "/support" },
        { label: "Donate", href: "/donate" },
        { label: "Careers Enquiry", href: "/career" },
      ],
    },
    footerResources: {
      isActive: true,
      title: "Resources",
      items: [
        { label: "Contact Us", href: "/contact" },
        { label: "Office Locations", href: "#office-directory" },
        { label: "Moksha Sewa", href: "/objectives/moksha-sewa" },
        { label: "Request Free Assistance", href: "/support" },
      ],
    },
    footerBottom: {
      isActive: true,
      copyrightText: "© 2026 Namo Gange Trust. All rights reserved.",
      sitemapLabel: "Sitemap ▾",
      sitemapHref: "/sitemap.xml",
      faqLabel: "FAQ ▾",
      privacyLabel: "Privacy Enquiries",
      privacyHref: "/support",
      termsLabel: "Terms Enquiries",
      termsHref: "/support",
      creditLabel: "Designed & developed by",
      creditName: "enCodency",
      creditSuffix: "Pvt. Ltd.",
      creditHref: "https://encodency.com",
      backToTopLabel: "Back to top ↑",
    },
  },
  seo: {
    metaTitle: `${title} | Namo Gange Trust`,
    metaDescription: description,
    metaKeywords: "contact us footer, Namo Gange Trust",
    canonicalUrl: `https://namogange.org${path}`,
    ogTitle: title,
    ogDescription: description,
    ogImage: "",
    h1Tag: title,
    breadcrumbName: title,
    schemaMarkup: "",
    robotsIndex: true,
    robotsFollow: true,
  },
  definition: {
    key: CONTACT_US_FOOTER_PAGE_KEY,
    title,
    path,
    sections: [
      {
        key: "footerBrand",
        name: "1. Footer Brand Column",
        fields: [
          { key: "companyName", required: true },
          { key: "tagline" },
          { key: "description", max: 500 },
          { key: "initiativesHeading" },
          { key: "initiativesText", max: 300 },
        ],
        items: null,
      },
      linkListSection("footerExplore", "2. Explore Links"),
      linkListSection("footerGetInvolved", "3. Get Involved Links"),
      linkListSection("footerResources", "4. Resources Links"),
      {
        key: "footerBottom",
        name: "5. Bottom Copyright & Utility Bar",
        fields: [
          { key: "copyrightText" },
          { key: "sitemapLabel" },
          { key: "sitemapHref" },
          { key: "faqLabel" },
          { key: "privacyLabel" },
          { key: "privacyHref" },
          { key: "termsLabel" },
          { key: "termsHref" },
          { key: "creditLabel" },
          { key: "creditName" },
          { key: "creditSuffix" },
          { key: "creditHref" },
          { key: "backToTopLabel" },
        ],
        items: null,
      },
    ],
  },
};
