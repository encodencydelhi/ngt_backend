import { ObjectId } from "mongodb";
import { database } from "../store.ts";

/*
 * Careers data, in the shape of the Moksha Voyage careers system (the admin pages came from there), stored the NGT way:
 * native collections, a version on every editable record, and archive instead of delete. CVs and photos are not on a
 * public CDN: they are encrypted in ngt_career_files and reach staff only through short signed links.
 */

export const JOB_STATUSES = ["DRAFT", "OPEN", "CLOSED"] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export interface Job {
  _id: ObjectId;
  title: string;
  slug: string;
  designation?: string;
  company: string;
  projectEvent?: string;
  department: string;
  jobCode?: string;
  location: string;
  employmentType: string;
  workplaceType?: string;
  totalOpenings: number;
  experienceMin: number;
  experienceMax: number;
  educationRequirements?: string;
  ctcMin?: number | null;
  ctcMax?: number | null;
  salaryType?: string;
  performanceIncentiveApplicable: boolean;
  incentiveType?: string;
  salary?: string;
  description?: string;
  descriptionHtml?: string;
  cardImage?: string;
  heroImage?: string;
  bannerImage?: string;
  aboutCompany?: string;
  roleObjective?: string;
  skills: string[];
  preferredSkills?: string[];
  targetIndustrySegments?: string[];
  specificExperience?: string;
  responsibilities: string[];
  requirements: string[];
  preferredQualifications?: string[];
  reportingTo?: string;
  kras?: { label: string; result: string }[];
  kpis?: { label: string; measurement: string }[];
  referenceIndustries?: string[];
  screeningQuestions?: string[];
  aiContextFingerprint?: string;
  acceptOnlineApplications: boolean;
  aiCvScreening: boolean;
  cvUploadMandatory: boolean;
  candidatePhotoMandatory: boolean;
  allowFresherCandidates: boolean;
  allowCurrentlyNotEmployed: boolean;
  allowCvReplacement: boolean;
  eligibilityThreshold: number;
  partialMatchMin?: number;
  partialMatchMax?: number;
  showMatchScoreToCandidate: boolean;
  showMatchBreakdown: boolean;
  featuredJob: boolean;
  applicationOpenDate?: Date | null;
  applicationClosingDate?: Date | null;
  tags?: string[];
  views: number;
  status: JobStatus;
  publishedAt?: Date | null;
  closedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
  version: number;
  deletedAt: Date | null;
}

export interface EducationRow { qualification?: string; institute?: string; year?: string; score?: string; specialization?: string }
export interface ExperienceRow { organization?: string; designation?: string; duration?: string; location?: string; responsibilities?: string }

