import { sections, sectionKey } from "./contentLibrary.ts";
import { icoaInbox, icoaTopic } from "./icoaIntake.ts";
import { ajoInbox, ajoTopic } from "./ajoIntake.ts";
import { yjInbox, yjTopic } from "./yogshalaJobsIntake.ts";
import { yogshalaClinicInbox, yogshalaClinicTopic } from "./yogshalaClinicIntake.ts";
import { Router } from "express";
import { ObjectId, type Filter } from "mongodb";
import { z } from "zod";
import type { createAuth, Permission } from "./auth.ts";
import { HttpError, parse } from "./http.ts";
import { audit, database, live } from "./store.ts";
import { text } from "./validation.ts";
import { locationPath } from "./seo/locationPath.ts";
import { hasPage } from "./seo/places.ts";
import { limit } from "./rate.ts";
import { festivalTopic } from "./festivalIntake.ts";
import { ihweTopic, ihweInbox } from "./ihweIntake.ts";
import { boeTopic, boeInbox } from "./boeIntake.ts";
import { ihexTopic, ihexInbox } from "./ihexIntake.ts";
import { phweTopic, phweInbox } from "./phweIntake.ts";
import { mbmaTopic, mbmaInbox } from "./mbmaIntake.ts";
import { clinicTopic, clinicInbox } from "./clinicIntake.ts";
import { ngtFarmsTopic, ngtFarmsInbox } from "./ngtFarmsIntake.ts";
import { icaTopic, icaInbox } from "./icaIntake.ts";
import { ssbsTopic, ssbsInbox } from "./ssbsIntake.ts";
import { aviralGangaTopic, aviralGangaInbox } from "./aviralGangaIntake.ts";
import { bdweTopic, bdweInbox } from "./bdweIntake.ts";
import { annSewaTopic, annSewaInbox } from "./annSewaIntake.ts";

const categories = ["forms", "donations", "careers", "staff", "content", "media", "system"] as const;
type Category = typeof categories[number];
type Row = { _id: ObjectId; [key: string]: unknown };
export type AdminSearchRecord = {
  id: string; category: Category; module: string; title: string; detail: string; reference: string;
  contact: string; status: string; href: string; createdAt?: string;
};
const body = z.strictObject({ query: text(3, 120).refine(value => (value.match(/[\p{L}\p{N}]/gu) ?? []).length >= 3), category: z.enum(["all", ...categories]).default("all"), cursor: z.record(z.string().regex(/^[a-z0-9_]{1,64}$/), z.number().int().min(0).max(100000)).optional() });
const empty = z.strictObject({});
const LIMIT = 60;
const TIMEOUT = 2500;
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const str = (value: unknown) => typeof value === "string" ? value.trim().slice(0, 180) : typeof value === "number" && Number.isFinite(value) ? String(value) : "";
const obj = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const date = (value: unknown) => value instanceof Date && Number.isFinite(value.getTime()) ? value.toISOString() : undefined;
const idOf = (row: Row) => row._id.toHexString();
const join = (...values: unknown[]) => values.map(str).filter(Boolean).join(" · ");
const direct = (path: string, id: string) => `${path}?open=${encodeURIComponent(id)}`;
const phoneMask = (value: unknown) => { const digits = str(value).replace(/\D/g, ""); return digits.length >= 4 ? "•••• " + digits.slice(-4) : ""; };
const emailMask = (value: unknown) => { const parts = str(value).split("@"); return parts.length === 2 ? `${parts[0].slice(0, 1)}•••@${parts[1]}` : ""; };
const contact = (email: unknown, phone: unknown) => join(emailMask(email), phoneMask(phone));
const isId = (query: string) => /^[a-f\d]{24}$/i.test(query);

