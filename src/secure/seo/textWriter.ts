// Writes the own text of location pages with OpenAI, only from what the website says about the topic and what is saved
// about the place. An answer is a draft: visitors see it after a person has read and saved it.
import { z } from "zod";
import { log } from "../log.ts";
import { database, live } from "../store.ts";
import { asData, generateAiJson } from "./ai.ts";
import { FixError } from "./fixes.ts";
import { type CmsPage, type CmsSource, listSeoPages, pageText } from "./generate.ts";
import { DESCRIPTION_MAX, type DraftSeo, isPlace, type Place, places, TITLE_MAX } from "./places.ts";
import { isTopicPage, type TopicPage, topicPages, topicRows } from "./topicPages.ts";
import type { Topics } from "./topics.ts";

const TRUST = "Namo Gange Trust";
export const TEXT_MAX = 8000;
const TEXT_MIN = 900;
const SOURCE_MAX = 6000;
const TRIES = 3;
/** Other pages about the same topic that a new text is compared with */
const COMPARED_MAX = 60;
/** A sentence of fewer words can be the same on two pages without being a copy */
const SENTENCE_WORDS = 8;

/** Shorter search texts than these are weaker than the automatic ones */
const TITLE_MIN = 30;
const DESCRIPTION_MIN = 110;
/** First sentences of other pages that the model is told to avoid */
const OPENINGS_MAX = 6;

const line = z.string().max(1500);
const answer = z.object({
  // A bad title or description never costs the text: the automatic one is used
  title: z.string().max(300).catch(""),
  description: z.string().max(600).catch(""),
  intro: z.array(line).min(1).max(4),
  sections: z.array(z.object({ heading: z.string().max(120), text: line, points: z.array(z.string().max(300)).max(8).default([]) })).min(2).max(5),
  questions: z.array(z.object({ question: z.string().max(200), answer: line })).min(2).max(6),
});
type Answer = z.infer<typeof answer>;

const plain = (value: string) => value.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").replace(/^[#\-*\s]+/, "").trim();

/** The text as staff see it in the editor: a line with ## is a heading, one with - a list item, and a heading that ends with ? a question */
function asText({ intro, sections, questions }: Omit<Answer, "title" | "description">): string {
  const block = (heading: string, ...rest: string[]) => [`## ${plain(heading)}`, ...rest].filter(Boolean).join("\n\n");
  return [
    ...intro.map(plain),
    ...sections.map(({ heading, text, points }) => block(heading.replace(/\?+\s*$/, ""), plain(text), points.map((point) => "- " + plain(point)).join("\n"))),
    ...questions.map(({ question, answer: reply }) => block(question.replace(/[?\s]*$/, "?"), plain(reply))),
  ].filter(Boolean).join("\n\n");
}

const withoutNames = (text: string, names: string[]) => [...names].sort((a, b) => b.length - a.length).reduce((rest, name) => rest.replaceAll(name.toLowerCase(), " "), text.toLowerCase());
const sentencesOf = (text: string, names: string[]) => text.split(/(?<=[.!?])\s+|\n+/).flatMap((sentence) => {
  const words = withoutNames(sentence, names).match(/[\p{L}\p{N}]+/gu) ?? [];
  return words.length >= SENTENCE_WORDS ? [{ key: words.join(" "), sentence }] : [];
});
const numbersIn = (text: string) => text.match(/\d+/g) ?? [];

interface Subject {
  /** What the page is about and where, for the prompt and for messages */
  title: string;
  place: string;
  names: string[];
  facts: string;
  /** What the website says; empty when it says nothing */
  source: string;
  /** The home page of a place introduces the whole Trust, every other page one topic */
  home: boolean;
  /** Texts of the other pages about the same topic, or of other places */
  others: { text: string; names: string[] }[];
}

