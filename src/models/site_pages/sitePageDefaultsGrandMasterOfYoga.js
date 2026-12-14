// The Grand Master of Yoga 2027 page (website /event/grand-master-of-yoga). The text is the approved design
// (TGMY-2027-Final-Clickable-Preview.html, in the handoff's section order). What the server enforces (dates, fee,
// age cut-off) is not here: it is in Admin → TGMY 2027 → Event Settings (src/secure/tgmy/settings.ts).
import sections from "./grandMasterOfYogaContent.json" with { type: "json" };

export const GRAND_MASTER_OF_YOGA_PAGE_KEY = "grandMasterOfYoga";
const title = "The Grand Master of Yoga";
const path = "/event/grand-master-of-yoga";
const description = "The Grand Master of Yoga 2027 (3rd edition): Adult and Junior tracks, registration, video audition, selection, cash prizes and enquiries.";

const IMAGE = /(^image$|Image$)/;
function fields(keys, required = []) {
  return keys.map((key) => ({
    key,
    max: key.endsWith("Href") ? 2048 : IMAGE.test(key) ? 2048 : 600,
    ...(required.includes(key) && { required: true }),
  }));
}

function list(label, addLabel, max, itemFields, min = 0) {
  return { label, addLabel, canAdd: true, min, max, fields: itemFields };
}

function section(key, name, required, items = null) {
  const keys = Object.keys(sections[key]).filter((field) => field !== "isActive" && field !== "items");
  return { key, name, fields: fields(keys, required), items };
}

const titleText = (max) => list("Cards", "Add Card", max, fields(["title", "text"], ["title", "text"]), 1);

export const GRAND_MASTER_OF_YOGA_PAGE_DEFAULT = {
  title,
  path,
  sections,
  seo: {
    metaTitle: `${title} 2027 | Namo Gange Trust`,
    metaDescription: description,
    metaKeywords: "Grand Master of Yoga, Little Master of Yoga, yoga championship 2027, TGMY, Namo Gange Trust",
    canonicalUrl: `https://namogange.org${path}`,
    ogTitle: `${title} 2027 | Namo Gange Trust`,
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
    key: GRAND_MASTER_OF_YOGA_PAGE_KEY,
    title,
    path,
    sections: [
      section("hero", "01. Hero", ["titleLead", "titleAccent", "image", "imageAlt"]),
      section("upcoming", "02. Upcoming Championship", ["heading", "venue"]),
      section("about", "03. About & Purpose", ["headingLead"]),
      section("why", "04. Why Participate", ["heading"], titleText(6)),
      section("adultTrack", "05. Adult Track", ["heading", "image", "imageAlt"], titleText(8)),
      section("juniorTrack", "06. Junior Track", ["heading", "image", "imageAlt"], titleText(8)),
      section("howToParticipate", "07. How to Participate", ["heading"], titleText(6)),
      section("selection", "08a. Selection Process", ["headingLead"],
        list("Stages", "Add Stage", 5, fields(["title", "text", "note"], ["title", "text"]), 1)),
      section("prizes", "08b. Cash Prizes", ["heading"],
        list("Prize Rows", "Add Row", 8, fields(["prize", "note", "adult", "junior"], ["prize", "adult", "junior"]), 1)),
      section("jury", "09. Jury & Selection Criteria", ["headingLead"],
        list("Criteria", "Add Criterion", 10, [
          { key: "track", options: ["Adult", "Junior"], required: true },
          ...fields(["title", "text"], ["title", "text"]),
        ], 1)),
      section("journey", "10. Championship Journey", ["heading"],
        list("Milestones", "Add Milestone", 6, fields(["year", "badge", "title", "meta", "text", "source"], ["year", "title"]), 1)),
      section("glimpses", "11. Past Editions & Glimpses", ["heading"],
        list("Photos", "Add Photo", 8, fields(["year", "title", "source", "image", "imageAlt"], ["title", "image", "imageAlt"]), 1)),
      section("partner", "12. Community Partnerships", ["heading"],
        list("Ways to Help", "Add Card", 6, fields(["title", "text", "tags"], ["title", "text"]), 1)),
      section("enquiry", "13. Championship Enquiry Form", ["heading"]),
      section("faq", "14. Frequently Asked Questions", ["heading", "image", "imageAlt"],
        list("Questions", "Add Question", 30, [
          { key: "category", options: ["Registration & Eligibility", "Competition & Grand Finale", "Purpose & Community Impact"], required: true },
          ...fields(["question", "answer"], ["question", "answer"]),
        ], 1)),
      section("dialogs", "15. Registration, Guide & Track Windows", ["registerTitle", "guideTitle"]),
    ],
  },
};
