import { log } from "../log.ts";
import { analyzeCvWithOpenAI, type AIAnalysisOutput } from "./openaiCv.ts";
import { isEmployer, parseCvSections, type EducationEntry, type ExperienceEntry } from "./cvSections.ts";

export interface UnifiedAnalysisResult {
  /** "CV" = OpenAI did not answer: the CV's own sections plus a keyword match against the job */
  provider: "OpenAI" | "CV";
  /** true when OpenAI read the CV's details in this run (the next role for the same CV only scores the match) */
  profileRead: boolean;
  extractedProfile: {
    candidate: {
      name: string | null;
      phone: string | null;
      /** Every distinct number found in the CV; `phone` is the first of these. */
      phones: string[];
      email: string | null;
      location: string | null;
      linkedin: string | null;
      gender: "male" | "female" | null;
      address: string | null;
      dob: string | null;
    };
    /** Education as table rows: from OpenAI, else read from the CV's Education section */
    educationDetails: EducationEntry[];
    /** Work history as table rows: from OpenAI, else read from the CV's Experience section */
    experienceDetails: ExperienceEntry[];
    certifications: string[];
    education: string[];
    experience: string[];
    skills: string[];
    achievements: string[];
    languages: string[];
    currentCompany: string | null;
    currentDesignation: string | null;
    totalExperience: string | null;
    noticePeriod: string | null;
    currentCTC: string | null;
    expectedCTC: string | null;
  };
  overallScore: number;
  eligibilityThreshold: number;
  eligible: boolean;
  breakdown: {
    relevantExperience: { score: number; evidence: string[] };
    skills: { score: number; matched: string[]; missing: string[] };
    education: { score: number; evidence: string[] };
    industryExperience: { score: number; evidence: string[] };
    roleFit: { score: number; evidence: string[] };
    location: { score: number; evidence: string[] };
  };
  matchedRequirements: string[];
  missingRequirements: string[];
  strengths: string[];
  gaps: string[];
  explanation: string;
}

/**
 * A phone number as written, bounded so it cannot be cut out of a longer digit run
 * (account numbers, ids). Separators stay loose because CVs use all of them.
 */
const PHONE_PATTERN = /(?<!\d)(?:\+?\d{1,3}[\s.-]?)?\(?\d{2,5}\)?[\s.-]?\d{3,5}[\s.-]?\d{3,5}(?!\d)/g;

/** Last 10 digits, so "+91 98765 43210" and "9876543210" count as one number. */
const phoneKey = (value: string) => value.replace(/\D/g, "").slice(-10);

/** At most this many numbers are offered for OTP; more than that is noise. */
const MAX_CV_PHONES = 4;

/**
 * Every distinct phone number in the CV, in the order it appears. CVs commonly
 * carry two (personal + alternate) and the candidate picks which one receives the
 * WhatsApp OTP, so all of them are kept rather than only the first.
 */
export const extractPhones = (text: string): string[] => {
  const found: string[] = [];
  const seen = new Set<string>();

  for (const match of text.matchAll(PHONE_PATTERN)) {
    const raw = match[0].trim();
    const digits = raw.replace(/\D/g, "");
    // 10 national digits, optionally behind a 1-3 digit country code.
    if (digits.length < 10 || digits.length > 13) continue;

    const key = phoneKey(raw);
    if (seen.has(key)) continue;

    seen.add(key);
    found.push(raw);
    if (found.length >= MAX_CV_PHONES) break;
  }

  return found;
};

/** Merges number lists in order, keeping the first spelling of each number. */
const mergePhones = (...lists: (string | null | undefined)[][]): string[] => {
  const merged: string[] = [];
  const seen = new Set<string>();

  for (const list of lists) {
    for (const value of list) {
      const raw = (value || "").trim();
      if (!raw || raw.replace(/\D/g, "").length < 10) continue;
      const key = phoneKey(raw);
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(raw);
    }
  }

  return merged.slice(0, MAX_CV_PHONES);
};

