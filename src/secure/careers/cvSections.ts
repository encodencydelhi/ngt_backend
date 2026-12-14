/**
 * Reads the parts of a CV that are written in plain sections (Education, Experience, Skills, Certifications,
 * Languages, Achievements) and the location / address / date of birth near the top, straight from the CV text.
 *
 * Used next to the AI analysis: when an AI provider answers, its structured fields win and this fills only what it
 * left empty; when no provider is available, this is what the candidate sees. Nothing is ever guessed: a field the
 * CV does not contain stays empty.
 */

export interface EducationEntry {
  qualification: string;
  institute: string;
  year: string;
  /** Percentage, CGPA or grade exactly as written */
  score: string;
  specialization: string;
}

export interface ExperienceEntry {
  organization: string;
  designation: string;
  /** Dates exactly as written, e.g. "June 2025 – February 2026" */
  duration: string;
  location: string;
  responsibilities: string;
}

export interface ParsedCv {
  location: string | null;
  address: string | null;
  dob: string | null;
  education: EducationEntry[];
  experience: ExperienceEntry[];
  skills: string[];
  certifications: string[];
  languages: string[];
  achievements: string[];
}

type SectionKind =
  | "education"
  | "experience"
  | "skills"
  | "certifications"
  | "languages"
  | "achievements"
  | "other";

const HEADINGS: [SectionKind, RegExp][] = [
  ["education", /^(education(al)?( qualifications?| background| details)?|academic( qualifications?| details| background| profile)?|qualifications?)$/],
  ["experience", /^((professional|work|employment|relevant|career|industry|internship)s? )?(experience|history)( details)?$|^employment$|^internships?$/],
  ["skills", /^((key|core|technical|professional|soft|it|computer|relevant) )?(skills|competenc(y|ies)|expertise|skill set)( (&|and) (tools|expertise|abilities|competencies))?$|^tools( (&|and) technologies)?$|^technical proficiency$/],
  ["certifications", /^(certifications?|certificates?|licen[cs]es?|courses?|trainings?)(( (&|and) (licen[cs]es|certifications?|courses|trainings?))| completed)?$|^professional (certifications?|development)$/],
  ["languages", /^languages?( known| spoken)?$/],
  ["achievements", /^(achievements?|awards?|accomplishments?|honou?rs)( (&|and) (awards?|achievements?|recognitions?))?$/],
  ["other", /^(professional |career |personal )?(summary|profile|objective|overview)$|^((selected|key|personal|academic|company|major|notable|other|client|freelance) )?projects?( (&|and) [a-z ]+)?$|^(about me|hobbies|interests|hobbies (&|and) interests|declaration|personal (details|information|profile)|references?|contact( details| information)?|relevant strengths|strengths|volunteer(ing)?( experience| work)?|extra[- ]curricular( activities)?|publications?|additional information)$/],
];

const BULLET = /^[•·▪◦●○■□➢➤►▶✓✔\-*–]\s*/;
const MONTH = "(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sep(t(ember)?)?|oct(ober)?|nov(ember)?|dec(ember)?)";
const DATE_POINT = `((${MONTH}\\.?,?\\s+)?(19|20)\\d{2}|\\d{1,2}[/.-](19|20)\\d{2})`;
const DATE_RANGE = new RegExp(`${DATE_POINT}\\s*(–|—|-|to)\\s*(${DATE_POINT}|present|current|now|till date|ongoing)`, "i");
const YEAR = /\b(19|20)\d{2}\b/;
const YEAR_RANGE = /\b(19|20)\d{2}\s*(–|—|-|to)\s*((19|20)\d{2}|present|pursuing|ongoing)\b/i;
const SCORE = /(\d{1,3}(\.\d+)?\s*%|\b(c?gpa|cpi|sgpa)\b\s*[:\-]?\s*\d+(\.\d+)?(\s*\/\s*\d+)?|\d+(\.\d+)?\s*(c?gpa|cpi)\b|\bgrade\s*[:\-]?\s*[a-e][+]?\b|\b(first|second|third) (class|division)\b)/i;
const INSTITUTE = /(universit|college|school|institut|academy|board|iit\b|nit\b|iiit|polytechnic|vidyalaya|cbse|icse|campus)/i;
const DEGREE = /\b(bachelor|master|b\.?\s?tech|m\.?\s?tech|b\.?\s?e\b|m\.?\s?e\b|b\.?\s?sc|m\.?\s?sc|b\.?\s?com|m\.?\s?com|b\.?\s?a\b|m\.?\s?a\b|bca|mca|bba|mba|pgdm|ph\.?\s?d|diploma|doctorate|class\s*(x|xii|10|12)\b|(10|12)th\b|high(er)? (secondary|school)|secondary|intermediate|matriculation|ssc|hsc|graduat)/i;
/** the line / piece starts with a degree (a university name can contain degree-like letters: "Kalam Technical") */
const DEGREE_FIRST = new RegExp(String.raw`^[\s(]*(?:` + DEGREE.source + ")", "i");
/** a college / university name, not a degree */
const isInstitute = (t: string) => INSTITUTE.test(t) && !DEGREE_FIRST.test(t);
const COMPANY = /\b(pvt|private|ltd|limited|llp|inc|corp|corporation|company|co\.|technologies|technology|solutions|services|systems|enterprises|industries|group|foundation|consulting|labs|studio|bank|hospital|trust|ngo|agency|associates|international|global)\b/i;

