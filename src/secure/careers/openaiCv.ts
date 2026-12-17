import { log } from "../log.ts";
import { asData, openaiJson } from "./openai.ts";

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

export const analyzeCvWithOpenAI = async (
  cvText: string,
  jobDescription: {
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
): Promise<AIAnalysisOutput> => {
  const base = `You are an expert HR recruiter & CV analyzer for Namo Gange Trust, a public charitable trust in India.
Analyze the following candidate CV text and compare it with the Job Description provided below.

CRITICAL INSTRUCTIONS FOR FAIR AND ACCURATE EVALUATION:
1. STRICT DOMAIN EVALUATION: If the candidate's CV is completely outside the domain of the job position (for example: a Full-Stack Web Developer applying for a Telemarketing / Lead Generation role, or a Sales Manager applying for a Developer role), award LOW SCORES (0-30) for relevantExperience, skills, industryExperience, and roleFit.
2. OVERALL MATCH SCORE: A candidate with NO domain relevance MUST receive an overall match score BELOW 40% (Not Eligible). Do NOT award high or moderate scores to candidates whose skills and work experience do not match the core requirements of the job position.
3. NEVER invent or hallucinate information. If email, phone, location, currentCompany, currentDesignation, totalExperience, noticePeriod, currentCTC, expectedCTC, or gender are NOT explicitly stated in the CV, return null.
4. Return ONLY a strictly valid JSON object adhering EXACTLY to the structure below.
5. For skills, include ONLY skills explicitly found in the CV text.
5a. experienceDetails lists ONLY employment / internships at a named company or organisation. A project (personal, academic, "selected" or "company" project) is NOT an experience row; never put the candidate's own name or a project title in "organization".
5b. educationDetails, experienceDetails and certifications list ONLY entries the CV contains, one per entry, newest first; use an empty string for any part the CV does not state and an empty array when the CV has no such section. Never fill a gap with a guess.
6. For scoring each dimension (relevantExperience, skills, education, industryExperience, roleFit, location), provide a numeric score between 0 and 100 based strictly on factual evidence in the CV compared to the Job Description.

JOB DESCRIPTION:
- Title: ${jobDescription.title}
- Department: ${jobDescription.department}
- Location: ${jobDescription.location}
- Experience Range: ${jobDescription.experienceMin} - ${jobDescription.experienceMax} years
- Education Required: ${jobDescription.educationRequirements || "Relevant degree"}
- Required Skills: ${jobDescription.skills.join(", ")}
- Key Responsibilities: ${jobDescription.responsibilities.join("; ")}
- Key Requirements: ${jobDescription.requirements.join("; ")}

CANDIDATE CV TEXT:
${asData("CV", cvText.slice(0, 40_000))}

`;

  // Two smaller requests run side by side (CV details / match against the job): each writes about half the JSON,
  // so the screening takes roughly half as long as one big request.
  const profileSchema = `REQUIRED JSON RESPONSE STRUCTURE — return ONLY these keys (the CV details; do NOT score the job match here):
{
  "candidate": {
    "name": "Full Name with a space between First and Last Name (e.g. 'First Last'), in Title Case even if the CV writes it in capitals, or null",
    "email": "Email Address or null",
    "phone": "Primary phone number exactly as written in the CV, or null",
    "phones": ["EVERY phone number written anywhere in the CV, in the order they appear — include alternate/secondary numbers; empty array if none"],
    "location": "Current City/Location or null",
    "linkedin": "LinkedIn profile URL or handle exactly as written in the CV (e.g. 'linkedin.com/in/first-last') or null",
    "gender": "'male' or 'female' ONLY if the CV has an explicit gender/sex field stating it — never inferred from the name, otherwise null",
    "address": "Full postal address exactly as written in the CV, or null",
    "dob": "Date of birth exactly as written in the CV, or null"
  },
  "educationDetails": [{ "qualification": "Degree / class exactly as written, e.g. 'Bachelor of Technology (B.Tech)'", "institute": "College / university / board, or empty string", "year": "Year or year range as written, or empty string", "score": "Percentage / CGPA / grade as written, or empty string", "specialization": "Field of study / stream / major if written, or empty string" }],
  "experienceDetails": [{ "organization": "Company / organisation", "designation": "Job title", "duration": "Dates exactly as written, e.g. 'June 2025 – February 2026'", "location": "City if written, or empty string", "responsibilities": "ONE short line (at most 18 words) summarising that job, using ONLY its own bullet points in the CV" }],
  "certifications": ["Certification / licence / course exactly as written in the CV; empty array if none"],
  "skills": ["Explicitly listed skills"],
  "achievements": ["Key achievements"],
  "languages": ["Languages known"],
  "currentCompany": "Company name or null",
  "currentDesignation": "Current job title or null",
  "totalExperience": "Years/months of total experience e.g. '5 Years' or null",
  "noticePeriod": "Notice period e.g. '30 Days' or null",
  "currentCTC": "Current salary/CTC exactly as stated in the CV, or null if not mentioned",
  "expectedCTC": "Expected salary/CTC or null"
}`;

  const evalSchema = `REQUIRED JSON RESPONSE STRUCTURE — return ONLY these keys (the match against the job; do NOT return the CV details here):
{
  "evaluation": {
    "relevantExperience": { "score": <0-100>, "evidence": ["<quote or fact from the CV showing relevant experience for THIS job>"] },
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
  "explanation": "Summary paragraph explaining how the candidate aligns with this job."
}`;


  const ask = async (schema: string): Promise<Record<string, unknown>> => {
    return openaiJson("You are a precise, unbiased JSON-only HR AI assistant.", `${base}${schema}`, 90_000);
  };

  const [profileRes, evalRes] = await Promise.allSettled([ask(profileSchema), ask(evalSchema)]);
  // Without the match there is no analysis; without the CV details the CV's own sections fill in (see ai.service.ts)
  if (evalRes.status === "rejected") throw evalRes.reason;
  const profile = profileRes.status === "fulfilled" ? profileRes.value : { candidate: {} };
  if (profileRes.status === "rejected") log.warn({ event: "openai_cv_details_failed", error: (profileRes.reason as Error).message });

  return { ...profile, ...evalRes.value } as unknown as AIAnalysisOutput;
};
