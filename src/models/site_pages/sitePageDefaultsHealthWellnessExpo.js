export const HEALTH_WELLNESS_EXPO_PAGE_KEY = "healthWellnessExpo";
const title = "International Health & Wellness Expo (IHWE)";
const path = "/event/international-health-wellness-expo";
const description =
  "10th International Health & Wellness Expo 2027 (19–21 Aug, Pragati Maidan, New Delhi) — exhibition sectors, Arogya Sangoshthi & Buyer–Seller Meet.";
const IMG = "/event/international-health-wellness-expo";

function fields(keys, required = []) {
  return keys.map((key) => ({
    key,
    max: key.endsWith("Href") || key === "href" || key === "mapUrl" ? 2048 : 650,
    ...(required.includes(key) && { required: true }),
    ...((key.endsWith("Href") || key === "href" || key === "mapUrl") && { format: "link" }),
  }));
}

function list(label, addLabel, keys, required = [], { min = 0, max = 24 } = {}) {
  return { label, addLabel, canAdd: true, min, max, fields: fields(keys, required) };
}

function section(key, name, { required = ["title"], items = null, extraLists } = {}) {
  const keys = Object.keys(sections[key]).filter(
    (field) => field !== "isActive" && !Array.isArray(sections[key][field])
  );
  return { key, name, fields: fields(keys, required), items, ...(extraLists && { extraLists }) };
}

const sections = {
  hero: {
    isActive: true,
    eyebrow: "10TH INTERNATIONAL HEALTH & WELLNESS EXPO 2027",
    title: "International Health & Wellness Expo",
    subtitle: "19–21 August 2027 • Hall No. 12, Bharat Mandapam (Pragati Maidan), New Delhi",
    description:
      "Asia's leading B2B & B2C platform uniting Ayurveda, Yoga, Naturopathy, Organic Living, Holistic Medicine, Wellness Products, and Healthcare Innovation.",
    image: "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797326456/site_pages/defaults/event/international-health-wellness-expo/logo-new-v2.webp",
    imageAlt: "10th International Health & Wellness Expo 2027 logo",
    primaryLabel: "Book a Stall / Exhibit",
    primaryHref: "#event-enquiries",
    secondaryLabel: "Register as Visitor",
    secondaryHref: "#event-enquiries",
  },
  upcomingEvent: {
    isActive: true,
    eyebrow: "UPCOMING EVENT",
    title: "10th IHWE 2027 — Dates, Venue & Highlights",
    description:
      "Three days of exhibition, scientific conferences, buyer–seller meets, and healthcare excellence awards.",
    dates: "19–21 August 2027",
    venue: "Hall No. 12, Bharat Mandapam, Pragati Maidan, New Delhi",
    websiteHref: "https://ihwe.in/",
  },
  about: {
    isActive: true,
    eyebrow: "IHWE & ITS ORGANISERS",
    title: "About the Expo",
    description:
      "Organised by Namo Gange Trust, IHWE brings together practitioners, manufacturers, institutions, policymakers, and wellness seekers on one national and international platform.",
  },
  missionVision: {
    isActive: true,
    eyebrow: "IHWE 2027",
    title: "Mission & Vision",
    description:
      "Advancing integrative healthcare, traditional Indian medical systems, and sustainable wellness industries globally.",
  },
  whyPlatform: {
    isActive: true,
    eyebrow: "WHY THIS PLATFORM",
    title: "Why Exhibit or Attend IHWE 2027",
    description:
      "Direct access to healthcare buyers, distributors, AYUSH practitioners, hospitals, and conscious consumers.",
  },
  reach: {
    isActive: true,
    eyebrow: "IMPACT ACROSS PAST EDITIONS",
    title: "Nine Editions of Growing Reach",
    description: "Consistent participation across exhibitors, delegates, speakers, and visitors.",
    items: [
      { value: "9", label: "Completed Editions" },
      { value: "100,000+", label: "Visitors" },
      { value: "1,000+", label: "Exhibitors" },
      { value: "10,000+", label: "Delegates" },
      { value: "1,500+", label: "Speakers" },
    ],
  },
  sectors: {
    isActive: true,
    eyebrow: "IHWE 2027",
    title: "Exhibition Sectors",
    description: "Explore key focus pavilions across traditional, organic, and modern wellness.",
  },
  highlights: {
    isActive: true,
    eyebrow: "IHWE 2027",
    title: "Expo Highlights",
    description: "Curated programmes running alongside the three-day exhibition.",
  },
  whoParticipate: {
    isActive: true,
    eyebrow: "IHWE 2027",
    title: "Who Should Participate",
    description: "Designed for manufacturers, practitioners, institutions, and trade buyers.",
  },
  benefits: {
    isActive: true,
    eyebrow: "IHWE 2027",
    title: "Key Benefits",
    description: "Tangible value for exhibitors, visitors, and institutional partners.",
  },
  arogyaSangoshthi: {
    isActive: true,
    eyebrow: "CONFERENCE & SEMINAR",
    title: "19th Arogya Sangoshthi",
    description: "National seminar on integrative health, Ayurveda research, and clinical practice.",
  },
  buyerSellerMeet: {
    isActive: true,
    eyebrow: "IHWE 2027",
    title: "Buyer–Seller Meet",
    description: "Structured B2B matchmaking between wellness brands and domestic/international buyers.",
  },
  healthcareAwards: {
    isActive: true,
    eyebrow: "IHWE 2027",
    title: "Healthcare Excellence Awards",
    description: "Recognising outstanding contributions across Ayurveda, Yoga, Naturopathy, and Holistic Healthcare.",
  },
  partnerships: {
    isActive: true,
    eyebrow: "IHWE 2027",
    title: "Partnerships & Sponsorships",
    description: "Collaborate as a Title Partner, Institutional Associate, or Pavilion Sponsor.",
  },
  gallery: {
    isActive: true,
    eyebrow: "IHWE 2027",
    title: "Glimpses from Past Editions",
    description: "Moments from the exhibition floor, seminars, and award ceremonies.",
    galleryHref: "https://namogangewellness.com/gallery-list?e-gallery=18",
  },
  venueGuide: {
    isActive: true,
    eyebrow: "VENUE & VISITOR INFORMATION",
    title: "Venue & Travel Guide",
    description: "Hall No. 12, Bharat Mandapam (Pragati Maidan), New Delhi — metro, rail, and road access.",
    mapUrl: "https://maps.google.com/?q=Hall+No.+12,+Bharat+Mandapam,+Pragati+Maidan,+New+Delhi",
  },
  faq: {
    isActive: true,
    eyebrow: "IHWE 2027",
    title: "Frequently Asked Questions",
    description: "Answers for exhibitors, visitors, delegates, and partners.",
  },
  enquiries: {
    isActive: true,
    eyebrow: "IHWE 2027",
    title: "Event Enquiries & Registration",
    description: "Reach out for stall booking, visitor passes, delegate registration, or awards nominations.",
  },
};

