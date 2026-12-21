export interface IContextSnippet {
  term: string;
  fromSentence?: string;
  toSentence?: string;
}

// Internal-link suggestions from the real page text: TF-IDF similarity and anchor placement (pure functions ported from the Moksha Sewa audit).
const STOP = new Set([
  // Core English Stop Words
  "a", "about", "above", "after", "again", "against", "all", "also", "am", "an", "and", "any", "are", "aren't", "as", "at",
  "be", "because", "been", "before", "being", "below", "between", "both", "but", "by",
  "can", "cannot", "could", "couldn't", "did", "didn't", "do", "does", "doesn't", "doing", "don't", "down", "during",
  "each", "few", "for", "from", "further", "had", "hadn't", "has", "hasn't", "have", "haven't", "having", "he", "her",
  "here", "hers", "herself", "him", "himself", "his", "how", "i", "if", "in", "into", "is", "isn't", "it", "its", "itself",
  "let's", "me", "more", "most", "mustn't", "my", "myself", "no", "nor", "not", "of", "off", "on", "once", "only", "or",
  "other", "ought", "our", "ours", "ourselves", "out", "over", "own", "same", "shan't", "she", "should", "shouldn't", "so",
  "some", "such", "than", "that", "the", "their", "theirs", "them", "themselves", "then", "there", "these", "they", "this",
  "those", "through", "to", "too", "under", "until", "up", "very", "was", "wasn't", "we", "were", "weren't", "what", "when",
  "where", "which", "while", "who", "whom", "why", "will", "with", "won't", "would", "wouldn't", "you", "your", "yours",
  "yourself", "yourselves", "us",
  // Boilerplate web noise words to preserve substantive funeral/service terms
  "page", "website", "click", "view", "read", "rights", "reserved", "copyright", "privacy", "terms", "conditions",
  "policy", "navigation", "menu", "footer", "header", "button", "form", "submit", "name", "email", "phone", "contact",
  "message", "call", "helpline", "available", "hours", "please", "thank", "thanks", "welcome", "home", "select", "option",
  "enter", "input", "true", "false", "null", "undefined", "http", "https", "www", "com", "org", "net", "icon", "image",
  "photo", "logo", "alt", "step", "steps", "list", "item", "items", "section", "sections", "card", "cards",
  "moksha", "namo", "gange", "trust"
]);

export function tokenize(text: string): string[] {
  return (text.toLowerCase().match(/[a-zऀ-ॿ]{3,}/g) || []).filter((t) => !STOP.has(t));
}

export interface LinkDoc {
  path: string;
  title: string;
  text: string;
  /** The visible words of the page as the website shows them (crawl body text), when known */
  body?: string;
  excerpt: string;
  linksTo: Set<string>;
}

export interface LinkSuggestionResult {
  fromPath: string;
  toPath: string;
  anchorText: string;
  /** true when anchorText really appears in the words of the page that gets the link, so the link has a place to go */
  anchorPlaced: boolean;
  /** The sentence of the page that will carry the link */
  anchorContext: string;
  similarity: number;
  sharedTerms: string[];
  fromTitle: string;
  toTitle: string;
  fromExcerpt: string;
  toExcerpt: string;
  contextSnippets: IContextSnippet[];
}

/** Clean up text by removing extra spaces and non-printable characters */
export function cleanExcerpt(text: string, maxLen = 320): string {
  const cleaned = text
    .replace(/\s+/g, " ")
    .replace(/^[\s\W]+/, "")
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  const cut = cleaned.slice(0, maxLen);
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > 100 ? cut.slice(0, lastSpace) : cut) + "…";
}

/** Extract a surrounding context window / sentence around a matching term */
export function extractContextSentence(text: string, term: string): string {
  if (!text || !term) return "";
  const lower = text.toLowerCase();
  const idx = lower.indexOf(term.toLowerCase());
  if (idx === -1) return "";

  const start = Math.max(0, idx - 45);
  const end = Math.min(text.length, idx + term.length + 55);
  let snippet = text.slice(start, end).replace(/\s+/g, " ").trim();
  if (start > 0) snippet = "…" + snippet;
  if (end < text.length) snippet = snippet + "…";
  return snippet;
}

