/*
 * Admin → AI Training → Emotions (25 Nov 2026): the team's scripts for feelings — "मैं बहुत परेशान हूँ", a loss,
 * loneliness, "जीने का मन नहीं करता" — pasted from their documents. None of them is in Ganga's rules (which stay
 * short and cached, so she answers fast): the one or two closest in meaning to the visitor's words are given to her
 * with that reply only, found with the same embedding as the knowledge search (made once per message, cached), so
 * a reply doesn't wait for them. Her safety rules for self-harm stay in her rules always (chat.prompt).
 */
import { ChatEmotion } from "../../models/chat/ChatEmotion.model.ts";
import { embedQuery } from "./chat.training.ts";

/* ── Reading a document: "01  मैं बहुत परेशान हूँ" / "Hindi | …" / "English | …" ── */

export type ParsedScript = { no: string; title: string; hi: string; en: string; level: number };
export type ParsedGroup = { group: string; guide: string; scripts: ParsedScript[] };

const HEADING = /^(\d{1,2}(?:\s*[–-]\s*\d{1,2})?)[.)]?\s+(.{2,160})$/;
const HINDI = /^(?:hindi|हिंदी|हिन्दी)\s*[|:–-]\s*(.+)$/i;
const ENGLISH = /^(?:english|अंग्रेज़ी|अंग्रेजी)\s*[|:–-]\s*(.+)$/i;

/** How serious a script is, from its words: immediate danger (112), self-harm, persistent (a professional), general */
const levelOf = (text: string) =>
  /\b112\b|emergency department|तत्काल आत्महत्या|immediate safety/i.test(text)
    ? 4
    : /खुद को नुकसान|जीवन समाप्त|आत्महत्या|harm(?:ing)? yourself|ending your life|suicid/i.test(text)
      ? 3
      : /विशेषज्ञ|professional|डिप्रेशन|depress/i.test(text)
        ? 2
        : 1;

export const parseEmotions = (raw: string): ParsedGroup => {
  const lines = String(raw || "")
    .replace(/\r/g, "")
    .split("\n")
    .map((l) => l.replace(/[\t ]+/g, " ").trim())
    .filter((l) => l && !/^[\s•·-]*$/.test(l));
  const group = (lines[0] || "Emotions").slice(0, 120);
  const scripts: ParsedScript[] = [];
  const guide: string[] = [];
  let block: { no: string; title: string; hi: string; en: string; other: string[] } | null = null;
  const close = () => {
    if (!block) return;
    if (block.hi || block.en) {
      const all = `${block.title} ${block.hi} ${block.en}`;
      scripts.push({ no: block.no, title: block.title.slice(0, 160), hi: block.hi.slice(0, 1500), en: block.en.slice(0, 1500), level: levelOf(all) });
    } else guide.push([`${block.no} ${block.title}`, ...block.other].join("\n"));
    block = null;
  };
  for (const line of lines.slice(1)) {
    const heading = HEADING.exec(line);
    const hi = HINDI.exec(line);
    const en = ENGLISH.exec(line);
    if (heading && !hi && !en) {
      close();
      block = { no: heading[1].replace(/\s+/g, ""), title: heading[2].trim(), hi: "", en: "", other: [] };
    } else if (block && hi) block.hi = hi[1].trim();
    else if (block && en) block.en = en[1].trim();
    else if (block) block.other.push(line);
    // (before the first numbered part: the document's subtitle and purpose)
    else guide.push(line);
  }
  close();
  return { group, guide: guide.join("\n").slice(0, 4000), scripts };
};

/* ── Matching ── */

type Entry = { id: string; group: string; title: string; hi: string; en: string; level: number; vectors: Float32Array[]; norms: number[] };
let index: { entries: Entry[]; guides: Map<string, string> } | null = null;
let loading: Promise<{ entries: Entry[]; guides: Map<string, string> }> | null = null;
export const forgetEmotions = () => {
  index = null;
  loading = null;
  void loadIndex().catch(() => undefined);
};
/** Whether any script is saved (known once loaded: loaded at start and after every change) */
export const haveEmotions = () => Boolean(index?.entries.length);

export const loadIndex = () =>
  (loading ||= (async () => {
    const docs = await ChatEmotion.find({ enabled: true }).select("+vectors kind group title hi en level guide").lean<any[]>();
    const entries: Entry[] = docs
      .filter((d) => d.kind !== "guide" && Array.isArray(d.vectors) && d.vectors.length)
      .map((d) => {
        const vectors = (d.vectors as number[][]).map((v) => Float32Array.from(v));
        return {
          id: String(d._id),
          group: d.group,
          title: d.title,
          hi: d.hi,
          en: d.en,
          level: d.level || 1,
          vectors,
          norms: vectors.map((v) => Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1),
        };
      });
    const guides = new Map<string, string>(docs.filter((d) => d.kind === "guide" && d.guide).map((d) => [d.group, d.guide]));
    index = { entries, guides };
    return index;
  })().catch((error) => {
    loading = null;
    throw error;
  }));