/** A real employer's name: not a project label ("Company Project", "Selected Projects"), a stack line or a bare number */
export const isEmployer = (name: string) =>
  !!name && !/\bprojects?\b/i.test(name) && !/^(stack|tech(nologies)?|tools)\s*:/i.test(name) && !/^[\d\s.,/-]+$/.test(name) && name.length <= 80;

/** At most `max` characters, cut at a word, with "…" when cut */
const short = (s: string, max = 140) => {
  const t = s.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max).replace(/[\s,;:–—-]+\S*$/, "");
  return `${cut}…`;
};

const clean = (s: string) =>s.replace(/\s+/g, " ").replace(/^[\s,;:|–—-]+|[\s,;:|–—-]+$/g, "").trim();

function headingOf(line: string): SectionKind | null {
  if (line.length > 48 || BULLET.test(line)) return null;
  const norm = line
    .toLowerCase()
    .replace(/[:：]+\s*$/, "")
    .replace(/[^a-z& ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!norm) return null;
  for (const [kind, re] of HEADINGS) if (re.test(norm)) return kind;
  return null;
}

/** The CV's lines, with PDF page markers dropped */
function linesOf(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.replace(/ /g, " ").trim())
    // page markers: "Page 2", "-- 2 of 3 --", a page number on its own line
    .filter((l) => l && !/^page \d+( of \d+)?$/i.test(l) && !/^-{2,}\s*\d+\s*(of\s*\d+)?\s*-{2,}$/.test(l) && !/^\d{1,2}(\s*\/\s*\d{1,2})?$/.test(l));
}

/**
 * Joins the lines a PDF wrapped back together: a line continues the previous one when the previous ends with a
 * separator or a word that clearly goes on, or when it starts in lower case.
 */