/** Flatten every string inside a CMS section object up to 35,000 characters */
export function flattenStrings(value: unknown, out: string[], depth = 0) {
  if (depth > 10 || out.join(" ").length > 35000) return;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (
      trimmed.length > 2 &&
      !/^(https?:|\/|#|fi-|[a-z0-9_-]+\.(png|jpe?g|webp|svg|gif|ico))/i.test(trimmed) &&
      !/^#[0-9a-f]{3,8}$/i.test(trimmed)
    ) {
      out.push(trimmed);
    }
  } else if (Array.isArray(value)) {
    value.forEach((v) => flattenStrings(v, out, depth + 1));
  } else if (value && typeof value === "object") {
    Object.values(value as object).forEach((v) => flattenStrings(v, out, depth + 1));
  }
}

/**
 * The pages as the website really shows them: the latest live crawl only (title, description, headings and the visible
 * page text). Text that lives only in seed files or the CMS defaults, but is not on the website, is never used.
 */
/** TF-IDF vectors + cosine similarity between every pair; pure function (testable). */
/**
 * Whole-content match of every pair of pages from their embeddings (unit-length vectors): the cosine between what the two
 * pages mean as a whole, 0..1 and shown as it is (82% = 0.82). Nothing is stretched or rescaled. A page against itself is 0 (never suggested).
 */
export function contentMatchMatrix(vectors: number[][]): number[][] {
  const cos = (a: number[], b: number[]) => a.reduce((s, x, k) => s + x * b[k], 0);
  return vectors.map((a, i) => vectors.map((b, j) => (i === j ? 0 : Math.max(0, Math.min(0.99, cos(a, b))))));
}