const FORMS: Record<string, [Permission, string, string]> = {
  contact: ["contact.read", "Contact enquiries", "/forms/contact"], csr: ["csr.read", "CSR partnerships", "/forms/csr"],
  support: ["support.read", "Support requests", "/forms/support"], volunteer: ["volunteer.read", "Volunteers", "/forms/volunteer"],
  member: ["member.read", "Membership", "/forms/member"], campus: ["campus.read", "Campus engagement", "/forms/campus"],
  ayush: ["ayush.read", "Ayush Mitra", "/forms/ayush"], ayushProvider: ["ayushProvider.read", "Ayush providers", "/forms/ayushProvider"],
  tgmy: ["tgmy.read", "TGMY registrations", "/forms/tgmy"], tgmyEnquiry: ["tgmyEnquiry.read", "TGMY enquiries", "/forms/tgmyEnquiry"],
  tgmyUpdate: ["tgmyUpdate.read", "TGMY updates", "/forms/tgmyUpdate"], kathaUpdate: ["kathaUpdate.read", "Bhagwat Katha updates", "/forms/kathaUpdate"],
  kathaHosting: ["kathaHosting.read", "Bhagwat Katha hosting", "/forms/kathaHosting"], kathaSewa: ["kathaSewa.read", "Bhagwat Katha sewa", "/forms/kathaSewa"],
};
// Each form names its organisation field differently. Every key is an explicit, non-secret business field.
const ORG_KEYS = ["data.organisationName", "data.organisation", "data.organizationName", "data.institutionName", "data.companyName", "data.organisation_brand",
  "data.organisation_institution", "data.company_institution", "data.institution_company", "data.institution_group", "data.startup_organisation",
  "data.enterprise_name", "data.organisation_media", "data.institution_practice", "data.org", "data.organisation_name", "data.organisation_employer_id"];
const organisationOf = (data: Record<string, unknown>) => ORG_KEYS.map(key => str(data[key.slice(5)])).find(Boolean) ?? "";
const CONTACT_TOPICS = new Map<string, string>([["Media & Press", "/media-enquiries"], [festivalTopic, "/film-festival-submissions"], [ihweTopic, ihweInbox], [boeTopic, boeInbox],
  [ihexTopic, ihexInbox], [phweTopic, phweInbox], [mbmaTopic, mbmaInbox], [ngtFarmsTopic, ngtFarmsInbox], [icaTopic, icaInbox], [icoaTopic, icoaInbox], [ajoTopic, ajoInbox], [yjTopic, yjInbox],
  [ssbsTopic, ssbsInbox], [aviralGangaTopic, aviralGangaInbox], [bdweTopic, bdweInbox], [annSewaTopic, annSewaInbox],
  [yogshalaClinicTopic, yogshalaClinicInbox], [clinicTopic, clinicInbox]]);

function record(row: Row, category: Category, module: string, title: unknown, href: string,
  fields: { detail?: unknown; reference?: unknown; email?: unknown; phone?: unknown; status?: unknown } = {}): AdminSearchRecord {
  return { id: `${category}:${module}:${idOf(row)}`, category, module, title: str(title) || str(fields.reference) || module,
    detail: str(fields.detail), reference: str(fields.reference), contact: contact(fields.email, fields.phone), status: str(fields.status), href,
    createdAt: date(row.createdAt ?? row.updatedAt) };
}

type Fields = { text: string[]; phone?: string[]; email?: string[]; amount?: string };
function matchFields(query: string, fields: Fields): Filter<Row> | null {
  const digits = query.replace(/\D/g, "");
  const phoneQuery = /^\+?[\d\s().-]+$/.test(query) && digits.length >= 4;
  const completeEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(query);
  if (completeEmail) {
    if (!fields.email?.length) return null;
    return { $or: fields.email.map(field => ({ [field]: { $in: [query, query.toLowerCase()] } })) };
  }
  if (phoneQuery) {
    const normalized = digits.length === 11 && digits.startsWith("0") ? digits.slice(1) : digits;
    const pattern = new RegExp(normalized.split("").join("[ .()\\-]{0,3}"));
    const variants = [...new Set([query, normalized, "+" + normalized, ...(normalized.length === 10 ? ["+91" + normalized, "91" + normalized, "0" + normalized] : normalized.length === 12 && normalized.startsWith("91") ? [normalized.slice(2), "0" + normalized.slice(2)] : [])])];
    const matches: Filter<Row>[] = (fields.phone ?? []).map(field => ({ [field]: normalized.length >= 10 ? { $in: variants } : pattern }));
    // A numeric reference, employee id or postal code can also be searched.
    if (!query.startsWith("+") && !/[() ]/.test(query)) matches.push(...fields.text.map(field => ({ [field]: normalized.length < 10 ? new RegExp(escapeRegex(query), "i") : query })));
    if (isId(query)) matches.push({ _id: new ObjectId(query) });
    if (fields.amount && /^\d{4,9}$/.test(query)) matches.push({ [fields.amount]: Number(query) * 100 });
    return matches.length ? { $or: matches } : null;
  }
  const terms = query.split(/\s+/).filter(Boolean).slice(0, 6);
  const all = [...fields.text, ...(fields.email ?? []), ...(fields.phone ?? [])];
  if (query.includes("₹") && fields.amount && /^₹\s*\d+(?:\.\d{1,2})?$/.test(query)) return { [fields.amount]: Math.round(Number(query.replace("₹", "")) * 100) };
  const conditions = terms.map(term => ({ $or: all.map(field => ({ [field]: new RegExp(escapeRegex(term), "i") })) }));
  if (!conditions.length || !all.length) return null;
  const matched: Filter<Row> = { $and: conditions };
  return isId(query) ? { $or: [{ _id: new ObjectId(query) }, matched] } : matched;
}