const CONTACT = /https?:|www\.|[\w.]+@[\w.]+|\+?\d[\d\s-]{7,}\d/i;
const ABOUT_PAGE = /\b(?:data|information) (?:does|do|describes?|gives?|says?|lists?|shows?)\b|\b(?:available|provided|given) (?:data|information)\b|\b(?:this|its|the) (?:\w+ )?page (?:shares?|gives?|lists?|says?|describes?|shows?|explains?)\b/i;
const knownNumbers = ({ facts, source }: Subject) => new Set(numbersIn(facts + " " + source));
const takenSentences = ({ others }: Subject) => new Set(others.flatMap((other) => sentencesOf(other.text, other.names).map(({ key }) => key)));

/** The answer without the sentences that break a rule; null when a needed part is gone. One bad sentence does not cost the whole text. */
export function withoutBadSentences(reply: Answer, subject: Subject): Answer | null {
  const known = knownNumbers(subject), taken = takenSentences(subject);
  const isGood = (sentence: string) => !CONTACT.test(sentence) && !ABOUT_PAGE.test(sentence) && numbersIn(sentence).every((number) => known.has(number))
    && sentencesOf(sentence, subject.names).every(({ key }) => !taken.has(key));
  const keep = (text: string) => plain(text).split(/(?<=[.!?])\s+/).filter(isGood).join(" ");
  const intro = reply.intro.map(keep).filter(Boolean);
  const sections = reply.sections.map(({ heading, text, points }) => ({ heading, text: keep(text), points: points.filter((point) => isGood(plain(point))) }))
    .filter(({ heading, text }) => text && isGood(plain(heading)));
  // Half an answer can say something else than the whole one, so the question goes too
  const questions = reply.questions.filter(({ question, answer: said }) => isGood(plain(question)) && keep(said) === plain(said));
  return intro.length && sections.length ? { ...reply, intro, sections, questions } : null;
}

/** The title and description for search results. One that breaks a rule is left empty, and the page keeps its automatic one. */
export function searchTexts({ title, description }: DraftSeo, subject: Subject): DraftSeo {
  const known = knownNumbers(subject);
  const usable = (value: string, min: number, max: number) => {
    const text = plain(value);
    return text.length >= min && text.length <= max && text.includes(subject.place) && !CONTACT.test(text) && !ABOUT_PAGE.test(text) && numbersIn(text).every((number) => known.has(number)) ? text : "";
  };
  return { title: usable(title, TITLE_MIN, TITLE_MAX), description: usable(description, DESCRIPTION_MIN, DESCRIPTION_MAX) };
}

/** What is wrong with a text, in words the model can act on; "" when a person can read it */
export function problemWith(text: string, subject: Subject): string {
  const { place, names } = subject;
  if (text.length < TEXT_MIN || text.length > TEXT_MAX) return `The whole text had ${text.length} characters. It must have ${TEXT_MIN + 300} to 4000.`;
  if (CONTACT.test(text)) return "It has a link, an email address or a phone number. Leave them out.";
  if (ABOUT_PAGE.test(text)) {
    return "It talks about the page or about the data. Speak to the reader about the Trust and its work instead.";
  }
  const known = knownNumbers(subject);
  const invented = numbersIn(text).filter((number) => !known.has(number));
  if (invented.length) return `It has numbers that are not in the data: ${[...new Set(invented)].slice(0, 5).join(", ")}. Leave them out.`;
  if (text.split(place).length < 3) return `It must name ${place} at least twice.`;
  const taken = takenSentences(subject);
  const repeated = sentencesOf(text, names).filter(({ key }) => taken.has(key)).map(({ sentence }) => sentence);
  if (repeated.length) return `Another page already has these sentences. Say something else instead: ${repeated.slice(0, 4).join(" / ")}`;
  return "";
}