/** Values models write instead of the JSON null they were asked for. */
const PLACEHOLDERS = new Set([
  "null",
  "undefined",
  "n/a",
  "na",
  "none",
  "nil",
  "not available",
  "not mentioned",
  "not specified",
  "unknown",
  "candidate",
  "applicant",
  "-",
  "--",
]);

/** Trims a model-provided scalar and drops placeholder/null-ish values. */
const cleanString = (value: unknown): string | null => {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const text = String(value).trim();
  if (!text || PLACEHOLDERS.has(text.toLowerCase())) return null;
  return text;
};

const cleanList = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.map(cleanString).filter((item): item is string => Boolean(item))
    : [];

/**
 * Models drift to "Male"/"M"/"null"/"N/A" for gender, but the CandidateProfile
 * schema only accepts the lowercase enum values. Anything else becomes null.
 */
const cleanGender = (value: unknown): "male" | "female" | null => {
  const text = cleanString(value)?.toLowerCase();
  if (!text) return null;
  if (["male", "m", "man", "boy"].includes(text)) return "male";
  if (["female", "f", "woman", "girl"].includes(text)) return "female";
  return null;
};

const cleanEmail = (value: unknown): string | null => {
  const email = cleanString(value);
  return email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
};

/** Keeps AI dimension scores numeric and inside 0-100. */
const toScore = (value: unknown): number => {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? Math.min(100, Math.max(0, Math.round(numeric))) : 0;
};

/** Section headings that appear near the top of a CV but are not the person's name. */
const CV_HEADER_WORDS = new Set([
  "resume", "curriculum", "vitae", "cv", "biodata", "bio", "data", "profile", "summary",
  "objective", "career", "professional", "experience", "education", "skills", "projects",
  "contact", "details", "personal", "address", "email", "phone", "mobile", "linkedin",
  "declaration", "hobbies", "languages", "certification", "certifications", "achievements",
  "references", "about", "work", "employment", "history", "qualification", "qualifications",
  "strengths", "interests", "date", "gender", "nationality", "marital", "status",
  // Raw PDF syntax that shows up when text extraction fails.
  "endobj", "obj", "stream", "endstream", "xref", "trailer", "startxref", "mediabox",
  "flatedecode", "length", "filter", "subtype", "font", "image", "xobject", "contents",
  "page", "pages", "catalog", "creator", "producer", "title", "author", "moddate",
  "creationdate", "pdf", "encrypt", "resources", "parent", "root", "info",
]);

/** Job titles that the model sometimes mistakes for a person's name. */
const ROLE_WORDS = new Set([
  "developer", "engineer", "designer", "manager", "executive", "consultant", "analyst",
  "architect", "specialist", "officer", "lead", "head", "director", "intern", "trainee",
  "freelancer", "student", "sales", "marketing", "telemarketing", "recruiter", "accountant",
  "teacher", "professor", "doctor", "nurse", "driver", "operator", "supervisor",
  "coordinator", "administrator", "assistant", "associate", "agent", "representative",
  "promoter", "full", "stack", "frontend", "backend", "software", "web", "senior", "junior",
]);

/** Organisation words that appear in CV headers instead of a person's name. */
const COMPANY_WORDS = new Set([
  "pvt", "private", "ltd", "limited", "llp", "inc", "corp", "corporation", "company",
  "technologies", "technology", "solutions", "services", "systems", "enterprises",
  "industries", "group", "expo", "org", "foundation", "consulting", "labs", "studio",
]);

/**
 * A real person name is 1-4 plain words. This rejects the role titles, section
 * headings and placeholder strings models sometimes return in the name field.
 */