async function findRows(collection: string, query: string, fields: Fields, projection: Record<string, 1>, count: number, extra: Filter<Row> = live, offset = 0) {
  const filter = matchFields(query, fields);
  if (!filter) return [];
  return database().collection<Row>(collection).find({ $and: [extra, filter] }, { projection, maxTimeMS: TIMEOUT })
    .sort({ createdAt: -1, _id: -1 }).skip(offset).limit(count).toArray();
}

type Source = { id: string; category: Category; permissions: Permission[]; run: (query: string, count: number, offset: number) => Promise<AdminSearchRecord[]> };
function source(category: Category, permission: Permission, collection: string, fields: Fields, projection: Record<string, 1>, view: (row: Row) => AdminSearchRecord): Source {
  return { id: collection, category, permissions: [permission], run: async (query, count, offset) => (await findRows(collection, query, fields, projection, count, collection === "ngt_site_pages" ? { ...live, key: { $not: /^ui/ } } : live, offset)).map(view) };
}

function formsSource(permissions: Permission[]): Source | null {
  const kinds = Object.entries(FORMS).filter(([, entry]) => permissions.includes(entry[0])).map(([kind]) => kind);
  if (!kinds.length) return null;
  return { id: "ngt_public_intake", category: "forms", permissions: kinds.map(kind => FORMS[kind][0]), run: async (query, count, offset) => {
    const rows = await findRows("ngt_public_intake", query, {
      text: ["name", "reference", "kind", "status", "data.enquiryType", ...ORG_KEYS, "data.farmerName", "data.city", "data.district", "data.district_city", "data.state", "data.state_ut", "data.location",
        "data.formId", "data.formKey", "data.requestType", "data.request_type", "data.topic", "data.relation", "data.service", "data.supportType", "data.preferredMission", "data.project", "data.title", "data.filmTitle",
        "data.session_title", "data.abstract_title", "data.speaker_name", "data.participant_name", "data.author_presenter", "data.coordinator_name", "data.founder_contact_name",
        "data.subject", "data.existing_reference", "data.past_reference", "data.pinCode", "data.message", "data.brief", "data.details", "data.note", "data.schoolName", "data.department",
        "data.discipline", "data.category", "data.type", "data.country", "data.member_id", "data.membershipId", "data.receiptNumber",
        "data.designation", "data.profession", "data.role", "data.job_title", "data.contact_person", "data.professional_category", "data.institution_course", "data.preferred_country", "data.city_state_country", "data.city_state", "data.current_country_city", "data.interest", "data.commitment", "data.address", "data.locality", "data.items", "notes", "ayush.providerReference", "tgmy.videoReference"],
      email: ["email", "data.email", "data.email_address", "data.workEmail", "data.work_email", "data.contact_email"], phone: ["mobile", "data.mobile", "data.mobile_number", "data.phone", "data.contactNumber", "data.whatsappNumber"],
    }, { kind: 1, name: 1, reference: 1, email: 1, mobile: 1, status: 1, createdAt: 1, "data.enquiryType": 1, ...Object.fromEntries(ORG_KEYS.map(key => [key, 1] as const)),
      "data.city": 1, "data.formId": 1, "data.requestType": 1, "data.topic": 1, "data.service": 1, "data.supportType": 1 }, count, { ...live, kind: { $in: kinds } }, offset);
    return rows.map(row => {
      const data = obj(row.data), [, label, defaultPath] = FORMS[str(row.kind)];
      const topic = str(data.enquiryType), special = row.kind === "contact" ? CONTACT_TOPICS.get(topic) : undefined;
      return record(row, "forms", special ? topic : label, row.name, direct(special ?? defaultPath, idOf(row)), {
        reference: row.reference, email: row.email, phone: row.mobile, status: row.status,
        detail: join(special ? data.formId ?? data.requestType : topic, organisationOf(data), data.city, data.service ?? data.topic ?? data.supportType),
      });
    });
  } };
}