export interface Candidate {
  _id: ObjectId;
  name?: string;
  email?: string;
  phone?: string;
  phones?: string[];
  verifiedPhone?: string;
  /** the OTP proof that verified `verifiedPhone`: one proof verifies one candidate */
  verifiedPhoneProofDigest?: string;
  location?: string;
  /** encrypted photo in ngt_career_files */
  photoFileId?: ObjectId;
  /** false when OpenAI could not check the photo: staff see it marked unchecked */
  photoChecked?: boolean;
  /** when OpenAI read this CV's details; later checks against other roles only score the match */
  profileExtractedAt?: Date;
  /** only when the CV states it; never inferred from a name or a face */
  gender?: "male" | "female";
  dob?: string;
  address?: string;
  educationDetails?: EducationRow[];
  experienceDetails?: ExperienceRow[];
  certifications?: string[];
  education?: string[];
  experience?: string[];
  skills?: string[];
  achievements?: string[];
  languages?: string[];
  linkedin?: string;
  currentCompany?: string;
  currentDesignation?: string;
  totalExperience?: string;
  noticePeriod?: string;
  currentCTC?: string;
  expectedCTC?: string;
  willingToRelocate?: boolean;
  cv: { fileId: ObjectId; originalFileName: string; fileType: "pdf" | "docx"; fileSize: number; rawText: string };
  /** sha256 of the key only the uploading browser holds */
  editKeyHash: string;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export interface CareerFile {
  _id: ObjectId;
  candidateId: ObjectId;
  kind: "cv" | "photo";
  contentType: string;
  fileName: string;
  encrypted: string;
  createdAt: Date;
  deletedAt: Date | null;
}

export interface Breakdown {
  relevantExperience: { score: number; evidence: string[] };
  skills: { score: number; matched: string[]; missing: string[] };
  education: { score: number; evidence: string[] };
  industryExperience: { score: number; evidence: string[] };
  roleFit: { score: number; evidence: string[] };
  location: { score: number; evidence: string[] };
}

export interface CvAnalysis {
  _id: ObjectId;
  candidateId: ObjectId;
  jobId: ObjectId;
  provider: "OpenAI" | "CV";
  status: "ANALYZING" | "COMPLETED" | "FAILED";
  extractedProfile?: unknown;
  matchScore: number;
  eligibilityThreshold: number;
  eligible: boolean;
  breakdown?: Breakdown;
  matchedRequirements: string[];
  missingRequirements: string[];
  strengths: string[];
  gaps: string[];
  explanation: string;
  analyzedAt?: Date;
  error?: string;
  createdAt: Date;
  updatedAt: Date;
}

export const SUBMITTED_STATUSES = ["SUBMITTED", "UNDER_REVIEW", "SHORTLISTED", "INTERVIEW", "SELECTED", "REJECTED"] as const;
export const DRAFT_STATUSES = ["DRAFT", "CV_UPLOADED", "AI_ANALYZING", "AI_COMPLETED", "APPLICATION_IN_PROGRESS"] as const;
export const APPLICATION_STATUSES = [...DRAFT_STATUSES, ...SUBMITTED_STATUSES, "WITHDRAWN"] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];
export const HR_STATUSES = ["Not Forwarded", "Sent to HR", "Under Review", "Shortlisted", "Interview", "Selected", "On Hold", "Rejected"] as const;
export type HrStatus = (typeof HR_STATUSES)[number];

export interface ApplicationDetails {
  preferredLocations: string[];
  noticePeriod: string;
  availability: string;
  joiningPreference: string;
  engagementType: string;
  additionalSkills: string;
  confirmedSkills: string[];
  references: { name: string; desig: string; org: string; contact: string; email: string }[];
}

export interface Application {
  _id: ObjectId;
  applicationId: string;
  candidateId: ObjectId;
  jobId: ObjectId;
  cvAnalysisId?: ObjectId;
  candidateSnapshot?: Record<string, unknown>;
  scoreSnapshot?: Record<string, unknown>;
  status: ApplicationStatus;
  whyInterested?: string;
  applicationDetails?: ApplicationDetails;
  notes?: string;
  submittedAt?: Date;
  hrStatus: HrStatus;
  hrUpdatedAt?: Date;
  hrUpdatedBy?: string;
  hrForward?: { recipients: string[]; share: string[]; note?: string; forwardedAt?: Date; forwardedBy?: string };
  createdAt: Date;
  updatedAt: Date;
  version: number;
  deletedAt: Date | null;
}

export interface ApplicationEvent {
  _id: ObjectId;
  applicationId: string;
  oldStatus?: string;
  newStatus: string;
  changedBy: string;
  actorId?: ObjectId;
  note?: string;
  createdAt: Date;
}

export const CAREER_EVENT_TYPES = ["page_view", "job_view", "apply_click"] as const;
export interface CareerEvent { _id: ObjectId; type: (typeof CAREER_EVENT_TYPES)[number]; jobId: ObjectId | null; visitor: string; createdAt: Date }

export const CAREER_OPTION_TYPES = ["notice_period", "joining_period", "expected_ctc"] as const;
export type CareerOptionType = (typeof CAREER_OPTION_TYPES)[number];
export interface CareerOption {
  _id: ObjectId;
  type: CareerOptionType;
  label: string;
  order: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
  version: number;
  deletedAt: Date | null;
}

