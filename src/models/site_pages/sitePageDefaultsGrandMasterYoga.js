export const GRAND_MASTER_YOGA_PAGE_KEY = "grandMasterYoga";
const title = "The Grand Master of Yoga";
const path = "/event/grand-master-of-yoga";
const description = "Explore The Grand Master of Yoga 2027, including Adult and Junior tracks, selection stages and championship enquiries.";
const sections = {
  hero: {
    isActive: true,
    badge: "NAMO GANGE TRUST · EST. 2015",
    eyebrow: "YOGA CHAMPIONSHIP · 3RD EDITION",
    title: "The Grand Master",
    titleAccent: "of Yoga",
    description: "A Namo Gange Trust championship that helps children and adults build a yoga practice and share what they learn with their families, schools and communities.",
    image: "/event/grand-master-of-yoga/hero.png",
    imageAlt: "Yoga championship participants",
    finaleLabel: "Grand Finale",
    finaleDays: "19–21",
    finaleMonth: "August 2027",
    venue: "Hall No. 12, Pragati Maidan, New Delhi",
    registrationNote: "Registration opens 1 January 2027.",
    updatesLabel: "Get Registration Updates",
  },
  enquiry: {
    isActive: true,
    title: "Championship enquiries",
    description: "Choose the enquiry type that fits. Tell us how you’d like to take part or help.",
    successMessage: "Your request has been received.",
  },
};

const fields = (section, required) => Object.keys(section).filter(key => key !== "isActive").map(key => ({
  key, max: key === "description" ? 650 : 180, required: required.includes(key),
}));

export const GRAND_MASTER_YOGA_PAGE_DEFAULT = {
  title, path, sections,
  seo: {
    metaTitle: title + " | Namo Gange Trust",
    metaDescription: description,
    metaKeywords: "Grand Master of Yoga, TGMY, yoga championship, Namo Gange Trust",
    canonicalUrl: "https://namogange.org" + path,
    ogTitle: title + " | Namo Gange Trust",
    ogDescription: description,
    ogImage: sections.hero.image,
    h1Tag: title, breadcrumbName: title,
    robotsIndex: true, robotsFollow: true, schemaMarkup: "",
  },
  definition: {
    key: GRAND_MASTER_YOGA_PAGE_KEY, title, path,
    sections: [
      { key: "hero", name: "Championship Hero & Grand Finale", fields: fields(sections.hero, ["title", "image", "imageAlt", "finaleDays", "finaleMonth", "venue"]), items: null },
      { key: "enquiry", name: "Enquiries & Registration Updates", fields: fields(sections.enquiry, ["title", "successMessage"]), items: null },
    ],
  },
};