const promptFor = (subject: Subject, notes: string) => [
  `Write the text of one page of the ${TRUST} website: ${subject.title}. Its readers are people in ${subject.place}.`,
  "Use only facts from the data below. Never say that the Trust has an office, a team, a partner, an event, past work or results in this place unless the data says so. When the data says where a programme takes place or whom it serves, say that plainly.",
  "Say nothing about the place itself beyond the data. Leave out dates, fees, phone numbers, email addresses and links: they are on the main page and can change.",
  "Plain, warm and specific English in short sentences. No hype, no emojis, no ALL CAPS, no dashes between sentences. Write about this topic and this place, so that the text would not fit another page.",
  "Never write about the page, the website, the data or what is not known. Leave out what the data does not say.",
  ...(subject.home ? [
    `This is the first page about the Trust for people in ${subject.place}. Introduce the Trust and its work as a whole, not one event.`,
    `intro: 2 paragraphs of 2-4 sentences: what the Trust stands for, and how people in ${subject.place} can take part.`,
    "sections: 3, each with a heading of 3-7 words, a text of 2-4 sentences and 3-6 short points: the missions with what each does, the events and programmes, and the ways to help. Choose other missions and events than the first ones in the data.",
  ] : [
    `intro: 2 paragraphs of 2-4 sentences: what this is, and what it means for people in ${subject.place}.`,
    "sections: 3, each with a heading of 3-7 words, a text of 2-4 sentences and, where a list helps, 3-5 short points. For example what the programme does, how to take part from here, and what to know before you write or donate.",
  ]),
  "questions: 3 that people here would ask, each with an answer of 1-3 sentences. A question whose answer is not in the data is not asked.",
  `title: ${TITLE_MIN + 5} to 60 characters for search results, with the topic and ${subject.place}. Do not add the name of the Trust.`,
  `description: ${DESCRIPTION_MIN + 15} to 150 characters for search results, with ${subject.place} and the main words of the title: what people can do here. The main words of the title are also in one heading.`,
  'Return JSON only: {"title":"","description":"","intro":[""],"sections":[{"heading":"","text":"","points":[""]}],"questions":[{"question":"","answer":""}]}',
  asData("place", subject.facts),
  ...(subject.source ? [asData("website", subject.source.slice(0, SOURCE_MAX))] : []),
  ...(notes ? [asData("notes_of_our_staff", notes)] : []),
  ...(subject.others.length ? ["Other pages open with the sentences below. Open in another way, and choose other facts and examples first.",
    asData("used_openings", subject.others.slice(0, OPENINGS_MAX).map(({ text }) => text.split(/(?<=[.!?])\s+|\n+/)[0]?.slice(0, 300) ?? "").join("\n"))] : []),
].join("\n");

export interface WrittenText extends DraftSeo { content: string }
/** A text, or the last thing that was wrong with it; undefined when OpenAI did not answer at all */
async function writeText(slug: string, subject: Subject, notes = ""): Promise<WrittenText | { problem: string } | undefined> {
  const known = notes ? { ...subject, source: `${subject.source} ${notes}` } : subject;
  const prompt = promptFor(subject, notes);
  let note = "", problem = "", silent = 0;
  for (let turn = 0; turn < TRIES; turn += 1) {
    const reply = await generateAiJson(prompt + note, answer, 90_000, ["openai"], 3000);
    if (!reply) {
      // One lost or broken answer is asked again; two in a run mean that OpenAI is not there
      silent += 1;
      if (silent > 1) break;
      continue;
    }
    problem = problemWith(asText(reply), known);
    const repaired = problem ? withoutBadSentences(reply, known) : reply;
    const content = repaired ? asText(repaired) : "";
    if (repaired && !problemWith(content, known)) return { content, ...await freeSearchTexts(slug, searchTexts(repaired, known)) };
    note = `\n\nYour previous answer cannot be used. ${problem} Answer again with the full JSON.`;
  }
  return problem ? { problem } : undefined;
}

/** Two pages never share a title or a description, also not with a draft */
async function freeSearchTexts(slug: string, { title, description }: DraftSeo): Promise<DraftSeo> {
  const isUsed = async (field: keyof DraftSeo, value: string) => Boolean(value && await places().findOne({ _id: { $ne: slug }, $or: [{ [field]: value }, { [`draftSeo.${field}`]: value }] }, { projection: { _id: 1 } }));
  const [titleUsed, descriptionUsed] = await Promise.all([isUsed("title", title), isUsed("description", description)]);
  return { title: titleUsed ? "" : title, description: descriptionUsed ? "" : description };
}

