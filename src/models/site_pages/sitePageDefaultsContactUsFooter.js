// Contact Us Footer page (admin /pages/contact-us-footer, frontend /contact custom footer).
export const CONTACT_US_FOOTER_PAGE_KEY = "contactUsFooter";

const title = "Contact Us Footer";
const path = "/contact";
const description = "Manage the Contact Us page custom footer, map, core values, links and bottom bar.";

const linkSectionDef = (key, name, itemLabel) => ({
  key,
  name,
  fields: [{ key: "title" }],
  items: {
    label: itemLabel,
    addLabel: "Add link",
    canAdd: true,
    max: 12,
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
    supportBar: {
      isActive: true,
      title: "Find support. Get involved.",
      subtitle: "Get help, volunteer or support a cause.",
      ctaIcon: "https://res.cloudinary.com/dq8fqakjf/image/upload/v1796976563/site_pages/defaults/contact_icons_footer-cta-phone.png",
      ctaIconAlt: "Find support",
      primaryCtaLabel: "Request help",
      primaryCtaHref: "/contact#write-to-trust",
      secondaryCtaLabel: "Become a volunteer",
      secondaryCtaHref: "/join/volunteer",
      tertiaryCtaLabel: "Donate",
      tertiaryCtaHref: "/donate",
    },
    brand: {
      isActive: true,
      logoImage: "/contact/namo-gange-logo.webp",
      logoAlt: "Namo Gange Trust",
      companyName: "Namo Gange Trust",
      tagline: "PUBLIC CHARITABLE TRUST · EST. 2015",
      description:
        "We support communities through health and wellness, women’s empowerment, environmental care, arts and culture, and humanitarian sewa.",
      initiativesLabel: "OUR INITIATIVES INCLUDE",
      initiativesText: "Ann Sewa, Aviral Ganga and Moksha Sewa",
    },
    explore: {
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
    getInvolved: {
      isActive: true,
      title: "Get Involved",
      items: [
        { label: "Become a Volunteer", href: "/join/volunteer" },
        { label: "CSR & Partnerships", href: "/csr-partnerships" },
        { label: "Support a Cause", href: "/donate" },
        { label: "Donate", href: "/donate" },
        { label: "Careers Enquiry", href: "/career" },
      ],
    },
    resources: {
      isActive: true,
      title: "Resources",
      items: [
        { label: "Contact Us", href: "/contact" },
        { label: "Office Locations", href: "#office-directory" },
        { label: "Moksha Sewa", href: "/activities/missions/moksha-sewa" },
        { label: "Request Free Assistance", href: "/contact#write-to-trust" },
      ],
    },
    officeMap: {
      isActive: true,
      mapEyebrow: "OFFICE LOCATIONS",
      mapTitle: "Find us on the map",
      mapSubtitle: "Choose a city or tap its pin for Google Maps directions.",
      mapImage: "https://res.cloudinary.com/dq8fqakjf/image/upload/v1796976564/site_pages/defaults/contact_map-uk-india.png",
      mapImageAlt: "Office locations map for United Kingdom and India",
      mapCredit: "India map source: Survey of India, Government of India",
      items: [
        { label: "Ghaziabad · Delhi–NCR", href: "https://maps.app.goo.gl/J7hjbqfpKiSvtBDg7" },
        { label: "Visakhapatnam", href: "https://www.google.com/maps/search/?api=1&query=Door+No.+36-46-51,+Main+Road,+Kancharapalem,+Visakhapatnam+530008" },
        { label: "Luton, UK", href: "https://www.google.com/maps/search/?api=1&query=6+Liddel+Close,+Luton,+Bedfordshire,+LU3+1TW,+United+Kingdom" },
      ],
    },
    coreValues: {
      isActive: true,
      items: [
        { title: "COMPASSION", subtitle: "Caring with empathy", iconImage: "https://res.cloudinary.com/dq8fqakjf/image/upload/v1796976565/site_pages/defaults/contact_icons_val-compassion.png", iconImageAlt: "Compassion icon" },
        { title: "DIGNITY", subtitle: "Respect in every interaction", iconImage: "https://res.cloudinary.com/dq8fqakjf/image/upload/v1796976565/site_pages/defaults/contact_icons_val-dignity.png", iconImageAlt: "Dignity icon" },
        { title: "SERVICE", subtitle: "Practical community sewa", iconImage: "https://res.cloudinary.com/dq8fqakjf/image/upload/v1796976566/site_pages/defaults/contact_icons_val-service.png", iconImageAlt: "Service icon" },
        { title: "TRUST", subtitle: "Transparent accountability", iconImage: "https://res.cloudinary.com/dq8fqakjf/image/upload/v1796976567/site_pages/defaults/contact_icons_val-trust.png", iconImageAlt: "Trust icon" },
        { title: "TOGETHER", subtitle: "Working as one family", iconImage: "https://res.cloudinary.com/dq8fqakjf/image/upload/v1796976567/site_pages/defaults/contact_icons_val-together.png", iconImageAlt: "Together icon" },
      ],
    },
    bottomBar: {
      isActive: true,
      copyrightText: "© 2026 Namo Gange Trust. All rights reserved.",
      items: [
        { label: "Sitemap ▾", href: "/sitemap.xml" },
        { label: "FAQ ▾", href: "#write-to-trust" },
        { label: "Privacy Enquiries", href: "/support" },
        { label: "Terms Enquiries", href: "/support" },
      ],
    },
    credits: {
      isActive: true,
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
        key: "supportBar",
        name: "Support CTA Bar",
        fields: [
          { key: "title" },
          { key: "subtitle" },
          { key: "ctaIcon" },
          { key: "ctaIconAlt" },
          { key: "primaryCtaLabel" },
          { key: "primaryCtaHref" },
          { key: "secondaryCtaLabel" },
          { key: "secondaryCtaHref" },
          { key: "tertiaryCtaLabel" },
          { key: "tertiaryCtaHref" },
        ],
        items: null,
      },
      {
        key: "brand",
        name: "Footer Brand & Initiatives",
        fields: [
          { key: "logoImage" },
          { key: "logoAlt" },
          { key: "companyName" },
          { key: "tagline" },
          { key: "description", max: 500 },
          { key: "initiativesLabel" },
          { key: "initiativesText" },
        ],
        items: null,
      },
      linkSectionDef("explore", "Explore Links", "Explore link"),
      linkSectionDef("getInvolved", "Get Involved Links", "Get Involved link"),
      linkSectionDef("resources", "Resources Links", "Resources link"),
      {
        key: "officeMap",
        name: "Office Locations Map",
        fields: [
          { key: "mapEyebrow" },
          { key: "mapTitle" },
          { key: "mapSubtitle" },
          { key: "mapImage" },
          { key: "mapImageAlt" },
          { key: "mapCredit" },
        ],
        items: {
          label: "City map button",
          addLabel: "Add city",
          canAdd: true,
          max: 6,
          fields: [
            { key: "label", required: true },
            { key: "href", required: true },
          ],
        },
      },
      {
        key: "coreValues",
        name: "5 Core Values Strip",
        fields: [],
        items: {
          label: "Core value",
          addLabel: "Add value",
          canAdd: true,
          max: 8,
          fields: [
            { key: "title", required: true },
            { key: "subtitle" },
            { key: "iconImage" },
            { key: "iconImageAlt" },
          ],
        },
      },
      {
        key: "bottomBar",
        name: "Copyright & Bottom Links",
        fields: [{ key: "copyrightText" }],
        items: {
          label: "Bottom link",
          addLabel: "Add link",
          canAdd: true,
          max: 8,
          fields: [
            { key: "label", required: true },
            { key: "href", required: true },
          ],
        },
      },
      {
        key: "credits",
        name: "Credits & Back to Top",
        fields: [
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
