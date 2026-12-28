import cards from "./ihweCards.json" with { type: "json" };
import imageDefaults from "./ihweImageDefaults.json" with { type: "json" };

export const HEALTH_WELLNESS_EXPO_PAGE_KEY = "healthWellnessExpo";
const title = "International Health & Wellness Expo (IHWE)";
const path = "/event/international-health-wellness-expo";
const description =
  "Explore the International Health & Wellness Expo, exhibition sectors, Arogya Sangoshthi, Buyer–Seller Meet and current visitor information.";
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
    ...imageDefaults.hero,
    eyebrow: "",
    title: "International Health & Wellness Expo 2027",
    subtitle: "",
    description: "",
    primaryLabel: "Book Your Stall",
    primaryHref: "#register",
    secondaryLabel: "Register as Visitor",
    secondaryHref: "#register",
  },
  upcomingEvent: {
    isActive: true,
    ...imageDefaults.upcomingEvent,
    eyebrow: "UPCOMING EVENT",
    title: "International Health & Wellness Expo",
    description: "Three days for the healthcare, AYUSH and wellness community.",
    dates: "19–21 August 2027",
    venue: "Hall No. 12, Pragati Maidan, New Delhi, India",
    websiteHref: "https://web.ihwe.in/",
  },
  about: {
    isActive: true,
    ...imageDefaults.about,
    eyebrow: "IHWE & ITS ORGANISERS",
    title: "About Us",
    description:
      "Organised by Namo Gange Trust, IHWE brings together practitioners, manufacturers, institutions, policymakers, and wellness seekers on one national and international platform.",
  },
  missionVision: {
    isActive: true,
    ...imageDefaults.missionVision,
    eyebrow: "IHWE 2027",
    title: "Mission & Vision",
    description:
      "Advancing integrative healthcare, traditional Indian medical systems, and sustainable wellness industries globally.",
  },
  whyPlatform: {
    isActive: true,
    ...imageDefaults.whyPlatform,
    eyebrow: "WHY IHWE IS NEEDED",
    title: "Why this platform matters",
    description:
      "Direct access to healthcare buyers, distributors, AYUSH practitioners, hospitals, and conscious consumers.",
  },
  reach: {
    isActive: true,
    ...imageDefaults.reach,
    eyebrow: "IMPACT ACROSS PAST EDITIONS",
    title: "The Reach of Past Editions",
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
    title: "Expo Highlights & Activities",
    description: "Explore the exhibition, join the conference and find the right people to meet.",
  },
  whoParticipate: {
    isActive: true,
    eyebrow: "IHWE 2027",
    title: "Who Can Participate?",
    description: "Designed for manufacturers, practitioners, institutions, and trade buyers.",
  },
  benefits: {
    isActive: true,
    ...imageDefaults.benefits,
    eyebrow: "IHWE 2027",
    title: "Benefits of Participation",
    description: "Choose what you want to get out of IHWE, from comparing products to finding the right partners.",
  },
  arogyaSangoshthi: {
    websiteHref: "https://arogyasangoshthi.com/",
    isActive: true,
    ...imageDefaults.arogyaSangoshthi,
    eyebrow: "CONFERENCE & SEMINAR",
    title: "Arogya Sangoshthi",
    description: "A healthcare conference that brings AYUSH and modern medicine together.",
  },
  buyerSellerMeet: {
    isActive: true,
    ...imageDefaults.buyerSellerMeet,
    eyebrow: "IHWE 2027",
    title: "Buyer–Seller Meet",
    description: "Planned B2B meetings to discuss sourcing, distribution and trade partnerships.",
  },
  healthcareAwards: {
    isActive: true,
    ...imageDefaults.healthcareAwards,
    eyebrow: "IHWE 2027",
    title: "Namo Gange Global Healthcare Excellence Awards",
    description: "Recognising contributions and innovation across healthcare, AYUSH and wellness.",
  },
  partnerships: {
    isActive: true,
    ...imageDefaults.partnerships,
    eyebrow: "IHWE 2027",
    title: "Partnerships & International Participation",
    description: "Work with IHWE to connect healthcare, AYUSH and wellness organisations across markets.",
  },
  gallery: {
    isActive: true,
    pavilionImage: imageDefaults.gallery.pavilionImage,
    pavilionImageAlt: imageDefaults.gallery.pavilionImageAlt,
    eyebrow: "IHWE 2027",
    title: "Past Editions & Glimpses",
    description: "From the exhibition floor to the conference stage.",
    galleryHref: "https://web.ihwe.in/gallery",
  },
  venueGuide: {
    isActive: true,
    ...imageDefaults.venueGuide,
    eyebrow: "VENUE & VISITOR INFORMATION",
    title: "Plan your visit to Pragati Maidan",
    description: "International Health & Wellness Expo 2027",
    mapUrl: "https://www.itpo.gov.in/visitors/how-to-reach",
  },
  faq: {
    isActive: true,
    ...imageDefaults.faq,
    eyebrow: "IHWE 2027",
    title: "Frequently asked questions",
    description: "Visitor passes, exhibitor bookings and programme registration.",
  },
  enquiries: {
    contactEmail: "info@ihwe.in",
    contactPhone: "+91 96549 00525",
    isActive: true,
    ...imageDefaults.enquiries,
    eyebrow: "IHWE 2027",
    title: "Registration & event enquiries",
    description: "Stall booking, visitor registration, partnerships and programme enquiries.",
  },
};

export const HEALTH_WELLNESS_EXPO_PAGE_DEFAULT = {
  title,
  path,
  sections,
  seo: {
    metaTitle: `${title} | Namo Gange Trust`,
    metaDescription: description,
    metaKeywords: "International Health and Wellness Expo, IHWE, Ayurveda Expo, Namo Gange Trust",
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
      section("arogyaSangoshthi", "Arogya Sangoshthi"),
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

// Keep the number and order of cards tied to the event design and form actions.
for (const [key, lists] of Object.entries(cards)) {
  const meta = HEALTH_WELLNESS_EXPO_PAGE_DEFAULT.definition.sections.find((section) => section.key === key);
  for (const [id, defaults] of Object.entries(lists)) {
    const itemImages = id === "items" ? imageDefaults[key]?.items : undefined;
    const rows = itemImages ? defaults.map((row, index) => ({ ...row, ...itemImages[index] })) : defaults;
    sections[key][id] = rows;
    const keys = Object.keys(rows[0]);
    const label = id === "items" ? "Cards" : id.replace(/([A-Z])/g, " $1");
    const required = keys.filter(field => !["accentAnswer", "buttonLabel", "imageAlt"].includes(field));
    const definition = { ...list(label, "", keys, required, { min: rows.length, max: rows.length }), canAdd: false };
    if (id === "items") meta.items = definition;
    else (meta.extraLists ??= []).push({ key: id, ...definition });
  }
}
