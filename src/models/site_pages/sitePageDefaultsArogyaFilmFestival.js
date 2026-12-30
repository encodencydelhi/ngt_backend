import sections from "./arogyaFilmFestivalContent.json" with { type: "json" };

export const AROGYA_FILM_FESTIVAL_PAGE_KEY = "arogyaFilmFestival";
const title = "Arogya Film Festival";
const path = "/event/arogya-film-festival";
const description = "Explore the 2027 Organic Short Film Festival, entry guidelines, screenings, prizes and Arogya Film Festival archives.";

// What the editor shows for fields whose name alone does not say enough: a label, and a line of help under the field
const closingHelp = "The moment it closes. For a last day of 1 June, choose 2 June, 00:00.";
const fieldInfo = {
  image: { label: "Image (upload / URL)" },
  finaleDates: { label: "Grand Finale dates", help: "Include the year, e.g. 19–21 August 2027." },
  venue: { label: "Grand Finale venue" },
  screeningDates: { label: "July screening dates" },
  screeningVenue: { label: "July screening venue" },
  topFilmsDate: { label: "Top 10 films screening date" },
  registrationOpensAt: { label: "Filmmaker registration opens (India time)" },
  registrationClosesAt: { label: "Filmmaker registration closes (India time)", help: closingHelp },
  opensAt: { label: "Form opens (India time)", help: "Leave it empty to keep the form open from now." },
  closesAt: { label: "Form closes (India time)", help: closingHelp },
  notOpenMessage: { label: "Message before the form opens" },
  closedMessage: { label: "Message after the form closes" },
  registrationNotOpenMessage: { label: "Message before registration opens" },
  registrationClosedMessage: { label: "Message after registration closes" },
  registrationUnavailableMessage: { label: "Message when online payment is unavailable" },
  hint: { label: "Hint box text", help: "Shown in a small box in the form. Leave it empty to hide the box." },
  hintLabel: { label: "Hint box heading" },
  minMinutes: { label: "Shortest film accepted (minutes)", max: 3 },
  maxMinutes: { label: "Longest film accepted (minutes)", max: 3 },
  videoHref: {
    label: "Video (YouTube link or upload)",
    help: "Paste a YouTube video link, or use Upload Video for an MP4, MOV or WebM file of up to 50 MB. It opens from the film's Play Video button. Leave it empty while there is no video.",
  },
  thumbnailLabel: { label: "Small label on the thumbnail", help: "Shown on the corner of the picture. Leave it empty to hide it." },
};
const filmInfo = {
  image: { label: "Thumbnail (upload / URL)", help: "The picture on the film's card. Leave it empty to use the video's own picture." },
  imageAlt: { label: "Thumbnail alt text" },
};
const requiredMinutes = ["minMinutes", "maxMinutes"];

const placeholders = "Words in {curly brackets} are filled in on the website: {finaleDates}, {venue}, {screeningDates}, {screeningVenue}, {topFilmsDate}, {year}, {registrationWindow}, {filmDeadline}, {fee}, {duration}, {maxDuration}.";
const notes = {
  upcoming: placeholders + " Change a date or venue here once and the whole page follows. {opensOn} and {closesOn} are the first and last day of registration. The fee, and opening or closing a form at once, are in Events & Expos → Film Festival Form Settings; the dates there and here are the same ones.",
  filmSubmission: placeholders + " {opensOn} and {closesOn} are this form's first and last day; {filmDeadline} is its last day.",
  attendeeRegistration: placeholders + " {opensOn} and {closesOn} are this form's first and last day.",
};

function fields(keys, required = [], info = fieldInfo) {
  return keys.map((key) => ({
    key,
    max: key.endsWith("Href") || key === "href" ? 2048 : 650,
    ...info[key],
    ...(required.includes(key) && { required: true }),
    ...((key.endsWith("Href") || key === "href") && { format: ["videoHref", "registrationHref"].includes(key) ? "https" : "link" }),
    ...(key === "sessionId" && { format: "slug", max: 80 }),
    ...(/^(?:opensAt|closesAt|registrationOpensAt|registrationClosesAt)$/.test(key) && { format: "indiaDateTime" }),
  }));
}

function list(label, addLabel, keys, required, { min = 0, max = 24, uniqueField, info } = {}) {
  const itemFields = fields(keys, required, { ...fieldInfo, ...info }).map((field) => field.key === "title" && uniqueField ? { ...field, max: 160 } : field);
  return { label, addLabel, canAdd: true, min, max, fields: itemFields, ...(uniqueField && { uniqueField }) };
}

function section(key, name, { required = ["title"], items = null, extraLists } = {}) {
  const keys = Object.keys(sections[key]).filter((field) => field !== "isActive" && !Array.isArray(sections[key][field]));
  return { key, name, note: notes[key] ?? placeholders + " Change the dates and venues in “Upcoming Festival, Venue & Deadlines”.", fields: fields(keys, required), items, ...(extraLists && { extraLists }) };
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
      section("filmSubmission", "Film Submission Form", { required: ["title", "buttonLabel", "successMessage", ...requiredMinutes] }),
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
        items: list("Award-Winning Films", "Add Film", ["label", "title", "credit", "image", "imageAlt", "videoHref"], ["label", "title", "credit"], { info: filmInfo }),
      }),
      section("recap", "World Cancer Day Screening Recap", {
        items: list("Screened Films", "Add Film", ["title", "credit", "image", "imageAlt", "thumbnailLabel", "videoHref"], ["title", "credit"], { info: filmInfo }),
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
