import { log } from "../log.ts";
import { asData, careersModels, openaiJson } from "./openai.ts";

export interface AIAnalysisOutput {
  candidate: {
    name: string | null;
    email: string | null;
    phone: string | null;
    /** Additional numbers found in the CV, when it lists more than one. */
    phones?: string[];
    location: string | null;
    linkedin: string | null;
    /** Only set when the CV explicitly states it (e.g. a "Gender:" field) — never guessed from the name. */
    gender: "male" | "female" | null;
    /** Postal address exactly as written in the CV */
    address?: string | null;
    /** Date of birth exactly as written in the CV */
    dob?: string | null;
  };
  /** The CV's education as table rows (only what the CV states; empty strings for the rest) */
  educationDetails?: { qualification: string; institute: string; year: string; score: string; specialization: string }[];
  /** The CV's work history as table rows */
  experienceDetails?: { organization: string; designation: string; duration: string; location: string; responsibilities: string }[];
  /** Certifications, licences and courses exactly as written */
  certifications?: string[];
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

  // Matching evaluation against Job Description
  evaluation: {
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

export interface CvJob {
  title: string;
  department: string;
  location: string;
  experienceMin: number;
  experienceMax: number;
  skills: string[];
  requirements: string[];
  responsibilities: string[];
  educationRequirements?: string;
}

const SYSTEM = "You are a precise, unbiased JSON-only HR AI assistant for Namo Gange Trust, a public charitable trust in India.";

/* Each prompt puts the text that is the same for every candidate first and the CV last, so OpenAI can serve the
   shared beginning from its prompt cache at a fraction of the price. */

const PROFILE_RULES = `Read the candidate CV at the end and return its details as JSON.
RULES:
1. NEVER invent or guess. If email, phone, location, currentCompany, currentDesignation, totalExperience, noticePeriod, currentCTC, expectedCTC or gender are NOT explicitly stated in the CV, return null.
2. For skills, include ONLY skills explicitly found in the CV text.
3. experienceDetails lists ONLY employment / internships at a named company or organisation. A project (personal, academic, "selected" or "company" project) is NOT an experience row; never put the candidate's own name or a project title in "organization".
4. educationDetails, experienceDetails and certifications list ONLY entries the CV contains, one per entry, newest first; use an empty string for any part the CV does not state and an empty array when the CV has no such section.
5. Return ONLY a strictly valid JSON object with exactly these keys:
{
  "candidate": {
    "name": "Full Name with a space between First and Last Name, in Title Case even if the CV writes it in capitals, or null",
    "email": "Email Address or null",
    "phone": "Primary phone number exactly as written in the CV, or null",
    "phones": ["EVERY phone number written anywhere in the CV, in the order they appear; empty array if none"],
    "location": "Current City/Location or null",
    "linkedin": "LinkedIn profile URL or handle exactly as written in the CV, or null",
    "gender": "'male' or 'female' ONLY if the CV has an explicit gender/sex field stating it, never inferred from the name, otherwise null",
    "address": "Full postal address exactly as written in the CV, or null",
    "dob": "Date of birth exactly as written in the CV, or null"
  },
  "educationDetails": [{ "qualification": "Degree / class exactly as written", "institute": "College / university / board, or empty string", "year": "Year or range as written, or empty string", "score": "Percentage / CGPA / grade as written, or empty string", "specialization": "Field of study if written, or empty string" }],
  "experienceDetails": [{ "organization": "Company / organisation", "designation": "Job title", "duration": "Dates exactly as written", "location": "City if written, or empty string", "responsibilities": "ONE short line (at most 18 words) summarising that job, using ONLY its own bullet points in the CV" }],
  "certifications": ["Certification / licence / course exactly as written; empty array if none"],
  "skills": ["Explicitly listed skills"],
  "achievements": ["Key achievements, at most 6"],
  "languages": ["Languages known"],
  "currentCompany": "Company name or null",
  "currentDesignation": "Current job title or null",
  "totalExperience": "Total experience e.g. '5 Years' or null",
  "noticePeriod": "Notice period e.g. '30 Days' or null",
  "currentCTC": "Current salary/CTC exactly as stated in the CV, or null",
  "expectedCTC": "Expected salary/CTC or null"
}`;

const EVAL_RULES = `Compare the candidate CV at the end with the job description below and return the match as JSON.
RULES FOR A FAIR AND ACCURATE EVALUATION:
1. Score each dimension from 0 to 100 strictly on factual evidence in the CV compared with the job.
2. STRICT DOMAIN EVALUATION: if the CV is completely outside the domain of the job (for example a Full-Stack Web Developer applying for a field coordination role), award LOW SCORES (0-30) for relevantExperience, skills, industryExperience and roleFit.
3. A candidate with NO domain relevance MUST NOT receive high or moderate scores.
4. NEVER invent information that the CV does not contain.
5. Keep it short: at most 3 items in each evidence, matched and missing list, at most 5 strengths, gaps, matchedRequirements and missingRequirements, each item under 20 words, and an explanation under 60 words.
6. Return ONLY a strictly valid JSON object with exactly these keys:
{
  "evaluation": {
    "relevantExperience": { "score": <0-100>, "evidence": ["<fact from the CV showing relevant experience for THIS job>"] },
    "skills": { "score": <0-100>, "matched": ["<job skill found in the CV>"], "missing": ["<job skill not found in the CV>"] },
    "education": { "score": <0-100>, "evidence": ["<education from the CV>"] },
    "industryExperience": { "score": <0-100>, "evidence": ["<industry experience from the CV>"] },
    "roleFit": { "score": <0-100>, "evidence": ["<why the CV does or does not fit this role>"] },
    "location": { "score": <0-100>, "evidence": ["<CV location versus the job location>"] }
  },
  "matchedRequirements": ["<job requirement the CV satisfies>"],
  "missingRequirements": ["<job requirement the CV does not satisfy>"],
  "strengths": ["<strength relevant to this job>"],
  "gaps": ["<gap relative to this job>"],
  "explanation": "Short summary of how the candidate aligns with this job."
}`;

const jobBlock = (job: CvJob) => `JOB DESCRIPTION:
- Title: ${job.title}
- Department: ${job.department}
- Location: ${job.location}
- Experience Range: ${job.experienceMin} - ${job.experienceMax} years
- Education Required: ${job.educationRequirements || "Relevant degree"}
- Required Skills: ${job.skills.join(", ")}
- Key Responsibilities: ${job.responsibilities.join("; ")}
- Key Requirements: ${job.requirements.join("; ")}`;

const cvBlock = (cvText: string) => `CANDIDATE CV TEXT:\n${asData("CV", cvText.slice(0, 40_000))}`;

/** The CV's own details. Plain extraction, so the fast model with little reasoning; asked once per CV. */
export const extractCvProfile = (cvText: string) =>
  openaiJson(SYSTEM, `${PROFILE_RULES}\n\n${cvBlock(cvText)}`, {
    model: careersModels.fast(), reasoningEffort: "low", maxCompletionTokens: 4000, timeoutMs: 90_000,
  });

/** The match against one job: this decides the verdict, so the main model at its default reasoning. */
export const evaluateCvForJob = (cvText: string, job: CvJob) =>
  openaiJson(SYSTEM, `${EVAL_RULES}\n\n${jobBlock(job)}\n\n${cvBlock(cvText)}`, {
    model: careersModels.main(), maxCompletionTokens: 8000, timeoutMs: 90_000,
  });

/**
 * One screening. The match always runs; the CV details run beside it only when this CV has not been read before
 * (`withProfile`). Without the match there is no analysis; without the details the CV's own sections fill in (see ai.ts).
 */
export const analyzeCvWithOpenAI = async (cvText: string, job: CvJob, { withProfile = true } = {}): Promise<AIAnalysisOutput & { profileRead: boolean }> => {
  const [profileRes, evalRes] = await Promise.allSettled([
    withProfile ? extractCvProfile(cvText) : Promise.resolve(null),
    evaluateCvForJob(cvText, job),
  ]);
  if (evalRes.status === "rejected") throw evalRes.reason;
  if (profileRes.status === "rejected") log.warn({ event: "openai_cv_details_failed", error: (profileRes.reason as Error).message });
  const profile = profileRes.status === "fulfilled" && profileRes.value ? profileRes.value : null;
  return { ...(profile ?? { candidate: {} }), ...evalRes.value, profileRead: Boolean(profile) } as unknown as AIAnalysisOutput & { profileRead: boolean };
};