export interface CareerConfig { _id: "hr" | "resultMessages" | "settings"; value: Record<string, unknown>; updatedAt: Date; version: number }

export const jobs = () => database().collection<Job>("ngt_career_jobs");
export const candidates = () => database().collection<Candidate>("ngt_career_candidates");
export const careerFiles = () => database().collection<CareerFile>("ngt_career_files");
export const analyses = () => database().collection<CvAnalysis>("ngt_career_analyses");
export const applications = () => database().collection<Application>("ngt_career_applications");
export const applicationEvents = () => database().collection<ApplicationEvent>("ngt_career_application_events");
export const careerEvents = () => database().collection<CareerEvent>("ngt_career_events");
export const careerCounters = () => database().collection<{ _id: string; seq: number }>("ngt_career_counters");
export const careerOptions = () => database().collection<CareerOption>("ngt_career_options");
export const careerConfig = () => database().collection<CareerConfig>("ngt_career_config");

/** The trust's openings at launch; ids are fixed so a restart never adds them twice, and an admin edit is never overwritten. */
type Starter = Pick<Job, "title" | "slug" | "department" | "jobCode" | "location" | "employmentType" | "workplaceType" | "experienceMin"
  | "experienceMax" | "educationRequirements" | "salary" | "description" | "skills" | "responsibilities" | "requirements" | "allowFresherCandidates">;