export function suggestLinks(docs: LinkDoc[], opts: { perPage?: number; minSimilarity?: number; vectors?: number[][] | null } = {}): LinkSuggestionResult[] {
  const perPage = opts.perPage ?? 3;
  const semantic = opts.vectors && opts.vectors.length === docs.length ? contentMatchMatrix(opts.vectors) : null;
  // whole-content match: ≥35% is a real relationship; the word-based fallback keeps its older 25% floor
  const min = opts.minSimilarity ?? (semantic ? 0.35 : 0.25);
  const tokens = docs.map((d) => tokenize(d.text));
  const df = new Map<string, number>();
  tokens.forEach((ts) => new Set(ts).forEach((t) => df.set(t, (df.get(t) || 0) + 1)));
  const N = docs.length;
  const vecs = tokens.map((ts) => {
    const tf = new Map<string, number>();
    ts.forEach((t) => tf.set(t, (tf.get(t) || 0) + 1));
    const v = new Map<string, number>();
    let norm = 0;
    tf.forEach((c, t) => {
      const w = (1 + Math.log(c)) * Math.log(1 + N / (df.get(t) || 1));
      v.set(t, w);
      norm += w * w;
    });
    return { v, norm: Math.sqrt(norm) || 1 };
  });

  const out: LinkSuggestionResult[] = [];
  for (let i = 0; i < N; i++) {
    const fromDoc = docs[i];
    const scored: Array<{ j: number; sim: number; shared: string[] }> = [];
    for (let j = 0; j < N; j++) {
      if (i === j || fromDoc.linksTo.has(docs[j].path) || docs[j].path === "/") continue;
      let dot = 0;
      const shared: Array<[string, number]> = [];
      vecs[i].v.forEach((w, t) => {
        const w2 = vecs[j].v.get(t);
        if (w2) {
          dot += w * w2;
          shared.push([t, w * w2]);
        }
      });
      // the percent comes from the WHOLE content when embeddings exist; the shared words below are only shown as examples
      const sim = semantic ? semantic[i][j] : dot / (vecs[i].norm * vecs[j].norm);
      if (sim >= min) {
        scored.push({
          j,
          sim,
          shared: shared
            .sort((a, b) => b[1] - a[1])
            .slice(0, 5)
            .map(([t]) => t),
        });
      }
    }
    scored.sort((a, b) => b.sim - a.sim);
    for (const s of scored.slice(0, perPage)) {
      const target = docs[s.j];
      const rawAnchor = target.title.split(/\s[|–—-]\s/)[0] || target.path.replace(/^\/services\//, "").replace(/^\//, "").replace(/-/g, " ");
      const titleAnchor = rawAnchor.trim().slice(0, 100);
      const placed = fromDoc.body ? placeableAnchor(fromDoc.body, titleAnchor, (w) => (df.get(w.toLowerCase()) || 0) / N <= 0.15) : null;
      const anchor = (placed?.anchor ?? titleAnchor).slice(0, 100);

      const contextSnippets: IContextSnippet[] = s.shared.slice(0, 4).map((term) => ({
        term,
        fromSentence: extractContextSentence(fromDoc.text, term),
        toSentence: extractContextSentence(target.text, term),
      }));

      out.push({
        fromPath: fromDoc.path,
        toPath: target.path,
        anchorText: anchor,
        anchorPlaced: placed !== null,
        anchorContext: placed?.sentence ?? "",
        similarity: Math.round(s.sim * 1000) / 1000,
        sharedTerms: s.shared,
        fromTitle: fromDoc.title || fromDoc.path,
        toTitle: target.title || target.path,
        fromExcerpt: fromDoc.excerpt || cleanExcerpt(fromDoc.text, 280),
        toExcerpt: target.excerpt || cleanExcerpt(target.text, 280),
        contextSnippets,
      });
    }
  }
  return out;
}

const GENERIC_WORDS = new Set(["service", "services", "sewa", "support", "assistance", "complete", "namo", "gange", "trust", "ngt", "about", "mission", "missions", "before", "after", "ahead", "consider", "family", "families", "travel", "planning", "international", "arrangement", "arrangements"]);
const bareWord = (w: string) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");

/**
 * The words of the page that can carry the link, and the sentence they sit in. `text` is what a visitor reads on the page
 * outside headings, buttons, menus and existing links, so the link has a real place there. The whole title of the target
 * comes first, then its longest run of two or more words, then one distinctive word (not "service", "support" ...).
 * The words are returned exactly as the page writes them. Null when the page has nothing to hold this link.
 */
export function placeableAnchor(text: string, anchor: string, isDistinct: (word: string) => boolean = () => true): { anchor: string; sentence: string } | null {
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const words = anchor.split(/\s+/).map(bareWord).filter((w) => w && w !== "&");
  const word = (w: string) => /^[\p{L}\p{N}-]{4,}$/u.test(w);
  const solid = (w: string) => word(w) && !GENERIC_WORDS.has(w.toLowerCase());
  const nameStart = (w: string) => word(w) && !/^(service|services|about|complete|moksha|namo|gange|trust|our|your|the)$/i.test(w);
  const tryPhrase = (phrase: string) => {
    const m = new RegExp(`(?<![\\p{L}\\p{N}])${esc(phrase)}(?![\\p{L}\\p{N}])`, "iu").exec(text);
    if (!m) return null;
    const start = Math.max(text.lastIndexOf("\n", m.index), text.lastIndexOf(". ", m.index), text.lastIndexOf("? ", m.index), text.lastIndexOf("! ", m.index));
    const ends = [text.indexOf("\n", m.index), text.indexOf(". ", m.index), text.indexOf("? ", m.index), text.indexOf("! ", m.index)].filter((i) => i >= 0);
    const end = ends.length ? Math.min(...ends) + 1 : text.length;
    const sentence = text.slice(start < 0 ? 0 : start + 1, end).replace(/\s+/g, " ").trim();
    // a lone label or heading-like line is not a place for a link: the words must sit in a real sentence
    if (sentence.split(" ").length < 6) return null;
    return { anchor: m[0], sentence: sentence.length > 240 ? `${sentence.slice(0, 237)}...` : sentence };
  };
  for (let len = words.length; len >= 2; len--) {
    for (let at = 0; at + len <= words.length; at++) {
      const run = words.slice(at, at + len);
      // starts on a real word; may end on "Sewa" or "Service" (they belong to the name) but not on a loose small word
      if (!nameStart(run[0]) || run[run.length - 1].length < 3 || /^(and|the|for|with|from|our|your)$/i.test(run[run.length - 1])) continue;
      const hit = tryPhrase(run.join(" "));
      if (hit) return hit;
    }
  }
  for (const w of words) {
    // a single word only when it is distinctive: a word most pages use ("travel", "planning") is not a link text
    if (w.length < 6 || !solid(w) || !isDistinct(w)) continue;
    const hit = tryPhrase(w);
    if (hit) return hit;
  }
  return null;
}