const SOURCES: Source[] = [
  source("content", "content.read", "ngt_content_library", { text: ["title", "subtitle", "section", "body"] },
    { section: 1, title: 1, subtitle: 1, published: 1, createdAt: 1 }, row => {
      const section = sections[parse(sectionKey, row.section)];
      return record(row, "content", section.label, row.title, direct(section.href, idOf(row)), { detail: row.subtitle, status: row.published ? "Published" : "Draft" });
    }),
  source("donations", "donation.read", "donations", { text: ["name", "donationPackage"], email: ["email"], phone: ["phone"] },
    { name: 1, email: 1, phone: 1, donationPackage: 1, amount: 1, createdAt: 1 }, row => record(row, "donations", "Historical donations", row.name, "/donations", { detail: join(typeof row.amount === "number" ? `₹${row.amount}` : "", row.donationPackage), email: row.email, phone: row.phone })),
  source("forms", "contact.read", "agritechenquiries", { text: ["contactName", "referenceNumber", "enquiryType", "formKey", "assignedQueue", "status"], email: ["email"], phone: ["mobile"] },
    { contactName: 1, referenceNumber: 1, enquiryType: 1, email: 1, mobile: 1, status: 1, createdAt: 1 }, row => record(row, "forms", "Agritech Innovate India", row.contactName,
      `/agritech-innovate-india-submissions?ref=${encodeURIComponent(str(row.referenceNumber))}`, { reference: row.referenceNumber, detail: row.enquiryType, email: row.email, phone: row.mobile, status: row.status })),
  source("donations", "donation.read", "ngt_donations", { text: ["donorName", "missionTitle", "activityTitle", "missionSlug", "paymentReference", "orderId", "subscriptionId", "status"], email: ["email"], phone: ["phone"], amount: "amountPaise" },
    { donorName: 1, email: 1, phone: 1, missionTitle: 1, activityTitle: 1, amountPaise: 1, paymentReference: 1, status: 1, createdAt: 1 }, row => record(row, "donations", "Donations", row.donorName, direct("/donations", idOf(row)), {
      reference: row.paymentReference, detail: join(typeof row.amountPaise === "number" ? `₹${row.amountPaise / 100}` : "", row.missionTitle, row.activityTitle), email: row.email, phone: row.phone,
      // Payment capture is held in the payments collection, so avoid reporting the order's stale status as payment status.
    })),
  source("careers", "career.read", "ngt_career_jobs", { text: ["title", "slug", "jobCode", "department", "company", "location", "designation", "skills", "status"] },
    { title: 1, jobCode: 1, department: 1, location: 1, status: 1, createdAt: 1 }, row => record(row, "careers", "Job postings", row.title, direct("/job-postings", idOf(row)), { reference: row.jobCode, detail: join(row.department, row.location), status: row.status })),
  source("staff", "staff.read", "users", { text: ["first_name", "last_name", "username", "employeeId", "status"], email: ["email"], phone: ["mobile"] },
    { first_name: 1, last_name: 1, employeeId: 1, email: 1, mobile: 1, status: 1, createdAt: 1 }, row => record(row, "staff", "Staff", [str(row.first_name), str(row.last_name)].filter(Boolean).join(" "), direct("/staff", idOf(row)), { reference: row.employeeId, email: row.email, phone: row.mobile, status: row.status })),
  source("system", "role.read", "staff_roles", { text: ["name", "slug", "description", "status"] }, { name: 1, slug: 1, status: 1, createdAt: 1 },
    row => record(row, "system", "Roles & permissions", row.name, direct("/roles", idOf(row)), { reference: row.slug, status: row.status })),
  source("content", "content.read", "blogs", { text: ["title", "slug", "author", "category", "tags"] }, { title: 1, slug: 1, author: 1, category: 1, status: 1, createdAt: 1 },
    row => record(row, "content", "Blogs & insights", row.title, `/blogs/new?id=${idOf(row)}`, { reference: row.slug, detail: join(row.category, row.author), status: row.status })),
  // Blog community records (comments, contributors, article submissions, newsletter) open in the Blogs tabs by opaque id
  source("content", "content.read", "blog_comments", { text: ["name", "referenceNumber", "blogSlug", "blogTitle", "status"], email: ["email"] },
    { name: 1, referenceNumber: 1, blogSlug: 1, blogTitle: 1, email: 1, status: 1, createdAt: 1 }, row => record(row, "content", "Blog comments", row.name,
      `/blogs?tab=comments&open=${idOf(row)}`, { reference: row.referenceNumber, detail: row.blogTitle || row.blogSlug, email: row.email, status: row.status })),
  source("content", "content.read", "blog_contributors", { text: ["fullName", "referenceNumber", "profession", "primaryCategory", "status"], email: ["email"] },
    { fullName: 1, referenceNumber: 1, profession: 1, primaryCategory: 1, email: 1, status: 1, createdAt: 1 }, row => record(row, "content", "Blog contributors", row.fullName,
      `/blogs?tab=contributors&open=${idOf(row)}`, { reference: row.referenceNumber, detail: join(row.primaryCategory, row.profession), email: row.email, status: row.status })),
  source("content", "content.read", "blog_submissions", { text: ["title", "referenceNumber", "contributorRef", "contactName", "category", "status"], email: ["contactEmail"] },
    { title: 1, referenceNumber: 1, contactName: 1, contactEmail: 1, category: 1, language: 1, status: 1, createdAt: 1 }, row => record(row, "content", "Blog article submissions", row.title,
      `/blogs?tab=submissions&open=${idOf(row)}`, { reference: row.referenceNumber, detail: join(row.category, row.language, row.contactName), email: row.contactEmail, status: row.status })),
  source("content", "content.read", "blog_newsletter_subscribers", { text: ["referenceNumber", "status"], email: ["email"] },
    { referenceNumber: 1, email: 1, status: 1, createdAt: 1 }, row => record(row, "content", "Blog newsletter", row.referenceNumber || "Newsletter subscriber",
      `/blogs?tab=newsletter&open=${idOf(row)}`, { reference: row.referenceNumber, email: row.email, status: row.status })),
  source("content", "content.read", "blog_categories", { text: ["name", "slug", "shortDescription", "parentCategory", "visibility"] },
    { name: 1, slug: 1, parentCategory: 1, visibility: 1, createdAt: 1 }, row => record(row, "content", "Blog categories", row.name,
      `/blogs/categories/new?id=${idOf(row)}`, { reference: row.slug, detail: str(row.parentCategory), status: row.visibility })),
  source("content", "content.read", "faqs", { text: ["question", "slug", "category", "subCategory", "shortAnswer"] }, { question: 1, category: 1, subCategory: 1, status: 1, createdAt: 1 },
    row => record(row, "content", "FAQs", row.question, `/faqs/new?id=${idOf(row)}`, { detail: join(row.category, row.subCategory), status: row.status })),
  source("content", "content.read", "ngt_site_pages", { text: ["key", "title", "path", "seo.metaTitle", "seo.metaDescription"] }, { key: 1, title: 1, path: 1, updatedAt: 1 },
    row => record(row, "content", "Pages & CMS", row.title ?? row.key, `/pages?record=${encodeURIComponent(str(row.key))}`, { reference: row.path })),
  source("media", "media.read", "ngt_media_posts", { text: ["title", "rawTitle", "sourceName", "author", "section", "status", "summary", "url", "videoId"] },
    { title: 1, sourceName: 1, status: 1, section: 1, createdAt: 1 }, row => record(row, "media", "Media feed", row.title, direct("/media-feed", idOf(row)), { detail: join(row.sourceName, row.section), status: row.status })),
  source("system", "audit.read", "ngt_audit_events", { text: ["action", "entityType", "entityId", "userId", "actorName"] }, { action: 1, entityType: 1, entityId: 1, actorName: 1, at: 1 },
    row => record({ ...row, createdAt: row.at }, "system", "Audit history", row.action, direct("/activity-log", idOf(row)), { reference: row.entityId, detail: join(row.entityType, row.actorName) })),
];