// ---------- what a text can be written from ----------

/** What each page of the website says. Read once for a whole run. */
async function websiteTexts(source: CmsSource): Promise<Map<string, string>> {
  const [pages, posts, stories] = await Promise.all([
    listSeoPages(source, { withLocations: false }),
    database().collection<{ slug?: string; title?: string; excerpt?: string; description?: unknown }>("blogs").find(live, { projection: { slug: 1, title: 1, excerpt: 1, description: 1 } }).limit(1000).toArray(),
    database().collection<CmsPage & { key: string }>("ngt_site_pages").findOne({ key: "blogDetail" }, { projection: { sections: 1 } }),
  ]);
  const items = (stories?.sections ?? source.defaults.blogDetail?.sections)?.articles?.items;
  return new Map([
    ...pages.map(({ path, text }) => [path, text] as const),
    ...posts.map(({ slug, title, excerpt, description }) => ["/blog/" + slug, pageText({ title, excerpt, description })] as const),
    ...(Array.isArray(items) ? items : []).map((item) => ["/communication/blog/" + item?.slug, pageText(item)] as const),
  ]);
}

const listed = (names: string[], max: number) => names.slice(0, max).join(", ") + (names.length > max ? " and more" : "");

async function placeFacts(place: Place) {
  const [above, inside] = await Promise.all([
    places().find({ _id: { $in: place.ancestors } }, { projection: { name: 1 } }).toArray(),
    places().find({ ...isPlace, parent: place._id }, { projection: { name: 1 } }).sort({ name: 1 }).limit(40).toArray(),
  ]);
  const around = place.ancestors.flatMap((id) => above.find(({ _id }) => _id === id)?.name ?? []).toReversed();
  return {
    names: [place.name, ...around],
    text: [`Name: ${place.name}`, `Type: ${place.label || (place.level === "locality" ? "area of a city" : place.level)}`, around.length && `In: ${around.join(", ")}`,
      inside.length && `Places in it: ${listed(inside.map(({ name }) => name), 30)}`, place.pincodes.length && `PIN codes: ${listed([...place.pincodes].sort(), 10)}`].filter(Boolean).join("\n"),
  };
}

async function namesOf(ids: string[]) {
  const found = await places().find({ _id: { $in: ids } }, { projection: { name: 1 } }).toArray();
  return new Map(found.map(({ _id, name }) => [_id, name]));
}

async function subjectOf(slug: string, topics: Topics, website: Map<string, string>): Promise<Subject | null> {
  const page = await topicPages().findOne({ ...isTopicPage, ...live, _id: slug });
  const place = await places().findOne({ ...isPlace, _id: page?.place ?? slug, ...(!page && live) });
  if (!place) return null;
  const facts = await placeFacts(place);
  const texts = (rows: Pick<TopicPage, "place" | "content" | "draft">[], names: Map<string, string>) =>
    rows.flatMap((row) => [row.content, row.draft ?? ""].filter(Boolean).map((text) => ({ text, names: [names.get(row.place) ?? "", ...facts.names].filter(Boolean) })));
  if (page) {
    const [row] = await topicRows([page], topics);
    if (!row) return null;
    const others = await topicPages().find({ ...isTopicPage, topic: page.topic, _id: { $ne: slug } }, { projection: { place: 1, content: 1, draft: 1 } }).sort({ updatedAt: -1 }).limit(COMPARED_MAX).toArray();
    const topic = topics.get(page.topic);
    return { title: `${row.automatic.title} (${topic?.title ?? page.topicName})`, place: place.name, names: [row.name, ...facts.names], facts: facts.text, source: website.get(page.topic) ?? "", home: false,
      others: texts(others, await namesOf(others.map((other) => other.place))) };
  }
  const others = await places().find({ ...isPlace, _id: { $ne: slug }, $or: [{ content: { $ne: "" } }, { draft: { $exists: true } }] }, { projection: { content: 1, draft: 1 } }).sort({ updatedAt: -1 }).limit(COMPARED_MAX).toArray();
  const programmes = [...topics.values()].filter(({ group }) => group === "mission" || group === "event").map(({ title, about }) => `${title}: ${about ?? ""}`).join("\n");
  const rows = others.map(({ _id, content, draft }) => ({ place: _id, content, draft }));
  return { title: `${TRUST} in ${place.name}`, place: place.name, names: facts.names, facts: facts.text, source: `${programmes}\n${website.get("/about") ?? ""}`, home: true, others: texts(rows, await namesOf(rows.map((row) => row.place))) };
}

