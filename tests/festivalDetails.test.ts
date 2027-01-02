// Arogya Film Festival: one saved date, venue or film length fills every text of the page that uses it, and film videos
// are YouTube links or uploads. The API side (saving, permissions, form windows) is in arogyaEventCms.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { festivalFilmLength, festivalSectionProblem, isFestivalVideo, publicFestivalSections } from "../src/secure/festivalDetails.ts";
// @ts-expect-error The page defaults are JavaScript.
import { SITE_PAGE_DEFAULTS } from "../src/models/site_pages/sitePageDefaults.js";
import { withHeroBanner } from "./withHeroBanner.ts";

const defaults = SITE_PAGE_DEFAULTS.arogyaFilmFestival.sections as Record<string, Record<string, unknown>>;
type Filled = Record<string, Record<string, string> & { items: Record<string, string>[]; attendeeFaqs: { answer: string }[] }>;
const filled = (changes: Record<string, Record<string, unknown>> = {}) => publicFestivalSections(Object.fromEntries(
  Object.entries(defaults).map(([key, section]) => [key, { ...section, ...changes[key] }]))) as unknown as Filled;

test("the original page has every placeholder filled and saves without changes", () => {
  const sections = filled();
  assert.doesNotMatch(JSON.stringify(sections), /\{[a-zA-Z]+\}/);
  assert.equal(sections.upcoming?.registrationDates, "1 January – 1 June 2027");
  assert.equal(sections.upcoming?.registrationFee, "₹2,500 per filmmaker");
  assert.equal(sections.attendeeRegistration?.notOpenMessage, "Attendee registration opens on 1 January 2027.");
  for (const [key, section] of Object.entries(defaults)) assert.equal(festivalSectionProblem(key, section), "", key);
  // Nothing saved yet reads the same as the saved original. The hero banner is added when the page is read.
  assert.deepEqual(withHeroBanner("arogyaFilmFestival", publicFestivalSections({}) as unknown as { hero: object }), sections);
});

test("a date, venue or film length changed once changes everywhere", () => {
  const sections = filled({
    upcoming: { finaleDates: "4–6 September 2028", venue: "Test Hall, Jaipur", screeningDates: "1 August 2028",
      registrationOpensAt: "2027-12-15T09:00:00+05:30", registrationClosesAt: "2028-03-01T00:00:00+05:30" },
    filmSubmission: { closesAt: "2028-05-10T18:00:00+05:30", minMinutes: "2", maxMinutes: "12" },
  });
  assert.equal(sections.upcoming?.registrationDates, "15 December 2027 – 29 February 2028");
  assert.equal(sections.upcoming?.registrationNotOpenMessage, "Filmmaker registration opens on 15 December 2027.");
  assert.equal(sections.upcoming?.deadline, "10 May 2028");
  assert.equal(sections.awards?.label, "Arogya Film Festival · 2028");
  assert.equal(sections.timeline?.items[3]?.description, "Test Hall, Jaipur.");
  assert.equal(sections.categories?.durationLabel, "Duration · 2–12 minutes");
  assert.equal(sections.attendeeRegistration?.items[0]?.title, "NGT Auditorium screenings · 1 August 2028");
  assert.equal(sections.contact?.attendeeFaqs[0]?.answer, "4–6 September 2028 at Test Hall, Jaipur. Check the final programme for session times.");
  assert.match(sections.contact?.emailHref ?? "", /%202028$/);
  assert.deepEqual(festivalFilmLength({ minMinutes: "", maxMinutes: "x" }), { min: 3, max: 5 });
});

test("the registration window reads naturally for one day, one month and an open side", () => {
  const read = (registrationOpensAt: string, registrationClosesAt: string) =>
    filled({ upcoming: { registrationOpensAt, registrationClosesAt } }).upcoming?.registrationDates;
  assert.equal(read("2027-06-01T00:00:00+05:30", "2027-06-16T00:00:00+05:30"), "1–15 June 2027");
  assert.equal(read("2027-06-01T00:00:00+05:30", "2027-06-02T00:00:00+05:30"), "1 June 2027");
  assert.equal(read("2027-06-01T00:00:00+05:30", ""), "From 1 June 2027");
  assert.equal(read("", "2027-06-16T00:00:00+05:30"), "Until 15 June 2027");
  assert.equal(read("", ""), "To be announced");
});

test("unknown placeholders, missing years and impossible film lengths are refused", () => {
  const problem = (key: string, changes: Record<string, unknown>) => festivalSectionProblem(key, { ...defaults[key], ...changes });
  assert.match(problem("about", { purpose: "See {finalDates}" }), /finalDates/);
  assert.match(problem("about", { purpose: "Opens {opensOn}" }), /opensOn/);
  assert.equal(problem("attendeeRegistration", { hint: "Opens {opensOn}" }), "");
  assert.notEqual(problem("upcoming", { venue: "{venue}" }), "");
  assert.notEqual(problem("upcoming", { finaleDates: "19–21 August" }), "");
  for (const limits of [{ minMinutes: "0" }, { maxMinutes: "4.5" }, { minMinutes: "6", maxMinutes: "5" }]) {
    assert.notEqual(problem("filmSubmission", limits), "", JSON.stringify(limits));
  }
});

test("film videos are YouTube video links or uploaded videos", () => {
  for (const link of [
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ", "https://www.youtube.com/watch?list=PL1&v=dQw4w9WgXcQ", "https://youtu.be/dQw4w9WgXcQ?t=5",
    "https://youtube.com/shorts/dQw4w9WgXcQ", "https://res.cloudinary.com/demo/video/upload/v1/namo-gange/videos/film.mp4",
  ]) assert.ok(isFestivalVideo(link), link);
  for (const link of [
    "https://mokshasewa.org/", "https://www.youtube.com/@namogange", "https://example.test/?youtu.be/dQw4w9WgXcQ", "http://youtu.be/dQw4w9WgXcQ",
    "https://res.cloudinary.com/demo/image/upload/v1/photo.webp", "javascript:alert(1)",
  ]) assert.ok(!isFestivalVideo(link), link);
});