// Location pages (a place, a topic in a place, or a service in a city) are kept under their address, not an ObjectId
const locationSource: Source = { id: "ngt_seo_locations", category: "content", permissions: ["seo.read"], run: async (query, count, offset) => {
  const filter = matchFields(query, { text: ["name", "title", "slug", "service", "city", "topicName", "pincodes"] });
  if (!filter) return [];
  const rows = await database().collection<{ _id: string; [key: string]: unknown }>("ngt_seo_locations").find({ $and: [filter, live, { $or: [...hasPage.$or, { level: { $exists: false } }] }] } as Filter<{ _id: string }>,
    { projection: { name: 1, level: 1, title: 1, service: 1, city: 1, topicName: 1, place: 1, published: 1, updatedAt: 1 }, maxTimeMS: TIMEOUT }).sort({ updatedAt: -1, _id: 1 }).skip(offset).limit(count).toArray();
  return rows.map(({ _id, ...row }) => ({ id: "content:location:" + _id, category: "content", module: "Location pages", title: str(row.name) || str(row.title) || str(row.topicName), detail: join(row.level, row.service, row.city, row.place),
    reference: locationPath({ slug: _id, service: row.service }), contact: "", status: row.published ? "Published" : "Draft", href: `/seo?tab=locations&open=${encodeURIComponent(_id)}`, createdAt: date(row.updatedAt) }));
} };

