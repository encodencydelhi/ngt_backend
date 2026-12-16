import sections from "./arogyaFilmFestivalContent.json" with { type: "json" };

export const AROGYA_FILM_FESTIVAL_PAGE_KEY = "arogyaFilmFestival";
const title = "Arogya Film Festival";
const path = "/event/arogya-film-festival";
const description = "Explore the 2027 Organic Short Film Festival, entry guidelines, screenings, prizes and Arogya Film Festival archives.";

function fields(keys, required = []) {
  return keys.map((key) => ({
    key,
    max: key.endsWith("Href") || key === "href" ? 2048 : 650,
    ...(required.includes(key) && { required: true }),
    ...((key.endsWith("Href") || key === "href") && { format: ["videoHref", "registrationHref"].includes(key) ? "https" : "link" }),
    ...(key === "sessionId" && { format: "slug", max: 80 }),
    ...(/^(?:opensAt|closesAt|registrationOpensAt|registrationClosesAt)$/.test(key) && { format: "indiaDateTime" }),
  }));
}

function list(label, addLabel, keys, required, { min = 0, max = 24, uniqueField } = {}) {
  const itemFields = fields(keys, required).map((field) => field.key === "title" && uniqueField ? { ...field, max: 160 } : field);
  return { label, addLabel, canAdd: true, min, max, fields: itemFields, ...(uniqueField && { uniqueField }) };
}

function section(key, name, { required = ["title"], items = null, extraLists } = {}) {
  const keys = Object.keys(sections[key]).filter((field) => field !== "isActive" && !Array.isArray(sections[key][field]));
  return { key, name, fields: fields(keys, required), items, ...(extraLists && { extraLists }) };
}

const tileFields = ["label", "title", "description"];
const faqFields = ["question", "answer"];

export const AROGYA_FILM_FESTIVAL_PAGE_DEFAULT = {
  title,
  path,
  sections,
  seo: {
    metaTitle: `${title} | Namo Gange Trust`,
    metaDescription: description,
    metaKeywords: "Arogya Film Festival, Organic Short Film Festival, Namo Gange Trust",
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
    key: AROGYA_FILM_FESTIVAL_PAGE_KEY,
    title,
    path,
    sections: [
      section("hero", "Festival Hero", { required: ["title", "image", "imageAlt"] }),
      section("upcoming", "Upcoming Festival, Venue & Deadlines", { required: ["title", "finaleDates", "venue", "registrationDates", "deadline"] }),
      section("about", "About the Festival"),
      section("categories", "Film Categories", {
        items: list("Film Categories", "Add Category", ["title", "description", "idea", "image"], ["title", "description"], { min: 1, uniqueField: "title" }),
      }),
      section("timeline", "Entry & Selection Timeline", {
        items: list("Timeline Steps", "Add Step", [...tileFields, "date", "linkLabel", "href"], tileFields),
      }),
      section("awards", "Awards, Prizes & Recognition", {
        items: list("Prizes", "Add Prize", ["rank", "title", "cash", "extra"], ["rank", "title", "cash"]),
      }),
      section("guidelines", "Entry Guidelines", {
        items: list("Guidelines", "Add Guideline", [...tileFields, "date"], tileFields),
      }),
      section("jury", "Jury & Advisory Panel", {
        items: list("Jury Expertise", "Add Expertise", tileFields, ["title", "description"]),
      }),
      section("filmSubmission", "Film Submission Form", { required: ["title", "buttonLabel", "successMessage"] }),
      section("attendeeRegistration", "Attendee Registration Form", {
        required: ["title", "buttonLabel", "successMessage"],
        items: list("Preferred Sessions", "Add Session", ["title", "sessionId"], ["title", "sessionId"], { uniqueField: "sessionId" }),
      }),
      section("programme", "Event Day Experience", {
        items: list("Programme Activities", "Add Activity", ["title", "description"], ["title", "description"]),
      }),
      section("partners", "Partners & Sponsors", {
        items: list("Partnership Options", "Add Option", tileFields, tileFields),
      }),
      section("editions", "Past Editions", {
        items: list("Past Editions", "Add Edition", ["label", "title", "date", "venue", "description", "image", "caption"], ["label", "title"]),
      }),
      section("winningFilms", "Past Award-Winning Films", {
        items: list("Award-Winning Films", "Add Film", ["label", "title", "credit", "image", "videoHref"], ["label", "title", "credit"]),
      }),
      section("recap", "World Cancer Day Screening Recap", {
        items: list("Screened Films", "Add Film", ["title", "credit", "image", "imageAlt", "videoHref"], ["title", "credit"]),
      }),
      section("impact", "Festival Impact", {
        items: list("Impact Figures", "Add Figure", ["label", "value", "title", "foot"], ["title", "value"]),
      }),
      section("contact", "FAQs & Contact Desk", {
        extraLists: [
          { key: "filmmakerFaqs", ...list("Filmmaker FAQs", "Add Question", faqFields, faqFields) },
          { key: "attendeeFaqs", ...list("Attendee FAQs", "Add Question", faqFields, faqFields) },
        ],
      }),
    ],
  },
};
