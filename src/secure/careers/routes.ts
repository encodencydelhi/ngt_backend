import { sendManaged } from "../messageTemplates/delivery.ts";
import { Router, type Request, type RequestHandler, type Response } from "express";
import { ObjectId, type Filter } from "mongodb";
import multer from "multer";
import { randomBytes, createHash } from "node:crypto";
import { z } from "zod";
import type { Config } from "../env.ts";
import type { createAuth } from "../auth.ts";
import type { createForms } from "../forms.ts";
import { HttpError, parse } from "../http.ts";
import { audit, database } from "../store.ts";
import { ip, limit } from "../rate.ts";
import { compareSecret, packSecret, sha256, unpackSecret } from "../crypto.ts";
import { hmac } from "../donations.ts";
import { email as emailField, mobile, normalize, objectId, opaqueToken, text } from "../validation.ts";
import { inspectPdf, virusScan } from "../fileScan.ts";
import { siteSettings } from "../siteSettings.ts";
import { teamInbox } from "../teamInbox.ts";
import { pushNotification } from "../notifications.ts";
import { sendLetter } from "../mail.ts";
import { safeRichUrl, sanitizeRichHtml } from "../richHtml.ts";
import { alertTeam } from "../whatsapp.ts";
import {
  analyses, applicationEvents, applications, candidates, careerConfig, careerEvents, careerFiles, careerOptions, jobs, jobDefaults, nextApplicationId,
  APPLICATION_STATUSES, CAREER_EVENT_TYPES, CAREER_OPTION_TYPES, DRAFT_STATUSES, HR_STATUSES, JOB_STATUSES, SUBMITTED_STATUSES,
  type Application, type ApplicationDetails, type Candidate, type CareerConfig, type CvAnalysis, type Job,
} from "./store.ts";
import { extractCvText, sniffCv } from "./cvText.ts";
import { extractPhotoFromCv } from "./cvPhoto.ts";
import { checkCandidatePhoto } from "./photoCheck.ts";
import { runCvAnalysisPipeline } from "./ai.ts";
import { getJobSchedulePhase, isJobWithinSchedule } from "./schedule.ts";
import { generateJobDescriptionWithAI } from "./jobDescription.ts";
import { generateJobDescriptionDocx } from "./jobDoc.ts";
import {
  candidateStatusLetter, candidateStatusWhatsApp, candidateSubmittedLetter, candidateSubmittedWhatsApp, hrForwardLetter, teamSubmittedLetter,
  teamSubmittedWhatsApp, type SubmittedApplication,
} from "./messages.ts";

/*
 * Careers, following the Moksha Voyage flow (CV upload → AI check → review details, verify phone, add photo → submit;
 * admin jobs, Applications & AI Response, HR forward, dashboard, settings), with its problems fixed:
 *  - every input is validated with zod (no mass assignment), searches are escaped, jobs and options are archived, not deleted;
 *  - CVs and photos are encrypted in the database and reach staff only through 30-minute signed links (not public URLs);
 *  - the file type comes from the bytes (PDF / DOCX only), PDFs are inspected and virus-scanned;
 *  - every candidate step needs the secret key from the CV upload; an application always belongs to a keyed candidate;
 *  - a screening must belong to the same candidate and job; a finished screening is reused instead of paying for a new one;
 *  - the phone counts as verified only with this server's OTP proof for that exact number;
 *  - submit is a single atomic step and respects the job's status, dates and "accept online applications";
 *  - "changed by" comes from the signed-in staff member, not the request; the public job view hides internal fields;
 *  - the public Word download never calls OpenAI (it uses what staff already generated, or the built-in template).
 */

const mb = 1024 * 1024;
const minute = 60_000, hour = 60 * minute, day = 24 * hour;
const anyQuery = z.object({ _: z.string().max(20).optional() }).strict();
const ended = () => new HttpError(403, "This application session has ended. Please upload your CV again to continue.");
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const str = (value: unknown) => typeof value === "string" ? value.trim() : "";
const strings = (value: unknown) => Array.isArray(value) ? value.map(str).filter(Boolean) : [];
const keyHash = (key: string) => createHash("sha256").update(key).digest("hex");
const actorName = (actor: { first_name?: string; last_name?: string; email: string }) => [actor.first_name, actor.last_name].filter(Boolean).join(" ") || actor.email;

/**
 * Same verdict the candidate sees and the admin board shows: below the job's minimum is Not Eligible, under 70 Partial
 * Match. A keyword-only check (provider "CV", made when OpenAI could not answer) can neither rule a candidate out nor in,
 * so it is always Partial Match: the candidate can still send the application, and the team reviews it.
 */
export const aiResultFor = (score: number, threshold?: number, provider?: string) => {
  if (provider === "CV") return "Partial Match";
  const min = Number.isFinite(Number(threshold)) && Number(threshold) > 0 ? Number(threshold) : 40;
  return score < min ? "Not Eligible" : score < Math.max(70, min) ? "Partial Match" : "Eligible";
};
/** A keyword-only result is kept this long, so reloads do not repeat it; after that a new check tries OpenAI again. */
const KEYWORD_RESULT_REUSE_MS = 30 * 60_000;

/* ---------------- input shapes ---------------- */