// The receipt/payment id belongs to a donation. Always join back to a live donation before exposing it.
const paymentSource: Source = { id: "ngt_donation_payments", category: "donations", permissions: ["donation.read"], run: async (query, count, offset) => {
  const filter = matchFields(query, { text: ["receipt", "_id", "kind"], amount: "amountPaise" });
  if (!filter) return [];
  const rows = await database().collection<Row>("ngt_donation_payments").aggregate<Row & { donation: Row }>([
    { $match: filter }, { $sort: { capturedAt: -1, _id: -1 } },
    { $lookup: { from: "ngt_donations", localField: "donationId", foreignField: "_id", as: "donation", pipeline: [{ $match: live }, { $project: { donorName: 1, missionTitle: 1, email: 1, phone: 1 } }] } },
    { $unwind: "$donation" }, { $skip: offset }, { $limit: count }, { $project: { receipt: 1, amountPaise: 1, refundedAt: 1, capturedAt: 1, donation: 1 } },
  ], { maxTimeMS: TIMEOUT }).toArray();
  return rows.map(row => ({ ...record({ ...row, _id: row.donation._id, createdAt: row.capturedAt }, "donations", "Payment receipts", row.donation.donorName,
    direct("/donations", idOf(row.donation)), { reference: row.receipt, detail: join(typeof row.amountPaise === "number" ? `₹${row.amountPaise / 100}` : "", row.donation.missionTitle),
      email: row.donation.email, phone: row.donation.phone, status: row.refundedAt ? "REFUNDED" : "PAID" }), id: `payment:${String(row._id)}` }));
} };