const starterJobs: Starter[] = [
  {
    title: "Programme Coordinator – Ann Sewa", slug: "programme-coordinator-ann-sewa", department: "Humanitarian Services", jobCode: "NGT-ANN-01",
    location: "Ghaziabad, Uttar Pradesh", employmentType: "Full Time", workplaceType: "On-site (Office)", experienceMin: 2, experienceMax: 4,
    educationRequirements: "Graduate in social work, management or a related field", salary: "As per experience", allowFresherCandidates: false,
    description: "Plan and run dry ration kit distribution with care homes, volunteers and partner organisations across Delhi NCR.",
    skills: ["Field coordination", "Volunteer management", "Inventory tracking", "Reporting", "Hindi", "English"],
    responsibilities: [
      "Plan monthly distribution drives and keep stock, routes and beneficiary lists up to date.",
      "Coordinate volunteers and partner organisations on the ground.",
      "Keep records of kits distributed and share short reports with the programme team.",
    ],
    requirements: [
      "Graduate in social work, management or a related field.",
      "Experience in field coordination or community programmes.",
      "Comfortable in Hindi and English; two-wheeler and travel within Delhi NCR preferred.",
    ],
  },
  {
    title: "Social Media & Content Executive", slug: "social-media-content-executive", department: "Communications", jobCode: "NGT-COM-01",
    location: "Ghaziabad, Uttar Pradesh", employmentType: "Full Time", workplaceType: "On-site (Office)", experienceMin: 1, experienceMax: 3,
    educationRequirements: "Graduate in mass communication, journalism or a related field", salary: "As per experience", allowFresherCandidates: false,
    description: "Tell the Trust's stories of sewa through posts, short videos and updates across our social channels and website.",
    skills: ["Content writing", "Social media", "Canva", "Video editing", "Photography", "Hindi", "English"],
    responsibilities: [
      "Plan and publish posts, reels and stories for Instagram, Facebook, YouTube and LinkedIn.",
      "Cover events and missions with photos, short videos and captions.",
      "Write simple, accurate updates for the website and newsletters.",
    ],
    requirements: [
      "Strong writing in Hindi and English.",
      "Working knowledge of Canva or similar tools and basic video editing.",
      "A portfolio or links to content you have created.",
    ],
  },
  {
    title: "Health Camp Coordinator", slug: "health-camp-coordinator", department: "Health & Holistic Wellness", jobCode: "NGT-HLT-01",
    location: "Delhi NCR", employmentType: "Contract", workplaceType: "On-site (Office)", experienceMin: 2, experienceMax: 6,
    educationRequirements: "Graduate; a background in public health or hospital administration is a plus", salary: "As per experience", allowFresherCandidates: false,
    description: "Organise community health camps with doctors, partner hospitals and local volunteers, from planning to follow-up.",
    skills: ["Health camps", "Hospital outreach", "Event coordination", "Volunteer management", "Record keeping"],
    responsibilities: [
      "Fix venues, dates and permissions with local partners.",
      "Coordinate doctors, screening supplies and volunteer teams on camp days.",
      "Record people screened and referrals, and follow up with partners.",
    ],
    requirements: [
      "Experience in health camps, hospital outreach or public health programmes.",
      "Good coordination and people skills.",
      "Willing to travel for camp days, including some weekends.",
    ],
  },
  {
    title: "Fundraising & CSR Intern", slug: "fundraising-csr-intern", department: "CSR & Partnerships", jobCode: "NGT-CSR-01",
    location: "Ghaziabad, Uttar Pradesh", employmentType: "Internship", workplaceType: "Hybrid", experienceMin: 0, experienceMax: 1,
    educationRequirements: "Pursuing or recently completed a degree in management, social work, communications or a related field",
    salary: "Stipend as per policy", allowFresherCandidates: true,
    description: "Support the partnerships team with research, proposals and follow-ups for CSR and institutional partners. Three to six months.",
    skills: ["Research", "Proposal writing", "Excel", "Written English", "CSR"],
    responsibilities: [
      "Research companies and foundations whose focus matches the Trust's missions.",
      "Help prepare proposals, project notes and partner updates.",
      "Maintain the partner contact tracker and schedule follow-ups.",
    ],
    requirements: [
      "Pursuing or recently completed a degree in management, social work, communications or a related field.",
      "Clear written English and good spreadsheet skills.",
      "Available for at least three months.",
    ],
  },
  {
    title: "Environment Programme Associate – Aviral Ganga", slug: "environment-programme-associate-aviral-ganga", department: "Nature & Environment",
    jobCode: "NGT-ENV-01", location: "Varanasi, Uttar Pradesh", employmentType: "Full Time", workplaceType: "On-site (Office)", experienceMin: 1, experienceMax: 3,
    educationRequirements: "Degree in environmental science, social work or a related field", salary: "As per experience", allowFresherCandidates: false,
    description: "Run river-care drives, clean-up campaigns and awareness sessions with schools, ghats and local communities along the Ganga.",
    skills: ["Community mobilisation", "Environmental campaigns", "Event planning", "Reporting", "Hindi"],
    responsibilities: [
      "Plan clean-up drives, tree planting and awareness sessions with local partners.",
      "Mobilise volunteers, schools and community groups for each activity.",
      "Record participation and before-and-after photos, and share short activity reports.",
    ],
    requirements: [
      "Degree in environmental science, social work or a related field.",
      "Experience in community mobilisation or environmental campaigns.",
      "Comfortable with outdoor field work and early-morning activities.",
    ],
  },
  {
    title: "Accounts & Administration Executive", slug: "accounts-administration-executive", department: "Finance & Administration", jobCode: "NGT-FIN-01",
    location: "Ghaziabad, Uttar Pradesh", employmentType: "Full Time", workplaceType: "On-site (Office)", experienceMin: 2, experienceMax: 5,
    educationRequirements: "B.Com or M.Com", salary: "As per experience", allowFresherCandidates: false,
    description: "Keep the Trust's accounts, donation records and office administration accurate, on time and ready for audit.",
    skills: ["Tally", "Excel", "GST", "TDS", "Bank reconciliation", "80G receipts"],
    responsibilities: [
      "Record donations, expenses and vendor payments, and reconcile bank statements.",
      "Prepare receipts, 80G records and monthly reports for the finance team.",
      "Handle office administration, purchase records and document filing.",
    ],
    requirements: [
      "B.Com or M.Com, with experience in accounts at an NGO or small organisation preferred.",
      "Working knowledge of Tally, Excel and GST/TDS basics.",
      "Careful with records and comfortable working with auditors.",
    ],
  },
];