function logicalLines(lines: string[]): string[] {
  const out: string[] = [];
  for (const line of lines) {
    const prev = out[out.length - 1];
    const isBullet = BULLET.test(line);
    const continues =
      prev !== undefined &&
      !isBullet &&
      !line.includes("|") &&
      !DATE_RANGE.test(line) &&
      (/[•|,;&/(–-]\s*$/.test(prev) || /\b(and|or|of|the|to|in|for|with|on|at|a|an)$/i.test(prev) || /^[a-z(]/.test(line));
    if (continues) out[out.length - 1] = `${prev} ${line}`;
    else out.push(line);
  }
  return out;
}

function splitSections(lines: string[]) {
  const top: string[] = [];
  const sections: { kind: SectionKind; lines: string[] }[] = [];
  for (const line of lines) {
    const kind = headingOf(line);
    if (kind) {
      sections.push({ kind, lines: [] });
      continue;
    }
    // PDFs laid out in columns: "SELECTED PROJECTS<tab>…<tab>…" — the heading is the first cell
    if (line.includes("\t")) {
      const [first, ...rest] = line.split("\t");
      const cellKind = headingOf(first.trim());
      if (cellKind) {
        const content = rest.map((c) => c.trim()).filter(Boolean).join(" | ");
        sections.push({ kind: cellKind, lines: content ? [content] : [] });
        continue;
      }
    }
    // "SELECTED PROJECTS MANISH KUMAR SIROHI Sep 2026 - Present": a heading in capitals at the start of a line
    const words = line.split(/\s+/);
    let caps = 0;
    while (caps < words.length && caps < 5 && /^[A-Z][A-Z&/-]*$/.test(words[caps])) caps++;
    let prefixKind: SectionKind | null = null;
    let used = 0;
    for (let n = Math.min(caps, 4); n >= 1 && !prefixKind; n--) {
      prefixKind = headingOf(words.slice(0, n).join(" "));
      used = n;
    }
    if (prefixKind && used < words.length) {
      const content = words.slice(used).join(" ");
      sections.push({ kind: prefixKind, lines: content ? [content] : [] });
      continue;
    }
    // "Languages: Hindi, English": a heading and its content on one line
    const inline = line.match(/^([A-Za-z][A-Za-z &]{2,38}):\s+(.+)$/);
    const inlineKind = inline ? headingOf(inline[1]) : null;
    if (inline && inlineKind && inlineKind !== "other") {
      const last = sections[sections.length - 1];
      if (last && last.kind === inlineKind) last.lines.push(inline[2]);
      else sections.push({ kind: inlineKind, lines: [inline[2]] });
      continue;
    }
    if (sections.length === 0) top.push(line);
    else sections[sections.length - 1].lines.push(line);
  }
  return { top, sections };
}

const parts = (line: string) =>
  line
    .split(/\s*[|]\s*|\s+[–—]\s+|\s+-\s+/)
    .map(clean)
    .filter(Boolean);

function parseEducation(lines: string[]): EducationEntry[] {
  const out: EducationEntry[] = [];
  let cur: EducationEntry | null = null;
  const fill = (e: EducationEntry, piece: string) => {
    const p = clean(piece.replace(BULLET, ""));
    if (!p) return;
    const score = p.match(SCORE)?.[0];
    if (score && !e.score) {
      e.score = clean(score);
      const rest = clean(p.replace(score, "").replace(/\b(percentage|marks|score|aggregate)\b\s*[:\-]?/i, ""));
      if (rest) fill(e, rest);
      return;
    }
    if (YEAR.test(p) && p.replace(/[\d\s–—\-/to.,()]+/gi, "").length <= 12 && !e.year) {
      e.year = clean(p.replace(/^(year|batch|passing year|passed)\s*[:\-]?/i, ""));
      return;
    }
    if (!e.institute && isInstitute(p)) {
      e.institute = p;
      return;
    }
    if (!e.qualification && DEGREE.test(p)) {
      e.qualification = p;
      return;
    }
    if (!e.institute && INSTITUTE.test(p)) {
      e.institute = p;
      return;
    }
    const spec = p.match(/^(speciali[sz]ation|major|stream|branch)\s*[:\-]\s*(.+)$/i);
    if (spec && !e.specialization) {
      e.specialization = clean(spec[2]);
      return;
    }
    if (!e.qualification) e.qualification = p;
    else if (!e.institute) e.institute = p;
    else if (!e.specialization) e.specialization = p;
  };
  for (const raw of lines) {
    let line = raw.replace(BULLET, "");
    // a new qualification starts with a degree line (or a "|" row); a university line belongs to the one above
    const startsNew = line.includes("|") || DEGREE_FIRST.test(line) || (DEGREE.test(line) && !isInstitute(line));
    if (!cur || (startsNew && cur.qualification && (cur.institute || cur.year))) {
      cur = { qualification: "", institute: "", year: "", score: "", specialization: "" };
      out.push(cur);
    }
    // "2016 - 2019" is one value, not two pieces
    const range = line.match(YEAR_RANGE);
    if (range && !cur.year) {
      cur.year = clean(range[0]);
      line = line.replace(range[0], " | ");
    }
    for (const p of parts(line)) fill(cur, p);
  }
  for (const e of out) {
    // "B.Tech in Computer Science": the field of study goes to Specialization
    const m = e.qualification.match(/^(.{2,45}?)\s+in\s+(.+)$/i);
    if (m && !e.specialization && DEGREE.test(m[1])) {
      e.qualification = clean(m[1]);
      e.specialization = clean(m[2]);
    }
    // a year written after the degree ("Senior Secondary (Class XII) 2019")
    if (!e.year) {
      const y = e.qualification.match(/[\s,]+\(?((19|20)\d{2}(\s*[–—-]\s*(19|20)\d{2})?)\)?\s*$/);
      if (y && y.index) {
        e.year = y[1];
        e.qualification = clean(e.qualification.slice(0, y.index));
      }
    }
    // a year written inside the institute ("XYZ College, 2024")
    if (!e.year) {
      const y = e.institute.match(/[,(]\s*((19|20)\d{2}(\s*[–—-]\s*(19|20)\d{2})?)\)?\s*$/);
      if (y) {
        e.year = y[1];
        e.institute = clean(e.institute.slice(0, y.index));
      }
    }
  }
  return out.filter((e) => e.qualification || e.institute).slice(0, 8);
}

function parseExperience(lines: string[]): ExperienceEntry[] {
  const out: ExperienceEntry[] = [];
  let cur: ExperienceEntry | null = null;
  let bullets: string[] = [];
  // the table shows a short line per job: the first point of that job, cut at a word if it is long
  const close = () => {
    if (cur && bullets.length) cur.responsibilities = short(bullets[0]);
    bullets = [];
  };
  const header = (line: string) => {
    const e: ExperienceEntry = { organization: "", designation: "", duration: "", location: "", responsibilities: "" };
    let rest = line;
    const range = rest.match(DATE_RANGE);
    if (range) {
      e.duration = clean(range[0]);
      rest = rest.replace(range[0], " ").replace(/\(\s*\)/g, "");
    }
    const at = rest.match(/^(.+?)\s+(?:at|@)\s+(.+)$/i);
    const ps = at ? [clean(at[1]), clean(at[2])] : parts(rest);
    if (ps.length === 1) {
      if (COMPANY.test(ps[0])) e.organization = ps[0];
      else e.designation = ps[0];
    } else if (ps.length > 1) {
      const orgIdx = ps.findIndex((p) => COMPANY.test(p));
      const o = orgIdx >= 0 ? orgIdx : 1;
      e.organization = ps[o];
      e.designation = ps[o === 0 ? 1 : 0];
      const others = ps.filter((_, i) => i !== o && i !== (o === 0 ? 1 : 0));
      if (others.length) e.location = others.join(", ");
    }
    return e;
  };
  for (const line of lines) {
    if (BULLET.test(line)) {
      if (!cur) {
        cur = { organization: "", designation: "", duration: "", location: "", responsibilities: "" };
        out.push(cur);
      }
      bullets.push(clean(line.replace(BULLET, "")).replace(/([^.!?])$/, "$1."));
      continue;
    }
    const range = line.match(DATE_RANGE);
    const onlyDates = range && clean(line.replace(range[0], "").replace(/[|,]/g, " ")).split(" ").filter(Boolean).length <= 4;
    if (cur && onlyDates && !cur.duration && bullets.length === 0) {
      // "Ghaziabad | February 2026 – Present" under the role line
      cur.duration = clean(range![0]);
      const loc = clean(line.replace(range![0], "").replace(/\|/g, " "));
      if (loc) cur.location = loc;
      continue;
    }
    if (cur && !cur.organization && !cur.designation && bullets.length === 0) {
      Object.assign(cur, header(line));
      continue;
    }
    if (cur && bullets.length === 0 && !cur.duration && !line.includes("|") && line.length < 70 && !range) {
      // a second header line (company on its own line under the title, or the other way round)
      if (!cur.organization) cur.organization = clean(line);
      else if (!cur.designation) cur.designation = clean(line);
      else bullets.push(clean(line));
      continue;
    }
    if (cur && line.length >= 70 && bullets.length > 0) {
      bullets.push(clean(line));
      continue;
    }
    close();
    cur = header(line);
    out.push(cur);
  }
  close();
  // only jobs at a named organisation (a project or a title on its own is not work history)
  return out.filter((e) => isEmployer(e.organization)).slice(0, 10);
}

/** Items of a list section: "Label: a • b • c" lines, comma / pipe separated lines or one item per line */
function listItems(lines: string[], max = 30, maxLen = 60): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of lines) {
    const line = raw.replace(BULLET, "").replace(/^[^:•|]{2,40}:\s+/, "");
    for (const piece of line.split(/\s*[•|;·,]\s*/)) {
      const item = clean(piece);
      const key = item.toLowerCase();
      if (!item || item.length > maxLen || seen.has(key)) continue;
      seen.add(key);
      out.push(item);
      if (out.length >= max) return out;
    }
  }
  return out;
}