function feeSource(collection: string, permission: Permission, kind: string, module: string, path: string, topic?: string): Source {
  return { id: collection, category: "forms", permissions: [permission], run: async (query, count, offset) => {
    const filter = matchFields(query, { text: ["applicationReference", "transactionRef", "receiptNumber", "orderId", "gatewayPaymentId", "status"], amount: "amountPaise" });
    if (!filter) return [];
    const rows = await database().collection<Row>(collection).aggregate<Row & { form: Row }>([
      { $match: filter }, { $sort: { createdAt: -1, _id: -1 } },
      { $lookup: { from: "ngt_public_intake", localField: "applicationId", foreignField: "_id", as: "form", pipeline: [{ $match: { ...live, kind, ...(topic && { "data.enquiryType": topic }) } }, { $project: { name: 1, email: 1, mobile: 1, reference: 1 } }] } },
      { $unwind: "$form" }, { $skip: offset }, { $limit: count }, { $project: { form: 1, receiptNumber: 1, applicationReference: 1, amountPaise: 1, status: 1, createdAt: 1 } },
    ], { maxTimeMS: TIMEOUT }).toArray();
    return rows.map(row => record(row, "forms", module, row.form.name, direct(path, idOf(row.form)), { reference: row.receiptNumber ?? row.applicationReference, detail: join(row.form.reference, typeof row.amountPaise === "number" ? `₹${row.amountPaise / 100}` : ""), email: row.form.email, phone: row.form.mobile, status: row.status }));
  } };
}
const FEE_SOURCES = [
  feeSource("ngt_ayush_payments", "ayushProvider.read", "ayushProvider", "Ayush registration payments", "/forms/ayushProvider"),
  feeSource("ngt_tgmy_payments", "tgmy.read", "tgmy", "TGMY registration payments", "/forms/tgmy"),
  feeSource("ngt_film_festival_payments", "contact.read", "contact", "Film Festival payments", "/film-festival-submissions", festivalTopic),
];

function careerSource(cv: boolean): Source {
  return { id: cv ? "ngt_career_analyses" : "ngt_career_applications", category: "careers", permissions: ["career.read"], run: async (query, count, offset) => {
    const fields: Fields = {
      text: ["applicationId", "status", "hrStatus", "candidate.name", "candidate.location", "candidate.currentCompany", "candidate.currentDesignation", "candidate.skills", "job.title", "job.jobCode"],
      email: ["candidate.email"], phone: ["candidate.phone", "candidate.phones", "candidate.verifiedPhone"],
    };
    const matched = matchFields(query, fields);
    if (!matched) return [];
    const rows = await database().collection<Row>(cv ? "ngt_career_analyses" : "ngt_career_applications").aggregate<Row & { candidate: Row; job?: Row }>([
      { $match: cv ? { status: "COMPLETED" } : live },
      { $lookup: { from: "ngt_career_candidates", localField: "candidateId", foreignField: "_id", as: "candidate", pipeline: [
        { $match: live }, { $project: { name: 1, email: 1, phone: 1, phones: 1, verifiedPhone: 1, currentCompany: 1, currentDesignation: 1, location: 1, skills: 1 } },
      ] } }, { $unwind: "$candidate" },
      { $lookup: { from: "ngt_career_jobs", localField: "jobId", foreignField: "_id", as: "job", pipeline: [{ $project: { title: 1, jobCode: 1 } }] } },
      { $unwind: { path: "$job", preserveNullAndEmptyArrays: true } },
      { $match: isId(query) ? { $or: [matched, { candidateId: new ObjectId(query) }] } : matched },
      ...(cv ? [
        { $lookup: { from: "ngt_career_applications", let: { candidate: "$candidateId", job: "$jobId" }, as: "applied", pipeline: [
          { $match: { ...live, $expr: { $and: [{ $eq: ["$candidateId", "$$candidate"] }, { $eq: ["$jobId", "$$job"] }] } } }, { $limit: 1 }, { $project: { _id: 1 } },
        ] } }, { $match: { "applied.0": { $exists: false } } },
        // The board displays the latest completed CV for each candidate and job.
        { $sort: { createdAt: -1, _id: -1 } }, { $group: { _id: { candidate: "$candidateId", job: "$jobId" }, result: { $first: "$$ROOT" } } }, { $replaceRoot: { newRoot: "$result" } },
      ] : []),
      { $sort: { createdAt: -1, _id: -1 } }, { $skip: offset }, { $limit: count },
      { $project: { applicationId: 1, candidate: 1, job: 1, status: 1, createdAt: 1 } },
    ], { maxTimeMS: TIMEOUT }).toArray();
    return rows.map(row => {
      const ref = str(row.applicationId) || idOf(row);
      return record(row, "careers", cv ? "Candidate CVs" : "Career applications", row.candidate.name, direct("/applications-ai-response", ref), {
        reference: ref, detail: join(row.job?.title, row.candidate.currentCompany), email: row.candidate.email,
        phone: row.candidate.verifiedPhone ?? row.candidate.phone, status: cv ? "CV_UPLOADED" : row.status,
      });
    });
  } };
}
const CAREER_SOURCES = [careerSource(false), careerSource(true)];