export class TextProblem extends Error {}
const NO_SOURCE = "The website says nothing about this. Write a few lines about it first, then AI can write the rest.";
const notUsable = (problem: string) => `OpenAI's text broke the rules three times, so it was not used. The last problem: ${problem}`;
const NO_ANSWER = "OpenAI did not answer. Check the key in Settings → Keys & integrations and its credit.";

/** A text for one page, from the website and what staff noted. Nothing is saved. */
export async function draftText(slug: string, notes: string, topics: Topics, source: CmsSource): Promise<WrittenText> {
  const subject = await subjectOf(slug, topics, await websiteTexts(source));
  if (!subject) throw new TextProblem("Page not found");
  if (!subject.source && notes.length < 40) throw new TextProblem(NO_SOURCE);
  const text = await writeText(slug, subject, notes);
  if (!text || "problem" in text) throw new TextProblem(text ? notUsable(text.problem) : NO_ANSWER);
  return text;
}

export interface TextProgress { total: number; done: number; written: number; failed: { slug: string; title: string; note: string }[] }
const AT_ONCE = 6;
const MAX_MISSES = 5;

/** Writes a draft for each page. A page that fails is reported and the rest go on. */
export async function writeTexts(slugs: string[], topics: Topics, source: CmsSource, progress: (state: TextProgress) => Promise<void>): Promise<TextProgress> {
  const state: TextProgress = { total: slugs.length, done: 0, written: 0, failed: [] };
  await progress(state);
  const website = await websiteTexts(source);
  const waiting = [...slugs];
  let misses = 0;
  const one = async (slug: string) => {
    let title = slug;
    let note = "";
    try {
      const subject = await subjectOf(slug, topics, website);
      title = subject?.title ?? slug;
      if (!subject) note = "This page was removed.";
      else if (!subject.source) note = NO_SOURCE;
      const text = subject?.source ? await writeText(slug, subject) : undefined;
      if (subject?.source && !text) misses += 1;
      else misses = 0;
      if (text && "content" in text) {
        const { content, ...draftSeo } = text;
        // Read the count after the save: other texts are saved in the same moment
        const { modifiedCount } = await places().updateOne({ _id: slug, ...live }, { $set: { draft: content, draftSeo } });
        state.written += modifiedCount;
      } else note ||= text ? notUsable(text.problem) : NO_ANSWER;
    } catch (error) {
      log.warn({ event: "seo_location_text_failed", slug, reason: error instanceof Error ? error.name : "error" });
      note = "The text of this page could not be saved.";
    }
    state.done += 1;
    if (note) state.failed.push({ slug, title, note });
    await progress(state);
  };
  const worker = async () => {
    try {
      for (let slug = waiting.shift(); slug && misses < MAX_MISSES; slug = waiting.shift()) await one(slug);
    } catch (error) {
      // Staff stopped the job: the texts that are being written now are the last ones
      waiting.length = 0;
      throw error;
    }
  };
  const ends = await Promise.allSettled(Array.from({ length: AT_ONCE }, worker));
  const stopped = ends.find((end) => end.status === "rejected");
  if (stopped) throw stopped.reason;
  if (misses >= MAX_MISSES) throw new FixError(502, `${NO_ANSWER} The run stopped after ${state.done} of ${state.total} pages. The texts written so far are saved.`);
  return state;
}
