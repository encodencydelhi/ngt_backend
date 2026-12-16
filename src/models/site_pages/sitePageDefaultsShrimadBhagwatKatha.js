// The Shrimad Bhagwat Katha page (website /event/shrimad-bhagwat-katha). The text is the approved design
// ("Shrimad Bhagwat Katha-Final Design" screens 01–23 and the "Bhagwat Katha-Developer Handoff"). Every section is flat:
// text and image fields plus lists of rows; the website (components/event/shrimadBhagwatKathaContent.ts) shapes it for
// the page and keeps a copy of shrimadBhagwatKathaContent.json as its fallback. The form fields and their rules are
// not here: the server checks them in src/secure/forms.ts (kathaUpdate, kathaHosting, kathaSewa).
import sections from "./shrimadBhagwatKathaContent.json" with { type: "json" };

export const SHRIMAD_BHAGWAT_KATHA_PAGE_KEY = "shrimadBhagwatKatha";
const title = "Shrimad Bhagwat Katha";
const path = "/event/shrimad-bhagwat-katha";
const description =
  "Shrimad Bhagwat Katha by Namo Gange Trust: the upcoming April 2027 Katha in Ghaziabad, the proposed seven-day programme, past Kathas and archives, and how to get updates, host a Katha or offer sewa.";

const IMAGE = /(^image$|Image$)/;
const LINK = /(Href|Url)$/;
// Room to edit: twice the approved length, at least 600 characters for text
const maxFor = (key, value) => (LINK.test(key) || IMAGE.test(key) || key === "href" ? 2048 : Math.max(600, String(value ?? "").length * 2));

function fields(sample, required = [], options = {}) {
  return Object.keys(sample)
    .filter((key) => !Array.isArray(sample[key]))
    .map((key) => ({
      key,
      ...(options[key] ? { options: options[key] } : { max: maxFor(key, sample[key]) }),
      ...(required.includes(key) && { required: true }),
    }));
}

function list(key, label, addLabel, max, required, options) {
  return (sectionKey) => {
    const rows = sections[sectionKey][key];
    return { key, label, addLabel, canAdd: true, min: 1, max, fields: fields(rows[0], required, options) };
  };
}

// items is the section's main list; the other lists are extraLists
function section(key, name, required, lists = []) {
  const [items, ...extra] = lists.map((make) => make(key));
  const main = items && items.key === "items" ? items : null;
  const extraLists = (main ? extra : [items, ...extra]).filter(Boolean).map((meta) => meta);
  const def = { key, name, fields: fields(sections[key], required), items: main ? (({ key: _key, ...rest }) => rest)(main) : null };
  if (extraLists.length) def.extraLists = extraLists;
  return def;
}

const titleText = (max) => list("items", "Cards", "Add Card", max, ["title", "text"]);
const tipRows = list("items", "Cards", "Add Card", 6, ["title", "text"]);

export const SHRIMAD_BHAGWAT_KATHA_PAGE_DEFAULT = {
  title,
  path,
  sections,
  seo: {
    metaTitle: "Shrimad Bhagwat Katha · April 2027, Ghaziabad | Namo Gange Trust",
    metaDescription: description,
    metaKeywords: "Shrimad Bhagwat Katha, Bhagwat Katha Ghaziabad, Bhagavata Purana, satsang, Namo Gange Trust",
    canonicalUrl: `https://namogange.org${path}`,
    ogTitle: "Shrimad Bhagwat Katha · April 2027, Ghaziabad | Namo Gange Trust",
    ogDescription: description,
    ogImage: "",
    h1Tag: title,
    breadcrumbName: title,
    robotsIndex: true,
    robotsFollow: true,
    schemaMarkup: "",
    canonicalTag: "",
    openGraphTags: "",
  },
  definition: {
    key: SHRIMAD_BHAGWAT_KATHA_PAGE_KEY,
    title,
    path,
    sections: [
      section("hero", "01. Hero", ["title", "image", "imageAlt"]),
      section("upcoming", "02. Upcoming Katha", ["heading"], [
        list("items", "What to Expect Cards", "Add Card", 3, ["title", "text"]),
        list("follow", "Details to Follow", "Add Detail", 4, ["title"]),
      ]),
      section("about", "03. What Is Bhagwat Katha?", ["heading", "image", "imageAlt"], [titleText(4)]),
      section("teachings", "04. Teachings for Everyday Life", ["heading", "image", "imageAlt"], [tipRows]),
      section("purpose", "05. Why We Organise the Katha", ["heading", "image", "imageAlt"], [titleText(4)]),
      section("mission", "06. Mission & Vision", ["heading", "image", "imageAlt"], [
        list("missionList", "What We Do", "Add Point", 5, ["text"]),
        list("visionList", "What We Hope to See", "Add Point", 5, ["text"]),
      ]),
      section("visit", "07. A Day at the Katha", ["heading", "image", "imageAlt"], [
        list("items", "Steps", "Add Step", 4, ["title", "text"]),
      ]),
      section("highlights", "08. Key Katha Highlights", ["heading", "image", "imageAlt"], [titleText(6)]),
      section("programme", "09. Seven-Day Katha Schedule", ["heading", "image", "imageAlt"], [
        list("items", "Days", "Add Day", 9, ["text"]),
      ]),
      section("impact", "10. What We Take Home", ["heading", "image", "imageAlt"], [tipRows]),
      section("past", "11. Past Kathas", ["heading"], [
        list("items", "Delhi Kathas", "Add Katha", 5, ["title", "text"]),
        list("sideItems", "Ghaziabad Record", "Add Card", 5, ["title", "text"]),
      ]),
      section("healthSewa", "12. From Katha to Sewa", ["heading", "image", "imageAlt"], [titleText(6)]),
      section("glimpses", "13. Glimpses of the Katha", ["heading"], [
        list("items", "Photos", "Add Photo", 4, ["title", "image", "imageAlt"]),
      ]),
      section("archives", "14. Photos & Archives", ["heading", "photoImage", "photoAlt", "invitationImage", "invitationAlt"], [
        list("items", "Other Kathas", "Add Katha", 6, ["title"]),
      ]),
      section("join", "15. Join the Katha", ["heading", "image", "imageAlt"], [
        list("items", "Ways to Take Part", "Add Card", 3, ["title", "text", "cta", "flow"], { flow: ["updates", "hosting", "sewa"] }),
      ]),
      section("host", "16. Host With Us", ["heading", "image", "imageAlt"], [
        list("items", "Steps", "Add Step", 4, ["title", "text"]),
      ]),
      section("sewa", "17. Serve With Your Community", ["heading", "image", "imageAlt"], [titleText(4)]),
      section("faq", "18. Frequently Asked Questions", ["heading", "group1Title", "group2Title", "image", "imageAlt"], [
        list("items", "Questions", "Add Question", 20, ["category", "question", "answer"], {
          category: ["Plan Your Visit", "Access, Hosting & Sewa"],
        }),
      ]),
      section("updatesForm", "19. Get Next Katha Updates (form window)", ["title", "submit", "consent"], [
        list("items", "Side Panel Points", "Add Point", 3, ["title", "text"]),
      ]),
      section("hostingForm", "20. Request a Katha in Your Area (form window)", ["title", "submit", "consent"], [
        list("items", "Side Panel Points", "Add Point", 3, ["title", "text"]),
      ]),
      section("sewaForm", "21. Express Interest in Sewa (form window)", ["title", "submit", "consent"], [
        list("items", "Side Panel Points", "Add Point", 3, ["title", "text"]),
      ]),
      section("contact", "22. Contact Details", ["email", "phone", "phoneLabel"]),
    ],
  },
};