export async function adminSearchIndexes() {
  const indexed = [
    ["ngt_public_intake", "mobile"], ["ngt_public_intake", "email"], ["ngt_donations", "phone"], ["ngt_donations", "email"],
    ["ngt_career_candidates", "phone"], ["ngt_career_candidates", "verifiedPhone"], ["ngt_career_candidates", "email"],
    ["agritechenquiries", "mobile"], ["agritechenquiries", "email"],
  ];
  await Promise.all(indexed.map(([collection, field]) => database().collection(collection).createIndex({ [field]: 1, deletedAt: 1 })));
}

export function createAdminSearch(auth: ReturnType<typeof createAuth>) {
  const router = Router();
  // This endpoint spans existing modules; the actor's current read permissions are checked for every source.
  router.post("/admin/search", auth.authenticate, async (req, res) => {
    parse(empty, req.query);
    const { query, category, cursor } = parse(body, req.body);
    const permissions = res.locals.permissions as Permission[];
    const intake = formsSource(permissions);
    const sources = [...(intake ? [intake] : []), ...SOURCES, locationSource, ...FEE_SOURCES, paymentSource, ...CAREER_SOURCES]
      .filter(source => source.permissions.every(permission => permissions.includes(permission)) && (category === "all" || source.category === category));
    if (!sources.length) throw new HttpError(403, "No searchable records are available for this role");
    for (const source of sources) for (const permission of source.permissions) auth.checkPermission(res, permission);
    await limit(req, "admin-global-search", res.locals.actor._id.toHexString(), 50, 60_000);
    // Each source owns its cursor. A slow source can retry the same offset without skipping records from it.
    const pending = cursor ? sources.filter(source => Object.hasOwn(cursor, source.id)) : sources;
    const perSource = Math.max(1, Math.min(category === "all" ? 12 : 25, Math.floor(LIMIT / Math.max(1, pending.length))));
    const settled = await Promise.allSettled(pending.map(source => source.run(query, perSource + 1, cursor?.[source.id] ?? 0)));
    const next: Record<string, number> = {};
    const rows: AdminSearchRecord[] = [];
    const more = new Set<Category>();
    let failed = 0;
    for (const [index, result] of settled.entries()) {
      const { id, category: sourceCategory } = pending[index];
      const offset = cursor?.[id] ?? 0;
      if (result.status === "rejected") { failed++; next[id] = offset; continue; }
      rows.push(...result.value.slice(0, perSource));
      if (result.value.length > perSource && offset + perSource <= 100000) { next[id] = offset + perSource; more.add(sourceCategory); }
    }
    if (pending.length && failed === pending.length) throw new HttpError(503, "Record search is temporarily unavailable");
    const exact = (row: AdminSearchRecord) => Number(row.reference.toLowerCase() === query.toLowerCase()) * 3 + Number(row.title.toLowerCase() === query.toLowerCase());
    const results = rows.sort((a, b) => exact(b) - exact(a) || (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
    const nextCursor = Object.keys(next).length ? next : null;
    const partial = failed > 0;
    // Queries can be names, phone numbers and email addresses. The audit contains only category and result counts.
    await audit(req, "ADMIN_GLOBAL_SEARCH", "admin_search", undefined, undefined, { category, resultCount: results.length, partial });
    // `more` lists the record types that hold further matches, so the admin can show "12+" on a category.
    res.json({ results, cursor: nextCursor, limited: Boolean(nextCursor), partial, more: categories.filter(value => more.has(value)) });
  });
  return router;
}