function lineItems(lines: string[], max = 15): string[] {
  return lines
    .map((l) => clean(l.replace(BULLET, "")))
    .filter((l) => l.length > 2)
    .slice(0, max);
}

function labelled(lines: string[], re: RegExp): string | null {
  for (const l of lines) {
    const m = l.match(re);
    if (m) {
      const v = clean(m[1].split("|")[0]);
      if (v) return v;
    }
  }
  return null;
}

/** A "City, State, Country" piece of the contact line at the top */
function topLocation(top: string[]): string | null {
  for (const line of top.slice(0, 8)) {
    for (const p of line.split(/\s*[|•·]\s*/)) {
      const s = clean(p);
      if (!s || /[@\d]/.test(s) || /linkedin|github|http|www\./i.test(s)) continue;
      if (/^[A-Za-z .'-]+(,\s*[A-Za-z .'-]+){1,3}$/.test(s) && s.length <= 60) return s;
    }
  }
  return null;
}

export function parseCvSections(text: string): ParsedCv {
  const lines = logicalLines(linesOf(text || ""));
  const { top, sections } = splitSections(lines);
  const of = (kind: SectionKind) => sections.filter((s) => s.kind === kind).flatMap((s) => s.lines);
  const all = lines;

  return {
    location: labelled(all, /^(?:current\s+)?(?:location|city)\s*[:\-]\s*(.+)$/i) || topLocation(top),
    address: labelled(all, /^(?:permanent\s+|current\s+|residential\s+)?address\s*[:\-]\s*(.+)$/i),
    dob: labelled(all, /^(?:d\.?o\.?b\.?|date of birth|birth date)\s*[:\-]\s*(.+)$/i),
    education: parseEducation(of("education")),
    experience: parseExperience(of("experience")),
    skills: listItems(of("skills")),
    certifications: lineItems(of("certifications")),
    languages: listItems(of("languages"), 10, 30),
    achievements: lineItems(of("achievements")),
  };
}