export const HEALTH_WELLNESS_EXPO_PAGE_DEFAULT = {
  title,
  path,
  sections,
  seo: {
    metaTitle: `${title} | Namo Gange Trust`,
    metaDescription: description,
    metaKeywords: "International Health and Wellness Expo, IHWE 2027, Pragati Maidan, Ayurveda Expo, Namo Gange Trust",
    canonicalUrl: `https://namogange.org${path}`,
    ogTitle: `${title} | Namo Gange Trust`,
    ogDescription: description,
    ogImage: "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797326456/site_pages/defaults/event/international-health-wellness-expo/logo-new-v2.webp",
    h1Tag: title,
    breadcrumbName: title,
    robotsIndex: true,
    robotsFollow: true,
    schemaMarkup: "",
    canonicalTag: "",
    openGraphTags: "",
  },
  definition: {
    key: HEALTH_WELLNESS_EXPO_PAGE_KEY,
    title,
    path,
    sections: [
      section("hero", "Expo Hero", { required: ["title", "image", "imageAlt"] }),
      section("upcomingEvent", "Upcoming Event & Venue", { required: ["title", "dates", "venue"] }),
      section("about", "About IHWE & Organisers"),
      section("missionVision", "Mission & Vision"),
      section("whyPlatform", "Why This Platform"),
      section("reach", "Impact & Reach Stats", {
        items: list("Reach Stats", "Add Stat", ["value", "label"], ["value", "label"]),
      }),
      section("sectors", "Exhibition Sectors"),
      section("highlights", "Expo Highlights"),
      section("whoParticipate", "Who Should Participate"),
      section("benefits", "Key Benefits"),
      section("arogyaSangoshthi", "19th Arogya Sangoshthi"),
      section("buyerSellerMeet", "Buyer–Seller Meet"),
      section("healthcareAwards", "Healthcare Excellence Awards"),
      section("partnerships", "Partnerships & Sponsorships"),
      section("gallery", "Past Editions Gallery"),
      section("venueGuide", "Venue & Travel Guide"),
      section("faq", "Frequently Asked Questions"),
      section("enquiries", "Event Enquiries & Registration"),
    ],
  },
};