const clean = (max: number) => z.string().max(max * 2).transform(normalize).pipe(z.string().max(max));
/** Multi-line text: keeps line breaks, removes control characters. */
const para = (max: number) => z.string().max(max * 2).transform(v => v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").replace(/\r\n?/g, "\n").trim()).pipe(z.string().max(max));
const list = (count: number, each: number) => z.array(clean(each)).max(count).transform(items => items.filter(Boolean));
const money = z.number().min(0).max(1_000_000_000).nullable();
const when = z.union([z.literal(""), z.null(), z.iso.datetime({ offset: true })]).transform(v => v ? new Date(v) : null);
const percent = z.number().int().min(0).max(100);
const imageUrl = z.string().trim().max(2000).refine(value => !value || safeRichUrl(value, true), "Use an HTTPS image URL.").optional();

const jobFields = {
  title: text(2, 140), designation: clean(140), company: clean(140), projectEvent: clean(140), department: text(1, 100), jobCode: clean(40),
  location: text(2, 160), employmentType: clean(40), workplaceType: clean(40), totalOpenings: z.number().int().min(1).max(1000),
  experienceMin: z.number().min(0).max(50), experienceMax: z.number().min(0).max(60), educationRequirements: para(1000),
  ctcMin: money, ctcMax: money, salaryType: clean(80), performanceIncentiveApplicable: z.boolean(), incentiveType: clean(120), salary: clean(120),
  description: para(5000), descriptionHtml: z.string().max(24000).transform(sanitizeRichHtml).optional(), cardImage: imageUrl, heroImage: imageUrl, bannerImage: imageUrl,
  aboutCompany: para(10000), roleObjective: para(5000), skills: list(60, 100), preferredSkills: list(60, 100),
  targetIndustrySegments: list(30, 120), specificExperience: para(2000), responsibilities: list(40, 600), requirements: list(40, 600),
  preferredQualifications: list(30, 600), reportingTo: clean(160),
  kras: z.array(z.strictObject({ label: clean(200), result: clean(600) })).max(12),
  kpis: z.array(z.strictObject({ label: clean(200), measurement: clean(600) })).max(12),
  referenceIndustries: list(20, 160), screeningQuestions: list(20, 400),
  acceptOnlineApplications: z.boolean(), aiCvScreening: z.boolean(), cvUploadMandatory: z.boolean(), candidatePhotoMandatory: z.boolean(),
  allowFresherCandidates: z.boolean(), allowCurrentlyNotEmployed: z.boolean(), allowCvReplacement: z.boolean(),
  eligibilityThreshold: percent, partialMatchMin: percent, partialMatchMax: percent, showMatchScoreToCandidate: z.boolean(), showMatchBreakdown: z.boolean(),
  featuredJob: z.boolean(), applicationOpenDate: when, applicationClosingDate: when, tags: list(20, 40), status: z.enum(JOB_STATUSES),
};
const jobCreate = z.strictObject(jobFields).partial().required({ title: true, department: true, location: true });
const jobUpdate = z.strictObject(jobFields).partial();

const generateInput = z.strictObject({
  title: text(2, 140), department: text(1, 100), location: text(2, 160), designation: clean(140).optional(), company: clean(140).optional(),
  projectEvent: clean(140).optional(), jobCode: clean(40).optional(), employmentType: clean(40).optional(), workplaceType: clean(40).optional(),
  totalOpenings: z.number().int().min(1).max(1000).optional(), experienceMin: z.number().min(0).max(50).optional(), experienceMax: z.number().min(0).max(60).optional(),
  educationRequirements: para(1000).optional(), ctcMin: money.optional(), ctcMax: money.optional(), salaryType: clean(80).optional(),
  performanceIncentiveApplicable: z.boolean().optional(), incentiveType: clean(120).optional(),
});

const cvPhone = z.string().max(24).regex(/^[+\d\s().-]{7,24}$/);
const optionalText = (max: number) => clean(max).optional();
const candidateEdit = z.strictObject({
  name: text(2, 80).optional(), email: emailField.optional(), phone: cvPhone.optional(), phones: z.array(cvPhone).max(4).optional(),
  verifiedPhone: mobile.optional(), mobileProof: opaqueToken.optional(), gender: z.enum(["male", "female"]).optional(),
  location: optionalText(160), dob: optionalText(40), address: optionalText(400),
  linkedin: z.literal("").or(z.url({ protocol: /^https$/ }).max(300).refine(url => /^https:\/\/([a-z]{2,3}\.)?linkedin\.com\//i.test(url), "Use a linkedin.com link")).optional(),
  currentCompany: optionalText(160), currentDesignation: optionalText(160), totalExperience: optionalText(60), noticePeriod: optionalText(60),
  currentCTC: optionalText(60), expectedCTC: optionalText(60), willingToRelocate: z.boolean().optional(),
  skills: list(60, 100).optional(), education: list(20, 300).optional(), certifications: list(30, 200).optional(),
  educationDetails: z.array(z.strictObject({ qualification: optionalText(160), institute: optionalText(200), year: optionalText(20), score: optionalText(30), specialization: optionalText(160) })).max(15).optional(),
  experienceDetails: z.array(z.strictObject({ organization: optionalText(200), designation: optionalText(160), duration: optionalText(80), location: optionalText(160), responsibilities: optionalText(1500) })).max(20).optional(),
}).refine(v => !v.verifiedPhone === !v.mobileProof, "Verify the mobile number with the code sent to it");
type CandidateEdit = z.infer<typeof candidateEdit>;

const detailsInput = z.strictObject({
  preferredLocations: list(10, 120).default([]), noticePeriod: clean(60).default(""), availability: clean(80).default(""),
  joiningPreference: clean(80).default(""), engagementType: clean(80).default(""), additionalSkills: clean(1000).default(""),
  confirmedSkills: list(60, 100).default([]),
  references: z.array(z.strictObject({ name: clean(80).default(""), desig: clean(120).default(""), org: clean(160).default(""), contact: clean(30).default(""), email: z.literal("").or(emailField).default("") }))
    .max(5).default([]).transform(rows => rows.filter(r => Object.values(r).some(Boolean))),
});

const candidateRef = z.strictObject({ candidateId: objectId, jobId: z.string().min(1).max(160) });
const applicationInput = z.strictObject({
  candidateId: objectId, jobId: z.string().min(1).max(160), cvAnalysisId: objectId.optional(), candidateData: candidateEdit.optional(),
  whyInterested: para(2000).optional(), applicationDetails: detailsInput.optional(),
});
const submitInput = z.strictObject({ candidateData: candidateEdit.optional(), whyInterested: para(2000).optional(), applicationDetails: detailsInput.optional() });
const applicationRef = z.string().regex(/^(NGT\d{4}-\d{6}|[a-f\d]{24})$/i);

const messageShape = z.strictObject({ active: z.boolean(), title: para(200), subtitle: para(300), web: para(3000), email: para(5000), sms: para(500), whatsapp: para(2000) }).partial();
const resultMessagesInput = z.strictObject({
  eligible: messageShape.optional(), partial: messageShape.optional(), notEligible: messageShape.optional(), incomplete: messageShape.optional(),
  supportEmail: z.literal("").or(emailField).optional(), supportPhone: z.literal("").or(z.string().max(24).regex(/^[+\d\s()-]{7,24}$/)).optional(),
  updatedAt: z.string().max(40).optional(),
});
const hrSettingsInput = z.strictObject({
  recipients: z.array(z.object({ id: z.string().max(40).optional(), name: clean(80).default(""), designation: clean(120).default(""), email: emailField,
    type: z.enum(["to", "cc", "bcc"]).default("to"), active: z.boolean().default(true) }).strict()).max(30).optional(),
  manualForward: z.boolean().optional(), notifyHr: z.boolean().optional(), updatedAt: z.string().max(40).optional(),
});
const SHAREABLE = ["Application Form Details", "Uploaded CV (Resume)", "AI Analysis Result", "Screening Questions & Answers"] as const;
const hrInput = z.strictObject({
  hrStatus: z.enum(HR_STATUSES), note: para(2000).optional(), changedBy: z.string().max(160).optional(),
  forward: z.strictObject({ recipients: z.array(emailField).min(1).max(30), share: z.array(z.enum(SHAREABLE)).min(1).max(4), note: para(2000).default("") }).optional(),
});
const settingsSections = ["general", "aiEligibility", "documents", "emailTemplates", "notifications", "hrWorkflow", "resultMessages"] as const;
const careerSettingsInput = z.strictObject({ careerSettings: z.strictObject(Object.fromEntries(settingsSections.map(s => [s, z.record(z.string(), z.unknown()).optional()])) as Record<typeof settingsSections[number], z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnknown>>>) });
const optionInput = z.strictObject({ type: z.enum(CAREER_OPTION_TYPES), label: text(1, 80), order: z.number().int().min(0).max(1000).default(0), isActive: z.boolean().default(true) });

/* ---------------- result messages (defaults are the copy the site showed before staff edit it) ---------------- */

const SIGN_OFF = "\n\nWith regards,\nCareers Team, Namo Gange Trust";
const RESULT_TYPES = ["eligible", "partial", "notEligible", "incomplete"] as const;
const DEFAULT_RESULT_MESSAGES: Record<typeof RESULT_TYPES[number], Record<string, string | boolean>> = {
  eligible: { active: true, title: "Great News, {{first_name}}!", subtitle: "You are eligible to apply for this position.",
    web: "Your profile meets the requirements and matches what we are looking for. Please complete your application and join us in serving people with dignity, compassion and care.",
    email: `Dear {{candidate_name}},\n\nBased on your CV, you appear to be eligible for "{{job_title}}" at Namo Gange Trust.\n\nPlease complete and submit your application to proceed.${SIGN_OFF}`,
    sms: `Namo Gange Trust: Hi {{first_name}}, you appear eligible for "{{job_title}}". Complete your application on our website.`,
    whatsapp: `Namo Gange Namaskar, {{first_name}} ji.\n\nYou appear to be eligible for *{{job_title}}* at Namo Gange Trust. Please complete your application on our website.` },
  partial: { active: true, title: "Good Start, {{first_name}}!", subtitle: "You are close to the requirements for this position.",
    web: "Your profile shows good potential, and a few areas could be stronger. You can still apply; the suggestions below may help your application.",
    email: `Dear {{candidate_name}},\n\nThank you for your interest in "{{job_title}}". Your profile matches several requirements, and a few areas could be strengthened. You can still complete and submit your application.${SIGN_OFF}`,
    sms: `Namo Gange Trust: Hi {{first_name}}, you're close to the requirements for "{{job_title}}". You can still apply on our website.`,
    whatsapp: `Namo Gange Namaskar, {{first_name}} ji.\n\nYou are close to the requirements for *{{job_title}}*. You can still apply on our website.` },
  notEligible: { active: true, title: "Thank You, {{first_name}}!", subtitle: "This position may not be the right fit at this time.",
    web: "Your profile does not meet the minimum requirements for this role. We appreciate your interest and encourage you to look at our other openings.",
    email: `Dear {{candidate_name}},\n\nThank you for your interest in "{{job_title}}".\n\nBased on your CV, you do not meet the requirements for this position at this time. We encourage you to look at our other openings.${SIGN_OFF}`,
    sms: `Namo Gange Trust: Hi {{first_name}}, thank you for your interest in "{{job_title}}". Please look at our other openings.`,
    whatsapp: `Namo Gange Namaskar, {{first_name}} ji.\n\nThank you for your interest in *{{job_title}}*. This role is not the right fit right now; please look at our other openings.` },
  incomplete: { active: true, title: "Your Application Is Incomplete", subtitle: "",
    web: `Your application for "{{job_title}}" is incomplete. Please add the missing details to submit it.`,
    email: `Dear {{candidate_name}},\n\nYour application for "{{job_title}}" is incomplete. Please add the missing details to submit it.${SIGN_OFF}`,
    sms: `Namo Gange Trust: Hi {{first_name}}, your application for "{{job_title}}" is incomplete.`,
    whatsapp: `Namo Gange Namaskar, {{first_name}} ji.\n\nYour application for *{{job_title}}* is incomplete. Please add the missing details on our website.` },
};

/* ---------------- views ---------------- */

/** What the website may see of a job: no fingerprints, KRAs, thresholds tuning or view counts. */
export function publicJob(job: Job) {
  return {
    _id: job._id.toHexString(), title: job.title, slug: job.slug, designation: job.designation, company: job.company, department: job.department,
    jobCode: job.jobCode, location: job.location, employmentType: job.employmentType, workplaceType: job.workplaceType, totalOpenings: job.totalOpenings,
    experienceMin: job.experienceMin, experienceMax: job.experienceMax, educationRequirements: job.educationRequirements, ctcMin: job.ctcMin ?? undefined,
    ctcMax: job.ctcMax ?? undefined, salaryType: job.salaryType, salary: job.salary, description: job.description,
    descriptionHtml: job.descriptionHtml ? sanitizeRichHtml(job.descriptionHtml) : undefined,
    cardImage: job.cardImage && safeRichUrl(job.cardImage, true) ? job.cardImage : undefined,
    heroImage: job.heroImage && safeRichUrl(job.heroImage, true) ? job.heroImage : undefined,
    bannerImage: job.bannerImage && safeRichUrl(job.bannerImage, true) ? job.bannerImage : undefined, skills: job.skills ?? [],
    preferredSkills: job.preferredSkills ?? [], responsibilities: job.responsibilities ?? [], requirements: job.requirements ?? [],
    preferredQualifications: job.preferredQualifications ?? [], acceptOnlineApplications: job.acceptOnlineApplications, cvUploadMandatory: job.cvUploadMandatory,
    candidatePhotoMandatory: job.candidatePhotoMandatory, allowFresherCandidates: job.allowFresherCandidates, featuredJob: job.featuredJob,
    applicationOpenDate: job.applicationOpenDate ?? undefined, applicationClosingDate: job.applicationClosingDate ?? undefined, tags: job.tags ?? [],
    publishedAt: job.publishedAt ?? job.createdAt,
  };
}

const adminJob = (job: Job, applicationsCount = 0, filledOpenings = 0) => {
  const { deletedAt: _deleted, ...rest } = job;
  return { ...rest, _id: job._id.toHexString(), applicationsCount, filledOpenings };
};

/** What the candidate's own browser gets back: never the key hash, the CV text, the file ids or the OTP proof. */
function candidateView(c: Candidate) {
  return {
    _id: c._id.toHexString(), name: c.name, email: c.email, phone: c.phone, phones: c.phones ?? [], verifiedPhone: c.verifiedPhone, location: c.location,
    gender: c.gender, dob: c.dob, address: c.address, educationDetails: c.educationDetails ?? [], experienceDetails: c.experienceDetails ?? [],
    certifications: c.certifications ?? [], education: c.education ?? [], experience: c.experience ?? [], skills: c.skills ?? [],
    achievements: c.achievements ?? [], languages: c.languages ?? [], linkedin: c.linkedin, currentCompany: c.currentCompany,
    currentDesignation: c.currentDesignation, totalExperience: c.totalExperience, noticePeriod: c.noticePeriod, currentCTC: c.currentCTC,
    expectedCTC: c.expectedCTC, willingToRelocate: Boolean(c.willingToRelocate), hasPhoto: Boolean(c.photoFileId),
    cv: { originalFileName: c.cv.originalFileName, fileType: c.cv.fileType, fileSize: c.cv.fileSize },
  };
}

const snapshotOf = (c: Candidate) => ({
  name: c.name, email: c.email, phone: c.verifiedPhone || c.phone, location: c.location, dob: c.dob, address: c.address, gender: c.gender,
  linkedin: c.linkedin, totalExperience: c.totalExperience, skills: c.skills, certifications: c.certifications, languages: c.languages,
  achievements: c.achievements, educationDetails: c.educationDetails, experienceDetails: c.experienceDetails, currentCompany: c.currentCompany,
  currentDesignation: c.currentDesignation, cvFileName: c.cv.originalFileName, hasPhoto: Boolean(c.photoFileId),
});
const scoreOf = (a: CvAnalysis) => ({
  provider: a.provider, matchScore: a.matchScore, eligible: a.eligible, strengths: a.strengths, gaps: a.gaps, matchedRequirements: a.matchedRequirements,
  missingRequirements: a.missingRequirements, explanation: a.explanation, breakdown: a.breakdown, eligibilityThreshold: a.eligibilityThreshold,
});

/** Profile fields a candidate corrected, as a $set. Identity fields only change when a value is sent; blanks never wipe them. */
function editsToSet(edit: CandidateEdit) {
  const set: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(edit)) {
    if (key === "mobileProof" || value === undefined) continue;
    if (["name", "email", "phone"].includes(key) && !value) continue;
    if (key === "phones" && !(value as string[]).length) continue;
    set[key] = value;
  }
  if (Array.isArray(set.educationDetails)) set.educationDetails = (set.educationDetails as Record<string, string>[]).filter(r => r.qualification || r.institute);
  if (Array.isArray(set.experienceDetails)) set.experienceDetails = (set.experienceDetails as Record<string, string>[]).filter(r => r.organization || r.designation);
  return set;
}

/* ---------------- router ---------------- */

export function createCareers(config: Config, auth: ReturnType<typeof createAuth>, intake: ReturnType<typeof createForms>) {
  const router = Router();
  const adminOrigin = config.ADMIN_ORIGIN;

  /* files: encrypted at rest; staff open them through signed links */
  async function storeFile(candidateId: ObjectId, kind: "cv" | "photo", contentType: string, fileName: string, content: Buffer) {
    const id = new ObjectId();
    await careerFiles().insertOne({ _id: id, candidateId, kind, contentType, fileName, createdAt: new Date(), deletedAt: null,
      encrypted: packSecret(content.toString("base64"), config.DATA_ENCRYPTION_KEY, "career-file:" + id.toHexString()) });
    return id;
  }
  async function readFile(id: ObjectId) {
    const row = await careerFiles().findOne({ _id: id, deletedAt: null });
    if (!row) return null;
    return { ...row, content: Buffer.from(unpackSecret(row.encrypted, config.DATA_ENCRYPTION_KEY, "career-file:" + id.toHexString()), "base64") };
  }
  const fileLink = (id: ObjectId | undefined, actor: string) => {
    if (!id) return "";
    const expires = Date.now() + 30 * minute;
    return "/api/v1/careers/files/" + id.toHexString() + "?actor=" + actor + "&expires=" + expires + "&signature=" + hmac(config.ACCESS_TOKEN_KEY, "career-file:" + id.toHexString() + ":" + actor + ":" + expires);
  };
  const photoData = async (id?: ObjectId) => {
    if (!id) return undefined;
    const file = await readFile(id);
    return file ? "data:" + file.contentType + ";base64," + file.content.toString("base64") : undefined;
  };

  // The candidate's edit key lives only in this httpOnly cookie, never in the page's storage. The website calls these
  // routes through its own /api/v1/careers proxy, so the cookie is first-party there even when the API is on another site.
  const candidateCookie = (id: string) => "ngt_career_" + id.toLowerCase();
  const candidateCookieOptions = { httpOnly: true, secure: config.COOKIE_SECURE, sameSite: "strict" as const, path: "/api/v1/careers" };
  const candidateSessionMs = 2 * hour;
  const setCandidateCookie = (res: Response, id: string, key: string) =>
    res.cookie(candidateCookie(id), key, { ...candidateCookieOptions, maxAge: candidateSessionMs });

  /** Loads the candidate this browser holds the key for and renews the cookie, so the session ends after 2 idle hours. */
  async function keyedCandidate(req: Request, res: Response, id: string) {
    if (!/^[a-f\d]{24}$/i.test(id)) throw ended();
    if (!config.CORS_ORIGINS.includes(req.get("Origin") ?? "")) throw ended();
    const cookieName = candidateCookie(id);
    const cookie = (req.get("Cookie") ?? "").split(";").map(part => part.trim()).find(part => part.startsWith(cookieName + "="));
    const key = cookie ? cookie.slice(cookieName.length + 1) : "";
    const candidate = await candidates().findOne({ _id: new ObjectId(id), deletedAt: null });
    if (!candidate || !/^[A-Za-z0-9_-]{32}$/.test(key) || !compareSecret(candidate.editKeyHash, keyHash(key))) throw ended();
    setCandidateCookie(res, id, key);
    return candidate;
  }

  async function intakeOpen() {
    if (!(await siteSettings(config)).forms.career) throw new HttpError(403, "Applications are paused right now. Please write to " + "info@namogange.org" + ".");
  }

  async function findJob(ref: string, publicOnly: boolean) {
    const byId = /^[a-f\d]{24}$/i.test(ref) ? { _id: new ObjectId(ref) } : { slug: ref.toLowerCase() };
    const job = await jobs().findOne({ ...byId, deletedAt: null });
    if (!job || (publicOnly && (job.status !== "OPEN" || !isJobWithinSchedule(job)))) throw new HttpError(404, "Job position not found.");
    return job;
  }
  function assertAccepting(job: Job) {
    if (job.status !== "OPEN") throw new HttpError(400, "This job position is no longer accepting applications.");
    if (!isJobWithinSchedule(job)) throw new HttpError(400, getJobSchedulePhase(job) === "upcoming" ? "Applications for this job have not opened yet." : "Applications for this job are now closed.");
    if (job.acceptOnlineApplications === false) throw new HttpError(400, "This position is not accepting online applications. Please write to info@namogange.org.");
  }

  /** Saves a candidate's corrections. A verified phone needs this server's OTP proof for that exact number, used once. */
  async function saveEdits(candidate: Candidate, edit: CandidateEdit | undefined) {
    if (!edit) return candidate;
    const set = editsToSet(edit);
    if (edit.verifiedPhone && edit.mobileProof) {
      const digest = sha256(edit.mobileProof);
      const proof = await database().collection<{ _id: string; destination: string; proofDigest?: string; expiresAt: Date }>("ngt_public_otp")
        .findOne({ destination: edit.verifiedPhone, proofDigest: digest, expiresAt: { $gt: new Date() } });
      if (!proof) throw new HttpError(400, "Please verify your mobile number again.");
      const reused = await candidates().findOne({ verifiedPhoneProofDigest: digest, _id: { $ne: candidate._id } }, { projection: { _id: 1 } });
      if (reused) throw new HttpError(400, "Please verify your mobile number again.");
      set.verifiedPhoneProofDigest = digest;
    } else {
      delete set.verifiedPhone;
    }
    if (!Object.keys(set).length) return candidate;
    const updated = await candidates().findOneAndUpdate({ _id: candidate._id }, { $set: { ...set, updatedAt: new Date() } }, { returnDocument: "after" });
    if (!updated) throw ended();
    return updated;
  }

  /* ======================= public ======================= */

  router.get("/careers/jobs", async (req, res) => {
    parse(anyQuery, req.query);
    await limit(req, "career-jobs-list", ip(req), 120, 15 * minute);
    const q = parse(z.strictObject({ search: z.string().max(80).optional(), department: z.string().max(100).optional(), location: z.string().max(160).optional(),
      type: z.string().max(40).optional(), _: z.string().max(20).optional() }), req.query);
    const filter: Filter<Job> = { status: "OPEN", deletedAt: null };
    if (q.search?.trim()) {
      const pattern = new RegExp(escapeRegex(q.search.trim()), "i");
      filter.$or = [{ title: pattern }, { department: pattern }, { skills: pattern }];
    }
    if (q.department && q.department !== "All") filter.department = q.department;
    if (q.location && q.location !== "All") filter.location = q.location;
    if (q.type && q.type !== "All") filter.employmentType = q.type;
    const rows = (await jobs().find(filter).sort({ featuredJob: -1, publishedAt: -1, createdAt: -1 }).limit(200).toArray()).filter(job => isJobWithinSchedule(job));
    res.set("Cache-Control", "public, max-age=60");
    res.json({ success: true, count: rows.length, data: rows.map(publicJob) });
  });

  router.get("/careers/jobs/:slug", async (req, res) => {
    parse(anyQuery, req.query);
    await limit(req, "career-job-detail", ip(req), 120, 15 * minute);
    const { slug } = parse(z.strictObject({ slug: z.string().regex(/^[a-z0-9-]{1,160}$/i) }), req.params);
    const job = await findJob(slug, true);
    res.json({ success: true, data: publicJob(job) });
  });

  router.get("/careers/jobs/:slug/export", async (req, res) => {
    parse(anyQuery, req.query);
    const { slug } = parse(z.strictObject({ slug: z.string().regex(/^[a-z0-9-]{1,160}$/i) }), req.params);
    await limit(req, "career-docx", ip(req), 20, hour);
    const job = await findJob(slug, true);
    sendDocx(res, job, await generateJobDescriptionDocx(job), "no-store");
  });

  router.get("/careers/options", async (req, res) => {
    parse(anyQuery, req.query);
    await limit(req, "career-options", ip(req), 120, 15 * minute);
    const { type } = parse(z.strictObject({ type: z.enum(CAREER_OPTION_TYPES).optional(), _: z.string().max(20).optional() }), req.query);
    const rows = await careerOptions().find({ isActive: true, deletedAt: null, ...(type ? { type } : {}) }).sort({ order: 1, createdAt: 1 }).toArray();
    const view = rows.map(r => ({ _id: r._id.toHexString(), type: r.type, label: r.label, order: r.order }));
    if (type) { res.json({ success: true, data: view }); return; }
    res.json({ success: true, data: Object.fromEntries(CAREER_OPTION_TYPES.map(t => [t, view.filter(r => r.type === t)])) });
  });

  router.get("/careers/result-messages", async (req, res) => {
    parse(anyQuery, req.query);
    await limit(req, "career-result-messages", ip(req), 120, 15 * minute);
    const payload = await resultMessages();
    const messages: Record<string, unknown> = Object.fromEntries(RESULT_TYPES.map(t => [t, { active: payload[t].active, title: payload[t].title, subtitle: payload[t].subtitle, web: payload[t].web }]));
    res.json({ success: true, data: { ...messages, supportEmail: payload.supportEmail, supportPhone: payload.supportPhone } });
  });

  router.post("/careers/track", async (req, res) => {
    parse(anyQuery, req.query);
    const body = z.strictObject({ type: z.enum(CAREER_EVENT_TYPES), jobId: objectId.optional() }).safeParse(req.body);
    if (!body.success) { res.status(204).end(); return; }
    try {
      await limit(req, "career-track", ip(req), 120, hour);
      const visitor = hmac(config.ACCESS_TOKEN_KEY, "career-visitor:" + ip(req));
      const jobId = body.data.jobId ? new ObjectId(body.data.jobId) : null;
      const recent = await careerEvents().findOne({ visitor, type: body.data.type, jobId, createdAt: { $gte: new Date(Date.now() - 30 * minute) } }, { projection: { _id: 1 } });
      if (!recent) {
        await careerEvents().insertOne({ _id: new ObjectId(), type: body.data.type, jobId, visitor, createdAt: new Date() });
        // Job views count here (one per visitor and job every 30 minutes), never on a GET
        if (body.data.type === "job_view" && jobId) await jobs().updateOne({ _id: jobId, status: "OPEN", deletedAt: null }, { $inc: { views: 1 } });
      }
    } catch { /* tracking never breaks the careers page */ }
    res.status(204).end();
  });

  /* CV upload: ticket + Turnstile first (before the file is read), then bytes-based type check, scan, text, photo */
  const cvUpload = multer({ storage: multer.memoryStorage(), limits: { files: 1, fileSize: 5 * mb, fields: 0, parts: 1, headerPairs: 20 } }).single("cv");
  const photoUpload = multer({ storage: multer.memoryStorage(), limits: { files: 1, fileSize: 5 * mb, fields: 0, parts: 1, headerPairs: 20 } }).single("photo");
  const multipart = (handler: RequestHandler): RequestHandler => (req, res, next) => {
    if (!req.is("multipart/form-data")) { next(new HttpError(400, "Please attach the file.")); return; }
    handler(req, res, error => {
      if (!error) return next();
      next(new HttpError(error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE" ? 413 : 400,
        error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE" ? "The file is larger than 5 MB." : "Invalid upload."));
    });
  };

  router.post("/careers/cv/upload", async (req, res, next) => {
    parse(anyQuery, req.query);
    await intakeOpen();
    await limit(req, "career-cv-upload", ip(req), 10, hour, "Too many CV uploads from your network. Please try again in an hour.");
    if (!intake.timed(req, "career", req.get("X-Form-Ticket") ?? "", req.get("X-Form-Honeypot"))) throw new HttpError(400, "Please reload the page and try again.");
    await intake.captcha(req, "career", req.get("X-Turnstile-Token"));
    next();
  }, multipart(cvUpload), async (req, res) => {
    const file = req.file;
    if (!file?.buffer.length) throw new HttpError(400, "Please upload a CV document.");
    const kind = sniffCv(file.buffer);
    if (!kind) throw new HttpError(400, "Please upload your CV as a PDF or DOCX file.");
    if (kind === "pdf") {
      inspectPdf(file.buffer);
      await virusScan(config, file.buffer);
    }
    const rawText = await extractCvText(file.buffer, kind);
    if (rawText.replace(/\s+/g, "").length < 80) {
      throw new HttpError(422, "We could not read any text in this CV. It may be a scanned image: please upload a PDF exported from Word or Google Docs, or a DOCX file.");
    }
    const id = new ObjectId(), now = new Date();
    const key = randomBytes(24).toString("base64url");
    const baseName = (file.originalname || "cv").replace(/[^\w.\- ]+/g, "").replace(/\.[^.]*$/, "").slice(0, 80) || "cv";
    const fileName = baseName + "." + kind;
    const fileId = await storeFile(id, "cv", kind === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.wordprocessingml.document", fileName, file.buffer);
    // The headshot inside the CV is best-effort and passes the same photo check as an upload
    let photoFileId: ObjectId | undefined, photoChecked: boolean | undefined;
    try {
      const extracted = await extractPhotoFromCv(file.buffer, kind === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.wordprocessingml.document", fileName);
      if (extracted) {
        const checked = await checkCandidatePhoto(extracted.buffer);
        if (checked.allowed && checked.jpeg) {
          photoFileId = await storeFile(id, "photo", "image/jpeg", "photo.jpg", checked.jpeg);
          photoChecked = checked.checked;
        }
      }
    } catch { /* a CV without a usable photo is fine */ }
    await candidates().insertOne({ _id: id, editKeyHash: keyHash(key), createdAt: now, updatedAt: now, deletedAt: null,
      cv: { fileId, originalFileName: fileName, fileType: kind, fileSize: file.buffer.length,
        rawText: packSecret(rawText, config.DATA_ENCRYPTION_KEY, "career-cv-text:" + id.toHexString()) },
      ...(photoFileId ? { photoFileId, photoChecked } : {}) });
    setCandidateCookie(res, id.toHexString(), key);
    res.json({ success: true, message: "CV uploaded.", data: { cvId: id.toHexString(), candidateId: id.toHexString(),
      fileName, fileSize: file.buffer.length, fileType: kind, hasPhoto: Boolean(photoFileId) } });
  });

  router.post("/careers/cv/analyze", async (req, res) => {
    parse(anyQuery, req.query);
    const body = parse(candidateRef, req.body);
    await intakeOpen();
    let candidate = await keyedCandidate(req, res, body.candidateId);
    const rawText = candidate.cv.rawText.startsWith("v1.")
      ? unpackSecret(candidate.cv.rawText, config.DATA_ENCRYPTION_KEY, "career-cv-text:" + candidate._id.toHexString())
      : candidate.cv.rawText;
    if (!candidate.cv.rawText.startsWith("v1.")) {
      const encryptedText = packSecret(rawText, config.DATA_ENCRYPTION_KEY, "career-cv-text:" + candidate._id.toHexString());
      await candidates().updateOne({ _id: candidate._id, "cv.rawText": candidate.cv.rawText }, { $set: { "cv.rawText": encryptedText, updatedAt: new Date() } });
    }
    const job = await findJob(body.jobId, true);
    assertAccepting(job);
    // A finished OpenAI check for this CV and role is reused: re-running only costs money and can flip the verdict.
    // A keyword-only result (OpenAI was unavailable) is reused for a short while, then OpenAI is tried again.
    let analysis = await analyses().findOne({ candidateId: candidate._id, jobId: job._id, status: "COMPLETED", $or: [
      { provider: "OpenAI" }, { provider: "CV", createdAt: { $gt: new Date(Date.now() - KEYWORD_RESULT_REUSE_MS) } },
    ] }, { sort: { createdAt: -1 } });
    if (!analysis) {
      await limit(req, "career-analyze-ip", ip(req), 20, hour, "Too many CV checks from your network. Please try again later.");
      await limit(req, "career-analyze-candidate", candidate._id.toHexString(), 5, day, "This CV has been checked against several roles today. Please try again tomorrow.");
      const running = await analyses().findOne({ candidateId: candidate._id, jobId: job._id, status: "ANALYZING", createdAt: { $gt: new Date(Date.now() - 3 * minute) } });
      if (running) throw new HttpError(409, "Your CV is still being checked. Please wait a moment.");
      const id = new ObjectId(), now = new Date();
      await analyses().insertOne({ _id: id, candidateId: candidate._id, jobId: job._id, provider: "OpenAI", status: "ANALYZING", matchScore: 0,
        eligibilityThreshold: job.eligibilityThreshold || 40, eligible: false, matchedRequirements: [], missingRequirements: [], strengths: [], gaps: [],
        explanation: "", createdAt: now, updatedAt: now });
      let result;
      try {
        result = await runCvAnalysisPipeline(rawText, { title: job.title, department: job.department, location: job.location,
          experienceMin: job.experienceMin, experienceMax: job.experienceMax, skills: job.skills ?? [], requirements: job.requirements ?? [],
          responsibilities: job.responsibilities ?? [], educationRequirements: job.educationRequirements, eligibilityThreshold: job.eligibilityThreshold },
          // the CV's details are read once; checks against other roles only score the match
          { withProfile: !candidate.profileExtractedAt });
      } catch {
        await analyses().updateOne({ _id: id }, { $set: { status: "FAILED", error: "analysis_failed", updatedAt: new Date() } });
        throw new HttpError(503, "Your CV could not be checked right now. Please try again in a few minutes.");
      }
      const ext = result.extractedProfile, who = ext.candidate;
      // Only fills what is empty: the candidate's own corrections are never overwritten by a later check
      const fill: Record<string, unknown> = {};
      const maybe = (field: keyof Candidate, value: unknown) => {
        const empty = candidate[field] === undefined || candidate[field] === "" || (Array.isArray(candidate[field]) && !(candidate[field] as unknown[]).length);
        if (empty && value !== null && value !== undefined && value !== "" && !(Array.isArray(value) && !value.length)) fill[field] = value;
      };
      maybe("name", who.name?.slice(0, 80)); maybe("email", who.email?.toLowerCase().slice(0, 254)); maybe("phone", who.phone?.slice(0, 24));
      maybe("phones", who.phones?.length ? who.phones.slice(0, 4) : who.phone ? [who.phone] : []); maybe("location", who.location?.slice(0, 160));
      maybe("linkedin", who.linkedin && /linkedin\.com\//i.test(who.linkedin) ? (who.linkedin.startsWith("http") ? who.linkedin : "https://" + who.linkedin).slice(0, 300) : null);
      if (who.gender === "male" || who.gender === "female") maybe("gender", who.gender);
      maybe("dob", who.dob?.slice(0, 40)); maybe("address", who.address?.slice(0, 400));
      for (const field of ["educationDetails", "experienceDetails", "certifications", "education", "experience", "skills", "achievements", "languages"] as const) {
        maybe(field, (ext[field] as unknown[]).slice(0, 60));
      }
      for (const field of ["currentCompany", "currentDesignation", "totalExperience", "noticePeriod", "currentCTC", "expectedCTC"] as const) maybe(field, ext[field]?.slice(0, 160));
      if (result.profileRead) fill.profileExtractedAt = new Date();
      if (Object.keys(fill).length) {
        candidate = await candidates().findOneAndUpdate({ _id: candidate._id }, { $set: { ...fill, updatedAt: new Date() } }, { returnDocument: "after" }) ?? candidate;
      }
      const done = { provider: result.provider, status: "COMPLETED" as const, extractedProfile: ext, matchScore: result.overallScore,
        eligibilityThreshold: result.eligibilityThreshold, eligible: result.eligible, breakdown: result.breakdown, matchedRequirements: result.matchedRequirements,
        missingRequirements: result.missingRequirements, strengths: result.strengths, gaps: result.gaps, explanation: result.explanation, analyzedAt: new Date(), updatedAt: new Date() };
      analysis = await analyses().findOneAndUpdate({ _id: id }, { $set: done }, { returnDocument: "after" });
      if (!analysis) throw new HttpError(503, "Your CV could not be checked right now. Please try again.");
    }
    const verdict = aiResultFor(analysis.matchScore, analysis.eligibilityThreshold, analysis.provider);
    // A keyword-only score is not a real assessment, so the candidate does not see it as one
    const keywordOnly = analysis.provider === "CV";
    res.json({ success: true, message: "CV analysis completed.", data: {
      analysisId: analysis._id.toHexString(), candidateId: candidate._id.toHexString(), jobId: job._id.toHexString(), provider: analysis.provider,
      status: "COMPLETED", verdict, eligible: analysis.eligible, eligibilityThreshold: analysis.eligibilityThreshold,
      matchScore: job.showMatchScoreToCandidate === false || keywordOnly ? undefined : analysis.matchScore,
      breakdown: job.showMatchBreakdown === false || keywordOnly ? undefined : analysis.breakdown,
      matchedRequirements: analysis.matchedRequirements, missingRequirements: analysis.missingRequirements, strengths: analysis.strengths, gaps: analysis.gaps,
      explanation: analysis.explanation, candidateProfile: candidateView(candidate), photo: await photoData(candidate.photoFileId),
      job: { _id: job._id.toHexString(), title: job.title, slug: job.slug, candidatePhotoMandatory: job.candidatePhotoMandatory },
    } });
  });

  router.patch("/careers/candidates/:id", async (req, res) => {
    parse(anyQuery, req.query);
    const { id } = parse(z.strictObject({ id: objectId }), req.params);
    await limit(req, "career-candidate-edit", ip(req), 60, hour);
    const candidate = await saveEdits(await keyedCandidate(req, res, id), parse(candidateEdit, req.body));
    res.json({ success: true, message: "Details saved.", data: candidateView(candidate) });
  });

  router.post("/careers/candidates/:id/photo", async (req, res, next) => {
    parse(anyQuery, req.query);
    const { id } = parse(z.strictObject({ id: objectId }), req.params);
    await limit(req, "career-photo", ip(req), 15, hour, "Too many photo uploads. Please try again later.");
    res.locals.candidate = await keyedCandidate(req, res, id);
    next();
  }, multipart(photoUpload), async (req, res) => {
    const candidate: Candidate = res.locals.candidate;
    if (!req.file?.buffer.length) throw new HttpError(400, "Please attach a photo.");
    const checked = await checkCandidatePhoto(req.file.buffer);
    if (!checked.allowed || !checked.jpeg) throw new HttpError(400, checked.error || "Please upload a clear, appropriate photo of yourself.");
    const fileId = await storeFile(candidate._id, "photo", "image/jpeg", "photo.jpg", checked.jpeg);
    await candidates().updateOne({ _id: candidate._id }, { $set: { photoFileId: fileId, photoChecked: checked.checked, updatedAt: new Date() } });
    if (candidate.photoFileId) await careerFiles().updateOne({ _id: candidate.photoFileId }, { $set: { deletedAt: new Date() } });
    res.json({ success: true, message: "Photo saved.", data: { candidateId: candidate._id.toHexString(), photo: "data:image/jpeg;base64," + checked.jpeg.toString("base64"), checked: checked.checked } });
  });

  router.post("/careers/applications", async (req, res) => {
    parse(anyQuery, req.query);
    const body = parse(applicationInput, req.body);
    await intakeOpen();
    await limit(req, "career-application", ip(req), 30, hour);
    let candidate = await keyedCandidate(req, res, body.candidateId);
    const job = await findJob(body.jobId, true);
    assertAccepting(job);
    candidate = await saveEdits(candidate, body.candidateData);
    const submitted = await applications().findOne({ candidateId: candidate._id, jobId: job._id, status: { $in: [...SUBMITTED_STATUSES] }, deletedAt: null });
    if (submitted) throw new HttpError(409, "You have already applied for this role. Your application ID is " + submitted.applicationId + ".");
    const analysis = body.cvAnalysisId
      ? await analyses().findOne({ _id: new ObjectId(body.cvAnalysisId), candidateId: candidate._id, jobId: job._id, status: "COMPLETED" })
      : await analyses().findOne({ candidateId: candidate._id, jobId: job._id, status: "COMPLETED" }, { sort: { createdAt: -1 } });
    if (body.cvAnalysisId && !analysis) throw new HttpError(400, "Please check your CV for this role again.");
    if (job.aiCvScreening !== false && !analysis) throw new HttpError(400, "Please complete the CV check for this role first.");
    const now = new Date();
    const set = { candidateSnapshot: snapshotOf(candidate), updatedAt: now,
      ...(analysis ? { cvAnalysisId: analysis._id, scoreSnapshot: scoreOf(analysis) } : {}),
      ...(body.whyInterested !== undefined ? { whyInterested: body.whyInterested } : {}),
      ...(body.applicationDetails ? { applicationDetails: body.applicationDetails as ApplicationDetails } : {}) };
    let application = await applications().findOneAndUpdate({ candidateId: candidate._id, jobId: job._id, status: { $in: [...DRAFT_STATUSES] }, deletedAt: null },
      { $set: set, $inc: { version: 1 } }, { returnDocument: "after" });
    if (!application) {
      const doc: Application = { _id: new ObjectId(), applicationId: await nextApplicationId(), candidateId: candidate._id, jobId: job._id,
        status: "APPLICATION_IN_PROGRESS", hrStatus: "Not Forwarded", whyInterested: "", createdAt: now, version: 0, deletedAt: null, ...set };
      try {
        await applications().insertOne(doc);
        application = doc;
        await applicationEvents().insertOne({ _id: new ObjectId(), applicationId: doc.applicationId, oldStatus: "NONE", newStatus: doc.status, changedBy: "Candidate", note: "Application started.", createdAt: now });
      } catch (error) {
        // a second tab started the same draft at the same moment: use that one
        if (!(typeof error === "object" && error && "code" in error && error.code === 11000)) throw error;
        application = await applications().findOne({ candidateId: candidate._id, jobId: job._id, status: "APPLICATION_IN_PROGRESS", deletedAt: null });
        if (!application) throw error;
      }
    }
    res.json({ success: true, message: "Application draft saved.", data: { applicationId: application.applicationId, candidateId: candidate._id.toHexString(),
      jobId: job._id.toHexString(), status: application.status } });
  });

  router.post("/careers/applications/:id/submit", async (req, res) => {
    parse(anyQuery, req.query);
    const { id } = parse(z.strictObject({ id: applicationRef }), req.params);
    const body = parse(submitInput, req.body ?? {});
    await intakeOpen();
    await limit(req, "career-submit", ip(req), 10, hour);
    const application = await applications().findOne({ ...(/^[a-f\d]{24}$/i.test(id) ? { _id: new ObjectId(id) } : { applicationId: id.toUpperCase() }), deletedAt: null });
    if (!application) throw ended();
    let candidate = await keyedCandidate(req, res, application.candidateId.toHexString());
    if ((SUBMITTED_STATUSES as readonly string[]).includes(application.status)) {
      throw new HttpError(409, "This application has already been submitted. Your application ID is " + application.applicationId + ".");
    }
    const job = await jobs().findOne({ _id: application.jobId, deletedAt: null });
    if (!job) throw new HttpError(400, "This job position is no longer accepting applications.");
    assertAccepting(job);
    candidate = await saveEdits(candidate, body.candidateData);
    if (!candidate.name || !candidate.email) throw new HttpError(400, "Please add your name and email address.");
    if (!candidate.verifiedPhone) throw new HttpError(400, "Please verify your mobile number to submit your application.");
    if (job.candidatePhotoMandatory && !candidate.photoFileId) throw new HttpError(400, "A profile photo is required for this position.");
    const analysis = application.cvAnalysisId ? await analyses().findOne({ _id: application.cvAnalysisId, candidateId: candidate._id, jobId: job._id, status: "COMPLETED" })
      : await analyses().findOne({ candidateId: candidate._id, jobId: job._id, status: "COMPLETED" }, { sort: { createdAt: -1 } });
    if (job.aiCvScreening !== false && !analysis) throw new HttpError(400, "Please complete the CV check for this role first.");
    const now = new Date();
    // One atomic step: a double click or a second tab cannot submit twice
    const updated = await applications().findOneAndUpdate({ _id: application._id, status: { $in: [...DRAFT_STATUSES] }, deletedAt: null }, {
      $set: { status: "SUBMITTED", submittedAt: now, updatedAt: now, candidateSnapshot: snapshotOf(candidate),
        ...(analysis ? { cvAnalysisId: analysis._id, scoreSnapshot: scoreOf(analysis) } : {}),
        ...(body.whyInterested !== undefined ? { whyInterested: body.whyInterested } : {}),
        ...(body.applicationDetails ? { applicationDetails: body.applicationDetails as ApplicationDetails } : {}) },
      $inc: { version: 1 } }, { returnDocument: "after" });
    if (!updated) throw new HttpError(409, "This application has already been submitted. Your application ID is " + application.applicationId + ".");
    await applicationEvents().insertOne({ _id: new ObjectId(), applicationId: updated.applicationId, oldStatus: application.status, newStatus: "SUBMITTED",
      changedBy: "Candidate", note: "Application submitted by the candidate.", createdAt: now });

    const result = analysis ? aiResultFor(analysis.matchScore, analysis.eligibilityThreshold, analysis.provider) : "";
    const facts: SubmittedApplication = {
      applicationId: updated.applicationId, submittedAt: now, whyInterested: updated.whyInterested,
      candidate: { name: candidate.name, email: candidate.email, phone: candidate.verifiedPhone, location: candidate.location, totalExperience: candidate.totalExperience,
        currentCompany: candidate.currentCompany, currentDesignation: candidate.currentDesignation, noticePeriod: updated.applicationDetails?.noticePeriod || candidate.noticePeriod,
        expectedCTC: candidate.expectedCTC, skills: candidate.skills, photoChecked: candidate.photoChecked },
      job: { title: job.title, department: job.department, location: job.location, employmentType: job.employmentType },
      ...(analysis ? { score: { matchScore: Math.round(analysis.matchScore), result, strengths: analysis.strengths, gaps: analysis.gaps, explanation: analysis.explanation } } : {}),
    };
    void pushNotification({ type: "CAREER", title: "New job application: " + candidate.name + " for " + job.title,
      message: ["Application " + updated.applicationId, analysis ? "AI match " + Math.round(analysis.matchScore) + "%" : ""].filter(Boolean).join(" · "),
      link: "/applications-ai-response", team: "HR", permission: "career.read" });
    const notify = (await siteSettings(config)).notifications;
    const hr = await hrSettings();
    const hrTo = hr.notifyHr ? hr.recipients.filter(r => r.active && r.type === "to").map(r => r.email) : [];
    const inbox = teamInbox(config, "CAREER_TEAM_EMAIL");
    const teamAddress = hrTo.length ? hrTo : inbox ? [inbox] : [];
    const settle = (p: Promise<unknown>) => Promise.race([p.then(result => result !== false, () => false), new Promise<boolean>(resolve => setTimeout(() => resolve(false), 15_000))]);
    const [candidateMail, hrMail] = await Promise.all([
      notify.visitorEmail ? settle(sendLetter(config, candidate.email, candidateSubmittedLetter(facts))) : Promise.resolve(false),
      notify.teamEmail && teamAddress.length ? settle(sendLetter(config, teamAddress.join(","), teamSubmittedLetter(facts, adminOrigin))) : Promise.resolve(false),
    ]);
    if (notify.visitorWhatsApp) void sendManaged(config,candidate.verifiedPhone,candidateSubmittedWhatsApp(facts,config.WHATSAPP_CONTACT_PHONE),"career:candidate","wa.career.visitor",candidateSubmittedLetter(facts).templateVars!,undefined,{ optedIn: true });
    if (notify.teamWhatsApp) alertTeam(config, "CAREER_TEAM_EMAIL", teamSubmittedWhatsApp(facts, adminOrigin), "career");
    // The application is final, so this browser no longer needs the edit key (it is sent after the renewal above, so it wins)
    res.clearCookie(candidateCookie(candidate._id.toHexString()), candidateCookieOptions);
    res.json({ success: true, message: "Application submitted.", data: {
      applicationId: updated.applicationId, status: "SUBMITTED", submittedAt: now,
      candidate: { name: candidate.name, email: candidate.email, phone: candidate.verifiedPhone, location: candidate.location },
      job: { title: job.title, employmentType: job.employmentType, location: job.location },
      matchScore: analysis && analysis.provider !== "CV" && job.showMatchScoreToCandidate !== false ? Math.round(analysis.matchScore) : undefined,
      emailSent: { candidate: candidateMail, hr: hrMail },
    } });
  });

  /* ======================= staff ======================= */

  const read = auth.requirePermission("career.read");

  router.get("/careers/files/:file", async (req, res) => {
    const { file } = parse(z.strictObject({ file: objectId }), req.params);
    const q = parse(z.strictObject({ actor: objectId, expires: z.coerce.number().int(), signature: z.string().regex(/^[a-f\d]{64}$/) }), req.query);
    const expected = hmac(config.ACCESS_TOKEN_KEY, "career-file:" + file + ":" + q.actor + ":" + q.expires);
    if (q.expires < Date.now() || q.expires > Date.now() + 30 * minute || !compareSecret(expected, q.signature)) throw new HttpError(403, "This link has expired. Reload the page and try again.");
    const item = await readFile(new ObjectId(file));
    if (!item) throw new HttpError(404, "File not found");
    if (item.kind === "cv") await audit(req, "CAREER_CV_OPENED", "career", item.candidateId.toHexString(), undefined, { fileId: file, authorizedActor: q.actor });
    const inline = item.contentType === "application/pdf" || item.contentType === "image/jpeg";
    res.set({ "Content-Disposition": (inline ? "inline" : "attachment") + '; filename="' + item.fileName.replace(/["\\\r\n]/g, "") + '"',
      "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'" });
    res.type(item.contentType).send(item.content);
  });

  /* jobs */
  router.get("/careers/admin/jobs", ...read, async (req, res) => {
    parse(anyQuery, req.query);
    const rows = await jobs().find({ deletedAt: null }).sort({ createdAt: -1 }).limit(500).toArray();
    const counts = await applications().aggregate<{ _id: ObjectId; n: number; selected: number }>([
      { $match: { jobId: { $in: rows.map(r => r._id) }, deletedAt: null } },
      { $group: { _id: "$jobId", n: { $sum: 1 }, selected: { $sum: { $cond: [{ $eq: ["$hrStatus", "Selected"] }, 1, 0] } } } },
    ]).toArray();
    const byJob = new Map(counts.map(c => [c._id.toHexString(), c]));
    res.json(rows.map(row => { const count = byJob.get(row._id.toHexString()); return adminJob(row, count?.n ?? 0, count?.selected ?? 0); }));
  });

  router.get("/careers/admin/jobs/:id", ...read, async (req, res) => {
    parse(anyQuery, req.query);
    const { id } = parse(z.strictObject({ id: objectId }), req.params);
    const job = await jobs().findOne({ _id: new ObjectId(id), deletedAt: null });
    if (!job) throw new HttpError(404, "Job not found");
    const filledOpenings = await applications().countDocuments({ jobId: job._id, hrStatus: "Selected", deletedAt: null });
    res.json(adminJob(job, undefined, filledOpenings));
  });

  async function uniqueSlug(title: string, exclude?: ObjectId) {
    const base = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)+/g, "").slice(0, 100) || "job";
    for (let n = 1; n < 200; n++) {
      const slug = n === 1 ? base : base + "-" + n;
      if (!await jobs().findOne({ slug, ...(exclude ? { _id: { $ne: exclude } } : {}) }, { projection: { _id: 1 } })) return slug;
    }
    return base + "-" + randomBytes(3).toString("hex");
  }
  function checkJob(job: Partial<Job>) {
    if (job.experienceMin !== undefined && job.experienceMax !== undefined && job.experienceMin > job.experienceMax) throw new HttpError(400, "Minimum experience cannot be more than maximum experience.");
    if (job.ctcMin != null && job.ctcMax != null && job.ctcMin > job.ctcMax) throw new HttpError(400, "Minimum CTC cannot be more than maximum CTC.");
    if (job.applicationOpenDate && job.applicationClosingDate && job.applicationOpenDate > job.applicationClosingDate) throw new HttpError(400, "Closing date must be after the open date.");
    if (job.partialMatchMin !== undefined && job.partialMatchMax !== undefined && job.partialMatchMin > job.partialMatchMax) throw new HttpError(400, "Partial match range is not valid.");
  }

  router.post("/careers/admin/jobs", ...auth.requirePermission("career.create"), async (req, res) => {
    parse(anyQuery, req.query);
    const input = parse(jobCreate, req.body);
    const now = new Date();
    const job = { ...jobDefaults, skills: [], responsibilities: [], requirements: [], experienceMin: 0, experienceMax: 10, employmentType: "Full Time",
      workplaceType: "On-site (Office)", status: "OPEN" as const, ...input } as Omit<Job, "_id" | "slug" | "views" | "createdAt" | "updatedAt" | "version" | "deletedAt">;
    checkJob(job);
    const doc: Job = { ...job, _id: new ObjectId(), slug: await uniqueSlug(job.title), views: 0, publishedAt: job.status === "OPEN" ? now : null,
      closedAt: job.status === "CLOSED" ? now : null, createdAt: now, updatedAt: now, version: 0, deletedAt: null };
    await jobs().insertOne(doc);
    await audit(req, "CAREER_JOB_CREATED", "career", doc._id.toHexString(), undefined, { title: doc.title, status: doc.status });
    res.status(201).json(adminJob(doc));
  });

  router.patch("/careers/admin/jobs/:id", ...auth.requirePermission("career.update"), async (req, res) => {
    parse(anyQuery, req.query);
    const { id } = parse(z.strictObject({ id: objectId }), req.params);
    const input = parse(jobUpdate, req.body);
    const before = await jobs().findOne({ _id: new ObjectId(id), deletedAt: null });
    if (!before) throw new HttpError(404, "Job not found");
    checkJob({ ...before, ...input });
    const now = new Date();
    const set: Partial<Job> = { ...input, updatedAt: now };
    const requestedStatus = input.status ?? before.status;
    const requestedOpenings = input.totalOpenings ?? before.totalOpenings;
    if (requestedStatus === "OPEN") {
      const selectedCount = await applications().countDocuments({ jobId: before._id, hrStatus: "Selected", deletedAt: null });
      if (selectedCount >= requestedOpenings) set.status = "CLOSED";
    }
    if (input.title && input.title !== before.title) set.slug = await uniqueSlug(input.title, before._id);
    // closedAt and publishedAt only move when the status really changes
    if (set.status && set.status !== before.status) {
      set.closedAt = set.status === "CLOSED" ? now : null;
      if (set.status === "OPEN" && !before.publishedAt) set.publishedAt = now;
    }
    const updated = await jobs().findOneAndUpdate({ _id: before._id, version: before.version, deletedAt: null }, { $set: set, $inc: { version: 1 } }, { returnDocument: "after" });
    if (!updated) throw new HttpError(409, "This job was changed by someone else. Reload and try again.");
    await audit(req, "CAREER_JOB_UPDATED", "career", id, { title: before.title, status: before.status }, { title: updated.title, status: updated.status, fields: Object.keys(input) });
    res.json(adminJob(updated));
  });

  router.delete("/careers/admin/jobs/:id", ...auth.requirePermission("career.archive"), async (req, res) => {
    parse(anyQuery, req.query);
    const { id } = parse(z.strictObject({ id: objectId }), req.params);
    const updated = await jobs().findOneAndUpdate({ _id: new ObjectId(id), deletedAt: null }, { $set: { deletedAt: new Date(), status: "CLOSED", closedAt: new Date(), updatedAt: new Date() }, $inc: { version: 1 } });
    if (!updated) throw new HttpError(404, "Job not found");
    await audit(req, "CAREER_JOB_ARCHIVED", "career", id, { title: updated.title, status: updated.status }, { archived: true });
    res.json({ message: "Job archived. Applications are kept." });
  });

  router.post("/careers/admin/jobs/:id/restore", ...auth.requirePermission("career.restore"), async (req, res) => {
    parse(anyQuery, req.query);
    const { id } = parse(z.strictObject({ id: objectId }), req.params);
    const updated = await jobs().findOneAndUpdate({ _id: new ObjectId(id), deletedAt: { $ne: null } }, { $set: { deletedAt: null, updatedAt: new Date() }, $inc: { version: 1 } }, { returnDocument: "after" });
    if (!updated) throw new HttpError(404, "Archived job not found");
    await audit(req, "CAREER_JOB_RESTORED", "career", id, { archived: true }, { archived: false });
    res.json(adminJob(updated));
  });

  router.post("/careers/admin/jobs/generate-description", ...auth.requirePermission("career.create"), async (req, res) => {
    parse(anyQuery, req.query);
    const input = parse(generateInput, req.body);
    await limit(req, "career-ai-generate", res.locals.actor._id.toHexString(), 20, hour, "AI writing limit reached. Please try again in an hour.");
    try {
      res.json(await generateJobDescriptionWithAI({ ...input, employmentType: input.employmentType || "Full Time", workplaceType: input.workplaceType || "On-site (Office)",
        ctcMin: input.ctcMin ?? undefined, ctcMax: input.ctcMax ?? undefined }));
    } catch {
      throw new HttpError(503, "AI writing is not available right now. Please write the description or try again later.");
    }
  });

  function sendDocx(res: import("express").Response, job: Job, buffer: Buffer, cache: string) {
    const filename = job.title.replace(/[^a-zA-Z0-9]+/g, "-").replace(/(^-|-$)+/g, "") + ".docx";
    res.set({ "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "Content-Disposition": 'attachment; filename="' + filename + '"', "Cache-Control": cache });
    res.send(buffer);
  }

  /** Staff downloads fill in the role context with OpenAI once per version of the role; the website never triggers it. */
  router.get("/careers/admin/jobs/:id/export", ...read, async (req, res) => {
    parse(anyQuery, req.query);
    const { id } = parse(z.strictObject({ id: objectId }), req.params);
    let job = await jobs().findOne({ _id: new ObjectId(id), deletedAt: null });
    if (!job) throw new HttpError(404, "Job not found");
    const fingerprint = sha256(JSON.stringify([job.title, job.designation, job.department, job.location, job.employmentType, job.experienceMin, job.experienceMax,
      job.educationRequirements, job.responsibilities, job.requirements, job.skills, job.preferredSkills, job.targetIndustrySegments, job.specificExperience]));
    const complete = job.reportingTo && (job.kras?.length ?? 0) >= 5 && (job.kpis?.length ?? 0) >= 5 && (job.screeningQuestions?.length ?? 0) >= 5;
    if (job.aiContextFingerprint !== fingerprint || !complete) {
      try {
        await limit(req, "career-ai-generate", res.locals.actor._id.toHexString(), 20, hour);
        const g = await generateJobDescriptionWithAI({ title: job.title, designation: job.designation, company: job.company, projectEvent: job.projectEvent,
          department: job.department, jobCode: job.jobCode, employmentType: job.employmentType || "Full Time", workplaceType: job.workplaceType || "On-site (Office)",
          totalOpenings: job.totalOpenings, location: job.location, experienceMin: job.experienceMin, experienceMax: job.experienceMax,
          educationRequirements: job.educationRequirements, ctcMin: job.ctcMin ?? undefined, ctcMax: job.ctcMax ?? undefined, salaryType: job.salaryType,
          performanceIncentiveApplicable: job.performanceIncentiveApplicable, incentiveType: job.incentiveType, keyResponsibilities: job.responsibilities,
          requiredSkills: job.skills, preferredSkills: job.preferredSkills, targetIndustrySegments: job.targetIndustrySegments, specificExperience: job.specificExperience });
        job = await jobs().findOneAndUpdate({ _id: job._id }, { $set: { reportingTo: g.reportingTo, kras: g.kras, kpis: g.kpis, referenceIndustries: g.referenceIndustries,
          screeningQuestions: g.screeningQuestions, aiContextFingerprint: fingerprint } }, { returnDocument: "after" }) ?? job;
      } catch { /* the built-in template still makes a complete document */ }
    }
    sendDocx(res, job, await generateJobDescriptionDocx(job), "no-store");
  });

  /* result messages, HR settings, career settings */
  async function config_<T extends Record<string, unknown>>(id: CareerConfig["_id"]) {
    return ((await careerConfig().findOne({ _id: id }))?.value ?? {}) as Partial<T>;
  }
  async function saveConfig(req: Request, id: CareerConfig["_id"], value: Record<string, unknown>, before: unknown) {
    await careerConfig().updateOne({ _id: id }, { $set: { value, updatedAt: new Date() }, $inc: { version: 1 } }, { upsert: true });
    await audit(req, "CAREER_SETTINGS_UPDATED", "career", id, before, value);
  }
  async function resultMessages() {
    const saved = await config_<Record<string, Record<string, unknown>>>("resultMessages");
    const row = await careerConfig().findOne({ _id: "resultMessages" });
    const out: Record<string, Record<string, string | boolean>> & { supportEmail?: string; supportPhone?: string } = {};
    for (const type of RESULT_TYPES) {
      const s = saved[type] ?? {}, d = DEFAULT_RESULT_MESSAGES[type];
      out[type] = Object.fromEntries(Object.entries(d).map(([k, v]) => [k, typeof v === "boolean" ? (typeof s[k] === "boolean" ? s[k] as boolean : v) : (str(s[k]) ? String(s[k]) : v)]));
    }
    return { ...out, supportEmail: str(saved.supportEmail) || "info@namogange.org", supportPhone: str(saved.supportPhone) || config.WHATSAPP_CONTACT_PHONE || "", updatedAt: row?.updatedAt } as
      Record<typeof RESULT_TYPES[number], Record<string, string | boolean>> & { supportEmail: string; supportPhone: string; updatedAt?: Date };
  }
  async function hrSettings() {
    const saved = await config_<{ recipients: { id: string; name: string; designation: string; email: string; type: "to" | "cc" | "bcc"; active: boolean }[]; manualForward: boolean; notifyHr: boolean }>("hr");
    const row = await careerConfig().findOne({ _id: "hr" });
    return { recipients: saved.recipients ?? [], manualForward: saved.manualForward !== false, notifyHr: saved.notifyHr !== false, updatedAt: row?.updatedAt };
  }

  router.get("/careers/admin/result-messages", ...read, async (req, res) => { parse(anyQuery, req.query); res.json(await resultMessages()); });
  router.put("/careers/admin/result-messages", ...auth.requirePermission("career.manage"), async (req, res) => {
    parse(anyQuery, req.query);
    const input = parse(resultMessagesInput, req.body);
    const before = await config_("resultMessages");
    const next: Record<string, unknown> = { ...before };
    for (const type of RESULT_TYPES) if (input[type]) next[type] = { ...(before[type] as object ?? {}), ...input[type] };
    if (input.supportEmail !== undefined) next.supportEmail = input.supportEmail;
    if (input.supportPhone !== undefined) next.supportPhone = input.supportPhone;
    await saveConfig(req, "resultMessages", next, before);
    res.json(await resultMessages());
  });

  router.get("/careers/admin/hr-settings", ...read, async (req, res) => { parse(anyQuery, req.query); res.json(await hrSettings()); });
  router.put("/careers/admin/hr-settings", ...auth.requirePermission("career.manage"), async (req, res) => {
    parse(anyQuery, req.query);
    const input = parse(hrSettingsInput, req.body);
    const before = await config_("hr");
    const next: Record<string, unknown> = { ...before };
    if (input.recipients) {
      const seen = new Set<string>();
      for (const r of input.recipients) { if (seen.has(r.email)) throw new HttpError(400, r.email + " is added more than once."); seen.add(r.email); }
      if (input.recipients.length && !input.recipients.some(r => r.active && r.type === "to")) throw new HttpError(400, "Keep at least one active recipient in \"To\".");
      next.recipients = input.recipients.map(r => ({ ...r, id: r.id && /^[a-f\d]{24}$/i.test(r.id) ? r.id : new ObjectId().toHexString() }));
    }
    if (input.manualForward !== undefined) next.manualForward = input.manualForward;
    if (input.notifyHr !== undefined) next.notifyHr = input.notifyHr;
    await saveConfig(req, "hr", next, before);
    res.json(await hrSettings());
  });

  router.get("/careers/admin/settings", ...read, async (req, res) => {
    parse(anyQuery, req.query);
    res.json({ careerSettings: await config_("settings") });
  });
  router.put("/careers/admin/settings", ...auth.requirePermission("career.manage"), async (req, res) => {
    parse(anyQuery, req.query);
    const { careerSettings } = parse(careerSettingsInput, req.body);
    if (JSON.stringify(careerSettings).length > 200_000) throw new HttpError(413, "Settings are too large");
    const before = await config_("settings");
    await saveConfig(req, "settings", careerSettings, before);
    res.json({ careerSettings });
  });

  /* options */
  router.get("/careers/admin/options", ...read, async (req, res) => {
    const { type } = parse(z.strictObject({ type: z.enum(CAREER_OPTION_TYPES).optional(), _: z.string().max(20).optional() }), req.query);
    const rows = await careerOptions().find({ deletedAt: null, ...(type ? { type } : {}) }).sort({ type: 1, order: 1, createdAt: 1 }).toArray();
    res.json(rows.map(({ deletedAt: _d, ...r }) => ({ ...r, _id: r._id.toHexString() })));
  });
  router.post("/careers/admin/options", ...auth.requirePermission("career.manage"), async (req, res) => {
    parse(anyQuery, req.query);
    const input = parse(optionInput, req.body), now = new Date();
    const existing = await careerOptions().findOne({ type: input.type, label: input.label });
    if (existing && !existing.deletedAt) throw new HttpError(409, "This value already exists for the selected type");
    const doc = existing
      ? await careerOptions().findOneAndUpdate({ _id: existing._id }, { $set: { ...input, deletedAt: null, updatedAt: now }, $inc: { version: 1 } }, { returnDocument: "after" })
      : { _id: new ObjectId(), ...input, createdAt: now, updatedAt: now, version: 0, deletedAt: null };
    if (!existing && doc) await careerOptions().insertOne(doc);
    await audit(req, "CAREER_OPTION_CREATED", "career", doc!._id.toHexString(), undefined, input);
    res.status(201).json({ ...doc, _id: doc!._id.toHexString() });
  });
  router.patch("/careers/admin/options/:id", ...auth.requirePermission("career.manage"), async (req, res) => {
    parse(anyQuery, req.query);
    const { id } = parse(z.strictObject({ id: objectId }), req.params);
    const input = parse(optionInput.partial(), req.body);
    let updated;
    try {
      updated = await careerOptions().findOneAndUpdate({ _id: new ObjectId(id), deletedAt: null }, { $set: { ...input, updatedAt: new Date() }, $inc: { version: 1 } }, { returnDocument: "after" });
    } catch (error) {
      if (typeof error === "object" && error && "code" in error && error.code === 11000) throw new HttpError(409, "This value already exists for the selected type");
      throw error;
    }
    if (!updated) throw new HttpError(404, "Option not found");
    await audit(req, "CAREER_OPTION_UPDATED", "career", id, undefined, input);
    res.json({ ...updated, _id: updated._id.toHexString() });
  });
  router.delete("/careers/admin/options/:id", ...auth.requirePermission("career.manage"), async (req, res) => {
    parse(anyQuery, req.query);
    const { id } = parse(z.strictObject({ id: objectId }), req.params);
    const updated = await careerOptions().findOneAndUpdate({ _id: new ObjectId(id), deletedAt: null }, { $set: { deletedAt: new Date(), isActive: false, updatedAt: new Date() }, $inc: { version: 1 } });
    if (!updated) throw new HttpError(404, "Option not found");
    await audit(req, "CAREER_OPTION_ARCHIVED", "career", id, { label: updated.label }, { archived: true });
    res.status(204).end();
  });

  /* Applications & AI Response */
  const formatDate = (d?: Date) => d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) : "";
  const formatTime = (d?: Date) => d ? new Date(d).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }) : "";
  const candidateProjection = { editKeyHash: 0, "cv.rawText": 0, verifiedPhoneProofDigest: 0 } as const;

  function boardRow(c: Partial<Candidate>, job: Job | undefined, a: Partial<CvAnalysis> | undefined, actor: string) {
    const score = Math.round(Number(a?.matchScore ?? 0)) || 0;
    return {
      name: str(c.name) || "Unnamed candidate", email: str(c.email), phone: str(c.verifiedPhone) || str(c.phone), phoneVerified: Boolean(c.verifiedPhone),
      avatar: fileLink(c.photoFileId, actor), photoChecked: c.photoChecked !== false, location: str(c.location), experienceYrs: str(c.totalExperience),
      currentCompany: str(c.currentCompany), currentDesignation: str(c.currentDesignation), currentCtc: str(c.currentCTC), expectedCtc: str(c.expectedCTC),
      noticePeriod: str(c.noticePeriod), joiningAvailability: "", willingToRelocate: c.willingToRelocate ? "Yes" : "No", skills: strings(c.skills),
      linkedin: str(c.linkedin), gender: str(c.gender), dob: str(c.dob), address: str(c.address),
      educationDetails: (c.educationDetails ?? []).map(r => ({ ...r, percentage: r.score })), experienceDetails: c.experienceDetails ?? [],
      certifications: strings(c.certifications), languages: strings(c.languages), education: strings(c.education), experienceHistory: strings(c.experience),
      achievements: strings(c.achievements), cvUrl: c.cv ? fileLink(c.cv.fileId, actor) : "", cvFileName: str(c.cv?.originalFileName), cvFileSize: Number(c.cv?.fileSize) || 0,
      position: str(job?.title) || "Unknown position", department: str(job?.department), jobCode: str(job?.jobCode) || str(job?.slug), jobId: job?._id.toHexString() ?? "",
      aiScore: score, aiResult: aiResultFor(score, a?.eligibilityThreshold ?? job?.eligibilityThreshold, a?.provider), aiAnalysisSummary: str(a?.explanation),
      strengths: strings(a?.strengths), gaps: strings(a?.gaps),
      screeningQuestions: (job?.screeningQuestions ?? []).map(question => ({ question, answer: "" })),
    };
  }

  router.get("/careers/admin/applications-board", ...read, async (req, res) => {
    const { open } = parse(anyQuery.extend({ open: applicationRef.optional() }), req.query);
    const actor = res.locals.actor._id.toHexString();
    const requestedId = open && /^[a-f\d]{24}$/i.test(open) ? new ObjectId(open) : null;
    const apps = await applications().find({ deletedAt: null, ...(open ? requestedId ? { _id: requestedId } : { applicationId: open.toUpperCase() } : {}) }).sort({ createdAt: -1 }).limit(1000).toArray();
    const analysisFilter = open ? { $or: [...apps.map(app => ({ candidateId: app.candidateId, jobId: app.jobId })), ...(requestedId ? [{ _id: requestedId }] : [])] } : {};
    const done = open && !apps.length && !requestedId ? [] : await analyses().find({ status: "COMPLETED", ...analysisFilter }, { projection: { extractedProfile: 0 } }).sort({ createdAt: -1 }).limit(2000).toArray();
    const candidateIds = [...new Set([...apps.map(a => a.candidateId.toHexString()), ...done.map(a => a.candidateId.toHexString())])].map(id => new ObjectId(id));
    const jobIds = [...new Set([...apps.map(a => a.jobId.toHexString()), ...done.map(a => a.jobId.toHexString())])].map(id => new ObjectId(id));
    const [people, roles] = await Promise.all([
      candidates().find({ _id: { $in: candidateIds } }, { projection: candidateProjection }).toArray(),
      jobs().find({ _id: { $in: jobIds } }).toArray(),
    ]);
    const person = new Map(people.map(p => [p._id.toHexString(), p])), role = new Map(roles.map(j => [j._id.toHexString(), j]));
    const analysisById = new Map(done.map(a => [a._id.toHexString(), a]));
    const latest = new Map<string, CvAnalysis>();
    for (const a of done) { const key = a.candidateId.toHexString() + "|" + a.jobId.toHexString(); if (!latest.has(key)) latest.set(key, a); }
    const applied = new Set<string>(), rows: Record<string, unknown>[] = [];
    for (const app of apps) {
      const key = app.candidateId.toHexString() + "|" + app.jobId.toHexString();
      applied.add(key);
      const c = person.get(app.candidateId.toHexString()) ?? (app.candidateSnapshot as Partial<Candidate> | undefined) ?? {};
      const a = (app.cvAnalysisId && analysisById.get(app.cvAnalysisId.toHexString())) || latest.get(key) || (app.scoreSnapshot as Partial<CvAnalysis> | undefined);
      const at = app.submittedAt ?? app.createdAt;
      rows.push({ id: app.applicationId, source: "application", ...boardRow(c, role.get(app.jobId.toHexString()), a, actor),
        noticePeriod: app.applicationDetails?.noticePeriod || str(c.noticePeriod), joiningAvailability: app.applicationDetails?.availability || app.applicationDetails?.joiningPreference || "",
        stage: (SUBMITTED_STATUSES as readonly string[]).includes(app.status) ? "Submitted" : "Incomplete", status: app.status,
        hrStatus: (HR_STATUSES as readonly string[]).includes(app.hrStatus) ? app.hrStatus : "Not Forwarded",
        updatedByHrOn: app.hrUpdatedAt ? formatDate(app.hrUpdatedAt) + ", " + formatTime(app.hrUpdatedAt) + (app.hrUpdatedBy ? " by " + app.hrUpdatedBy : "") : "",
        whyInterested: str(app.whyInterested), applicationDetails: app.applicationDetails ?? null, notes: str(app.notes),
        hrForward: app.hrForward?.forwardedAt ? app.hrForward : null, appliedAt: at, appliedOn: formatDate(at), appliedTime: formatTime(at) });
    }
    const seen = new Set<string>();
    for (const a of done) {
      const key = a.candidateId.toHexString() + "|" + a.jobId.toHexString();
      if (applied.has(key) || seen.has(key)) continue;
      seen.add(key);
      const c = person.get(a.candidateId.toHexString()), job = role.get(a.jobId.toHexString());
      if (!c || !job) continue;
      const at = a.analyzedAt ?? a.createdAt;
      rows.push({ id: a._id.toHexString(), source: "cv", ...boardRow(c, job, a, actor), stage: "CV Uploaded", status: "CV_UPLOADED", hrStatus: "Not Forwarded",
        updatedByHrOn: "", whyInterested: "", notes: "", appliedAt: at, appliedOn: formatDate(at), appliedTime: formatTime(at) });
    }
    rows.sort((x, y) => new Date(y.appliedAt as Date).getTime() - new Date(x.appliedAt as Date).getTime());
    res.json(rows);
  });

  async function findApplication(id: string) {
    const ref = parse(applicationRef, id);
    const app = await applications().findOne({ ...(/^[a-f\d]{24}$/i.test(ref) ? { _id: new ObjectId(ref) } : { applicationId: ref.toUpperCase() }), deletedAt: null });
    if (!app) throw new HttpError(404, "Application not found.");
    return app;
  }

  router.get("/careers/admin/applications/:id", ...read, async (req, res) => {
    parse(anyQuery, req.query);
    const app = await findApplication(String(req.params.id));
    const events = await applicationEvents().find({ applicationId: app.applicationId }).sort({ createdAt: -1 }).limit(200).toArray();
    const analysis = app.cvAnalysisId ? await analyses().findOne({ _id: app.cvAnalysisId, status: "COMPLETED" }, { projection: { createdAt: 1, updatedAt: 1 } }) : null;
    const { candidateSnapshot, scoreSnapshot, ...rest } = app;
    res.json({ application: { ...rest, candidateSnapshot, scoreSnapshot }, analysisCompletedAt: analysis?.updatedAt ?? analysis?.createdAt ?? null,
      events: events.map(({ actorId: _a, ...e }) => ({ ...e, _id: e._id.toHexString() })) });
  });

  router.patch("/careers/admin/applications/:id/status", ...auth.requirePermission("career.update"), async (req, res) => {
    parse(anyQuery, req.query);
    const body = parse(z.strictObject({ status: z.enum(APPLICATION_STATUSES), note: para(1000).optional(), changedBy: z.string().max(160).optional() }), req.body);
    const app = await findApplication(String(req.params.id));
    const by = actorName(res.locals.actor);
    const updated = await applications().findOneAndUpdate({ _id: app._id, version: app.version }, { $set: { status: body.status, updatedAt: new Date() }, $inc: { version: 1 } }, { returnDocument: "after" });
    if (!updated) throw new HttpError(409, "This application was changed by someone else. Reload and try again.");
    await applicationEvents().insertOne({ _id: new ObjectId(), applicationId: app.applicationId, oldStatus: app.status, newStatus: body.status, changedBy: by, actorId: res.locals.actor._id, note: body.note || "Status updated to " + body.status, createdAt: new Date() });
    await audit(req, "CAREER_APPLICATION_STATUS", "career", app._id.toHexString(), { status: app.status }, { status: body.status });
    res.json(updated);
  });

  router.patch("/careers/admin/applications/:id/hr", ...auth.requirePermission("career.update"), async (req, res) => {
    parse(anyQuery, req.query);
    const body = parse(hrInput, req.body);
    const app = await findApplication(String(req.params.id));
    if (!(SUBMITTED_STATUSES as readonly string[]).includes(app.status) && body.hrStatus !== "Not Forwarded") throw new HttpError(400, "This candidate has not submitted the application yet.");
    const by = actorName(res.locals.actor), now = new Date();
    const hr = await hrSettings();
    let mailPlan: { to: string[]; cc: string[]; bcc: string[]; share: string[]; note: string } | null = null;
    const set: Partial<Application> = { hrStatus: body.hrStatus, hrUpdatedAt: now, hrUpdatedBy: by, updatedAt: now };
    if (body.forward) {
      if (!hr.manualForward) throw new HttpError(403, "Manual forward to HR is turned off in Career Settings → HR & Workflow.");
      // Only addresses saved by staff in HR settings: the request cannot send a candidate's CV to any other inbox
      const wanted = new Set(body.forward.recipients);
      const chosen = hr.recipients.filter(r => r.active && wanted.has(r.email));
      if (!chosen.length) throw new HttpError(400, "Choose at least one HR recipient from Career Settings.");
      const of = (type: string) => chosen.filter(r => r.type === type).map(r => r.email);
      mailPlan = { to: of("to"), cc: of("cc"), bcc: of("bcc"), share: body.forward.share, note: body.forward.note };
      if (!mailPlan.to.length) { const first = mailPlan.cc.shift() ?? mailPlan.bcc.shift(); if (first) mailPlan.to.push(first); }
      set.hrForward = { recipients: chosen.map(r => (r.name || r.email) + (r.designation ? " (" + r.designation + ")" : "") + " <" + r.email + ">" + (r.type !== "to" ? " · " + r.type.toUpperCase() : "")),
        share: body.forward.share, note: body.forward.note, forwardedAt: now, forwardedBy: by };
    }
    const updated = await applications().findOneAndUpdate({ _id: app._id, version: app.version }, { $set: set, $inc: { version: 1 } }, { returnDocument: "after" });
    if (!updated) throw new HttpError(409, "This application was changed by someone else. Reload and try again.");
    await applicationEvents().insertOne({ _id: new ObjectId(), applicationId: app.applicationId, oldStatus: "HR: " + app.hrStatus, newStatus: "HR: " + body.hrStatus,
      changedBy: by, actorId: res.locals.actor._id, note: body.note || "HR status changed to " + body.hrStatus, createdAt: now });
    await audit(req, body.forward ? "CAREER_APPLICATION_FORWARDED" : "CAREER_APPLICATION_HR_STATUS", "career", app._id.toHexString(), { hrStatus: app.hrStatus },
      { hrStatus: body.hrStatus, ...(mailPlan ? { to: mailPlan.to, cc: mailPlan.cc, bcc: mailPlan.bcc, share: mailPlan.share } : {}) });

    const candidate = await candidates().findOne({ _id: app.candidateId });
    const job = await jobs().findOne({ _id: app.jobId });
    if (job?.status === "OPEN" && body.hrStatus === "Selected") {
      const selectedCount = await applications().countDocuments({ jobId: job._id, hrStatus: "Selected", deletedAt: null });
      if (selectedCount >= job.totalOpenings) {
        const closed = await jobs().findOneAndUpdate({ _id: job._id, status: "OPEN", version: job.version, deletedAt: null },
          { $set: { status: "CLOSED", closedAt: now, updatedAt: now }, $inc: { version: 1 } }, { returnDocument: "after" });
        if (closed) await audit(req, "CAREER_JOB_AUTO_CLOSED", "career", job._id.toHexString(), { status: "OPEN" },
          { status: "CLOSED", reason: "All openings filled", selectedCount, totalOpenings: job.totalOpenings });
      }
    }
    let email: { sent: boolean; skipped?: boolean; acceptedCount?: number; rejectedCount?: number; expectedCount?: number; error?: string } | null = null;
    if (mailPlan) {
      if (!hr.notifyHr) email = { sent: false, skipped: true };
      else {
        try {
          const analysis = app.cvAnalysisId ? await analyses().findOne({ _id: app.cvAnalysisId }) : null;
          const s = (analysis ?? app.scoreSnapshot ?? {}) as Partial<CvAnalysis>;
          const score = Math.round(Number(s.matchScore ?? 0)) || 0;
          const c = (candidate ?? app.candidateSnapshot ?? {}) as Partial<Candidate>;
          const attachments: Array<{ filename: string; content: Buffer; contentType?: string }> = [];
          let cvFileName = "";
          if (mailPlan.share.includes("Uploaded CV (Resume)") && candidate?.cv.fileId) {
            const file = await readFile(candidate.cv.fileId);
            if (file) { cvFileName = file.fileName; attachments.push({ filename: file.fileName, content: file.content, contentType: file.contentType }); }
          }
          const letter = hrForwardLetter({ applicationId: app.applicationId, forwardedBy: by, forwardedAt: now, note: mailPlan.note, share: mailPlan.share,
            candidate: { name: str(c.name) || "Candidate", email: str(c.email), phone: str(c.verifiedPhone) || str(c.phone), location: str(c.location),
              totalExperience: str(c.totalExperience), currentCompany: str(c.currentCompany), currentDesignation: str(c.currentDesignation), noticePeriod: str(c.noticePeriod),
              expectedCTC: str(c.expectedCTC), currentCTC: str(c.currentCTC), skills: strings(c.skills), linkedin: str(c.linkedin), willingToRelocate: Boolean(c.willingToRelocate) },
            job: { title: job?.title ?? "Unknown position", department: job?.department, screeningQuestions: job?.screeningQuestions ?? [] },
            analysis: { score, result: aiResultFor(score, s.eligibilityThreshold ?? job?.eligibilityThreshold, s.provider), summary: str(s.explanation), strengths: strings(s.strengths), gaps: strings(s.gaps) },
            whyInterested: str(app.whyInterested), applicationDetails: app.applicationDetails, cvFileName }, adminOrigin);
          const delivery = await sendLetter(config, mailPlan.to, letter, { cc: mailPlan.cc, bcc: mailPlan.bcc, attachments });
          const receipt = delivery && typeof delivery === "object" ? delivery as { accepted?: unknown[]; rejected?: unknown[] } : null;
          const acceptedCount = Array.isArray(receipt?.accepted) ? receipt.accepted.length : 0;
          const rejectedCount = Array.isArray(receipt?.rejected) ? receipt.rejected.length : 0;
          const expectedCount = mailPlan.to.length + mailPlan.cc.length + mailPlan.bcc.length;
          const sent = Boolean(receipt) && acceptedCount > 0 && rejectedCount === 0 && acceptedCount >= expectedCount;
          email = { sent, acceptedCount, rejectedCount, expectedCount, ...(!sent ? { error: "The mail server did not accept delivery to every selected HR recipient." } : {}) };
        } catch {
          email = { sent: false, error: "Email could not be sent" };
        }
      }
    }
    // Tell the candidate about decisions, when HR & Workflow allows it
    const workflow = ((await config_<{ hrWorkflow?: { autoSendOnStatusUpdate?: boolean; statusMessages?: Record<string, { active?: boolean }> } }>("settings")).hrWorkflow) ?? {};
    if (candidate && job && body.hrStatus !== app.hrStatus && workflow.autoSendOnStatusUpdate !== false && workflow.statusMessages?.[body.hrStatus]?.active !== false) {
      const letter = candidateStatusLetter(body.hrStatus, candidate.name ?? "Candidate", job.title, app.applicationId);
      const notify = (await siteSettings(config)).notifications;
      if (letter && candidate.email && notify.visitorEmail) void sendLetter(config, candidate.email, letter).catch(() => undefined);
      const wa = candidateStatusWhatsApp(body.hrStatus, candidate.name ?? "Candidate", job.title, app.applicationId, config.WHATSAPP_CONTACT_PHONE);
      if (wa && candidate.verifiedPhone && notify.visitorWhatsApp) void sendManaged(config, candidate.verifiedPhone, wa, "career:status", "wa.careers.status", {
        name: candidate.name ?? "Candidate", jobTitle: job.title, applicationId: app.applicationId, status: body.hrStatus,
      });
    }
    res.json({ application: { applicationId: updated.applicationId, hrStatus: updated.hrStatus, hrForward: updated.hrForward ?? null }, email,
      recipients: mailPlan ? { to: mailPlan.to, cc: mailPlan.cc, bcc: mailPlan.bcc } : null });
  });

  router.post("/careers/admin/applications/:id/notes", ...auth.requirePermission("career.update"), async (req, res) => {
    parse(anyQuery, req.query);
    const body = parse(z.strictObject({ note: para(2000).pipe(z.string().min(1, "Note cannot be empty.")), changedBy: z.string().max(160).optional() }), req.body);
    const app = await findApplication(String(req.params.id));
    const by = actorName(res.locals.actor), now = new Date();
    const notes = [app.notes, "[" + now.toISOString() + "] " + by + ": " + body.note].filter(Boolean).join("\n").slice(-50_000);
    await applications().updateOne({ _id: app._id }, { $set: { notes, updatedAt: now }, $inc: { version: 1 } });
    await applicationEvents().insertOne({ _id: new ObjectId(), applicationId: app.applicationId, oldStatus: app.status, newStatus: app.status, changedBy: by, actorId: res.locals.actor._id, note: body.note, createdAt: now });
    await audit(req, "CAREER_APPLICATION_NOTE", "career", app._id.toHexString(), undefined, { length: body.note.length });
    res.json({ message: "Note added." });
  });

  /* dashboard */
  const RANGES: Record<string, number | null> = { "7d": 7, "30d": 30, "90d": 90, "180d": 180, "365d": 365, all: null };
  router.get("/careers/admin/dashboard", ...read, async (req, res) => {
    const q = parse(z.strictObject({ range: z.enum(Object.keys(RANGES) as [string, ...string[]]).default("30d"), chart: z.enum(["daily", "weekly", "monthly"]).default("monthly"), _: z.string().max(20).optional() }), req.query);
    const now = new Date(), days = RANGES[q.range];
    const from = days ? new Date(now.getTime() - days * day) : new Date(0);
    const prevFrom = days ? new Date(from.getTime() - days * day) : null;
    const submittedIn = (w: Record<string, Date>) => ({ status: { $in: [...SUBMITTED_STATUSES] }, deletedAt: null, submittedAt: w });
    const counts = async (w: Record<string, Date>) => {
      const [pageViews, jobViews, applyClicks, cvUploads, scores, submitted] = await Promise.all([
        careerEvents().countDocuments({ type: "page_view", createdAt: w }), careerEvents().countDocuments({ type: "job_view", createdAt: w }),
        careerEvents().countDocuments({ type: "apply_click", createdAt: w }), candidates().countDocuments({ createdAt: w }),
        analyses().find({ status: "COMPLETED", createdAt: w }, { projection: { matchScore: 1, eligibilityThreshold: 1, provider: 1 } }).toArray(),
        applications().countDocuments(submittedIn(w)),
      ]);
      const tally: Record<string, number> = { Eligible: 0, "Partial Match": 0, "Not Eligible": 0 };
      for (const a of scores) tally[aiResultFor(a.matchScore, a.eligibilityThreshold, a.provider)]++;
      return { pageViews, jobViews, applyClicks, cvUploads, aiChecked: scores.length, eligible: tally.Eligible, partial: tally["Partial Match"], notEligible: tally["Not Eligible"], submitted };
    };
    const [current, previous, activeJobs] = await Promise.all([counts({ $gte: from, $lte: now }), prevFrom ? counts({ $gte: prevFrom, $lt: from }) : null,
      jobs().countDocuments({ status: "OPEN", deletedAt: null })]);
    const change = (a: number, b: number) => b ? Math.round(((a - b) / b) * 100) : a ? null : 0;
    const trends = Object.fromEntries(Object.entries(current).map(([k, v]) => [k, previous ? change(v, previous[k as keyof typeof previous]) : null]));
    const buckets: { label: string; start: Date; end: Date }[] = [];
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (q.chart === "daily") for (let i = 13; i >= 0; i--) { const s = new Date(today.getTime() - i * day); buckets.push({ label: s.toLocaleDateString("en-GB", { day: "2-digit", month: "short" }), start: s, end: new Date(s.getTime() + day) }); }
    else if (q.chart === "weekly") { const monday = new Date(today.getTime() - ((today.getDay() + 6) % 7) * day); for (let i = 7; i >= 0; i--) { const s = new Date(monday.getTime() - i * 7 * day); buckets.push({ label: s.toLocaleDateString("en-GB", { day: "2-digit", month: "short" }), start: s, end: new Date(s.getTime() + 7 * day) }); } }
    else for (let i = 5; i >= 0; i--) { const s = new Date(now.getFullYear(), now.getMonth() - i, 1); buckets.push({ label: s.toLocaleDateString("en-GB", { month: "short", year: "numeric" }), start: s, end: new Date(now.getFullYear(), now.getMonth() - i + 1, 1) }); }
    const series = await Promise.all(buckets.map(async b => {
      const w = { $gte: b.start, $lt: b.end };
      const [pageViews, applyClicks, cvUploads] = await Promise.all([careerEvents().countDocuments({ type: "page_view", createdAt: w }),
        careerEvents().countDocuments({ type: "apply_click", createdAt: w }), candidates().countDocuments({ createdAt: w })]);
      return { label: b.label, pageViews, applyClicks, cvUploads };
    }));
    const byLocation = await applications().aggregate<{ _id: string | null; count: number }>([
      { $match: submittedIn({ $gte: from, $lte: now }) },
      { $lookup: { from: "ngt_career_jobs", localField: "jobId", foreignField: "_id", as: "job" } }, { $unwind: "$job" },
      { $group: { _id: "$job.location", count: { $sum: 1 } } }, { $sort: { count: -1 } },
    ]).toArray();
    const topLocations = byLocation.slice(0, 4).map(l => ({ city: l._id || "Not set", count: l.count }));
    const others = byLocation.slice(4).reduce((n, l) => n + l.count, 0);
    if (others) topLocations.push({ city: "Others", count: others });
    const latest = await applications().find({ deletedAt: null, status: { $ne: "DRAFT" } }, { projection: { applicationId: 1, candidateSnapshot: 1, jobId: 1, scoreSnapshot: 1, status: 1, submittedAt: 1, updatedAt: 1 } })
      .sort({ updatedAt: -1 }).limit(5).toArray();
    const titles = new Map((await jobs().find({ _id: { $in: latest.map(a => a.jobId) } }, { projection: { title: 1, eligibilityThreshold: 1 } }).toArray()).map(j => [j._id.toHexString(), j]));
    const latestApplications = latest.map(a => {
      const snapshot = a.scoreSnapshot as { matchScore?: number; provider?: string } | undefined;
      const score = Math.round(Number(snapshot?.matchScore ?? 0));
      const job = titles.get(a.jobId.toHexString());
      return { id: a._id.toHexString(), applicationId: a.applicationId, name: str((a.candidateSnapshot as { name?: string } | undefined)?.name) || "Candidate",
        position: job?.title ?? "—", appliedOn: a.submittedAt ?? a.updatedAt, matchScore: score, result: aiResultFor(score, job?.eligibilityThreshold, snapshot?.provider),
        status: (SUBMITTED_STATUSES as readonly string[]).includes(a.status) ? "Completed" : "Not Applied", source: "Website" };
    });
    res.json({ range: q.range, from: days ? from : null, to: now, granularity: q.chart, activeJobs, current, trends, series, topLocations, latestApplications });
  });

  return router;
}