/* Closer than this (cosine, text-embedding-3-small) is the same feeling; a script is given only then. Measured 25 Nov
   2026 with each script's phrases: "mann bahut udaas hai", "papa nahi rahe", "jeene ka mann nahi karta" 0.77–0.89;
   "asthi visarjan ka rate", "cremation booking", "thank you", "ambulance chahiye" 0.33–0.46 */
const MIN_SCORE = 0.6;
const MAX_SCRIPTS = 2;
/* Their own words of not wanting to live, ending their life or harming themselves: only then a script that asks about it
   (level 3–4) is given (28 Nov 2026: "डिप्रेस्ड हूँ" … "सो नहीं पा रहा" was asked straight away about ending their life) */
export const SELF_HARM_WORDS =
  /suicid|khudkushi|aatmahatya|atmahatya|आत्महत्या|ख़ुदकुशी|खुदकुशी|kill\s+myself|end\s+my\s+life|want\s+to\s+die|no\s+reason\s+to\s+live|marna\s+chah|mar\s+ja(?:u|un|ana|aana)\b|jeene\s+ka\s+man|jine\s+ka\s+man|jeena\s+nahi|zindagi\s+se\s+thak|jindagi\s+se\s+thak|khud\s+ko\s+(?:nuksan|nuksaan|khatam|khatm)|kya\s+fayda\s+jeene|jaan\s+de\s+du|मरना\s+चाह|मर\s+जा(?:ऊँ|ऊं|ना)|मर\s+जाना|जीने\s+का\s+मन|जीना\s+नहीं|ज़िंदगी\s+से\s+थक|जिंदगी\s+से\s+थक|खुद\s+को\s+(?:नुकसान|ख़त्म|खत्म)|जान\s+दे\s+दूँ|जान\s+दे\s+दूं|जीने\s+का\s+(?:क्या\s+)?(?:फ़ायदा|फायदा)|सब\s+(?:ख़त्म|खत्म)\s+कर\s+दूँ/iu;

/**
 * The team's script(s) for the feeling in these words, as a note for her reply, or "" (none close enough, or none
 * saved: then no embedding is asked for at all). `meaningOf`: the words whose embedding is being made already.
 */
export const emotionsFor = async (said: string, meaningOf?: string): Promise<string> => {
  const text = String(said || "").trim();
  // ("haan", "ok", a number: no feeling to look for)
  if (text.replace(/[\d\s.,!?।]/g, "").length < 6) return "";
  const { entries, guides } = index || (await loadIndex());
  if (!entries.length) return "";
  const q = await embedQuery(meaningOf || text);
  const qNorm = Math.sqrt(q.reduce((s, x) => s + x * x, 0)) || 1;
  const found = entries
    .map((e) => {
      let best = 0;
      e.vectors.forEach((v, i) => {
        let dot = 0;
        for (let k = 0; k < q.length; k++) dot += q[k] * v[k];
        best = Math.max(best, dot / (qNorm * e.norms[i]));
      });
      return { e, score: best };
    })
    .filter((m) => m.score >= MIN_SCORE)
    // (a script asking about self-harm: only when their words speak of it)
    .filter((m) => m.e.level < 3 || SELF_HARM_WORDS.test(text))
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_SCRIPTS);
  if (!found.length) return "";
  const groups = [...new Set(found.map((m) => m.e.group))];
  const guide = groups
    .map((g) => guides.get(g))
    .filter(Boolean)
    .join("\n")
    .slice(0, 900);
  return [
    `FEELINGS — the Namo Gange Trust team's script for what the visitor may be feeling (from "${groups.join('", "')}"). Only if THIS message really expresses it: let your reply follow it, in their language and in your own natural, gentle words (never read out mechanically), with their name for {name} ("जी" after it; without a name, leave it out), then carry on helping as your rules say. Anything about harming themselves follows your EMOTIONAL SUPPORT rules at once (112, Tele-MANAS 14416). Not what they mean: ignore this.`,
    ...found.map(({ e }) => `• "${e.title}" (level ${e.level} of 4) — Hindi: ${e.hi || "-"} | English: ${e.en || "-"}`),
    guide ? `The team's guidance for these: ${guide}` : "",
  ]
    .filter(Boolean)
    .join("\n");
};
