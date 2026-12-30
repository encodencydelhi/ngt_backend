import { clinicInbox, clinicTopic, clinicPath, clinicConsent, clinicFollowUpSchema, parseClinicSubmission } from "./clinicIntake.ts";
import { clinicEmailJob, notifyClinicWhatsApp } from "./clinicNotifications.ts";
import { icoaConsent, icoaPaymentToken, icoaPath, icoaSubmission, icoaTopic, icoaWhatsAppConsent } from "./icoaIntake.ts";
import { notifyIcoa } from "./icoaNotifications.ts";
import { ajoBookingForms, ajoConsent, ajoConsentVersion, ajoFeeConsent, ajoFeeToken, ajoPath, ajoReference, ajoTopic, ajoVendorToken, ajoWhatsAppConsent, parseAjoSubmission } from "./ajoIntake.ts";
import { notifyAjo } from "./ajoNotifications.ts";
import { ajoAmountDue, ajoClaimFee, ajoVendorForFee } from "./ajoPayments.ts";
import {
  yogshalaClinicConsent,
  yogshalaClinicPath,
  yogshalaClinicSubmission,
  yogshalaClinicTopic,
  yogshalaClinicWhatsAppConsent,
} from "./yogshalaClinicIntake.ts";
import { notifyYogshalaClinic } from "./yogshalaClinicNotifications.ts";
import { notifyArogyaMantra } from "./arogyaMantraNotifications.ts";
import { notifyRangshala, rangshalaCode } from "./bkrNotifications.ts";
import { teamInbox, type TeamInboxKey } from "./teamInbox.ts";
import amOptions from "./arogyaMantraOptions.json" with { type: "json" };
import { sendManaged } from "./messageTemplates/delivery.ts";
import { log } from "./log.ts";
import { Router, type Request } from "express";
import { ObjectId } from "mongodb";
import { randomBytes, randomInt } from "node:crypto";
import { z } from "zod";
import { type Config, websiteOrigin } from "./env.ts";
import type { Permission, createAuth } from "./auth.ts";
import { compareSecret, packSecret, randomToken, readableReference, sha256, unpackSecret } from "./crypto.ts";
import { accountIndex, mountAccount, signIn } from "./websiteAccount.ts";
import { hmac } from "./donations.ts";
import { razorpay } from "./razorpay.ts";
import { HttpError, parse } from "./http.ts";
import { name, normalize, email, mobile, objectId, opaqueToken, pagination, pincode, text, totp, isWorldPhone, worldPhone } from "./validation.ts";
import { ip, limit } from "./rate.ts";
import { audit, database } from "./store.ts";
import { mail, sendLetter } from "./mail.ts";
import { campusType, formatInr, teamLetter, visitorLetter, type FormRecord } from "./emailTemplates.ts";
import { alertTeam, whatsappConfigured } from "./whatsapp.ts";
import { formTeamWhatsApp, formVisitorWhatsApp, otpWhatsApp } from "./whatsappMessages.ts";
import { contactPhone, siteSettings } from "./siteSettings.ts";
import { pushNotification, type NotificationType } from "./notifications.ts";
import { ayushBeforeSave, ayushDetails, ayushFeeForm, ayushProviderSchema } from "./ayushOps.ts";
import { continueUnpaid, feeEditToken, type FeeDetails, type FeeForm } from "./feeResume.ts";
import { icoaDetails, icoaFeeForm, refuseSecondMembership } from "./icoaPayments.ts";
import { festivalRegistrationSchema, festivalRegistrations, festivalTopic, filmRegistrationState, parseFestivalSubmission } from "./festivalIntake.ts";
import { currentFeePaise, ensureFormOpen } from "./formSettings.ts";
import { attendeeDecisions, buildEventMessage, festivalTeamAlert } from "./eventMessages.ts";
import { buildIhweNotifications, isIhweRow } from "./ihweMessages.ts";
import { cleanIhweFile, ihweInbox, ihweTopic } from "./ihweIntake.ts";
import { festivalDetails, festivalFeeForm, festivalLinks, parseFilmRegistration } from "./festivalPayments.ts";
import { tgmyAfterSubmit, tgmyBeforeSave, tgmyDetails, tgmyFeeForm } from "./tgmy/ops.ts";
import { tgmyEntrySchema } from "./tgmy/settings.ts";
import { boeConsent, boeConsentVersion, boeInbox, boeTopic, parseBoeSubmission } from "./boeIntake.ts";
import { loadBoeEvent } from "./boeEvent.ts";
import { initialBoeDelivery, type BoeDelivery } from "./boeNotifications.ts";
import { ihexConsent, ihexConsentVersion, ihexInbox, ihexTopic, parseIhexSubmission } from "./ihexIntake.ts";
import { loadIhexVisitDays } from "./ihexEvent.ts";
import { initialIhexDelivery, type IhexDelivery } from "./ihexNotifications.ts";
import { phweConsent, phweConsentVersion, phweInbox, phweTopic, parsePhweSubmission } from "./phweIntake.ts";
import { initialPhweDelivery, type PhweDelivery } from "./phweNotifications.ts";
import { mbmaConsent, mbmaConsentVersion, mbmaInbox, mbmaReference, mbmaTopic, parseMbmaSubmission } from "./mbmaIntake.ts";
import { initialMbmaDelivery, type MbmaDelivery } from "./mbmaNotifications.ts";
import { ngtFarmsConsent, ngtFarmsConsentVersion, ngtFarmsInbox, ngtFarmsPath, ngtFarmsReference, ngtFarmsTopic, parseNgtFarmsSubmission } from "./ngtFarmsIntake.ts";
import { initialNgtFarmsDelivery, type NgtFarmsDelivery } from "./ngtFarmsNotifications.ts";
import { icaConsent, icaInbox, icaTopic, parseIcaSubmission } from "./icaIntake.ts";
import { initialIcaDelivery, type IcaDelivery } from "./icaNotifications.ts";
import { annSewaConsent, annSewaInbox, annSewaTopic, parseAnnSewaSubmission } from "./annSewaIntake.ts";
import { initialAnnSewaDelivery, type AnnSewaDelivery } from "./annSewaNotifications.ts";
import { parseSsbsSubmission, ssbsConsentVersion, ssbsInbox, ssbsPath, ssbsReference, ssbsTopic, ssbsWhatsAppConsent } from "./ssbsIntake.ts";
import { initialSsbsDelivery, type SsbsDelivery } from "./ssbsNotifications.ts";
import { ssbsPanMask } from "./ssbsRules.ts";
import { aviralGangaConsent, aviralGangaConsentVersion, aviralGangaInbox, aviralGangaTopic, parseAviralGangaSubmission } from "./aviralGangaIntake.ts";
import { dispatchAviralGangaNotifications, initialAgDelivery, type AgDelivery } from "./aviralGangaNotifications.ts";
import { bdweConsent, bdweConsentVersion, bdweDisplayName, bdweFileAllowed, bdweInbox, bdweMultipart, bdweReference, bdweTopic, bdweWhatsAppConsent, parseBdweSubmission } from "./bdweIntake.ts";
import { initialBdweDelivery, type BdweDelivery } from "./bdweNotifications.ts";
import { savePrivateFiles, type PrivateContentType } from "./uploads.ts";
import { parseYjSubmission, yjClaim, yjConsent, yjConsentVersion, yjFileAllowed, yjFileField, yjFindClaim, yjMultipart, yjPath, yjReference, yjTopic, yjWhatsAppConsent } from "./yogshalaJobsIntake.ts";
import { notifyYj, yjRecordDelivery } from "./yogshalaJobsNotifications.ts";
import { isKathaKind, kathaAfterSubmit } from "./katha/ops.ts";

export const kindSchema = z.enum(["contact", "csr", "support", "volunteer", "member", "campus", "career", "ayush", "ayushProvider", "tgmy", "tgmyEnquiry", "tgmyUpdate", "kathaUpdate", "kathaHosting", "kathaSewa"]);
export type Kind = z.infer<typeof kindSchema>;
const minute = 60_000, hour = minute * 60, day = hour * 24;
const loopbackHosts = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const turnstileTest = { secret: "1x0000000000000000000000000000000AA", token: "XXXX.DUMMY.TOKEN.XXXX", hostname: "example.com" };
const optional = (max: number) => text(0, max).optional();
const bot = z.strictObject({ formTicket: z.string().max(190), website: z.string().max(200).default(""), turnstileToken: z.string().max(2048).optional() });
const empty = z.strictObject({});
const referencePrefix: Record<Kind, string> = { contact: "ENQ", csr: "CSR", support: "SUP", volunteer: "VOL", member: "MEM", campus: "CMP", career: "CAR", ayush: "AYM", ayushProvider: "AYP", tgmy: "TGM", tgmyEnquiry: "TGE", tgmyUpdate: "TGU", kathaUpdate: "KTU", kathaHosting: "KTH", kathaSewa: "KTS" };
const csrfActions = ["contact", "csr", "support", "volunteer", "member", "campus", "career", "ayush", "ayushProvider", "tgmy", "tgmyEnquiry", "tgmyUpdate", "kathaUpdate", "kathaHosting", "kathaSewa"] as const;
/** Student & Campus Engagement page: the programmes offered (same list as the page's dropdown) */
export const campusProgrammes = ["Workshops & Talks", "Awareness Campaigns", "Community Sewa", "Yoga & Wellness", "Environment & Cleanliness", "Arts & Culture"] as const;
const contactTopics = ["Volunteering", "Donations & Support", "CSR or partnerships", "Moksha Sewa / Last-rites assistance", "Media & Press", "General Enquiry"] as const;
const awardsContactTopics = ["Award Nomination Enquiry", "Award Attendance Enquiry", "Award Sponsorship Enquiry",
  "Award Partnership Enquiry", "Award Media Enquiry", "Awards Archive Enquiry", "General Awards Enquiry"] as const;