const looksLikePersonName = (value: string | null | undefined, jobTitle?: string): boolean => {
  const text = cleanString(value)?.replace(/\s+/g, " ").trim();
  if (!text) return false;
  if (text.length < 3 || text.length > 60) return false;
  if (/[@\d|/\\<>:;!?]/.test(text)) return false;
  if (jobTitle && text.toLowerCase() === jobTitle.trim().toLowerCase()) return false;

  const words = text.split(" ");
  if (words.length > 4) return false;

  for (const word of words) {
    const letters = word.replace(/[.'-]/g, "");
    if (!/^[A-Za-z]+$/.test(letters)) return false;
    const lower = letters.toLowerCase();
    if (CV_HEADER_WORDS.has(lower) || ROLE_WORDS.has(lower) || COMPANY_WORDS.has(lower)) {
      return false;
    }
  }

  return true;
};

/**
 * Reads the candidate's name straight from the CV text when the model omits it
 * or returns the job title. CVs almost always put the name in the first few lines.
 */
const guessNameFromCv = (cvText: string, jobTitle?: string): string | null => {
  const lines = cvText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).slice(0, 30);

  for (const raw of lines) {
    const line = raw
      .replace(/^(name|candidate name|full name)\s*[:\-]\s*/i, "")
      .replace(/^[•·*\-–—]+\s*/, "")
      .split(/[|•·]/)[0]
      .trim();

    if (!line || line.length > 60) continue;
    if (/[@\d<>]/.test(line)) continue;
    if (looksLikePersonName(line, jobTitle)) {
      return line.replace(/[.,;:]+$/, "").trim();
    }
  }

  return null;
};

/**
 * Deterministic formula to calculate score strictly in code.
 * AI provides dimension scores (0-100), backend computes final matchScore.
 */
export const calculateDeterministicScore = (evalObj: {
  relevantExperience: { score: number };
  skills: { score: number };
  education: { score: number };
  industryExperience: { score: number };
  roleFit: { score: number };
  location: { score: number };
}, { domainCaps = true }: { domainCaps?: boolean } = {}): number => {
  const exp = toScore(evalObj.relevantExperience?.score);
  const skills = toScore(evalObj.skills?.score);
  const edu = toScore(evalObj.education?.score);
  const industry = toScore(evalObj.industryExperience?.score);
  const roleFit = toScore(evalObj.roleFit?.score);
  const location = toScore(evalObj.location?.score);

  let weightedScore =
    exp * 0.25 +
    skills * 0.20 +
    edu * 0.15 +
    industry * 0.15 +
    roleFit * 0.15 +
    location * 0.10;

  // Strict domain check penalty, for the AI's judgement only (a keyword match cannot judge the domain):
  // If either relevant experience OR skills is severely mismatched (< 35) or roleFit < 35,
  // cap total score strictly below 35% (Not Eligible).
  if (domainCaps && (exp < 35 || skills < 35 || roleFit < 35)) {
    weightedScore = Math.min(weightedScore, 30);
  }
  if (domainCaps && exp < 20 && skills < 20) {
    weightedScore = Math.min(weightedScore, 18);
  }

  return Math.round(weightedScore);
};

interface CvJobContext {
  title: string;
  department: string;
  location: string;
  experienceMin: number;
  experienceMax: number;
  skills: string[];
  requirements: string[];
  responsibilities: string[];
  educationRequirements?: string;
  eligibilityThreshold?: number;
}

interface RegexContact {
  email: string | null;
  phone: string | null;
  phones: string[];
  linkedin: string | null;
}

/**
 * Keyword-only analysis used when both AI providers are unavailable or return an
 * unusable payload. Every signal comes from the job's own fields, nothing is assumed.
 */
const buildHeuristicAnalysis = (
  cvText: string,
  jobDescription: CvJobContext,
  contact: RegexContact
): AIAnalysisOutput => {
  const lowerCv = cvText.toLowerCase();
  const words = (text: string) => text.toLowerCase().split(/[^a-z0-9+#.]+/).filter((w) => w.length > 3);
  const mentions = (text: string) => {
    const keywords = words(text);
    return keywords.length > 0 && keywords.some((k) => lowerCv.includes(k));
  };

  const requirements = cleanList(jobDescription.requirements);
  const skills = cleanList(jobDescription.skills);

  const matchedReqs: string[] = [];
  const missingReqs: string[] = [];
  for (const req of requirements) {
    (mentions(req) ? matchedReqs : missingReqs).push(req);
  }

  const matchedSkills = skills.filter((s) => lowerCv.includes(s.toLowerCase()));
  const missingSkills = skills.filter((s) => !lowerCv.includes(s.toLowerCase()));

  const pct = (hit: number, total: number) => (total > 0 ? Math.round((hit / total) * 100) : 0);
  const reqScore = pct(matchedReqs.length, requirements.length);
  const skillScore = pct(matchedSkills.length, skills.length);
  const roleScore = mentions(jobDescription.title) ? Math.max(reqScore, 60) : Math.min(reqScore, 30);
  const industryScore = jobDescription.department && mentions(jobDescription.department) ? 70 : 30;
  const locationScore = jobDescription.location && lowerCv.includes(jobDescription.location.toLowerCase()) ? 100 : 50;
  const educationScore = jobDescription.educationRequirements && mentions(jobDescription.educationRequirements) ? 80 : 50;

  return {
    candidate: {
      name: null,
      email: contact.email,
      phone: contact.phone,
      phones: contact.phones,
      linkedin: contact.linkedin,
      location: null,
      gender: null,
    },
    education: [],
    experience: [],
    skills: matchedSkills,
    achievements: [],
    languages: [],
    currentCompany: null,
    currentDesignation: null,
    totalExperience: null,
    noticePeriod: null,
    currentCTC: null,
    expectedCTC: null,
    evaluation: {
      relevantExperience: { score: reqScore, evidence: matchedReqs },
      skills: { score: skillScore, matched: matchedSkills, missing: missingSkills },
      education: { score: educationScore, evidence: [] },
      industryExperience: { score: industryScore, evidence: [] },
      roleFit: { score: roleScore, evidence: [] },
      location: { score: locationScore, evidence: [] },
    },
    matchedRequirements: matchedReqs,
    missingRequirements: missingReqs,
    strengths: matchedReqs,
    gaps: missingReqs,
    explanation: "The AI check was not available, so this is only a basic keyword comparison of your CV with the role. The recruitment team will review your full application.",
  };
};

export const runCvAnalysisPipeline = async (
  cvText: string,
  jobDescription: CvJobContext,
  { withProfile = true }: { withProfile?: boolean } = {}
): Promise<UnifiedAnalysisResult> => {
  let aiOutput: AIAnalysisOutput | null = null;
  let profileRead = false;
  let provider: "OpenAI" | "CV" = "OpenAI";
  // What the CV itself says in its sections: used where OpenAI is unavailable or leaves a field empty
  const sections = parseCvSections(cvText);

  // Regex extraction for contact info as secondary guarantee
  let regexEmail: string | null = null;
  let regexLinkedin: string | null = null;

  const emailMatch = cvText.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/i);
  if (emailMatch) regexEmail = emailMatch[0];

  // LinkedIn is a fixed URL shape, so a regex is more dependable than the model —
  // it also backfills when the AI omits the field.
  const linkedinMatch = cvText.match(
    /(?:https?:\/\/)?(?:[a-z]{2,3}\.)?linkedin\.com\/(?:in|pub)\/[A-Za-z0-9._%+-]+\/?/i
  );
  if (linkedinMatch) {
    regexLinkedin = linkedinMatch[0]
      .replace(/^https?:\/\//i, "")
      .replace(/^www\./i, "")
      .replace(/\/$/, "")
      .toLowerCase();
  }

  const regexPhones = extractPhones(cvText);
  const regexPhone = regexPhones[0] || null;

  // 1. Primary provider: OpenAI (OPENAI_API_KEY)
  try {
    const answer = await analyzeCvWithOpenAI(cvText, jobDescription, { withProfile });
    profileRead = answer.profileRead;
    aiOutput = answer;
  } catch (openAiError) {
    log.warn({ event: "career_cv_ai_unavailable", error: (openAiError as Error).message });
  }

  // A malformed model response must never fail the request — fall back to the
  // local deterministic analyzer instead of returning a 500.
  if (!aiOutput || !aiOutput.evaluation) {
    provider = "CV";
    aiOutput = buildHeuristicAnalysis(cvText, jobDescription, {
      email: regexEmail,
      phone: regexPhone,
      phones: regexPhones,
      linkedin: regexLinkedin,
    });
  }

  const candidate = aiOutput.candidate || {
    name: null,
    email: null,
    phone: null,
    location: null,
    linkedin: null,
    gender: null,
  };

  // Merge regex email/phone if AI returned null
  if (!candidate.email && regexEmail) candidate.email = regexEmail;

  // The model reports the number it considers primary; the regex sweep finds the rest.
  // Both are kept so the OTP step can offer every number the CV actually carries.
  const candidatePhones = mergePhones(
    [candidate.phone],
    Array.isArray(candidate.phones) ? candidate.phones : [],
    regexPhones
  );
  if (!candidate.phone && candidatePhones.length > 0) {
    candidate.phone = candidatePhones[0];
  }

  // 3. Compute Deterministic Match Score
  const evaluation = aiOutput.evaluation;
  const overallScore = calculateDeterministicScore(evaluation, { domainCaps: provider === "OpenAI" });
  const threshold = jobDescription.eligibilityThreshold ?? 40;
  const eligible = overallScore >= threshold;

  // The model's name is trusted only when it looks like a person; otherwise the
  // CV's own first lines are used so the result screen never falls back to "Candidate".
  const aiName =
    cleanString(candidate.name)?.replace(/\s+/g, " ").replace(/[.,;:]+$/, "").trim() || null;
  const rawName = looksLikePersonName(aiName, jobDescription.title)
    ? aiName
    : guessNameFromCv(cvText, jobDescription.title);
  // CVs often print the name in capitals: store it as "Rishi Sharma"
  const resolvedName =
    rawName && rawName === rawName.toUpperCase()
      ? rawName.toLowerCase().replace(/(^|[\s.'-])([a-z])/g, (_m, sep: string, ch: string) => sep + ch.toUpperCase())
      : rawName;

  // OpenAI's table rows when it gave them, else the CV's own sections
  const educationDetails = cleanRows(aiOutput.educationDetails, ["qualification", "institute", "year", "score", "specialization"], ["qualification", "institute"]);
  const experienceDetails = cleanRows(aiOutput.experienceDetails, ["organization", "designation", "duration", "location", "responsibilities"], ["organization"]).filter((row) => isEmployer(row.organization));
  // one short line per job in the table, however long the model wrote it
  for (const row of experienceDetails) {
    if (row.responsibilities.length > 160) row.responsibilities = `${row.responsibilities.slice(0, 160).replace(/[\s,;:–—-]+\S*$/, "")}…`;
  }
  const eduRows: EducationEntry[] = educationDetails.length ? educationDetails : sections.education;
  const expRows: ExperienceEntry[] = experienceDetails.length ? experienceDetails : sections.experience;
  const aiSkills = cleanList(aiOutput.skills);
  const aiCerts = cleanList(aiOutput.certifications);
  const aiLanguages = cleanList(aiOutput.languages);
  const aiEducation = cleanList(aiOutput.education);
  const aiExperience = cleanList(aiOutput.experience);
  const aiAchievements = cleanList(aiOutput.achievements);

  return {
    provider,
    profileRead: provider === "OpenAI" && profileRead,
    extractedProfile: {
      candidate: {
        name: resolvedName,
        phone: cleanString(candidate.phone),
        phones: candidatePhones,
        email: cleanEmail(candidate.email),
        location: cleanString(candidate.location) || sections.location,
        // Prefer whatever the CV literally contains over a model guess.
        linkedin: cleanString(regexLinkedin || candidate.linkedin),
        gender: cleanGender(candidate.gender),
        address: cleanString(candidate.address) || sections.address,
        dob: cleanString(candidate.dob) || sections.dob,
      },
      educationDetails: eduRows,
      experienceDetails: expRows,
      certifications: aiCerts.length ? aiCerts : sections.certifications,
      education: aiEducation.length ? aiEducation : eduRows.map((e) => [e.qualification, e.institute, e.year].filter(Boolean).join(" | ")),
      experience: aiExperience.length ? aiExperience : expRows.map((e) => [e.designation, e.organization, e.duration].filter(Boolean).join(" | ")),
      // the candidate's own skills (OpenAI's list, else the CV's Skills section); never the job's skill list
      skills: provider !== "CV" && aiSkills.length ? aiSkills : sections.skills.length ? sections.skills : aiSkills,
      achievements: aiAchievements.length ? aiAchievements : sections.achievements,
      languages: aiLanguages.length ? aiLanguages : sections.languages,
      currentCompany: cleanString(aiOutput.currentCompany),
      currentDesignation: cleanString(aiOutput.currentDesignation),
      totalExperience: cleanString(aiOutput.totalExperience),
      noticePeriod: cleanString(aiOutput.noticePeriod),
      currentCTC: cleanString(aiOutput.currentCTC),
      expectedCTC: cleanString(aiOutput.expectedCTC),
    },
    overallScore,
    eligibilityThreshold: threshold,
    eligible,
    breakdown: {
      relevantExperience: {
        score: toScore(evaluation.relevantExperience?.score),
        evidence: cleanList(evaluation.relevantExperience?.evidence),
      },
      skills: {
        score: toScore(evaluation.skills?.score),
        matched: cleanList(evaluation.skills?.matched),
        missing: cleanList(evaluation.skills?.missing),
      },
      education: {
        score: toScore(evaluation.education?.score),
        evidence: cleanList(evaluation.education?.evidence),
      },
      industryExperience: {
        score: toScore(evaluation.industryExperience?.score),
        evidence: cleanList(evaluation.industryExperience?.evidence),
      },
      roleFit: {
        score: toScore(evaluation.roleFit?.score),
        evidence: cleanList(evaluation.roleFit?.evidence),
      },
      location: {
        score: toScore(evaluation.location?.score),
        evidence: cleanList(evaluation.location?.evidence),
      },
    },
    // Only things the CV was found to satisfy; job requirements are never used as filler.
    matchedRequirements: fillToFive(cleanList(aiOutput.matchedRequirements), cleanList(aiOutput.strengths)),
    missingRequirements: cleanList(aiOutput.missingRequirements),
    strengths: cleanList(aiOutput.strengths),
    gaps: cleanList(aiOutput.gaps),
    explanation: cleanString(aiOutput.explanation) || "CV analyzed successfully against job parameters.",
  };
};

/** Table rows from the model: every listed key as a trimmed string; rows without any of `need` are dropped. */
function cleanRows<K extends string>(value: unknown, keys: K[], need: K[]): Record<K, string>[] {
  if (!Array.isArray(value)) return [];
  const rows: Record<K, string>[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const row = {} as Record<K, string>;
    for (const k of keys) row[k] = cleanString((raw as Record<string, unknown>)[k]) ?? "";
    if (need.some((k) => row[k])) rows.push(row);
  }
  return rows.slice(0, 10);
}

/** Merges the matched lists (de-duplicated) and caps them at 5 for the "key requirements met" bullets. */
function fillToFive(...sources: string[][]): string[] {
  const result: string[] = [];
  for (const source of sources) {
    for (const item of source) {
      if (result.length >= 5) return result;
      if (item && !result.includes(item)) result.push(item);
    }
  }
  return result;
}