export const jobDefaults = {
  company: "Namo Gange Trust", totalOpenings: 1, salaryType: "CTC (Cost to Company)", performanceIncentiveApplicable: false,
  preferredSkills: [] as string[], targetIndustrySegments: [] as string[], preferredQualifications: [] as string[], tags: [] as string[],
  acceptOnlineApplications: true, aiCvScreening: true, cvUploadMandatory: true, candidatePhotoMandatory: true,
  allowCurrentlyNotEmployed: true, allowCvReplacement: true, eligibilityThreshold: 40, partialMatchMin: 50, partialMatchMax: 69,
  showMatchScoreToCandidate: true, showMatchBreakdown: true, featuredJob: false,
};

const defaultOptions: Record<CareerOptionType, string[]> = {
  notice_period: ["Immediate", "7 Days", "15 Days", "30 Days", "45 Days", "60 Days", "90 Days"],
  joining_period: ["Immediate", "Within 7 Days", "Within 15 Days", "Within 30 Days"],
  expected_ctc: ["As per organisation norms", "₹2 - 3 LPA", "₹3 - 4 LPA", "₹4 - 6 LPA", "₹6 - 8 LPA", "₹8+ LPA"],
};

export async function careerIndexes() {
  await Promise.all([
    jobs().createIndex({ slug: 1 }, { unique: true }),
    jobs().createIndex({ status: 1, deletedAt: 1, publishedAt: -1 }),
    candidates().createIndex({ createdAt: -1 }),
    careerFiles().createIndex({ candidateId: 1 }),
    analyses().createIndex({ candidateId: 1, jobId: 1, createdAt: -1 }),
    analyses().createIndex({ status: 1, createdAt: -1 }),
    applications().createIndex({ applicationId: 1 }, { unique: true }),
    applications().createIndex({ candidateId: 1, jobId: 1 }),
    // one open draft per candidate and role, so two tabs cannot start two
    applications().createIndex({ candidateId: 1, jobId: 1 }, { name: "one_draft", unique: true, partialFilterExpression: { status: "APPLICATION_IN_PROGRESS" } }),
    candidates().createIndex({ verifiedPhoneProofDigest: 1 }, { unique: true, partialFilterExpression: { verifiedPhoneProofDigest: { $type: "string" } } }),
    applications().createIndex({ status: 1, submittedAt: -1 }),
    applicationEvents().createIndex({ applicationId: 1, createdAt: -1 }),
    careerEvents().createIndex({ type: 1, createdAt: -1 }),
    careerEvents().createIndex({ visitor: 1, type: 1, jobId: 1, createdAt: -1 }),
    careerEvents().createIndex({ createdAt: 1 }, { expireAfterSeconds: 2 * 365 * 24 * 60 * 60 }),
    careerOptions().createIndex({ type: 1, label: 1 }, { unique: true }),
  ]);
  const now = new Date();
  await Promise.all(starterJobs.map((job, index) => jobs().updateOne(
    { _id: new ObjectId("6a1c0f0e" + String(index + 1).padStart(16, "0")) },
    { $setOnInsert: { ...jobDefaults, ...job, views: 0, status: "OPEN", publishedAt: now, closedAt: null, applicationOpenDate: null,
      applicationClosingDate: null, createdAt: now, updatedAt: now, version: 0, deletedAt: null } },
    { upsert: true },
  )));
  await Promise.all(Object.entries(defaultOptions).flatMap(([type, labels]) => labels.map((label, order) => careerOptions().updateOne(
    { type: type as CareerOptionType, label },
    { $setOnInsert: { order, isActive: true, createdAt: now, updatedAt: now, version: 0, deletedAt: null } },
    { upsert: true },
  ))));
}

export async function nextApplicationId() {
  const counter = await careerCounters().findOneAndUpdate({ _id: "applicationId" }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: "after" });
  return "NGT" + new Date().getFullYear() + "-" + String(counter?.seq ?? 1).padStart(6, "0");
}