const bkrContactTopics = [
  "Bachchon Ki Rangshala — Host a Competition",
  "Bachchon Ki Rangshala — Student Participation",
  "Bachchon Ki Rangshala — Volunteer",
  "Bachchon Ki Rangshala — CSR Partnership",
  "Bachchon Ki Rangshala — Support Initiative",
] as const;
const arogyaMantraTopics = [
  "Arogya Mantra — Programme Registration",
  "Arogya Mantra — Enquiry",
] as const;
const contactFields = { name, email, message: text(2, 2000) };
const campusCommon = { email, city: text(2, 120), phone: mobile.optional(), details: optional(2000), consent: z.literal(true) };
// Shrimad Bhagwat Katha (handoff "Form Fields"): phone numbers are 8–15 digits once spaces, dots, dashes and brackets are
// removed, with an optional leading +. Ten-digit Indian numbers are stored with +91; anything else as +<digits>.
// Without + the number is an Indian mobile (10 digits from 6–9, optionally written with a leading 0 or 91); with + it
// carries a country code: +91 needs the same 10 digits, any other code 8–15 digits. Same rule as the public site.
export const isKathaPhone = isWorldPhone;
const kathaPhone = worldPhone;
const kathaPerson = text(2, 120).refine(value => /^\p{L}[\p{L}\p{M} .'-]*$/u.test(value) && /\p{L}.*\p{L}/u.test(value), "Use letters only");
const kathaPlace = text(2, 120).refine(value => /^\p{L}[\p{L}\p{M}\d .,'()/&-]*$/u.test(value), "Enter a city or district name");
const hasLetter = (value: string | undefined) => !value || /\p{L}/u.test(value);
const kathaWords = (min: number, max: number) => text(min, max).refine(hasLetter, "Enter words, not only numbers or symbols");
const kathaOptionalWords = (max: number) => optional(max).refine(hasLetter, "Enter words, not only numbers or symbols");
export const kathaSupport = ["Volunteer Sewa", "Local Event Support", "Institutional Partnership", "Yajman Support"] as const;
const mantraFields = {
  name, email,
  phone: mobile, city: kathaPlace,
  consent: z.literal(true), whatsappConsent: z.boolean().default(false),
};
export const mantraRegistration = z.strictObject({
  ...mantraFields, enquiryType: z.literal(arogyaMantraTopics[0]),
  interest: z.enum(amOptions.programmeInterests), mode: z.enum(amOptions.preferredFormats),
  message: optional(1000),
});
export const mantraEnquiry = z.strictObject({
  ...mantraFields, enquiryType: z.literal(arogyaMantraTopics[1]),
  subject: z.enum(amOptions.enquiryTypes), message: text(5, 1000),
});
const schemas = {
  contact: z.discriminatedUnion("enquiryType", [
    z.strictObject({ ...contactFields, enquiryType: z.enum(contactTopics), phone: mobile.optional(), consent: z.boolean().optional() }),
    z.strictObject({ ...contactFields, enquiryType: z.enum(bkrContactTopics), phone: mobile, consent: z.boolean().optional() }),
    mantraRegistration, mantraEnquiry,
    z.strictObject({
      message: contactFields.message,
      enquiryType: z.enum(awardsContactTopics),
      name,
      email,
      phone: mobile,
      consent: z.boolean().optional(),
    }),
  ]),
  csr: z.strictObject({
    // The page's dropdown options are edited in the admin (Site Pages → CSR), so any short text is accepted here.
    purpose: text(2, 120), project: text(2, 120),
    organisationName: text(2, 200).refine(value => /\p{L}/u.test(value)), organisationType: text(2, 120),
    contactName: name, workEmail: email, missionName: optional(120), location: optional(180), supportType: optional(120),
    brief: optional(2000), documentsNeeded: optional(2000), consent: z.literal(true),
  }).superRefine((data, ctx) => {
    if (data.purpose === "Request project documents" && !data.documentsNeeded) ctx.addIssue({ code: "custom", path: ["documentsNeeded"], message: "Required" });
    if (data.purpose !== "Request project documents" && data.project === "Other mission" && !data.missionName) ctx.addIssue({ code: "custom", path: ["missionName"], message: "Required" });
  }),
  support: z.strictObject({
    name, email, mobile, gender: z.enum(["Male", "Female", "Other"]), dob: z.iso.date(),
    supportType: z.literal("Individual"), fullAddress: text(5, 250), city: text(2, 100), state: text(2, 100),
    prefferedContribution: z.enum(["Time", "Financial"]), message: text(2, 2000), emailProof: opaqueToken, mobileProof: opaqueToken, consent: z.boolean().optional()
  }),
  volunteer: z.strictObject({
    firstName: name, lastName: name, email, mobile, language: optional(100), contactTime: optional(100),
    isAdult: z.literal(true), stateUt: text(2, 100), district: text(2, 120), city: text(2, 120), locality: text(2, 200), pinCode: pincode,
    preferredMission: optional(160), sewaInterests: z.array(text(1, 120)).min(1).max(30), availability: z.array(text(1, 80)).min(1).max(10),
    preferredHours: optional(120), skillsExp: optional(1000), consentAccurate: z.literal(true), consentCode: z.literal(true), consentData: z.literal(true)
  }),
  member: z.strictObject({
    firstName: name, lastName: name, email, mobile, title: optional(20), parentName: name.optional(),
    gender: optional(30), qualification: optional(150), occupation: optional(100), organisationType: optional(100), designation: optional(100),
    dob: z.iso.date().optional(), alternateMobile: mobile.optional(), address: text(5, 250), state: optional(100), country: optional(100), city: optional(100),
    pinCode: pincode, bloodGroup: optional(5), emergencyRelation: optional(80), emergencyContact: mobile.optional(),
    membership: z.enum(["1year", "3year", "lifetime"]), initiatives: z.array(text(1, 120)).max(30).optional(),
    volunteering: optional(100), networking: optional(100), interest: optional(100), monetarySupport: optional(100),
    referenceOneName: name.optional(), referenceOneMobile: mobile.optional(), referenceOneEmail: email.optional(),
    referenceTwoName: name.optional(), referenceTwoMobile: mobile.optional(), referenceTwoEmail: email.optional(),
    consent: z.boolean().optional(),
  }),
  // one form, three ways to join: an institution registers, a student joins, or a campus asks to start a chapter
  campus: z.discriminatedUnion("formType", [
    z.strictObject({
      formType: z.literal("institution"), institutionName: text(2, 200), institutionType: text(2, 120), contactPerson: name,
      programme: z.enum(campusProgrammes), groupSize: optional(60), ...campusCommon
    }),
    z.strictObject({ formType: z.literal("student"), fullName: name, institutionName: optional(200), programme: z.enum(campusProgrammes), ...campusCommon }),
    z.strictObject({ formType: z.literal("chapter"), institutionName: text(2, 200), facultyContact: name, groupSize: optional(60), ...campusCommon }),
  ]),
  // Careers page: an application for one opening, or a general profile when no opening fits
  career: z.strictObject({
    fullName: name, email, mobile, opening: text(2, 160), openingId: objectId.optional(), city: text(2, 120),
    experience: optional(60), currentRole: optional(160), resumeLink: z.literal("").or(z.url({ protocol: /^https$/ }).max(500)).optional(),
    coverNote: optional(2000), consent: z.literal(true)
  }),
  // Ayush Mitra page: a service request (or a general / group enquiry). The service names come from the page's CMS.
  // A booking or group request carries a preferred date (today to a year ahead, India time) and a half-hour slot.
  ayush: z.strictObject({
    service: text(2, 120), fullName: name, mobile, email, area: text(2, 90),
    format: z.enum(["", "Home visit", "At a clinic or venue", "Online"]).optional(),
    preferredDate: z.iso.date().optional(), preferredTime: z.string().regex(/^(0[6-9]|1\d|2[01]):(00|30)$/).optional(), notes: optional(500),
    consentShare: z.literal(true), whatsappOptIn: z.boolean().optional()
  }).superRefine((data, ctx) => {
    if (data.service === "General enquiry") return;
    const now = new Date(Date.now() + 330 * 60_000).toISOString(), today = now.slice(0, 10);
    const lastDay = new Date(Date.now() + 330 * 60_000 + 366 * 86_400_000).toISOString().slice(0, 10);
    if (!data.preferredDate) ctx.addIssue({ code: "custom", path: ["preferredDate"], message: "Required" });
    else if (data.preferredDate < today || data.preferredDate > lastDay) ctx.addIssue({ code: "custom", path: ["preferredDate"], message: "Choose a date from today to a year ahead" });
    if (!data.preferredTime) ctx.addIssue({ code: "custom", path: ["preferredTime"], message: "Required" });
    else if (data.preferredDate === today && data.preferredTime < now.slice(11, 16)) ctx.addIssue({ code: "custom", path: ["preferredTime"], message: "Choose a later time" });
  }),
  // Ayush Mitra page: a practitioner asking to join the provider network (src/secure/ayushOps.ts)
  ayushProvider: ayushProviderSchema,
  // The Grand Master of Yoga 2027: the entry form (src/secure/tgmy/settings.ts)
  tgmy: tgmyEntrySchema,
  // TGMY Championship Enquiry Form: never a registration. Email is optional.
  tgmyEnquiry: z.strictObject({
    role: z.enum(["Participant", "Partner", "Coordinator"]), fullName: name, mobile, cityState: text(2, 120),
    email: email.optional(), message: text(2, 1600), consent: z.literal(true)
  }),
  // TGMY "Get Registration Updates" before registration opens: interest only, no entry is created
  tgmyUpdate: z.strictObject({
    fullName: name, email, mobile: mobile.optional(), cityState: text(2, 120).optional(), track: z.enum(["", "adult", "junior"]).optional(),
    whatsappOptIn: z.boolean().optional(), consent: z.literal(true)
  }),
  // Katha Updates: updates only, not attendance registration. The contact is a WhatsApp number or an email address,
  // checked against the chosen channel and stored as the record's mobile or email (the other is left empty).
  kathaUpdate: z.strictObject({
    fullName: kathaPerson, city: kathaPlace, channel: z.enum(["WhatsApp", "Email"]), contact: z.string().max(254),
    consent: z.literal(true)
  }).transform((data, ctx) => {
    const { contact, ...rest } = data;
    if (data.channel === "Email") {
      const parsed = email.safeParse(contact);
      if (parsed.success) return { ...rest, email: parsed.data };
      ctx.addIssue({ code: "custom", path: ["contact"], message: "Enter a valid email address" });
    } else {
      const parsed = kathaPhone.safeParse(contact);
      if (parsed.success) return { ...rest, mobile: parsed.data };
      ctx.addIssue({ code: "custom", path: ["contact"], message: "Enter a valid WhatsApp number" });
    }
    return z.NEVER;
  }),
  // Hosting Enquiry: never a booking
  kathaHosting: z.strictObject({
    fullName: kathaPerson, mobile: kathaPhone, cityDistrict: kathaPlace, group: kathaOptionalWords(120),
    preferredDates: optional(120), venue: kathaOptionalWords(160), request: kathaWords(10, 1500), consent: z.literal(true)
  }),
  // Sewa Interest: never assigns a role
  kathaSewa: z.strictObject({
    fullName: kathaPerson, mobile: kathaPhone, city: kathaPlace, support: z.enum(kathaSupport),
    organisation: kathaOptionalWords(120), email: email.optional(), availability: kathaOptionalWords(1500), consent: z.literal(true)
  }),
};
const kindInbox: Partial<Record<Kind, TeamInboxKey>> = {
  csr: "CSR_TEAM_EMAIL", support: "SUPPORT_TEAM_EMAIL", volunteer: "VOLUNTEER_TEAM_EMAIL", member: "MEMBER_TEAM_EMAIL", campus: "CAMPUS_TEAM_EMAIL",
  career: "CAREER_TEAM_EMAIL", ayush: "AYUSH_TEAM_EMAIL", ayushProvider: "AYUSH_TEAM_EMAIL",
};
/** Which team mailbox a form belongs to. Event forms stored as contact records have their own. */
function inboxOf(row: FormRow): TeamInboxKey {
  if (isFestivalEntry(row)) return "AFF_TEAM_EMAIL";
  if (isIhweRow(row)) return "IHWE_TEAM_EMAIL";
  if (awardsContactTopics.some(topic => topic === row.data.enquiryType)) return "AWARDS_TEAM_EMAIL";
  return kindInbox[row.kind] ?? "CONTACT_TEAM_EMAIL";
}
type FormRow = {
  _id: ObjectId; kind: Kind; reference: string; name: string; email: string; mobile?: string; data: Record<string, unknown>;
  status: "NEW" | "IN_PROGRESS" | "CLOSED"; notes: string; version: number; createdAt: Date; updatedAt: Date;
  deletedAt: Date | null; deletedBy?: ObjectId | null; updatedBy?: ObjectId; emailProofDigest?: string; mobileProofDigest?: string;
  fileIds?: ObjectId[];
  encryptedScreenerPassword?: string;
  /** Swachh & Swasth Bharat Donation Interest above the PAN limit: the PAN, encrypted; the record keeps only data.panMask */
  protectedPan?: string;
  boeRequest?: string; boePayload?: string; boePhoneDate?: string; boeEmailDate?: string;
  boeDelivery?: BoeDelivery;
  ihexRequest?: string; ihexPayload?: string;
  ihexDelivery?: IhexDelivery;
  phweRequest?: string; phwePayload?: string;
  phweDelivery?: PhweDelivery;
  mbmaRequest?: string; mbmaPayload?: string;
  mbmaDelivery?: MbmaDelivery;
  ngtfRequest?: string; ngtfPayload?: string;
  ngtfDelivery?: NgtFarmsDelivery;
  icoaRequest?: string; icoaPayload?: string;
  ajoRequest?: string; ajoPayload?: string; ajoFeeVendor?: ObjectId;
  /** The Yogshala Jobs: the request fingerprint (the idempotency claim is in ngt_yj_requests) and a concern report's encrypted text */
  yjPayload?: string; protectedConcern?: string;
  yogshalaRequest?: string; yogshalaPayload?: string;
  icaRequest?: string; icaPayload?: string;
  icaDelivery?: IcaDelivery;
  clinicRequest?: string; clinicPayload?: string; clinicEmail?: ReturnType<typeof clinicEmailJob>; clinicTeamEmail?: ReturnType<typeof clinicEmailJob>; clinicFollowUpEmail?: ReturnType<typeof clinicEmailJob>;
  annSewaRequest?: string; annSewaPayload?: string;
  annSewaDelivery?: AnnSewaDelivery;
  ssbsRequest?: string; ssbsPayload?: string;
  ssbsDelivery?: SsbsDelivery;
  agRequest?: string; agPayload?: string;
  agDelivery?: AgDelivery;
  bdweRequest?: string; bdwePayload?: string;
  bdweDelivery?: BdweDelivery;
};
type Otp = { _id: string; destination: string; codeHash: string; attempts: number; sentAt: Date; expiresAt: Date; proofDigest?: string; verifiedAt?: Date };
const forms = () => database().collection<FormRow>("ngt_public_intake");
const otp = () => database().collection<Otp>("ngt_public_otp");
const dedup = () => database().collection<{ _id: string; formId: ObjectId; expiresAt: Date }>("ngt_intake_dedup");
function duplicate(error: unknown) { return Boolean(error && typeof error === "object" && "code" in error && error.code === 11000); }
const isFestivalEntry = (row: FormRow) => row.kind === "contact" && row.data.enquiryType === festivalTopic;
/** IHWE 2027 bell titles, by the handoff's form id */
const ihweFormTitles: Record<string, string> = {
  stall: "stall booking enquiry", visitor: "visitor registration", partner: "partnership enquiry",
  buyer: "Buyer–Seller Meet request", group: "group visit enquiry", general: "general enquiry", delegate: "delegate registration",
  abstract: "abstract submission", award: "award nomination"
};
const festivalInbox = "/film-festival-submissions";

export async function formIndexes() {
  await Promise.all([
    forms().createIndex({ kind: 1, deletedAt: 1, createdAt: -1 }),
    forms().createIndex({ reference: 1 }, { unique: true }),
    forms().createIndex({ boeRequest: 1 }, { unique: true, sparse: true }),
    forms().createIndex({ ihexRequest: 1 }, { unique: true, sparse: true }),
    forms().createIndex({ phweRequest: 1 }, { unique: true, sparse: true }),
    forms().createIndex({ mbmaRequest: 1 }, { unique: true, sparse: true }),
    forms().createIndex({ ngtfRequest: 1 }, { unique: true, sparse: true }),
    forms().createIndex({ icoaRequest: 1 }, { unique: true, sparse: true }),
    forms().createIndex({ ajoRequest: 1 }, { unique: true, sparse: true }),
    forms().createIndex({ yogshalaRequest: 1 }, { unique: true, sparse: true }),
    forms().createIndex({ icaRequest: 1 }, { unique: true, sparse: true }),
    forms().createIndex({ clinicRequest: 1 }, { unique: true, sparse: true }),
    forms().createIndex({ annSewaRequest: 1 }, { unique: true, sparse: true }),
    forms().createIndex({ ssbsRequest: 1 }, { unique: true, sparse: true }),
    forms().createIndex({ agRequest: 1 }, { unique: true, sparse: true }),
    forms().createIndex({ bdweRequest: 1 }, { unique: true, sparse: true }),
    forms().createIndex({ boePhoneDate: 1 }, { unique: true, sparse: true }),
    forms().createIndex({ boeEmailDate: 1 }, { unique: true, sparse: true }),
    forms().createIndex({ emailProofDigest: 1 }, { unique: true, sparse: true }),
    forms().createIndex({ mobileProofDigest: 1 }, { unique: true, sparse: true }),
    festivalRegistrations().createIndex({ reference: 1 }, { unique: true, partialFilterExpression: { active: true } }),
    accountIndex(),
    otp().createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    database().collection("ngt_turnstile_tokens").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    otp().createIndex({ proofDigest: 1 }, { sparse: true }),
    dedup().createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
  ]);
}

export const csvCell = (value: unknown) => '"' + String(value ?? "").replace(/^[\s\uFEFF]*[=+\-@]/, match => "'" + match).replace(/"/g, '""') + '"';

export function turnstileAccepted(mode: string, result: { success: boolean; action?: string; hostname?: string }, kind: Kind | "login", hostname: string) {
  return result.success && (mode !== "production" || (result.action === kind && result.hostname === hostname));
}

const OTP_SUBJECT = "NGT verification code";
const otpText = (code: string) => "Your verification code is " + code + ". It expires in five minutes.";
export async function deliverPublicOtp(config: Config, kind: "email" | "mobile", address: string, code: string) {
  if (config.NODE_ENV !== "production") {
    if (config.NODE_ENV !== "development") return;
    log.info({ event: "dev_otp", channel: kind, developmentCode: code });
    // With mail set up in the local .env the code also arrives by email, as on the live site; without it the log has the code
    if (kind === "email" && config.SMTP_HOST && config.SMTP_FROM) {
      await mail(config, address, OTP_SUBJECT, otpText(code)).catch(() => log.warn({ event: "dev_otp_not_emailed" }));
    }
    return;
  }
  if (kind === "email") {
    try { await mail(config, address, OTP_SUBJECT, otpText(code)); }
    catch { throw new HttpError(503, "Email verification temporarily unavailable"); }
    return;
  }
  if (!whatsappConfigured(config)) throw new HttpError(503, "WhatsApp verification is not configured");
  if (!await sendManaged(config, address, otpWhatsApp(code), "otp", "wa.careers.otp", { otp: code })) throw new HttpError(503, "WhatsApp verification temporarily unavailable");
}

/**
 * Start-up self-check, written to the server log only: is TURNSTILE_SECRET accepted by Cloudflare and is
 * Cloudflare reachable from this host? A made-up token is sent, so a good secret answers
 * "invalid-input-response" and a bad one "invalid-input-secret". The secret itself is never logged.
 */
export async function turnstileSelfCheck(config: Config) {
  if (!config.TURNSTILE_SECRET || !config.TURNSTILE_VERIFY_URL) {
    log.warn({ event: "turnstile_selfcheck", result: "not_configured" });
    return;
  }
  const secret = config.TURNSTILE_SECRET;
  const shape = { length: secret.length, trimmed: secret === secret.trim(), quoted: /^["']|["']$/.test(secret), testKey: /^[123]x0{20,}/.test(secret) };
  try {
    const res = await fetch(config.TURNSTILE_VERIFY_URL, {
      method: "POST", body: new URLSearchParams({ secret, response: "selfcheck" }), redirect: "error", signal: AbortSignal.timeout(10_000),
    });
    const body = await res.json().catch(() => ({})) as { "error-codes"?: string[] };
    const codes = body["error-codes"] ?? [];
    const result = codes.includes("invalid-input-secret") || codes.includes("missing-input-secret") ? "secret_rejected"
      : codes.includes("invalid-input-response") || codes.includes("timeout-or-duplicate") ? "secret_ok"
        : shape.testKey ? "test_key_in_use" : "unexpected";
    log[result === "secret_ok" ? "info" : "error"]({ event: "turnstile_selfcheck", result, status: res.status, codes, verifyHost: new URL(config.TURNSTILE_VERIFY_URL).host, secret: shape });
  } catch (error) {
    log.error({ event: "turnstile_selfcheck", result: "unreachable", error: error instanceof Error ? `${error.name}: ${error.message}` : String(error), verifyHost: new URL(config.TURNSTILE_VERIFY_URL).host, secret: shape });
  }
}

export function createForms(config: Config, auth: ReturnType<typeof createAuth>) {
  const router = Router(), key = config.ACCESS_TOKEN_KEY;

  // A festival screener password is never part of a record view; reviewers reveal it on its own (audited) action.
  function show(row: FormRow, detail = false) {
    return {
      id: row._id, reference: row.reference, name: row.name, email: row.email, mobile: row.mobile,
      status: row.status, notes: row.notes, version: row.version, createdAt: row.createdAt, deletedAt: row.deletedAt,
      ...((row.data?.enquiryType === icaTopic || row.data?.enquiryType === icoaTopic || row.data?.enquiryType === ajoTopic || row.data?.enquiryType === yjTopic || row.data?.enquiryType === ssbsTopic || row.data?.enquiryType === annSewaTopic || row.data?.enquiryType === yogshalaClinicTopic || row.data?.enquiryType === clinicTopic) && { requestType: row.data.requestType }),
      ...(detail && { data: (row.boeDelivery || row.ihexDelivery || row.phweDelivery || row.mbmaDelivery || row.ngtfDelivery || row.ssbsDelivery || row.agDelivery || row.bdweDelivery)
        ? { ...row.data, ...Object.fromEntries(Object.entries(row.boeDelivery ?? row.ihexDelivery ?? row.phweDelivery ?? row.mbmaDelivery ?? row.ngtfDelivery ?? row.ssbsDelivery ?? row.agDelivery ?? row.bdweDelivery ?? {})
          .map(([channel, delivery]) => [channel + "Delivery", delivery.state])) }
        : row.data?.enquiryType === clinicTopic ? { ...row.data, visitorEmailDelivery: row.clinicEmail?.state, staffEmailDelivery: row.clinicTeamEmail?.state,
          clinicFollowUpEmailDelivery: row.clinicFollowUpEmail?.state } : row.data, files: row.fileIds ?? [], ...(row.encryptedScreenerPassword && { hasScreenerPassword: true }), ...(row.protectedPan && { hasPan: true }), ...(row.protectedConcern && { hasProtectedConcern: true }) }) };
  }

  function origin(req: Request) {
    const value = req.get("Origin");
    if (!value || !config.CORS_ORIGINS.includes(value)) throw new HttpError(403, "Request origin denied");
    return value;
  }

  /** Silent bot drop: the client only sees 204, the reason goes to the server log (no personal data). */
  function timed(req: Request, kind: Kind | "login", ticket: string, honeypot?: string) {
    const host = origin(req), [timestamp, nonce, signature] = ticket.split(".");
    const elapsed = Date.now() - Number(timestamp);
    const reason = honeypot ? "honeypot_filled"
      : !/^\d{13}$/.test(timestamp ?? "") || !opaqueToken.safeParse(nonce).success || !signature ? "ticket_malformed"
      : !compareSecret(hmac(key, "form:" + kind + ":" + host + ":" + timestamp + ":" + nonce), signature) ? "ticket_signature"
        : elapsed > hour ? "ticket_expired" : null;
    if (reason) log.warn({ event: "form_dropped", kind, reason, requestId: req.get("X-Request-Id") ?? undefined });
    return !reason;
  }

  async function captcha(req: Request, kind: Kind | "login", value?: string, validatedTicket?: string) {
    if (!(await siteSettings(config)).forms.turnstile) return;
    if (!config.TURNSTILE_SECRET) {
      if (config.NODE_ENV === "production") throw new HttpError(503, "Form verification is temporarily unavailable");
      return;
    }
    if (!value) throw new HttpError(400, "Form verification required");
    const body = new URLSearchParams({ secret: config.TURNSTILE_SECRET, response: value, remoteip: ip(req) });
    try {
      const result = await fetch(config.TURNSTILE_VERIFY_URL!, { method: "POST", body, redirect: "error", signal: AbortSignal.timeout(10_000) });
      // Cloudflare answers 400 with error codes for a bad secret or token: read them instead of failing blind
      const verified = z.object({
        success: z.boolean(), hostname: z.string().optional(), action: z.string().optional(),
        "error-codes": z.array(z.string()).optional(),
      }).parse(await result.json().catch(() => ({})));
      const codes = verified["error-codes"] ?? [];
      if (codes.some(code => code === "invalid-input-secret" || code === "missing-input-secret")) {
        // A server setting, not the visitor: TURNSTILE_SECRET does not belong to the site key the website uses
        log.error({ event: "turnstile_secret_rejected", kind, codes });
        throw new Error("Verification secret rejected");
      }
      if (!verified.success) {
        log.warn({ event: "turnstile_failed", kind, codes });
        throw new HttpError(400, "Form verification failed. Please try again.");
      }
      const hostname = new URL(origin(req)).hostname;
      if (!turnstileAccepted(config.NODE_ENV, verified, kind, hostname)) {
        log.warn({ event: "turnstile_mismatch", kind, action: verified.action, hostname: verified.hostname });
        throw new HttpError(400, "Form verification failed");
      }
      // The official local test widget issues the same dummy token for every challenge. In that
      // fixture, the validated signed ticket identifies the challenge. Live tokens are claimed globally.
      const fixtureNonce = validatedTicket?.split(".")[1];
      const localFixture = fixtureNonce
        && config.NODE_ENV !== "production"
        && loopbackHosts.has(config.HOST)
        && loopbackHosts.has(hostname)
        && config.TURNSTILE_SECRET === turnstileTest.secret
        && value === turnstileTest.token
        && verified.hostname === turnstileTest.hostname;
      const claim = localFixture ? "turnstile:fixture:" + fixtureNonce : value;
      try {
        await database().collection<{ _id: string; expiresAt: Date }>("ngt_turnstile_tokens")
          .insertOne({ _id: sha256(claim), expiresAt: new Date(Date.now() + (localFixture ? hour : 10 * minute)) });
      } catch (error) {
        if (duplicate(error)) throw new HttpError(400, "Form verification already used. Please verify again.");
        throw error;
      }
    } catch (error) {
      if (error instanceof HttpError) throw error;
      if (!(error instanceof Error && error.message === "Verification secret rejected")) {
        log.error({ event: "turnstile_unreachable", kind, error: error instanceof Error ? error.message : String(error) });
      }
      throw new HttpError(503, "Form verification temporarily unavailable");
    }
  }

  // A form switched off in Settings → Website Forms accepts nothing until it is switched on again.
  async function ensureOpen(kind: Kind) {
    if (!(await siteSettings(config)).forms[kind]) throw new HttpError(403, "This form is not accepting submissions right now. Please contact us by phone or email.");
  }

  router.get("/forms/:kind/ticket", async (req, res) => {
    const { kind } = parse(z.strictObject({ kind: z.union([kindSchema, z.literal("login")]) }), req.params);
    parse(empty, req.query);
    if (kind !== "login") await ensureOpen(kind);
    const hostname = origin(req), stamp = Date.now(), nonce = randomToken();
    res.json({ formTicket: stamp + "." + nonce + "." + hmac(key, "form:" + kind + ":" + hostname + ":" + stamp + ":" + nonce), turnstileRequired: (await siteSettings(config)).forms.turnstile });
  });

  for (const [endpoint, registration] of [["enquiries", false], ["registrations", true]] as const) {
    router.post("/boe/2027/" + endpoint, async (req, res) => {
      parse(empty, req.query);
      if (!req.is("application/json")) throw new HttpError(415, "Send the form as JSON");
      const body = parse(z.strictObject({ guard: bot, fields: z.unknown() }), req.body);
      if (!timed(req, "contact", body.guard.formTicket, body.guard.website)) { res.sendStatus(204); return; }
      const { event, visitDates, consent } = await loadBoeEvent();
      const input = parseBoeSubmission(body.fields, registration, visitDates);
      const boeRequest = hmac(key, "boe:request:" + input.idempotencyKey);
      const boePayload = hmac(key, JSON.stringify([input.screen, input.data]));
      const respond = (row: FormRow, created: boolean) => {
        if (row.boePayload !== boePayload) throw new HttpError(409, "This submission has already been used. Start a new form.");
        res.status(created ? 201 : 200).json({
          success: true, data: registration
            ? { visitor_id: row.reference, visit_date: row.data.visit_date }
            : { reference: row.reference }
        });
      };
      const prior = await forms().findOne({ boeRequest });
      if (prior) { respond(prior, false); return; }
      await ensureOpen("contact");
      await limit(req, "boe:ip:hour", ip(req), 15, hour);
      await limit(req, "boe:ip:day", ip(req), 40, day);
      await captcha(req, "contact", body.guard.turnstileToken, body.guard.formTicket);
      const boePhoneDate = registration ? hmac(key, "boe:phone:" + input.mobile + ":" + input.visitDate) : undefined;
      const boeEmailDate = registration ? hmac(key, "boe:email:" + input.email + ":" + input.visitDate) : undefined;
      const _id = new ObjectId(), now = new Date();
      const reference = "BOE-" + (registration ? "VIS" : "ENQ") + "-2027-" + randomBytes(6).toString("hex").toUpperCase();
      const settings = await siteSettings(config);
      const row: FormRow = {
        _id, kind: "contact", reference, name: input.name, email: input.email, mobile: input.mobile, boeRequest, boePayload,
        ...(boePhoneDate && { boePhoneDate }), ...(boeEmailDate && { boeEmailDate }),
        data: {
          ...input.data, enquiryType: boeTopic, screen: input.screen, requestType: input.requestType, messageId: input.messageId,
          consentAt: now.toISOString(), consentVersion: consent === boeConsent ? boeConsentVersion : boeConsentVersion + "-edited", consentWording: consent,
          // Kept as they were at submission, for messages that go out or are retried later
          expoDates: event.dates, expoVenue: event.venue, expoPhone: event.phone, expoEmail: event.email,
        },
        boeDelivery: initialBoeDelivery(config, settings.notifications, input, now),
        status: "NEW", notes: "", version: 0, createdAt: now, updatedAt: now, deletedAt: null,
      };
      try { await forms().insertOne(row); }
      catch (error) {
        if (!duplicate(error)) throw error;
        const existing = await forms().findOne({ boeRequest });
        if (existing) { respond(existing, false); return; }
        if (registration && await forms().findOne({ $or: [{ boePhoneDate }, { boeEmailDate }] })) {
          throw new HttpError(409, "A registration already exists for these contact details and date. Call the Expo helpdesk to recover your visitor ID.");
        }
        throw error;
      }
      await audit(req, "FORM_SUBMITTED", "contact", _id.toHexString(), undefined, { reference });
      void pushNotification({
        type: "ENQUIRY", title: "New BOE 2027 " + input.requestType, team: boeTopic, message: reference,
        link: boeInbox + "?open=" + _id.toHexString(), permission: "contact.read", entity: { collection: "forms", id: _id },
      });
      respond(row, true);
    });
  }

  router.post("/ihex/2027/submissions", async (req, res) => {
    parse(empty, req.query);
    if (!req.is("application/json")) throw new HttpError(415, "Send the form as JSON");
    const body = parse(z.strictObject({ guard: bot, fields: z.unknown() }), req.body);
    if (!timed(req, "contact", body.guard.formTicket, body.guard.website)) { res.sendStatus(204); return; }
    const input = parseIhexSubmission(body.fields, await loadIhexVisitDays());
    const ihexRequest = hmac(key, "ihex:request:" + input.idempotencyKey);
    const ihexPayload = hmac(key, JSON.stringify([input.screen, input.data]));
    const respond = (row: FormRow, created: boolean) => {
      if (row.ihexPayload !== ihexPayload) throw new HttpError(409, "This submission has already been used. Start a new form.");
      res.status(created ? 201 : 200).json({ success: true, data: { reference: row.reference, form_id: input.messageId } });
    };
    const prior = await forms().findOne({ ihexRequest });
    if (prior) { respond(prior, false); return; }
    await ensureOpen("contact");
    await limit(req, "ihex:ip:hour", ip(req), 15, hour);
    await limit(req, "ihex:ip:day", ip(req), 40, day);
    await captcha(req, "contact", body.guard.turnstileToken, body.guard.formTicket);
    const _id = new ObjectId(), now = new Date();
    const reference = "IHEX-2027-" + randomBytes(6).toString("hex").toUpperCase();
    const settings = await siteSettings(config);
    const row: FormRow = {
      _id, kind: "contact", reference, name: input.name, email: input.email, mobile: input.mobile, ihexRequest, ihexPayload,
      data: {
        ...input.data,
        enquiryType: ihexTopic,
        screen: input.screen,
        requestType: input.requestType,
        messageId: input.messageId,
        ...(input.sourceCta && { sourceCta: input.sourceCta }),
        consentAt: now.toISOString(),
        consentVersion: ihexConsentVersion,
        consentWording: ihexConsent,
      },
      ihexDelivery: initialIhexDelivery(config, settings.notifications, input, now),
      status: "NEW", notes: "", version: 0, createdAt: now, updatedAt: now, deletedAt: null,
    };
    try { await forms().insertOne(row); }
    catch (error) {
      if (!duplicate(error)) throw error;
      const existing = await forms().findOne({ ihexRequest });
      if (existing) { respond(existing, false); return; }
      throw error;
    }
    await audit(req, "FORM_SUBMITTED", "contact", _id.toHexString(), undefined, { reference });
    void pushNotification({
      type: "ENQUIRY", title: "New IHEX 2027 " + input.requestType, team: ihexTopic, message: reference,
      link: ihexInbox + "?open=" + _id.toHexString(), permission: "contact.read", entity: { collection: "forms", id: _id },
    });
    respond(row, true);
  });

  router.post("/icoa/submissions", async (req, res) => {
    parse(empty, req.query);
    if (!req.is("application/json")) throw new HttpError(415, "Send the form as JSON");
    const body = parse(z.strictObject({ guard: bot, fields: z.unknown() }), req.body);
    if (!timed(req, "contact", body.guard.formTicket, body.guard.website)) { res.sendStatus(204); return; }

    const submitted = icoaSubmission.safeParse(body.fields);
    if (!submitted.success) {
      const fieldErrors = [...new Set(submitted.error.issues.flatMap(({ path }) =>
        path[0] === "values" && typeof path[1] === "string" ? [path[1]] : path[0] === "consent" ? ["consent"] : [],
      ))];
      res.status(400).json({ success: false, message: "Check the information in the form and try again.", fieldErrors });
      return;
    }
    const { form, idempotencyKey, definition, name, email, mobile, data, whatsappOptIn } = submitted.data;
    const icoaRequest = hmac(key, "icoa:request:" + idempotencyKey);
    const icoaPayload = hmac(key, JSON.stringify([form, name, email, mobile, data, whatsappOptIn]));
    const membership = form === "membership", amountPaise = await currentFeePaise("icoaMembership");
    /** Only the browser that sent this very application (also when it repeats the request) may change its details */
    function answer(reference: string, status: 200 | 201, own: boolean) {
      res.status(status).json({
        data: {
          reference, form,
          ...(membership && {
            token: icoaPaymentToken(config, reference), amountPaise,
            onlineAvailable: config.ICOA_PAYMENTS_ENABLED && razorpay(config).configured,
            ...(own && { editToken: feeEditToken(config, reference) }),
          }),
        }
      });
    }
    function respond(row: FormRow, created: boolean) {
      if (row.deletedAt || row.icoaPayload !== icoaPayload) throw new HttpError(409, "Start a new form to submit these details.");
      answer(row.reference, created ? 201 : 200, true);
    }
    const prior = await forms().findOne({ icoaRequest });
    if (prior) { respond(prior, false); return; }

    await ensureOpen("contact");
    if (membership) await ensureFormOpen("icoaMembership");
    await limit(req, "icoa:submission:hour", ip(req), 15, hour);
    await limit(req, "icoa:submission:day", ip(req), 40, day);
    await captcha(req, "contact", body.guard.turnstileToken, body.guard.formTicket);
    if (membership) {
      // the same person again: a member is not charged twice, and an unpaid application continues
      await refuseSecondMembership(name, email);
      const continued = await continueUnpaid(req, icoaFeeForm, icoaDetails(submitted.data));
      if (continued) { answer(continued, 200, false); return; }
    }
    const _id = new ObjectId(), now = new Date();
    const reference = readableReference(definition.prefix, _id.toHexString(), now).slice(4);
    const row: FormRow = {
      _id, kind: "contact", reference, name, email, mobile, icoaRequest, icoaPayload,
      data: {
        ...data, form, enquiryType: icoaTopic, requestType: definition.name, sourcePage: icoaPath, consent: true,
        consentAt: now.toISOString(), consentVersion: "icoa-v1", consentWording: icoaConsent, whatsappOptIn,
        ...(whatsappOptIn && { whatsappConsentAt: now.toISOString(), whatsappConsentVersion: "icoa-wa-v1", whatsappConsentWording: icoaWhatsAppConsent }),
        ...(membership && { paymentStatus: "NOT_STARTED", membershipStatus: "APPLICATION_RECEIVED" }),
      },
      status: "NEW", notes: "", version: 0, createdAt: now, updatedAt: now, deletedAt: null,
    };
    try { await forms().insertOne(row); }
    catch (error) {
      if (!duplicate(error)) throw error;
      const existing = await forms().findOne({ icoaRequest });
      if (!existing) throw error;
      respond(existing, false);
      return;
    }
    await audit(req, "ICOA_SUBMISSION_CREATED", "contact", _id.toHexString(), undefined, { form, reference });
    notifyIcoa(config, row, {
      subject: ({
        membership: "ICOA membership application received", partnership: "Research and partnership enquiry received",
        learning: "Member support request received", trade: "Industry and trade enquiry received", general: "General ICOA enquiry received",
      })[form],
      next: membership ? "Your application has been saved. Membership is activated after verified payment of the one-time lifetime fee." : definition.next,
      membership, amountPaise, teamTitle: "New " + definition.name,
    });
    respond(row, true);
  });

  // AcharyaJiOnline.com (/activities/missions/acharyaji-online): the eight handoff forms (src/secure/ajoIntake.ts).
  // Validated and saved first; only then is the server reference AJO-FLOW-YYYY-NNNNNN given and the messages sent.
  // The fee form must name a live provider application and its registered mobile; it opens the fee record
  // that src/secure/ajoPayments.ts takes to the online checkout. One fee record per application.
  router.post("/acharyaji-online/submissions", async (req, res) => {
    parse(empty, req.query);
    if (!req.is("application/json")) throw new HttpError(415, "Send the form as JSON");
    const body = parse(z.strictObject({ guard: bot, fields: z.unknown() }), req.body);
    if (!timed(req, "contact", body.guard.formTicket, body.guard.website)) { res.sendStatus(204); return; }
    const parsed = parseAjoSubmission(body.fields);
    if (!parsed.ok) { res.status(400).json({ success: false, message: "Check the information in the form and try again.", fieldErrors: parsed.fieldErrors }); return; }
    const { form, idempotencyKey, definition, name, email, mobile, data, whatsappOptIn } = parsed.value;
    const ajoRequest = hmac(key, "ajo:request:" + idempotencyKey);
    const ajoPayload = hmac(key, JSON.stringify([form, name, email, mobile, data, whatsappOptIn]));
    const onlineAvailable = config.AJO_PAYMENTS_ENABLED && razorpay(config).configured;
    async function respond(row: FormRow, created: boolean) {
      if (row.deletedAt) throw new HttpError(409, "Start a new form to submit these details.");
      if (row.ajoRequest === ajoRequest && row.ajoPayload !== ajoPayload) throw new HttpError(409, "Start a new form to submit these details.");
      const fee = row.data.form === "fee";
      res.status(created ? 201 : 200).json({ data: { reference: row.reference, form: row.data.form,
        ...(row.data.form === "vendor" && { vendorToken: ajoVendorToken(config, row.reference) }),
        ...(fee && { token: ajoFeeToken(config, row.reference), vendorRef: row.data.vendorRef, amountPaise: await ajoAmountDue(row), onlineAvailable,
          status: row.data.paymentStatus ?? "NOT_STARTED" }),
      } });
    }
    const prior = await forms().findOne({ ajoRequest });
    if (prior) { await respond(prior, false); return; }

    await ensureOpen("contact");
    if (form === "vendor") await ensureFormOpen("ajoProvider");
    await limit(req, "ajo:submission:hour", ip(req), 15, hour);
    await limit(req, "ajo:submission:day", ip(req), 40, day);
    await captcha(req, "contact", body.guard.turnstileToken, body.guard.formTicket);
    let vendor: FormRow | null = null;
    if (form === "fee") {
      await limit(req, "ajo:fee-match:hour", ip(req), 10, hour);
      vendor = await ajoVendorForFee(String(data.vendor_ref), mobile) as FormRow | null;
      if (!vendor) {
        res.status(400).json({ success: false, message: "We could not match this application reference with the registered mobile number.", fieldErrors: ["vendor_ref", "phone"] });
        return;
      }
      if (vendor.data.feeStatus === "PAID") throw new HttpError(409, "The registration fee for this application is already paid.");
    }
    const _id = new ObjectId(), now = new Date();
    if (vendor) {
      // The application already has a fee record: the provider continues with it instead of opening a second one
      const owner = await ajoClaimFee(vendor._id, _id);
      const open = owner.equals(_id) ? null : await forms().findOne({ _id: owner, deletedAt: null });
      if (open) { await respond(open, false); return; }
    }
    const reference = await ajoReference(form, now);
    const { vendor_ref: vendorRef, ...fields } = data;
    const row: FormRow = {
      _id, kind: "contact", reference, name, email, mobile, ajoRequest, ajoPayload,
      ...(vendor && { ajoFeeVendor: vendor._id }),
      data: { ...fields, form, enquiryType: ajoTopic, requestType: definition.title, queue: definition.queue, sourcePage: ajoPath,
        consent: true, consentAt: now.toISOString(), consentVersion: ajoConsentVersion, consentWording: ajoConsent, whatsappOptIn,
        ...(whatsappOptIn && { whatsappConsentAt: now.toISOString(), whatsappConsentWording: ajoWhatsAppConsent }),
        ...((form === "vendor" || form === "fee") && { feeAcknowledged: true, feeAcknowledgementWording: ajoFeeConsent(formatInr(await currentFeePaise("ajoProvider"))) }),
        ...(ajoBookingForms.has(form) && { bookingStage: "REQUESTED" }),
        ...(form === "vendor" && { providerReview: "PENDING", providerStatus: "PENDING", feeStatus: "NOT_PAID" }),
        ...(form === "fee" && { vendorRef, vendorId: vendor!._id.toHexString(), paymentStatus: "NOT_STARTED" }),
      },
      status: "NEW", notes: "", version: 0, createdAt: now, updatedAt: now, deletedAt: null,
    };
    try { await forms().insertOne(row); }
    catch (error) {
      if (!duplicate(error)) throw error;
      const existing = await forms().findOne({ ajoRequest });
      if (!existing) throw error;
      await respond(existing, false);
      return;
    }
    if (vendor) await forms().updateOne({ _id: vendor._id }, { $set: { "data.feeReference": reference, updatedAt: now }, $inc: { version: 1 } });
    await audit(req, "AJO_SUBMISSION_CREATED", "contact", _id.toHexString(), undefined, { form, reference });
    void notifyAjo(config, row, { stage: "received" });
    await respond(row, true);
  });

  router.post("/the-yogshala-clinic/submissions", async (req, res) => {
    parse(empty, req.query);
    if (!req.is("application/json")) throw new HttpError(415, "Send the form as JSON");
    const body = parse(z.strictObject({ guard: bot, fields: z.unknown() }), req.body);
    if (!timed(req, "contact", body.guard.formTicket, body.guard.website)) { res.sendStatus(204); return; }

    const submitted = yogshalaClinicSubmission.safeParse(body.fields);
    if (!submitted.success) {
      const fieldErrors = [...new Set(submitted.error.issues.flatMap(({ path }) =>
        path[0] === "values" && typeof path[1] === "string" ? [path[1]] : path[0] === "consent" ? ["consent"] : [],
      ))];
      res.status(400).json({ success: false, message: "Check the information in the form and try again.", fieldErrors });
      return;
    }

    const { form, idempotencyKey, definition, name, email, mobile, data, whatsappOptIn } = submitted.data;
    const yogshalaRequest = hmac(key, "ysc:request:" + idempotencyKey);
    const yogshalaPayload = hmac(key, JSON.stringify([form, name, email, mobile, data, whatsappOptIn]));

    function respond(row: FormRow, created: boolean) {
      if (row.deletedAt || row.yogshalaPayload !== yogshalaPayload) {
        throw new HttpError(409, "Start a new form to submit these details.");
      }
      res.status(created ? 201 : 200).json({
        data: {
          reference: row.reference,
          form,
          message: definition.next,
        },
      });
    }

    const prior = await forms().findOne({ yogshalaRequest });
    if (prior) { respond(prior, false); return; }

    await ensureOpen("contact");
    await limit(req, "ysc:submission:hour", ip(req), 15, hour);
    await limit(req, "ysc:submission:day", ip(req), 40, day);
    await captcha(req, "contact", body.guard.turnstileToken, body.guard.formTicket);

    const _id = new ObjectId(), now = new Date();
    const reference = readableReference(definition.prefix, _id.toHexString(), now).slice(4);
    const row: FormRow = {
      _id,
      kind: "contact",
      reference,
      name,
      email,
      mobile,
      yogshalaRequest,
      yogshalaPayload,
      data: {
        ...data,
        form,
        enquiryType: yogshalaClinicTopic,
        requestType: definition.name,
        sourcePage: yogshalaClinicPath,
        consent: true,
        consentAt: now.toISOString(),
        consentVersion: "ysc-v1",
        consentWording: yogshalaClinicConsent,
        whatsappOptIn,
        ...(whatsappOptIn && {
          whatsappConsentAt: now.toISOString(),
          whatsappConsentVersion: "ysc-wa-v1",
          whatsappConsentWording: yogshalaClinicWhatsAppConsent,
        }),
        appointmentStatus: "REQUEST_RECEIVED",
      },
      status: "NEW",
      notes: "",
      version: 0,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };

    try { await forms().insertOne(row); }
    catch (error) {
      if (!duplicate(error)) throw error;
      const existing = await forms().findOne({ yogshalaRequest });
      if (!existing) throw error;
      respond(existing, false);
      return;
    }

    await audit(req, "YOGSHALA_CLINIC_SUBMISSION_CREATED", "contact", _id.toHexString(), undefined, { form, reference });
    notifyYogshalaClinic(config, row, {
      subject: form === "enquiry" ? "The Yogshala Clinic — Enquiry received" : "The Yogshala Clinic — Request received",
      next: definition.next,
      teamTitle: "New " + definition.name,
    });
    respond(row, true);
  });

  router.post("/indian-folk-tribal-art/submissions", async (req, res) => {
    parse(empty, req.query);
    if (!req.is("application/json")) throw new HttpError(415, "Send the form as JSON");
    const body = parse(z.strictObject({ guard: bot, fields: z.unknown() }), req.body);
    if (!timed(req, "contact", body.guard.formTicket, body.guard.website)) { res.sendStatus(204); return; }

    const { form, idempotencyKey, definition, data } = parseIcaSubmission(body.fields);
    const { name, phone, email, ...fields } = data;
    const icaRequest = hmac(key, "ica:request:" + idempotencyKey);
    const icaPayload = hmac(key, JSON.stringify([form, data]));
    const respond = (row: FormRow, created: boolean) => {
      if (row.icaPayload !== icaPayload) throw new HttpError(409, "This submission has already been used. Start a new form.");
      res.status(created ? 201 : 200).json({ success: true, data: { reference: row.reference, form } });
    };
    const prior = await forms().findOne({ icaRequest });
    if (prior) { respond(prior, false); return; }

    await ensureOpen("contact");
    await limit(req, "ica:ip:hour", ip(req), 15, hour);
    await limit(req, "ica:ip:day", ip(req), 40, day);
    await captcha(req, "contact", body.guard.turnstileToken, body.guard.formTicket);

    const settings = await siteSettings(config);
    const _id = new ObjectId(), now = new Date();
    const reference = readableReference("ICA-" + definition.prefix, _id.toHexString(), now);
    const row: FormRow = {
      _id, kind: "contact", reference, name, email: email ?? "", mobile: phone, icaRequest, icaPayload,
      data: {
        ...fields, form, requestType: definition.title, enquiryType: icaTopic,
        consentAt: now.toISOString(), consentVersion: "ica-v1", consentWording: icaConsent,
      },
      icaDelivery: initialIcaDelivery(config, settings.notifications, { email: email ?? "", mobile: phone, data }, now),
      status: "NEW", notes: "", version: 0, createdAt: now, updatedAt: now, deletedAt: null,
    };
    try { await forms().insertOne(row); }
    catch (error) {
      if (!duplicate(error)) throw error;
      const existing = await forms().findOne({ icaRequest });
      if (!existing) throw error;
      respond(existing, false);
      return;
    }

    await audit(req, "FORM_SUBMITTED", "contact", _id.toHexString(), undefined, { reference });
    void pushNotification({
      type: "ENQUIRY", title: "ICA: " + definition.title, team: icaTopic, message: reference,
      link: icaInbox + "?open=" + _id.toHexString(), permission: "contact.read", entity: { collection: "forms", id: _id },
    });
    respond(row, true);
  });

  router.post("/vaidhyashala-clinic/submissions", async (req, res) => {
    parse(empty, req.query);
    if (!req.is("application/json")) throw new HttpError(415, "Send the form as JSON");
    const body = parse(z.strictObject({ guard: bot, fields: z.unknown() }), req.body);
    if (!timed(req, "contact", body.guard.formTicket, body.guard.website)) { res.sendStatus(204); return; }

    const input = parseClinicSubmission(body.fields);
    const clinicRequest = hmac(key, "clinic:request:" + input.key);
    const clinicPayload = hmac(key, JSON.stringify([input.form, input.name, input.mobile, input.email, input.data]));
    const respond = (row: FormRow, created: boolean) => {
      if (row.deletedAt || row.clinicPayload !== clinicPayload) throw new HttpError(409, "Start a new form to submit these details.");
      res.status(created ? 201 : 200).json({ success: true, data: { reference: row.reference, form: input.form } });
    };
    const prior = await forms().findOne({ clinicRequest });
    if (prior) { respond(prior, false); return; }

    await ensureOpen("contact");
    await limit(req, "clinic:ip:hour", ip(req), 15, hour);
    await limit(req, "clinic:ip:day", ip(req), 40, day);
    await captcha(req, "contact", body.guard.turnstileToken, body.guard.formTicket);

    const _id = new ObjectId(), now = new Date();
    const reference = readableReference("VCL-" + input.code, _id.toHexString(), now);
    const pendingAcknowledgement = config.CLINIC_NOTIFICATIONS_ENABLED ? clinicEmailJob(input.email, now) : undefined;
    const pendingTeamAlert = config.CLINIC_NOTIFICATIONS_ENABLED ? clinicEmailJob(teamInbox(config, "VCL_TEAM_EMAIL"), now) : undefined;
    const row: FormRow = {
      _id, kind: "contact", reference, name: input.name, email: input.email, mobile: input.mobile,
      clinicRequest, clinicPayload,
      ...(pendingAcknowledgement && { clinicEmail: pendingAcknowledgement }),
      ...(pendingTeamAlert && { clinicTeamEmail: pendingTeamAlert }),
      data: { ...input.data, form: input.form, requestType: input.type, enquiryType: clinicTopic, sourcePage: clinicPath,
        consentAt: now.toISOString(), consentVersion: "clinic-v1", consentWording: clinicConsent },
      status: "NEW", notes: "", version: 0, createdAt: now, updatedAt: now, deletedAt: null,
    };
    try { await forms().insertOne(row); }
    catch (error) {
      if (!duplicate(error)) throw error;
      const existing = await forms().findOne({ clinicRequest });
      if (!existing) throw error;
      respond(existing, false);
      return;
    }
    await audit(req, "FORM_SUBMITTED", "contact", _id.toHexString(), undefined, { reference });
    void pushNotification({
      type: "ENQUIRY", title: clinicTopic + ": " + input.type, team: clinicTopic, message: reference,
      link: clinicInbox + "?open=" + _id.toHexString(), permission: "contact.read", entity: { collection: "forms", id: _id },
    });
    notifyClinicWhatsApp(config, { _id, name: input.name, mobile: input.mobile, reference, form: input.form }).catch(() => log.warn({ event: "clinic_whatsapp_unavailable", formId: _id }));
    respond(row, true);
  });

  // Ann Sewa: seven forms on one page (help, cash donation enquiry, dry ration offer, volunteer, CSR, empty bag, bag pickup).
  // Online donations from the same page go through the donation checkout (/donations/orders), never through this route.
  router.post("/ann-sewa/submissions", async (req, res) => {
    parse(empty, req.query);
    if (!req.is("application/json")) throw new HttpError(415, "Send the form as JSON");
    const body = parse(z.strictObject({ guard: bot, fields: z.unknown() }), req.body);
    if (!timed(req, "contact", body.guard.formTicket, body.guard.website)) { res.sendStatus(204); return; }

    const { form, idempotencyKey, prefix, requestType, data } = parseAnnSewaSubmission(body.fields);
    const { name, mobile, email, ...fields } = data;
    const annSewaRequest = hmac(key, "ann-sewa:request:" + idempotencyKey);
    const annSewaPayload = hmac(key, JSON.stringify([form, data]));
    const respond = (row: FormRow, created: boolean) => {
      if (row.annSewaPayload !== annSewaPayload) throw new HttpError(409, "This submission has already been used. Start a new form.");
      res.status(created ? 201 : 200).json({ success: true, data: { reference: row.reference, form } });
    };
    const prior = await forms().findOne({ annSewaRequest });
    if (prior) { respond(prior, false); return; }

    await ensureOpen("contact");
    await limit(req, "ann-sewa:ip:hour", ip(req), 15, hour);
    await limit(req, "ann-sewa:ip:day", ip(req), 40, day);
    await captcha(req, "contact", body.guard.turnstileToken, body.guard.formTicket);

    const settings = await siteSettings(config);
    const _id = new ObjectId(), now = new Date();
    const reference = readableReference(prefix, _id.toHexString(), now);
    const row: FormRow = {
      _id, kind: "contact", reference, name, email: email ?? "", mobile, annSewaRequest, annSewaPayload,
      data: {
        ...fields, form, requestType, enquiryType: annSewaTopic,
        consentAt: now.toISOString(), consentVersion: "ann-sewa-v1", consentWording: annSewaConsent,
      },
      annSewaDelivery: initialAnnSewaDelivery(config, settings.notifications, { email: email ?? "", mobile, data }, now),
      status: "NEW", notes: "", version: 0, createdAt: now, updatedAt: now, deletedAt: null,
    };
    try { await forms().insertOne(row); }
    catch (error) {
      if (!duplicate(error)) throw error;
      const existing = await forms().findOne({ annSewaRequest });
      if (!existing) throw error;
      respond(existing, false);
      return;
    }

    await audit(req, "FORM_SUBMITTED", "contact", _id.toHexString(), undefined, { reference });
    void pushNotification({
      type: "ENQUIRY", title: "Ann Sewa: " + requestType, team: annSewaTopic, message: reference,
      link: annSewaInbox + "?open=" + _id.toHexString(), permission: "contact.read", entity: { collection: "forms", id: _id },
    });
    respond(row, true);
  });

  router.post("/aviral-ganga/submissions", async (req, res) => {
    parse(empty, req.query);
    if (!req.is("application/json")) throw new HttpError(415, "Send the form as JSON");
    const body = parse(z.strictObject({ guard: bot, fields: z.unknown() }), req.body);
    if (!timed(req, "contact", body.guard.formTicket, body.guard.website)) { res.sendStatus(204); return; }
    const input = parseAviralGangaSubmission(body.fields);
    const agRequest = hmac(key, "ag:request:" + input.idempotencyKey);
    const agPayload = hmac(key, JSON.stringify([input.formKey, input.data]));
    const respond = (row: FormRow, created: boolean) => {
      if (row.agPayload !== agPayload) throw new HttpError(409, "This submission has already been used. Start a new form.");
      res.status(created ? 201 : 200).json({ success: true, data: { reference: row.reference, form_id: input.messageId } });
    };
    const prior = await forms().findOne({ agRequest });
    if (prior) { respond(prior, false); return; }
    await ensureOpen("contact");
    await limit(req, "ag:ip:hour", ip(req), 15, hour);
    await limit(req, "ag:ip:day", ip(req), 40, day);
    await captcha(req, "contact", body.guard.turnstileToken, body.guard.formTicket);
    const _id = new ObjectId(), now = new Date();
    const reference = `${input.messageId}-${now.getFullYear()}-${randomBytes(3).toString("hex").toUpperCase()}`;
    const settings = await siteSettings(config);
    const row: FormRow = {
      _id, kind: "contact", reference, name: input.name, email: input.email, mobile: input.mobile, agRequest, agPayload,
      data: {
        ...input.data,
        enquiryType: aviralGangaTopic,
        formKey: input.formKey,
        requestType: input.requestType,
        messageId: input.messageId,
        officialPath: input.officialPath,
        ...(input.sourceCta && { sourceCta: input.sourceCta }),
        consentAt: now.toISOString(),
        consentVersion: aviralGangaConsentVersion,
        consentWording: aviralGangaConsent,
      },
      agDelivery: initialAgDelivery(config, settings.notifications, input, now),
      status: "NEW", notes: "", version: 0, createdAt: now, updatedAt: now, deletedAt: null,
    };
    try { await forms().insertOne(row); }
    catch (error) {
      if (!duplicate(error)) throw error;
      const existing = await forms().findOne({ agRequest });
      if (existing) { respond(existing, false); return; }
      throw error;
    }
    await audit(req, "FORM_SUBMITTED", "contact", _id.toHexString(), undefined, { reference });
    void pushNotification({
      type: "ENQUIRY", title: "New Aviral Ganga " + input.requestType, team: aviralGangaTopic, message: reference,
      link: aviralGangaInbox + "?open=" + _id.toHexString(), permission: "contact.read", entity: { collection: "forms", id: _id },
    });
    void dispatchAviralGangaNotifications(config);
    respond(row, true);
  });

  router.post("/phwe/2018/submissions", async (req, res) => {
    parse(empty, req.query);
    if (!req.is("application/json")) throw new HttpError(415, "Send the form as JSON");
    const body = parse(z.strictObject({ guard: bot, fields: z.unknown() }), req.body);
    if (!timed(req, "contact", body.guard.formTicket, body.guard.website)) { res.sendStatus(204); return; }
    const input = parsePhweSubmission(body.fields);
    const phweRequest = hmac(key, "phwe:request:" + input.idempotencyKey);
    const phwePayload = hmac(key, JSON.stringify([input.screen, input.data]));
    const respond = (row: FormRow, created: boolean) => {
      if (row.phwePayload !== phwePayload) throw new HttpError(409, "This submission has already been used. Start a new form.");
      res.status(created ? 201 : 200).json({ success: true, data: { reference: row.reference, form_id: input.messageId } });
    };
    const prior = await forms().findOne({ phweRequest });
    if (prior) { respond(prior, false); return; }
    await ensureOpen("contact");
    await limit(req, "phwe:ip:hour", ip(req), 15, hour);
    await limit(req, "phwe:ip:day", ip(req), 40, day);
    await captcha(req, "contact", body.guard.turnstileToken, body.guard.formTicket);
    const _id = new ObjectId(), now = new Date();
    const reference = "PHWE-2018-" + randomBytes(6).toString("hex").toUpperCase();
    const settings = await siteSettings(config);
    const row: FormRow = {
      _id, kind: "contact", reference, name: input.name, email: input.email, mobile: input.mobile, phweRequest, phwePayload,
      data: {
        ...input.data,
        enquiryType: phweTopic,
        screen: input.screen,
        requestType: input.requestType,
        messageId: input.messageId,
        ...(input.sourceCta && { sourceCta: input.sourceCta }),
        consentAt: now.toISOString(),
        consentVersion: phweConsentVersion,
        consentWording: phweConsent,
      },
      phweDelivery: initialPhweDelivery(config, settings.notifications, input, now),
      status: "NEW", notes: "", version: 0, createdAt: now, updatedAt: now, deletedAt: null,
    };
    try { await forms().insertOne(row); }
    catch (error) {
      if (!duplicate(error)) throw error;
      const existing = await forms().findOne({ phweRequest });
      if (existing) { respond(existing, false); return; }
      throw error;
    }
    await audit(req, "FORM_SUBMITTED", "contact", _id.toHexString(), undefined, { reference });
    void pushNotification({
      type: "ENQUIRY", title: "New PHWE 2018 " + input.requestType, team: phweTopic, message: reference,
      link: phweInbox + "?open=" + _id.toHexString(), permission: "contact.read", entity: { collection: "forms", id: _id },
    });
    respond(row, true);
  });

  // Meri Beti Mera Abhiman (/activities/missions/meri-beti-mera-abhiman): the seven mission forms (src/secure/mbmaIntake.ts).
  // Accepted and saved first; the same server reference (MBMA-PREFIX-YYYYMMDD-NNNNNN, India date) is returned, shown on
  // the confirmation, stored on the record and used in every message. A retry with the same idempotency key returns the
  // same record, so a double click or a lost response never creates a second request or a second set of messages.
  router.post("/meri-beti-mera-abhiman/submissions", async (req, res) => {
    parse(empty, req.query);
    if (!req.is("application/json")) throw new HttpError(415, "Send the form as JSON");
    const body = parse(z.strictObject({ guard: bot, fields: z.unknown() }), req.body);
    if (!timed(req, "contact", body.guard.formTicket, body.guard.website)) { res.sendStatus(204); return; }
    const input = parseMbmaSubmission(body.fields);
    const mbmaRequest = hmac(key, "mbma:request:" + input.idempotencyKey);
    const mbmaPayload = hmac(key, JSON.stringify([input.form, input.data]));
    const respond = (row: FormRow, created: boolean) => {
      if (row.mbmaPayload !== mbmaPayload) throw new HttpError(409, "This submission has already been used. Start a new form.");
      res.status(created ? 201 : 200).json({ success: true, data: { reference: row.reference, form: row.data.form } });
    };
    const prior = await forms().findOne({ mbmaRequest });
    if (prior) { respond(prior, false); return; }
    await ensureOpen("contact");
    await limit(req, "mbma:ip:hour", ip(req), 15, hour);
    await limit(req, "mbma:ip:day", ip(req), 40, day);
    await captcha(req, "contact", body.guard.turnstileToken, body.guard.formTicket);
    const settings = await siteSettings(config);
    const now = new Date();
    // The six-digit suffix is random; the unique reference index catches the rare clash and a new one is drawn
    for (let attempt = 0; ; attempt++) {
      const _id = new ObjectId(), reference = mbmaReference(input.form, now);
      const row: FormRow = {
        _id, kind: "contact", reference, name: input.name, email: input.email, mobile: input.mobile, mbmaRequest, mbmaPayload,
        data: {
          ...input.data, form: input.form, enquiryType: mbmaTopic, requestType: input.requestType, queue: input.queue,
          ...(input.sourceCta && { sourceCta: input.sourceCta }),
          consentAt: now.toISOString(), consentVersion: mbmaConsentVersion, consentWording: mbmaConsent,
        },
        mbmaDelivery: initialMbmaDelivery(config, settings.notifications, { email: input.email, data: input.data }, now),
        status: "NEW", notes: "", version: 0, createdAt: now, updatedAt: now, deletedAt: null,
      };
      try { await forms().insertOne(row); }
      catch (error) {
        if (!duplicate(error)) throw error;
        const existing = await forms().findOne({ mbmaRequest });
        if (existing) { respond(existing, false); return; }
        if (attempt < 4) continue;
        throw error;
      }
      await audit(req, "FORM_SUBMITTED", "contact", _id.toHexString(), undefined, { reference });
      // Bell alert for staff who can read contact enquiries: reference and form only, no contact details
      void pushNotification({
        type: "ENQUIRY", title: "New Meri Beti Mera Abhiman request: " + input.requestType, team: mbmaTopic, message: reference,
        link: mbmaInbox + "?open=" + _id.toHexString(), permission: "contact.read", entity: { collection: "forms", id: _id },
      });
      respond(row, true);
      return;
    }
  });

  // NGT Farms (/activities/missions/ngt-farms): the five mission enquiry forms (src/secure/ngtFarmsIntake.ts).
  // Accepted and saved first; the same server reference (NGTF-PREFIX-NNNNNN, per-form sequence) is returned, shown on the
  // confirmation, stored on the record and used in every message. A retry with the same idempotency key returns the same
  // record, so a double click or a lost response never creates a second request or a second set of messages.
  router.post("/ngt-farms/submissions", async (req, res) => {
    parse(empty, req.query);
    if (!req.is("application/json")) throw new HttpError(415, "Send the form as JSON");
    const body = parse(z.strictObject({ guard: bot, fields: z.unknown() }), req.body);
    if (!timed(req, "contact", body.guard.formTicket, body.guard.website)) { res.sendStatus(204); return; }
    const input = parseNgtFarmsSubmission(body.fields);
    const ngtfRequest = hmac(key, "ngtf:request:" + input.idempotencyKey);
    const ngtfPayload = hmac(key, JSON.stringify([input.form, input.data]));
    const respond = (row: FormRow, created: boolean) => {
      if (row.ngtfPayload !== ngtfPayload) throw new HttpError(409, "This submission has already been used. Start a new form.");
      res.status(created ? 201 : 200).json({ success: true, data: { reference: row.reference, form: row.data.form } });
    };
    const prior = await forms().findOne({ ngtfRequest });
    if (prior) { respond(prior, false); return; }
    await ensureOpen("contact");
    await limit(req, "ngtf:ip:hour", ip(req), 15, hour);
    await limit(req, "ngtf:ip:day", ip(req), 40, day);
    await captcha(req, "contact", body.guard.turnstileToken, body.guard.formTicket);
    const settings = await siteSettings(config);
    const now = new Date();
    const _id = new ObjectId(), reference = await ngtFarmsReference(input.form);
    const row: FormRow = {
      _id, kind: "contact", reference, name: input.name, email: input.email, mobile: input.mobile, ngtfRequest, ngtfPayload,
      data: {
        ...input.data, form: input.form, enquiryType: ngtFarmsTopic, requestType: input.requestType, queue: input.queue,
        sourcePage: ngtFarmsPath,
        ...(input.sourceCta && { sourceCta: input.sourceCta }),
        consentAt: now.toISOString(), consentVersion: ngtFarmsConsentVersion, consentWording: ngtFarmsConsent,
      },
      ngtfDelivery: initialNgtFarmsDelivery(config, settings.notifications, { email: input.email, data: input.data }, now),
      status: "NEW", notes: "", version: 0, createdAt: now, updatedAt: now, deletedAt: null,
    };
    try { await forms().insertOne(row); }
    catch (error) {
      if (!duplicate(error)) throw error;
      // the same request arrived twice at once: answer with the one that was saved
      const existing = await forms().findOne({ ngtfRequest });
      if (existing) { respond(existing, false); return; }
      throw error;
    }
    await audit(req, "FORM_SUBMITTED", "contact", _id.toHexString(), undefined, { reference });
    // Bell alert for staff who can read contact enquiries: reference and form only, no contact details
    void pushNotification({
      type: "ENQUIRY", title: "New NGT Farms request: " + input.requestType, team: ngtFarmsTopic, message: reference,
      link: ngtFarmsInbox + "?open=" + _id.toHexString(), permission: "contact.read", entity: { collection: "forms", id: _id },
    });
    respond(row, true);
  });

  // Swachh & Swasth Bharat Sankalp (/activities/missions/swachh-swasth-bharat-sankalp): the five forms of the approved
  // handoff (src/secure/ssbsIntake.ts). Validated and saved first; only then is the server reference SSBS-FORM-YYYY-NNNNNN
  // (atomic per-form sequence) returned, shown on the confirmation, stored on the record and used in every message. A retry
  // with the same idempotency key returns the same record, so a double click or a lost response never creates a second
  // request or a second set of messages. A failed submission sends nothing.
  router.post("/swachh-swasth-bharat/submissions", async (req, res) => {
    parse(empty, req.query);
    if (!req.is("application/json")) throw new HttpError(415, "Send the form as JSON");
    const body = parse(z.strictObject({ guard: bot, fields: z.unknown() }), req.body);
    if (!timed(req, "contact", body.guard.formTicket, body.guard.website)) { res.sendStatus(204); return; }
    const input = parseSsbsSubmission(body.fields);
    const ssbsRequest = hmac(key, "ssbs:request:" + input.idempotencyKey);
    // the PAN is part of the fingerprint (as an HMAC only), so a retry with a different PAN is a new submission, not the same one
    const ssbsPayload = hmac(key, JSON.stringify(input.pan ? [input.form, input.data, input.pan] : [input.form, input.data]));
    const respond = (row: FormRow, created: boolean) => {
      if (row.ssbsPayload !== ssbsPayload) throw new HttpError(409, "This submission has already been used. Start a new form.");
      res.status(created ? 201 : 200).json({ success: true, data: { reference: row.reference, form: row.data.form } });
    };
    const prior = await forms().findOne({ ssbsRequest });
    if (prior) { respond(prior, false); return; }
    await ensureOpen("contact");
    await limit(req, "ssbs:ip:hour", ip(req), 15, hour);
    await limit(req, "ssbs:ip:day", ip(req), 40, day);
    await captcha(req, "contact", body.guard.turnstileToken, body.guard.formTicket);
    const settings = await siteSettings(config);
    const now = new Date();
    const _id = new ObjectId(), reference = await ssbsReference(input.form, now);
    const row: FormRow = {
      _id, kind: "contact", reference, name: input.name, email: input.email, mobile: input.mobile, ssbsRequest, ssbsPayload,
      // Donation Interest above the PAN limit: the PAN is stored only encrypted (bound to this record) and shown masked
      ...(input.pan && { protectedPan: packSecret(input.pan, config.DATA_ENCRYPTION_KEY, "ssbs-pan:" + _id.toHexString()) }),
      data: {
        ...input.data, form: input.form, enquiryType: ssbsTopic, requestType: input.requestType, queue: input.queue,
        ...(input.pan && { panMask: ssbsPanMask(input.pan) }),
        sourcePage: ssbsPath,
        ...(input.sourceCta && { sourceCta: input.sourceCta }),
        consentAt: now.toISOString(), consentVersion: ssbsConsentVersion, consentWording: input.consentWording,
        ...(input.data.whatsappOptIn === true && { whatsappConsentWording: ssbsWhatsAppConsent }),
      },
      ssbsDelivery: initialSsbsDelivery(config, settings.notifications, { email: input.email, mobile: input.mobile, data: input.data }, now),
      status: "NEW", notes: "", version: 0, createdAt: now, updatedAt: now, deletedAt: null,
    };
    try { await forms().insertOne(row); }
    catch (error) {
      if (!duplicate(error)) throw error;
      // the same request arrived twice at once: answer with the one that was saved
      const existing = await forms().findOne({ ssbsRequest });
      if (existing) { respond(existing, false); return; }
      throw error;
    }
    await audit(req, "FORM_SUBMITTED", "contact", _id.toHexString(), undefined, { reference });
    // Bell alert for staff who can read contact enquiries: reference and form only, no contact details
    void pushNotification({
      type: "ENQUIRY", title: "New Swachh & Swasth Bharat request: " + input.requestType, team: ssbsTopic, message: reference,
      link: ssbsInbox + "?open=" + _id.toHexString(), permission: "contact.read", entity: { collection: "forms", id: _id },
    });
    respond(row, true);
  });

  // Bharat Development & Govt. Welfare Schemes Expo (/event/bharat-development-welfare-schemes-expo): the nine enquiry forms
  // (src/secure/bdweIntake.ts). Multipart, because the speaker and social-innovation forms take one optional file; the bot
  // checks run from headers before any file is read. Saved first, then the reference BDWE-ENQ-NNNNN (atomic sequence) is
  // returned, shown on the confirmation and used in every message. A retry with the same idempotency key returns the
  // original reference, so a double click or a lost response never creates a second enquiry or a second set of messages.
  router.post("/bdwe/submissions", async (req, res, next) => {
    parse(empty, req.query);
    if (!req.is("multipart/form-data")) throw new HttpError(415, "Send the form as multipart/form-data");
    if (!timed(req, "contact", req.get("X-Form-Ticket") ?? "", req.get("X-Form-Honeypot"))) { res.sendStatus(204); return; }
    await captcha(req, "contact", req.get("X-Turnstile-Token"));
    next();
  }, bdweMultipart, async (req, res) => {
    const { fields } = parse(z.strictObject({ fields: z.string().max(64 * 1024) }), req.body);
    let decoded: unknown;
    try { decoded = JSON.parse(fields); } catch { throw new HttpError(400, "Invalid form fields"); }
    const uploaded = Object.values((req.files ?? {}) as Record<string, Express.Multer.File[]>).flat()[0];
    const file = uploaded && { field: uploaded.fieldname, name: bdweDisplayName(uploaded.originalname) };
    const input = parseBdweSubmission(decoded, file);
    const bdweRequest = hmac(key, "bdwe:request:" + input.idempotencyKey);
    const bdwePayload = hmac(key, JSON.stringify([input.form, input.data, uploaded ? sha256(uploaded.buffer.toString("base64")) : ""]));
    const respond = (row: FormRow, created: boolean) => {
      if (row.bdwePayload !== bdwePayload) throw new HttpError(409, "This submission has already been used. Start a new form.");
      res.status(created ? 201 : 200).json({ success: true, data: { reference: row.reference, form: row.data.form, enquiryType: row.data.requestType } });
    };
    const prior = await forms().findOne({ bdweRequest });
    if (prior) { respond(prior, false); return; }
    await ensureOpen("contact");
    await limit(req, "bdwe:ip:hour", ip(req), 15, hour);
    await limit(req, "bdwe:ip:day", ip(req), 40, day);
    let stored: { contentType: PrivateContentType; content: Buffer } | undefined;
    if (uploaded) {
      if (!bdweFileAllowed(uploaded.originalname)) throw new HttpError(422, "Invalid fields: " + uploaded.fieldname);
      await limit(req, "public-file-upload", ip(req), 10, hour);
      stored = await cleanIhweFile(config, uploaded, true);
    }
    const settings = await siteSettings(config);
    const fileIds = stored && uploaded ? await savePrivateFiles(config, "contact", [{ field: uploaded.fieldname, ...stored }]) : [];
    const now = new Date();
    const _id = new ObjectId(), reference = await bdweReference();
    const row: FormRow = {
      _id, kind: "contact", reference, name: input.name, email: input.email, mobile: input.mobile, bdweRequest, bdwePayload,
      data: {
        ...input.data, form: input.form, enquiryType: bdweTopic, requestType: input.requestType, queue: input.queue, templateFamily: input.template,
        ...(input.sourceCta && { sourceCta: input.sourceCta }),
        consentAt: now.toISOString(), consentVersion: bdweConsentVersion, consentWording: bdweConsent,
        ...(input.data.whatsappOptIn === true && { whatsappConsentWording: bdweWhatsAppConsent }),
      },
      ...(fileIds.length && { fileIds }),
      bdweDelivery: initialBdweDelivery(config, settings.notifications, { email: input.email, data: input.data }, now),
      status: "NEW", notes: "", version: 0, createdAt: now, updatedAt: now, deletedAt: null,
    };
    try { await forms().insertOne(row); }
    catch (error) {
      if (!duplicate(error)) throw error;
      // the same request arrived twice at once: answer with the one that was saved
      const existing = await forms().findOne({ bdweRequest });
      if (existing) { respond(existing, false); return; }
      throw error;
    }
    await audit(req, "FORM_SUBMITTED", "contact", _id.toHexString(), undefined, { reference });
    // Bell alert for staff who can read contact enquiries: reference and form only, no contact details
    void pushNotification({
      type: "ENQUIRY", title: "New BDWE Expo " + input.requestType + " enquiry", team: bdweTopic, message: reference,
      link: bdweInbox + "?open=" + _id.toHexString(), permission: "contact.read", entity: { collection: "forms", id: _id },
    });
    respond(row, true);
  });

  // The Yogshala Jobs (/activities/missions/yogshala-jobs): the eight handoff forms (src/secure/yogshalaJobsIntake.ts).
  // Multipart, because the job seeker and international forms take one optional CV; the bot checks run from headers
  // before any file is read. Validated and saved first; only then is the reference YJ-FLOW-YYYY-NNNNNN returned and
  // the messages sent. A retry with the same idempotency key returns the original reference (claim in
  // ngt_yj_requests), so a double click or a lost response never creates a second case or a second set of messages.
  router.post("/yogshala-jobs/submissions", async (req, res, next) => {
    parse(empty, req.query);
    if (!req.is("multipart/form-data")) throw new HttpError(415, "Send the form as multipart/form-data");
    if (!timed(req, "contact", req.get("X-Form-Ticket") ?? "", req.get("X-Form-Honeypot"))) { res.sendStatus(204); return; }
    await captcha(req, "contact", req.get("X-Turnstile-Token"));
    next();
  }, yjMultipart, async (req, res) => {
    const { fields } = parse(z.strictObject({ fields: z.string().max(64 * 1024) }), req.body);
    let decoded: unknown;
    try { decoded = JSON.parse(fields); } catch { throw new HttpError(400, "Invalid form fields"); }
    const uploaded = Object.values((req.files ?? {}) as Record<string, Express.Multer.File[]>).flat()[0];
    const parsed = parseYjSubmission(decoded, uploaded && { field: uploaded.fieldname, name: bdweDisplayName(uploaded.originalname) });
    if (!parsed.ok) { res.status(400).json({ success: false, message: "Please check your details.", fieldErrors: parsed.fieldErrors }); return; }
    if (uploaded && !yjFileAllowed(uploaded.originalname)) {
      res.status(400).json({ success: false, message: "Choose a PDF or DOCX file.", fieldErrors: [yjFileField] });
      return;
    }
    const { form, idempotencyKey, definition, name, email, mobile, whatsappOptIn, data, protectedValues } = parsed.value;
    const yjRequest = hmac(key, "yj:request:" + idempotencyKey);
    const yjPayload = hmac(key, JSON.stringify([form, name, email, mobile, data, protectedValues, whatsappOptIn, uploaded ? sha256(uploaded.buffer.toString("base64")) : ""]));
    const respond = (row: FormRow, created: boolean) => {
      if (row.deletedAt || row.yjPayload !== yjPayload) throw new HttpError(409, "This submission has already been used. Start a new form.");
      res.status(created ? 201 : 200).json({ success: true, data: { reference: row.reference, form: row.data.form } });
    };
    const prior = await yjFindClaim(yjRequest);
    if (prior) {
      if (prior.payload !== yjPayload) throw new HttpError(409, "This submission has already been used. Start a new form.");
      const saved = await forms().findOne({ _id: prior.formId });
      if (saved) { respond(saved, false); return; }
    }
    await ensureOpen("contact");
    await limit(req, "yj:ip:hour", ip(req), 15, hour);
    await limit(req, "yj:ip:day", ip(req), 40, day);
    let stored: { contentType: PrivateContentType; content: Buffer } | undefined;
    if (uploaded) {
      await limit(req, "public-file-upload", ip(req), 10, hour);
      // Signature, structure (no macros or embedded objects) and, where configured, a virus scan
      stored = await cleanIhweFile(config, uploaded, false);
    }
    const _id = await yjClaim(yjRequest, yjPayload);
    const raced = await forms().findOne({ _id });
    if (raced) { respond(raced, false); return; }
    const fileIds = stored && uploaded ? await savePrivateFiles(config, "contact", [{ field: uploaded.fieldname, ...stored }]) : [];
    const now = new Date(), reference = await yjReference(form, now);
    const hasProtected = Object.keys(protectedValues).length > 0;
    const row: FormRow = {
      _id, kind: "contact", reference, name, email, ...(mobile && { mobile }), yjPayload,
      // Concern reports: the description and the employer named are readable only on an audited reveal
      ...(hasProtected && { protectedConcern: packSecret(JSON.stringify(protectedValues), config.DATA_ENCRYPTION_KEY, "yj-concern:" + _id.toHexString()) }),
      data: {
        ...data, form, enquiryType: yjTopic, requestType: definition.title, queue: definition.queue, sourcePage: yjPath,
        consent: true, consentAt: now.toISOString(), consentVersion: yjConsentVersion, consentWording: yjConsent, whatsappOptIn,
        ...(whatsappOptIn && { whatsappConsentAt: now.toISOString(), whatsappConsentWording: yjWhatsAppConsent }),
        ...(hasProtected && { concernDetails: "Restricted · reveal in the record" }),
        caseStatus: "Received",
      },
      ...(fileIds.length && { fileIds }),
      status: "NEW", notes: "", version: 0, createdAt: now, updatedAt: now, deletedAt: null,
    };
    try { await forms().insertOne(row); }
    catch (error) {
      if (!duplicate(error)) throw error;
      // the same request arrived twice at once: answer with the one that was saved
      const existing = await forms().findOne({ _id });
      if (existing) { respond(existing, false); return; }
      throw error;
    }
    await audit(req, "YJ_SUBMISSION_CREATED", "contact", _id.toHexString(), undefined, { form, reference });
    // Messages go after the record is committed; each channel's outcome is written back for staff
    void notifyYj(config, row, { stage: "received" }).then(delivery => yjRecordDelivery(_id, delivery));
    respond(row, true);
  });

  const otpMobile = z.string().max(32).transform(v => {
    const clean = normalize(v).replace(/[\s-]/g, "");
    if (/^\+91[6-9]\d{9}$/.test(clean)) return clean;
    if (/^91[6-9]\d{9}$/.test(clean)) return "+" + clean;
    if (/^[6-9]\d{9}$/.test(clean)) return "+91" + clean;
    if (/^\+[1-9]\d{7,14}$/.test(clean)) return clean;
    return "";
  }).refine(v => v.length > 0, "Invalid mobile number");
  const otpGuardBody = z.strictObject({ guard: bot, email: email.optional(), mobile: otpMobile.optional(), formKind: z.enum(["support", "career", "member", "login",
    // coming back to pay a registration fee (src/secure/feeResume.ts); the film festival and ICOA forms use the "contact" ticket
    "tgmy", "ayushProvider", "contact"]) });
  // Forms with a registration fee: the website asks for this code by itself once an email address is typed, to verify it.
  // Every address gets one, so neither the answer nor the email tells whether somebody has applied before.
  const formOtpBody = z.strictObject({ guard: bot, email, formKind: z.enum(["tgmy", "ayushProvider", "contact"]) });

  /** `auto`: a code nobody pressed a button for. It has its own limits, so it never uses up the codes of the other forms. */
  async function issueOtp(req: Request, kind: "email" | "mobile", auto = false): Promise<boolean> {
    parse(empty, req.query);
    origin(req);
    const body: z.infer<typeof otpGuardBody> = parse(auto ? formOtpBody : otpGuardBody, req.body);
    const { formKind, guard } = body;
    const address = kind === "email" ? body.email : body.mobile;
    if (!address) throw new HttpError(400, kind === "email" ? "Email is required" : "Mobile is required");
    if (kind === "mobile" && !config.OTP_MOBILE_ALLOWED_COUNTRY_CODES.some(code => address.startsWith(code))) {
      throw new HttpError(400, "Mobile verification is not supported for this country code");
    }
    await limit(req, auto ? "public-form-otp-ip" : "public-otp-ip", ip(req), auto ? 20 : 10, hour);
    if (formKind === "login") {
      if (kind !== "mobile" || body.email || !/^\+91[6-9]\d{9}$/.test(address)) throw new HttpError(400, "Enter an Indian mobile number.");
    } else await ensureOpen(formKind);
    if (!timed(req, formKind, guard.formTicket, guard.website)) return false;
    await captcha(req, formKind, guard.turnstileToken, guard.formTicket);
    await limit(req, "public-otp-dest-short", address, 3, 15 * minute);
    await limit(req, "public-otp-dest-day", address, 10, day);
    const otpCap = kind === "email" ? config.OTP_DAILY_EMAIL_CAP : config.OTP_DAILY_MOBILE_CAP;
    const today = new Date().toISOString().slice(0, 10), budgetKind = auto ? "form-" + kind : kind;
    try {
      const budget = await database().collection<{ _id: string; date: string; kind: string; count: number }>("ngt_otp_budget").findOneAndUpdate(
        { _id: `${today}:${budgetKind}`, count: { $lt: otpCap } },
        { $inc: { count: 1 }, $setOnInsert: { date: today, kind: budgetKind } },
        { upsert: true, returnDocument: "after" }
      );
      if (budget && budget.count >= Math.ceil(otpCap * 0.8)) {
        log.warn({ event: "otp_daily_cap_warning", kind: budgetKind, count: budget.count, cap: otpCap, date: today });
      }
    } catch (error) {
      if (duplicate(error)) {
        log.error({ event: "otp_daily_cap_exceeded", kind: budgetKind, cap: otpCap, date: today });
        throw new HttpError(429, "Daily verification limit reached. Please try again tomorrow.");
      }
      throw error;
    }
    if (config.NODE_ENV === "production" && kind === "mobile" && !config.OPUS_API_KEY) throw new HttpError(503, "WhatsApp verification is not configured");
    if (config.NODE_ENV === "production" && kind === "email" && (!config.SMTP_HOST || !config.SMTP_FROM)) throw new HttpError(503, "Email verification is not configured");
    const now = new Date(), id = hmac(key, (formKind === "login" ? "website-login:" : "otp:") + address);
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    try {
      await otp().updateOne({ _id: id, $or: [{ sentAt: { $lte: new Date(now.getTime() - minute) } }, { sentAt: { $exists: false } }] },
        {
          $set: { destination: address, codeHash: hmac(key, id + ":" + code), sentAt: now, expiresAt: new Date(now.getTime() + 5 * minute), attempts: 0 },
          $unset: { verifiedAt: "", proofDigest: "" }
        }, { upsert: true });
    } catch (error) {
      if (!duplicate(error)) throw error;
      const previous = await otp().findOne({ _id: id });
      // The page was reloaded within the minute: the code already in the inbox still works
      if (auto && previous && !previous.verifiedAt && previous.attempts < 5 && previous.expiresAt > now) return true;
      req.res?.setHeader("Retry-After", Math.max(1, Math.ceil(((previous?.sentAt.getTime() ?? now.getTime()) + minute - Date.now()) / 1000)));
      throw new HttpError(429, "Please wait before sending another code");
    }
    await deliverPublicOtp(config, kind, address, code);
    return true;
  }

  router.post("/otp/send-email-otp", async (req, res) => {
    const ok = await issueOtp(req, "email");
    if (!ok) { res.sendStatus(204); return; }
    res.json({ success: true });
  });
  router.post("/otp/send-form-otp", async (req, res) => {
    const ok = await issueOtp(req, "email", true);
    if (!ok) { res.sendStatus(204); return; }
    res.json({ success: true });
  });
  router.post("/otp/send-mobile-otp", async (req, res) => {
    const ok = await issueOtp(req, "mobile");
    if (!ok) { res.sendStatus(204); return; }
    res.json({ success: true });
  });
  mountAccount(router, config, origin);
  const verifyOtp = (login: boolean): import("express").RequestHandler => async (req, res) => {
    parse(empty, req.query);
    origin(req);
    await limit(req, "public-otp-verify-ip", ip(req), 30, 15 * minute);
    const data = login ? parse(z.strictObject({ mobile, otp: totp }), req.body)
      : parse(z.union([z.strictObject({ email, otp: totp }), z.strictObject({ mobile: otpMobile, otp: totp })]), req.body);
    const destination = "email" in data ? data.email : data.mobile;
    const id = hmac(key, (login ? "website-login:" : "otp:") + destination);
    const now = new Date();
    const row = await otp().findOneAndUpdate({
      _id: id, expiresAt: { $gt: now }, verifiedAt: { $exists: false },
      attempts: { $lt: 5 }
    }, { $inc: { attempts: 1 } }, { returnDocument: "after" });
    if (!row) {
      const known = await otp().findOne({ _id: id, expiresAt: { $gt: now }, attempts: { $gte: 5 } });
      if (known) {
        res.setHeader("Retry-After", Math.max(1, Math.ceil((known.expiresAt.getTime() - Date.now()) / 1000)));
        throw new HttpError(429, "Verification attempts exhausted");
      }
      throw new HttpError(400, "Invalid verification code");
    }
    if (!compareSecret(row.codeHash, hmac(key, id + ":" + data.otp))) throw new HttpError(400, "Invalid verification code");
    if (login) {
      const consumed = await otp().updateOne({ _id: id, codeHash: row.codeHash, sentAt: row.sentAt,
        verifiedAt: { $exists: false }, expiresAt: { $gt: new Date() } }, { $set: { verifiedAt: now } });
      if (!consumed.modifiedCount) throw new HttpError(400, "Invalid verification code");
      await signIn(config, req, res, destination);
      return;
    }
    const proof = randomToken();
    const result = await otp().updateOne({ _id: id, codeHash: row.codeHash, verifiedAt: { $exists: false } }, {
      $set: { verifiedAt: now, proofDigest: sha256(proof), expiresAt: new Date(Date.now() + 15 * minute) },
    });
    if (!result.modifiedCount) throw new HttpError(400, "Invalid verification code");
    res.json({ success: true, proof });
  };
  router.post("/otp/verify-otp", verifyOtp(false));
  router.post("/account/login", verifyOtp(true));

  async function submit(req: Request, kind: Kind, {
    verifiedBot = false, attach, parseFields, existing, bucket = kind, prefix = referencePrefix[kind],
  }: {
    /** Reference of the record these values already belong to: it continues and no new one is saved */
    existing?: (data: Record<string, unknown>) => Promise<string | null>;
    verifiedBot?: boolean;
    /** Reference prefix when an event form stored as a contact record has its own (IHWE 2027: NGT-IHW-…) */
    prefix?: string;
    /** Rate-limit bucket: an event form stored as a contact record keeps its own hourly and daily budget */
    bucket?: string;
    attach?: () => Promise<ObjectId[]>;
    parseFields?: (input: unknown) => Promise<Record<string, unknown>>;
  } = {}) {
    await ensureOpen(kind);
    const body = parse(z.strictObject({ guard: bot, fields: z.unknown() }), req.body);
    const { formTicket, website, turnstileToken } = body.guard;
    if (!verifiedBot) {
      if (!timed(req, kind, formTicket, website)) return null;
      await captcha(req, kind, turnstileToken);
    }
    if (config.NODE_ENV === "production") {
      await limit(req, "form-ip-hour:" + bucket, ip(req), 5, hour);
      await limit(req, "form-ip-day:" + bucket, ip(req), 20, day);
    }
    const data = parseFields ? await parseFields(body.fields) : parse(schemas[kind] as z.ZodType<Record<string, unknown>>, body.fields);
    if (config.CONSENT_REQUIRED && (kind === "contact" || kind === "support" || kind === "member") && data.consent !== true) {
      throw new HttpError(400, "Privacy consent is required");
    }
    await tgmyBeforeSave(kind, data);
    await ayushBeforeSave(kind, data);
    // Before the daily limit per email and mobile, so trying again to pay is not counted as another submission
    const continued = await existing?.(data);
    if (continued) return continued;
    // CSR names its email field workEmail; every other form calls it email
    const given = data.email ?? data.workEmail;
    const address = typeof given === "string" ? given : "";
    const phone = data.mobile ?? data.phone;
    if (config.NODE_ENV === "production" && address) await limit(req, "form-destination-day:" + bucket, address, 3, day);
    if (config.NODE_ENV === "production" && typeof phone === "string") await limit(req, "form-destination-day:" + bucket, phone, 3, day);
    const { emailProof, mobileProof, screenerPassword, ...fields } = data;
    const referenceKey = hmac(key, kind + ":" + JSON.stringify(screenerPassword ? { ...fields, screenerPassword } : fields));
    const now = new Date(), id = new ObjectId();
    let reservation;
    try {
      reservation = await dedup().findOneAndUpdate({ _id: referenceKey, $or: [{ expiresAt: { $lte: now } }, { expiresAt: { $exists: false } }] },
        { $set: { formId: id, expiresAt: new Date(now.getTime() + 10 * minute) } }, { upsert: true, returnDocument: "after" });
    } catch (error) {
      if (!duplicate(error)) throw error;
      reservation = await dedup().findOne({ _id: referenceKey });
    }
    if (!reservation?.formId.equals(id)) {
      const prior = reservation && await forms().findOne({ _id: reservation.formId, email: address });
      if (prior) return prior.reference;
      throw new HttpError(409, "A matching submission is being processed");
    }
    try {
      if (kind === "support") {
        const now = new Date();
        const [primary, secondary] = await Promise.all([otp().findOne({ destination: address, proofDigest: sha256(String(emailProof)), expiresAt: { $gt: now } }),
        otp().findOne({ destination: String(phone), proofDigest: sha256(String(mobileProof)), expiresAt: { $gt: now } })]);
        if (!primary || !secondary) throw new HttpError(400, "Verify your email and mobile before submitting");
      }
      const fileIds = await attach?.();
      const encryptedScreenerPassword = typeof screenerPassword === "string" && screenerPassword
        ? packSecret(screenerPassword, config.DATA_ENCRYPTION_KEY, "festival-screener:" + id)
        : undefined;
      const mantraCode = kind !== "contact" ? undefined
        : data.enquiryType === arogyaMantraTopics[0] ? "REG"
        : data.enquiryType === arogyaMantraTopics[1] ? "ENQ" : undefined;
      const reference = readableReference(mantraCode ? "AM-" + mantraCode : prefix, id.toHexString(), now);
      await forms().insertOne({
        _id: id, kind, reference, name: String(data.name ?? data.contactName ?? data.participantName ?? data.fullName ?? data.contactPerson ?? data.facultyContact ?? (data.firstName + " " + data.lastName)),
        email: address, mobile: typeof phone === "string" ? phone : undefined, data: fields, status: "NEW", notes: "", version: 0,
        createdAt: now, updatedAt: now, deletedAt: null, ...(fileIds?.length && { fileIds }),
        ...((kind === "contact" || kind === "support" || kind === "member") && data.consent === true && { consentAt: now, policyVersion: "2026-12" }),
        ...(encryptedScreenerPassword && { encryptedScreenerPassword }),
        ...(kind === "support" && { emailProofDigest: sha256(String(emailProof)), mobileProofDigest: sha256(String(mobileProof)) })
      });
      await audit(req, "FORM_SUBMITTED", kind, id.toHexString(), undefined, { reference });
      const saved = await forms().findOne({ _id: id });
      if (saved) notify(saved).catch(() => log.warn({ event: "form_notify_unavailable", formId: saved._id }));
      if (saved) await pushNotification(adminAlert(saved));
      return reference;
    } catch (error) {
      if (!await forms().findOne({ _id: id })) await dedup().updateOne({ _id: referenceKey, formId: id }, { $set: { expiresAt: new Date() } });
      if (duplicate(error)) throw new HttpError(409, "Verification was already used. Request a new code.");
      throw error;
    }
  }

  /** Admin bell: one alert per submission, for staff whose role can read that form */
  function adminAlert(row: FormRow) {
    const d = row.data as Record<string, unknown>;
    const s = (value: unknown) => typeof value === "string" ? value.trim() : "";
    const copy: Record<Kind, [NotificationType, string, string, string]> = {
      contact: ["ENQUIRY", "New contact enquiry", s(d.enquiryType) || "General Enquiry", "Contact Team"],
      csr: ["CSR", "New CSR partnership enquiry", s(d.organisationName), "CSR & Partnerships"],
      support: ["SUPPORT", "New support request", s(d.supportType), "Support Team"],
      volunteer: ["VOLUNTEER", "New volunteer application", s(d.city), "Volunteer Team"],
      member: ["MEMBER", "New membership application", ({ "1year": "1 year", "3year": "3 years", lifetime: "Lifetime" } as Record<string, string>)[s(d.membership)] ?? "", "Membership Team"],
      campus: ["CAMPUS", "New campus engagement request", campusType(d) + (s(d.institutionName) ? " · " + s(d.institutionName) : ""), "Campus Engagement"],
      career: ["CAREER", "New job application", s(d.opening), "Careers"],
      ayush: ["AYUSH", "New Ayush Mitra service request", [s(d.service), s(d.area)].filter(Boolean).join(" · "), "Ayush Mitra"],
      ayushProvider: ["AYUSH", "New Ayush Mitra provider", [s(d.services), s(d.area)].filter(Boolean).join(" · "), "Ayush Mitra"],
      tgmy: ["TGMY", "New TGMY 2027 entry (fee not yet paid)", s(d.track) === "junior" ? "Junior" : "Adult", "TGMY 2027"],
      tgmyEnquiry: ["TGMY", "New TGMY 2027 enquiry", s(d.role), "TGMY 2027"],
      tgmyUpdate: ["TGMY", "New TGMY 2027 update request", s(d.track) === "junior" ? "Junior" : s(d.track) === "adult" ? "Adult" : "", "TGMY 2027"],
      // Katha alerts carry no contact details (template rule); the record holds them
      kathaUpdate: ["KATHA", "New Bhagwat Katha update request", s(d.channel), "Bhagwat Katha"],
      kathaHosting: ["KATHA", "New Bhagwat Katha hosting enquiry", s(d.cityDistrict), "Bhagwat Katha"],
      kathaSewa: ["KATHA", "New Bhagwat Katha sewa offer", [s(d.support), s(d.city)].filter(Boolean).join(" · "), "Bhagwat Katha"],
    };
    const festival = isFestivalEntry(row);
    const ihwe = isIhweRow(row);
    const [type, title, detail, team] = festival
      ? ["ENQUIRY" as const, d.submissionType === "film" ? "New festival film submission" : "New festival attendee request", festivalTopic, festivalTopic]
      : ihwe ? ["ENQUIRY" as const, "New IHWE 2027 " + (ihweFormTitles[s(d.formId)] ?? "submission"), ihweTopic, ihweTopic]
        : copy[row.kind];
    const inbox = festival ? festivalInbox : ihwe ? ihweInbox
      : row.kind === "contact" && d.enquiryType === "Media & Press" ? "/media-enquiries" : "/forms/" + row.kind;
    // Festival alerts follow the event rule: no visitor name in the bell, the record holds it
    return {
      type, title, team, message: [festival ? "" : row.name, detail, row.reference].filter(Boolean).join(" · "),
      link: inbox + "?open=" + row._id.toHexString(), permission: (row.kind + ".read") as Permission,
      entity: { collection: "forms" as const, id: row._id }
    };
  }

  function letterRecord(row: FormRow): FormRecord {
    return {
      kind: row.kind as FormRecord["kind"], reference: row.reference, name: row.name, email: row.email, mobile: row.mobile,
      data: row.data, createdAt: row.createdAt, fileIds: row.fileIds,
      ...(isFestivalEntry(row) && { adminPath: festivalInbox + "?open=" + row._id.toHexString() }),
      ...(isIhweRow(row) && { adminPath: ihweInbox + "?open=" + row._id.toHexString() }),
    };
  }

  function festivalSupportLink() {
    const website = websiteOrigin(config);
    return website + "/event/arogya-film-festival#contact-desk";
  }

  // Emails and WhatsApp messages go out after the record is safely stored and never delay or fail the submission.
  // Each channel can be switched off in Settings → Notifications.
  async function notify(row: FormRow) {
    if (row.kind === "contact") {
      if (row.data.enquiryType === arogyaMantraTopics[0]) return notifyArogyaMantra(config, row, "REG");
      if (row.data.enquiryType === arogyaMantraTopics[1]) return notifyArogyaMantra(config, row, "ENQ");
      const rangshala = rangshalaCode(row.data.enquiryType);
      if (rangshala) return notifyRangshala(config, row, rangshala);
    }
    // TGMY sends its own approved messages (src/secure/tgmy/messages.ts)
    if (row.kind === "tgmy" || row.kind === "tgmyEnquiry" || row.kind === "tgmyUpdate") return tgmyAfterSubmit(config, row as Parameters<typeof tgmyAfterSubmit>[1]);
    // Bhagwat Katha sends its own approved messages (src/secure/katha/messages.ts)
    if (isKathaKind(row.kind)) return kathaAfterSubmit(config, row as Parameters<typeof kathaAfterSubmit>[1]);
    const settings = await siteSettings(config);
    const { teamEmail, teamWhatsApp, visitorEmail, visitorWhatsApp } = settings.notifications;
    const record = letterRecord(row);
    const team = teamInbox(config, inboxOf(row));
    const jobs: Array<[string, Promise<unknown>]> = [];
    const ihwe = isIhweRow(row) ? buildIhweNotifications(row, config.ADMIN_ORIGIN) : undefined;
    const festival = isFestivalEntry(row);
    // A filmmaker registration is not confirmed until the fee is paid (src/secure/festivalPayments.ts sends AFF-06 and
    // alerts the desk then). Here the filmmaker only gets the link to finish paying, by email.
    if (festival && row.data.submissionType === "registration") {
      const pending = buildEventMessage("AFF-05", {
        recipient_name: row.name, enquiry_id: row.reference,
        fee_amount: formatInr((await filmRegistrationState()).feeRupees * 100), payment_link: festivalLinks(config).payment(row.reference)
      });
      if (visitorEmail && row.email) sendLetter(config, row.email, pending.letter).catch(() => log.warn({ event: "form_email_unavailable", audience: "visitor", formId: row._id }));
      return;
    }
    const eventReceipt = festival ? buildEventMessage(row.data.submissionType === "film" ? "AFF-01" : "AFF-02", {
      recipient_name: row.name, enquiry_id: row.reference, support_link: festivalSupportLink(),
    }) : undefined;
    const letter = ihwe?.applicantLetter ?? eventReceipt?.letter ?? visitorLetter(record);
    if (ihwe) {
      letter.templateKey = "website.ihwe.visitor";
      letter.templateVars = { name: row.name, reference: row.reference };
    }
    // Ayush Mitra providers can pay the registration fee later from their acknowledgement email
    if (row.kind === "ayushProvider" && config.WEBSITE_URL) {
      const link = config.WEBSITE_URL.replace(/\/$/, "") + "/activities/missions/ayush-mitra?pay=" + encodeURIComponent(row.reference) + "&t=" + ayushFeeForm.payToken(config, row.reference);
      letter.spec.buttons = [{ label: "Pay the registration fee", href: link }];
      letter.spec.note = "If you haven’t paid the ₹2,100 registration fee yet, you can pay it securely online with the button above and see its status there.";
    }
    if (visitorEmail && row.email) jobs.push(["visitor", sendLetter(config, row.email, letter)]);
    // The festival desk gets its own alert with the entry details but no contact details or screener (see festivalTeamAlert)
    const festivalAlert = festival
      ? festivalTeamAlert(row, config.ADMIN_ORIGIN.replace(/\/$/, "") + festivalInbox + "?open=" + row._id.toHexString())
      : undefined;
    if (teamEmail && team) jobs.push(["team", sendLetter(config, team, ihwe?.staffLetter ?? festivalAlert?.letter ?? teamLetter(record, config.ADMIN_ORIGIN))]);
    for (const [audience, job] of jobs) job.catch(() => log.warn({ event: "form_email_unavailable", audience, formId: row._id }));
    if (teamWhatsApp) alertTeam(config, inboxOf(row), ihwe?.staffWhatsapp ?? festivalAlert?.whatsapp ?? formTeamWhatsApp(record, config.ADMIN_ORIGIN), "form:" + row.kind);
    // Confirmation on the mobile entered in the form (fixed text; see formVisitorWhatsApp). CSR has no mobile field.
    const visitorText = ihwe?.applicantWhatsapp ?? eventReceipt?.whatsapp ?? formVisitorWhatsApp(record, contactPhone(settings, config));
    // Ayush Mitra asks "updates on WhatsApp?" on the form, so its confirmation goes only to those who ticked it
    const declined = (festival || row.kind === "ayush" || row.kind === "ayushProvider") && row.data.whatsappOptIn !== true;
    if (visitorWhatsApp && visitorText && row.mobile && !declined) void sendManaged(
      config, row.mobile, visitorText, "form:" + row.kind + ":visitor",
      eventReceipt ? "wa." + letter.templateKey!.split(".")[1] + ".visitor" : ihwe ? "wa.events.all" : "wa." + (row.kind === "ayushProvider" ? "ayush" : row.kind) + ".visitor",
      { name: row.name, reference: row.reference, eventName: "IHWE 2027", ...letter.templateVars }, eventReceipt ? "wa.aff.visitor" : ihwe ? "wa.ihwe.visitor" : undefined,
      { optedIn: row.data.whatsappOptIn === true });
  }

  const publicRoutes: Array<[string, Kind]> = [["/contact-enquiry", "contact"], ["/csr-partnerships/create", "csr"], ["/support/create", "support"], ["/volunteers/create", "volunteer"],
  ["/campus-engagement/create", "campus"], ["/ayush-mitra/requests", "ayush"], ["/ayush-mitra/providers", "ayushProvider"],
  ["/tgmy/registrations", "tgmy"], ["/tgmy/enquiries", "tgmyEnquiry"], ["/tgmy/updates", "tgmyUpdate"],
  ["/bhagwat-katha/updates", "kathaUpdate"], ["/bhagwat-katha/hosting", "kathaHosting"], ["/bhagwat-katha/sewa", "kathaSewa"]];
  /**
   * A form with a registration fee: paid right after submitting, with the returned token. The same person filling it in
   * again gets their unpaid application back. Only a new application also gets the token that can change its details.
   */
  async function submitWithFee(req: Request, res: import("express").Response, kind: Kind, form: FeeForm, details: (data: Record<string, unknown>) => FeeDetails,
    options: Pick<NonNullable<Parameters<typeof submit>[2]>, "parseFields" | "bucket"> = {}) {
    let continued = false;
    const reference = await submit(req, kind, { ...options, existing: async data => {
      const found = await continueUnpaid(req, form, details(data));
      continued = Boolean(found);
      return found;
    } });
    if (!reference) { res.sendStatus(204); return; }
    res.status(201).json({ success: true, data: { referenceNumber: reference, paymentToken: form.payToken(config, reference),
      ...(continued ? { continued } : { editToken: feeEditToken(config, reference) }) } });
  }

  for (const [path, kind] of publicRoutes) {
    router.post(path, async (req, res) => {
      parse(empty, req.query);
      if (kind === "ayushProvider") { await submitWithFee(req, res, kind, ayushFeeForm, ayushDetails); return; }
      if (kind === "tgmy") { await submitWithFee(req, res, kind, tgmyFeeForm, tgmyDetails); return; }
      const reference = await submit(req, kind);
      if (!reference) { res.sendStatus(204); return; }
      res.status(201).json({ success: true, data: { referenceNumber: reference } });
    });
  }

  // Filmmaker registration: stored unpaid; the token lets this browser (and the emailed link) pay the fee
  router.post("/arogya-film-festival/registrations", async (req, res) => {
    parse(empty, req.query);
    await submitWithFee(req, res, "contact", festivalFeeForm, festivalDetails, { parseFields: parseFilmRegistration, bucket: "film-festival" });
  });

  router.post("/arogya-film-festival/submissions", async (req, res) => {
    parse(empty, req.query);
    // Registrations have their own route (it returns the payment token)
    const parseEntry = async (input: unknown) => {
      if (input && typeof input === "object" && (input as { submissionType?: unknown }).submissionType === "registration") {
        throw new HttpError(400, "Use the filmmaker registration form to register");
      }
      return parseFestivalSubmission(input);
    };
    const reference = await submit(req, "contact", { parseFields: parseEntry, bucket: "film-festival" });
    if (!reference) { res.sendStatus(204); return; }
    res.status(201).json({ success: true, data: { referenceNumber: reference } });
  });

  const registrationAdmin = "/admin/film-festival/registrations";
  router.put(registrationAdmin, ...auth.requirePermission("contact.update"), async (req, res) => {
    parse(empty, req.query);
    const action = parse(festivalRegistrationSchema.extend({ active: z.boolean() }), req.body);
    const owner = res.locals.actor._id as ObjectId;
    const filter = { _id: action.email };
    const before = await festivalRegistrations().findOne(filter);
    if (!action.active && before?.reference !== action.reference) throw new HttpError(404, "Registration not found");
    try {
      const updated = await festivalRegistrations().updateOne(action.active ? filter : { ...filter, reference: action.reference }, {
        $set: { reference: action.reference, active: action.active, verifiedBy: owner, verifiedAt: new Date() },
      }, { upsert: action.active });
      if (!updated.matchedCount && !updated.upsertedCount) throw new HttpError(409, "Registration changed. Review it before applying another update.");
    } catch (error) {
      if (duplicate(error)) throw new HttpError(409, "This registration reference is already assigned to another active registration.");
      throw error;
    }
    await audit(req, action.active ? "FILM_REGISTRATION_VERIFIED" : "FILM_REGISTRATION_REVOKED", "FilmFestival", undefined,
      { active: before?.active }, { active: action.active });
    res.json({ active: action.active });
  });

  // Verified filmmaker registrations, newest first (Admin → Film Festival Submissions → Manage verified registrations)
  router.get(registrationAdmin, ...auth.requirePermission("contact.read"), async (req, res) => {
    const query = parse(z.strictObject({ ...pagination, active: z.enum(["true", "false"]).default("true") }), req.query);
    const filter = { active: query.active === "true" };
    const [total, items] = await Promise.all([festivalRegistrations().countDocuments(filter),
    festivalRegistrations().find(filter).sort({ verifiedAt: -1 }).skip((query.page - 1) * query.limit).limit(query.limit).toArray()]);
    res.json({ total, items: items.map(item => ({ email: item._id, reference: item.reference, active: item.active, verifiedAt: item.verifiedAt })) });
  });

  const festivalEntry = async (id: string, type?: "film" | "attendee") => {
    const row = await forms().findOne({
      _id: new ObjectId(id), kind: "contact", deletedAt: null, "data.enquiryType": festivalTopic,
      ...(type && { "data.submissionType": type })
    });
    if (!row) throw new HttpError(404, "Festival entry not found");
    return row;
  };

  // Handoff F04: the screener password goes only to reviewers who can act on entries, one audited reveal at a time.
  router.post("/admin/film-festival/submissions/:id/screener-password", ...auth.requirePermission("contact.update"), async (req, res) => {
    parse(empty, req.query);
    parse(z.strictObject({}), req.body ?? {});
    const { id } = parse(z.strictObject({ id: objectId }), req.params);
    const row = await festivalEntry(id, "film");
    if (!row.encryptedScreenerPassword) throw new HttpError(404, "This entry has no screener password");
    const password = unpackSecret(row.encryptedScreenerPassword, config.DATA_ENCRYPTION_KEY, "festival-screener:" + row._id);
    await audit(req, "FILM_SCREENER_PASSWORD_VIEWED", "contact", id, undefined, { reference: row.reference });
    res.set("Cache-Control", "no-store").json({ screenerPassword: password });
  });

  // Swachh & Swasth Bharat Donation Interest: the full PAN is never part of a record view (only data.panMask). Only the
  // donation team (donation.manage, the same permission as a donor's PAN in Donations) reveals it, one audited action at a
  // time, with the viewPan authenticator step-up when that is switched on.
  router.post("/admin/swachh-swasth-bharat/submissions/:id/pan", ...auth.requirePermission("donation.manage", "viewPan"), async (req, res) => {
    parse(empty, req.query);
    parse(z.strictObject({}), req.body ?? {});
    const { id } = parse(z.strictObject({ id: objectId }), req.params);
    const row = await forms().findOne({ _id: new ObjectId(id), kind: "contact", deletedAt: null, "data.enquiryType": ssbsTopic });
    if (!row) throw new HttpError(404, "Request not found");
    if (!row.protectedPan) throw new HttpError(404, "This request has no PAN");
    const pan = unpackSecret(row.protectedPan, config.DATA_ENCRYPTION_KEY, "ssbs-pan:" + row._id.toHexString());
    await audit(req, "SSBS_PAN_VIEWED", "contact", id, undefined, { reference: row.reference });
    res.set("Cache-Control", "no-store").json({ success: true, data: { pan } });
  });

  // Handoff A04: after the organiser decides, the attendee gets the approved confirmation (AFF-03) or waitlist (AFF-04)
  // message with the real session details. The decision is stored on the record; sending again needs a new decision.
  router.post("/admin/film-festival/submissions/:id/decision", ...auth.requirePermission("contact.update"), async (req, res) => {
    parse(empty, req.query);
    const { id } = parse(z.strictObject({ id: objectId }), req.params);
    const input = parse(z.discriminatedUnion("decision", [
      z.strictObject({
        decision: z.literal("confirmed"), version: z.number().int().min(0), sessionDetails: text(3, 200),
        instructionsLink: z.string().max(400).refine(value => {
          const url = URL.parse(value);
          return Boolean(url && url.protocol === "https:" && !url.username && !url.password && !/[\\\s]/u.test(value));
        }, "Enter the HTTPS link to the session, venue and entry instructions")
      }),
      z.strictObject({ decision: z.literal("waitlisted"), version: z.number().int().min(0), sessionDetails: text(3, 200) }),
    ]), req.body);
    const row = await festivalEntry(id, "attendee");
    const previous = row.data.attendeeDecision as { decision?: string; sessionDetails?: string } | undefined;
    if (previous?.decision === input.decision && previous.sessionDetails === input.sessionDetails) {
      throw new HttpError(409, "This decision was already sent for that session.");
    }
    const message = buildEventMessage(attendeeDecisions[input.decision], {
      recipient_name: row.name, enquiry_id: row.reference, session_details: input.sessionDetails,
      ...(input.decision === "confirmed" ? { updated_instructions_link: input.instructionsLink } : { support_link: festivalSupportLink() }),
    });
    const decidedAt = new Date();
    const decision = { decision: input.decision, sessionDetails: input.sessionDetails, decidedAt, decidedBy: res.locals.actor._id };
    const updated = await forms().findOneAndUpdate({ _id: row._id, version: input.version, deletedAt: null }, {
      $set: { "data.attendeeDecision": decision, status: "IN_PROGRESS", updatedAt: decidedAt, updatedBy: res.locals.actor._id },
      $inc: { version: 1 },
    }, { returnDocument: "after" });
    if (!updated) throw new HttpError(409, "Record changed. Reload before saving.");
    await audit(req, input.decision === "confirmed" ? "FILM_ATTENDEE_CONFIRMED" : "FILM_ATTENDEE_WAITLISTED", "contact", id,
      { decision: previous?.decision }, { decision: input.decision, sessionDetails: input.sessionDetails });
    // Delivery follows the record: the decision stays saved even if a channel is unavailable, and staff see what went out.
    const sent = { email: false, whatsapp: false };
    if (row.email) {
      try { sent.email = (await sendLetter(config, row.email, message.letter)) !== false; }
      catch { log.warn({ event: "festival_decision_email_unavailable", formId: row._id }); }
    }
    if (row.mobile && row.data.whatsappOptIn === true) sent.whatsapp = await sendManaged(config, row.mobile, message.whatsapp, "festival:decision", "wa." + message.letter.templateKey!.split(".")[1] + ".visitor", message.letter.templateVars!, "wa.aff.visitor", { optedIn: true }).catch(() => false);
    res.json({ ...show(updated, true), sent });
  });

  router.post("/forms/admin/contact/:id/clinic-follow-up", ...auth.requirePermission("contact.update"), async (req, res) => {
    parse(empty, req.query);
    const { id } = parse(z.strictObject({ id: objectId }), req.params);
    const { form, version, notify, ...followUp } = parse(clinicFollowUpSchema, req.body);
    const filter = { _id: new ObjectId(id), kind: "contact" as const, "data.enquiryType": clinicTopic, "data.form": form, deletedAt: null };
    const before = await forms().findOne(filter);
    if (!before) throw new HttpError(404, "Clinic request not found");
    if (notify && (!config.CLINIC_NOTIFICATIONS_ENABLED || !before.email || !(await siteSettings(config)).notifications.visitorEmail)) {
      throw new HttpError(409, "Clinic email is unavailable. Save without email and contact the requester directly.");
    }
    const now = new Date();
    const clinicFollowUpEmail = notify ? clinicEmailJob(before.email, now) : undefined;
    const updated = await forms().findOneAndUpdate(
      { ...filter, version, "data.clinicFollowUp": { $exists: false } },
      { $set: { "data.clinicFollowUp": followUp, "data.clinicFollowUpAt": now.toISOString(),
        status: form === "enquiry" ? "CLOSED" : "IN_PROGRESS", updatedAt: now, updatedBy: res.locals.actor._id,
        ...(clinicFollowUpEmail && { clinicFollowUpEmail }),
      }, $inc: { version: 1 } },
      { returnDocument: "after" },
    );
    if (!updated) throw new HttpError(409, "A follow-up already exists or the record has changed. Reload the request.");
    await audit(req, "CLINIC_FOLLOW_UP_SAVED", "contact", id, undefined, { form, emailQueued: Boolean(clinicFollowUpEmail) });
    res.json(show(updated, true));
  });

  const routedTopics = ["Media & Press", festivalTopic, ihweTopic, boeTopic, ihexTopic, phweTopic, mbmaTopic, ngtFarmsTopic, bdweTopic, aviralGangaTopic, icaTopic, icoaTopic, ajoTopic, yjTopic, ssbsTopic, annSewaTopic, yogshalaClinicTopic, clinicTopic];
  const topicFor = (kind: Kind) => kind === "contact"
    ? z.enum([...contactTopics, ...awardsContactTopics, ...bkrContactTopics, ...arogyaMantraTopics, festivalTopic, ihweTopic, boeTopic, ihexTopic, phweTopic, mbmaTopic, ngtFarmsTopic, aviralGangaTopic, bdweTopic, icaTopic, icoaTopic, ajoTopic, yjTopic, ssbsTopic, annSewaTopic, yogshalaClinicTopic, clinicTopic]).optional()
    : z.never().optional();

  for (const kind of csrfActions) {
    const prefix = "/forms/admin/" + kind;
    router.get(prefix, ...auth.requirePermission((kind + ".read") as Permission), async (req, res) => {
      const query = parse(z.strictObject({ ...pagination, archived: z.enum(["true", "false"]).default("false"),
        status: z.enum(["NEW", "IN_PROGRESS", "CLOSED"]).optional(), topic: topicFor(kind) }), req.query);
      const filter = { kind, deletedAt: query.archived === "true" ? { $type: "date" as const } : null, ...(query.status && { status: query.status }),
        ...(query.topic ? { "data.enquiryType": query.topic } : kind === "contact" && { "data.enquiryType": { $nin: routedTopics } }) };
      const [total, items] = await Promise.all([forms().countDocuments(filter),
      forms().find(filter).sort({ createdAt: -1 }).skip((query.page - 1) * query.limit).limit(query.limit).toArray()]);
      res.json({ total, items: items.map(item => show(item)) });
    });
    router.get(prefix + "/export", ...auth.requirePermission((kind + ".export") as Permission, "exportData"), async (req, res) => {
      const query = parse(z.strictObject({ ...pagination, topic: topicFor(kind) }), req.query);
      const items = await forms().find({ kind, deletedAt: null, ...(query.topic ? { "data.enquiryType": query.topic } : kind === "contact" && { "data.enquiryType": { $nin: routedTopics } }) }).sort({ createdAt: -1 }).skip((query.page - 1) * query.limit).limit(query.limit).toArray();
      await audit(req, "FORM_EXPORTED", kind, undefined, undefined, { count: items.length });
      res.attachment(kind + ".csv").type("text/csv").send(["Reference,Name,Email,Phone,Status",
        ...items.map(item => [item.reference, item.name, item.email, item.mobile, item.status].map(csvCell).join(","))].join("\r\n"));
    });
    router.get(prefix + "/:id", ...auth.requirePermission((kind + ".read") as Permission), async (req, res) => {
      const { topic } = parse(z.strictObject({ topic: topicFor(kind) }), req.query);
      const { id } = parse(z.strictObject({ id: objectId }), req.params);
      const record = await forms().findOne({ _id: new ObjectId(id), kind, ...(topic && { "data.enquiryType": topic }) });
      if (!record) throw new HttpError(404, "Record not found");
      res.json(show(record, true));
    });
    const change = (operation: "update" | "archive" | "restore") => async (req: Request, res: NonNullable<Request["res"]>) => {
      parse(empty, req.query);
      const { id } = parse(z.strictObject({ id: objectId }), req.params);
      const input = parse(z.strictObject({
        version: z.number().int().min(0), ...(operation === "update" ? {
          notes: text(0, 2000).optional(), status: z.enum(["NEW", "IN_PROGRESS", "CLOSED"]).optional(),
        } : {})
      }), req.body);
      const filter = { _id: new ObjectId(id), kind, deletedAt: operation === "restore" ? { $type: "date" as const } : null };
      const before = await forms().findOne(filter);
      if (!before) throw new HttpError(404, "Record not found");
      const updated = await forms().findOneAndUpdate({ ...filter, version: input.version }, {
        $set: {
          updatedAt: new Date(), updatedBy: res.locals.actor._id,
          ...(typeof input.notes === "string" && { notes: input.notes }),
          ...(typeof input.status === "string" && ["NEW", "IN_PROGRESS", "CLOSED"].includes(input.status) && { status: input.status as FormRow["status"] }),
          ...(operation === "archive" && { deletedAt: new Date(), deletedBy: res.locals.actor._id }),
          ...(operation === "restore" && { deletedAt: null, deletedBy: null }),
        }, $inc: { version: 1 }
      }, { returnDocument: "after" });
      if (!updated) throw new HttpError(409, "Record changed. Reload before saving.");
      await audit(req, "FORM_" + operation.toUpperCase(), kind, id, { status: before.status, archived: Boolean(before.deletedAt) },
        { status: updated.status, archived: Boolean(updated.deletedAt) });
      res.json(show(updated, true));
    };
    router.patch(prefix + "/:id", ...auth.requirePermission((kind + ".update") as Permission), change("update"));
    router.delete(prefix + "/:id", ...auth.requirePermission((kind + ".archive") as Permission), change("archive"));
    router.post(prefix + "/:id/restore", ...auth.requirePermission((kind + ".restore") as Permission, "restoreForms"), change("restore"));
  }

  return { router, ensureOpen, submit, timed, captcha };
}
