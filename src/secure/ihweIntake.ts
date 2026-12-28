// IHWE 2027 (International Health & Wellness Expo, 19–21 August 2027): the nine public forms of the IHWE 2027
// Developer Handoff ("Form Fields", "Choices", "Submission Flow"). One endpoint, POST /ihwe/2027/submissions, takes
// multipart form data: `fields` (JSON, keyed by the handoff's Field Keys) and at most one file (abstractFile or
// supportingFile). Records are stored as contact records with enquiryType "IHWE 2027" (their own admin inbox,
// /ihwe-2027) and reference NGT-IHW-<year>-<code>. Files are checked, virus-scanned and kept encrypted like
// member and volunteer uploads; only staff with contact.read can open them.
import { ihweDates } from "./ihweSchedule.ts";
import { database } from "./store.ts";
import { readFileSync } from "node:fs";
import { Router, type RequestHandler } from "express";
import multer from "multer";
import sharp from "sharp";
import { z } from "zod";
import type { Config } from "./env.ts";
import type { createForms } from "./forms.ts";
import { HttpError, parse } from "./http.ts";
import { email, personName, text, worldPhone } from "./validation.ts";
import { ip, limit } from "./rate.ts";
import { inspectPdf, virusScan } from "./fileScan.ts";
import { savePrivateFiles, type PrivateContentType } from "./uploads.ts";

export const ihweTopic = "IHWE 2027";
export const ihweInbox = "/ihwe-2027";
export const IHWE_FORM_IDS = ["stall", "visitor", "partner", "buyer", "group", "general", "delegate", "abstract", "award"] as const;
export type IhweFormId = (typeof IHWE_FORM_IDS)[number];

type Choices = Record<"country" | "sector" | "stallArea" | "stallType" | "state" | "visitPurpose" | "partnerEnquiryType" | "interest"
  | "participationType" | "groupType" | "topic" | "delegateCategory" | "discipline" | "track" | "presentation" | "awardCategory"
  | "nominationType" | "expoDates", string[]>;
/** Same file as ngt_frontend/components/event/ihweChoices.json */
export const ihweChoices = JSON.parse(readFileSync(new URL("./ihweChoices.json", import.meta.url), "utf8")) as Choices;

const mb = 1024 * 1024;
const MAX_FILE = 10 * mb;

/* ================= Field rules (handoff "Form Fields") ================= */

const hasLetter = (value: string) => /\p{L}/u.test(value);
const required = (max: number) => text(1, max).refine(hasLetter, "Enter words, not only numbers or symbols");
const optional = (max: number) => text(1, max).optional();
const choice = (list: string[]) => z.string().refine(value => list.includes(value), "Choose an option.");
const webAddress = z.string().max(500).refine(value => {
  const url = URL.parse(value.trim());
  return Boolean(url && (url.protocol === "https:" || url.protocol === "http:") && url.hostname.includes(".") && !url.username && !url.password);
}, "Enter an http:// or https:// web address.").transform(value => value.trim());
const expoDate = z.iso.date();

const c = ihweChoices;
const common = { name: personName(120), email, mobile: worldPhone, contactConsent: z.literal(true), consent: z.literal(true).optional(), message: optional(2000) };
const forms = {
  stall: z.strictObject({ ...common, formId: z.literal("stall"), organisation: required(180), sector: choice(c.sector),
    country: choice(c.country).optional(), stallArea: choice(c.stallArea).optional(), stallType: choice(c.stallType).optional(), website: webAddress.optional() }),
  visitor: z.strictObject({ ...common, formId: z.literal("visitor"), city: optional(120), state: choice(c.state).optional(),
    country: choice(c.country).optional(), profession: optional(120), visitDate: expoDate, visitPurpose: choice(c.visitPurpose).optional() }),
  // the handoff's partner field "enquiryType" is stored as partnerEnquiryType: enquiryType holds the inbox topic
  partner: z.strictObject({ ...common, formId: z.literal("partner"), organisation: required(180), designation: optional(120),
    country: choice(c.country).optional(), enquiryType: choice(c.partnerEnquiryType), interest: choice(c.interest).optional(), website: webAddress.optional() }),
  buyer: z.strictObject({ ...common, formId: z.literal("buyer"), organisation: required(180), designation: optional(120),
    country: choice(c.country).optional(), participationType: choice(c.participationType), sector: choice(c.sector), meetingDate: expoDate.optional() }),
  group: z.strictObject({ ...common, formId: z.literal("group"), organisation: required(180), city: optional(120), country: choice(c.country).optional(),
    groupType: choice(c.groupType).optional(), groupSize: z.number().int().min(1).max(10_000), visitDate: expoDate }),
  general: z.strictObject({ ...common, formId: z.literal("general"), organisation: optional(180), city: optional(120), country: choice(c.country).optional(),
    subject: required(160), topic: choice(c.topic).optional(), existingReference: optional(40), message: text(1, 2000) }),
  delegate: z.strictObject({ ...common, formId: z.literal("delegate"), organisation: optional(180), designation: optional(120),
    country: choice(c.country).optional(), delegateCategory: choice(c.delegateCategory), discipline: choice(c.discipline).optional(), sessionInterest: optional(180) }),
  abstract: z.strictObject({ ...common, formId: z.literal("abstract"), affiliation: required(180), coAuthors: optional(300),
    track: choice(c.track), abstractTitle: required(240), presentation: choice(c.presentation).optional() }),
  award: z.strictObject({ ...common, formId: z.literal("award"), nominee: required(180), nomineeOrganisation: optional(180),
    awardCategory: choice(c.awardCategory), nominationType: choice(c.nominationType), nomineeWebsite: webAddress.optional(), message: text(1, 2000) }),
};
const fieldsSchema = z.discriminatedUnion("formId", [forms.stall, forms.visitor, forms.partner, forms.buyer, forms.group, forms.general,
  forms.delegate, forms.abstract, forms.award]);

/** Which forms take a file, in which field, whether it is required, and the accepted types (handoff rows 27·9 and 28·9) */
const fileRules: Partial<Record<IhweFormId, { field: "abstractFile" | "supportingFile"; required: boolean; images: boolean }>> = {
  abstract: { field: "abstractFile", required: true, images: false },
  award: { field: "supportingFile", required: false, images: true },
};

/**
 * Validates one IHWE submission (fields keyed by the handoff's Field Keys; optional fields may be empty or left out)
 * and returns what is stored. Errors name the invalid Field Keys: "Invalid fields: mobile, visitDate".
 */
export function parseIhweFields(input: unknown, file?: { field: string; name: string }, dates = ihweChoices.expoDates) {
  const given = input && typeof input === "object" && !Array.isArray(input) ? input as Record<string, unknown> : {};
  // an optional field left empty is the same as one left out
  const cleaned = Object.fromEntries(Object.entries(given).filter(([, value]) => !(typeof value === "string" && !value.trim())));
  const result = fieldsSchema.safeParse(cleaned);
  if (!result.success) {
    // name every Field Key at fault, including keys the form does not have
    const keys = result.error.issues.flatMap(issue => issue.code === "unrecognized_keys" ? issue.keys : [issue.path.join(".")]).filter(Boolean);
    throw new HttpError(400, "Invalid fields: " + ([...new Set(keys)].join(", ") || "formId"));
  }
  const data = result.data;
  if ("visitDate" in data && !dates.includes(data.visitDate)) throw new HttpError(400, "Invalid fields: visitDate");
  if ("meetingDate" in data && data.meetingDate && !dates.includes(data.meetingDate)) throw new HttpError(400, "Invalid fields: meetingDate");
  const rule = fileRules[data.formId];
  if (file && (!rule || rule.field !== file.field)) throw new HttpError(400, "Invalid fields: " + file.field);
  if (rule?.required && !file) throw new HttpError(400, "Invalid fields: " + rule.field);
  const { enquiryType: partnerEnquiryType, ...rest } = data as typeof data & { enquiryType?: string };
  return {
    ...rest, enquiryType: ihweTopic,
    ...(partnerEnquiryType && { partnerEnquiryType }),
    ...(file && { [file.field + "Name"]: file.name }),
  };
}

/* ================= Files ================= */

/** Entry names and sizes of a ZIP container (DOCX), read from its central directory without inflating anything */
function zipEntries(content: Buffer) {
  const from = Math.max(0, content.length - 65_557);
  const end = content.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < from) throw new HttpError(400, "This document cannot be read");
  const count = content.readUInt16LE(end + 10);
  let at = content.readUInt32LE(end + 16);
  const entries: Array<{ name: string; size: number }> = [];
  for (let index = 0; index < count; index++) {
    if (at + 46 > content.length || content.readUInt32LE(at) !== 0x02014b50) throw new HttpError(400, "This document cannot be read");
    const size = content.readUInt32LE(at + 24);
    const nameLength = content.readUInt16LE(at + 28), extra = content.readUInt16LE(at + 30), comment = content.readUInt16LE(at + 32);
    entries.push({ name: content.toString("utf8", at + 46, at + 46 + nameLength), size });
    at += 46 + nameLength + extra + comment;
  }
  return entries;
}

const extension = (name: string) => name.toLowerCase().match(/\.([a-z0-9]{1,5})$/)?.[1] ?? "";

/**
 * Checks an uploaded abstract or award document and returns what is stored. PDF: no scripts, attachments or
 * encryption (inspectPdf). DOCX: a Word document without macros, ActiveX or embedded objects. DOC: an OLE2 Word file
 * without a VBA project. Images (award material only) are decoded and re-encoded, so only pixels are kept.
 * Documents are virus-scanned when ClamAV is configured.
 */
export async function cleanIhweFile(config: Config, file: { originalname: string; buffer: Buffer }, images: boolean):
  Promise<{ contentType: PrivateContentType; content: Buffer }> {
  const content = file.buffer;
  const ext = extension(file.originalname);
  const fail = (message: string) => new HttpError(400, message);
  if (!content.length) throw fail("The file is empty");
  if (content.length > MAX_FILE) throw new HttpError(413, "The file must be 10 MB or smaller");
  const head = content.subarray(0, 8);
  if (head.subarray(0, 5).toString("latin1") === "%PDF-") {
    if (ext !== "pdf" || !/%%EOF\s*$/.test(content.subarray(-1024).toString("latin1"))) throw fail("Use a complete PDF file with the .pdf name");
    inspectPdf(content);
    await virusScan(config, content);
    return { contentType: "application/pdf", content };
  }
  if (head.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) {
    if (ext !== "docx") throw fail("Use a PDF, DOC or DOCX file");
    const names = zipEntries(content).map(entry => {
      if (entry.size > 50 * mb) throw fail("This document is too large to check");
      return entry.name;
    });
    if (!names.includes("word/document.xml") || !names.includes("[Content_Types].xml")) throw fail("Use a Word document (.docx)");
    if (names.some(name => /vbaProject|vbaData|activeX|\/embeddings\/|oleObject/i.test(name))) throw fail("Documents with macros or embedded objects are not accepted");
    await virusScan(config, content);
    return { contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", content };
  }
  if (head.equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))) {
    if (ext !== "doc") throw fail("Use a PDF, DOC or DOCX file");
    const utf16 = (value: string) => Buffer.from(value, "utf16le");
    if (content.includes(utf16("_VBA_PROJECT")) || content.includes(utf16("Macros")) || content.includes(utf16("ObjectPool"))) {
      throw fail("Documents with macros or embedded objects are not accepted");
    }
    await virusScan(config, content);
    return { contentType: "application/msword", content };
  }
  const jpeg = head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  const png = head.equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (images && ((jpeg && ["jpg", "jpeg"].includes(ext)) || (png && ext === "png"))) {
    try {
      const result = await sharp(content, { limitInputPixels: 40_000_000, animated: false, failOn: "warning" })
        .rotate().resize({ width: 2400, height: 2400, fit: "inside", withoutEnlargement: true }).webp({ quality: 85 }).toBuffer();
      return { contentType: "image/webp", content: result };
    } catch {
      throw fail("This image cannot be read");
    }
  }
  throw fail(images ? "Use a PDF, DOC, DOCX, JPG or PNG file" : "Use a PDF, DOC or DOCX file");
}

/** A file name safe to show staff: no folders, no control characters, at most 120 characters */
const displayName = (name: string) => name.replace(/^.*[\\/]/, "").replace(/[\u0000-\u001f\u007f<>"]/g, "").slice(-120) || "file";

/* ================= Route ================= */

export function createIhweIntake(config: Config, intake: ReturnType<typeof createForms>) {
  const router = Router();
  const buffer = multer({ storage: multer.memoryStorage(), limits: { files: 1, fileSize: MAX_FILE, fields: 1, fieldSize: 64 * 1024, parts: 2, headerPairs: 20 } })
    .fields([{ name: "abstractFile", maxCount: 1 }, { name: "supportingFile", maxCount: 1 }]);
  const multipart: RequestHandler = (req, res, next) => buffer(req, res, error => {
    if (!error) return next();
    next(new HttpError(error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE" ? 413 : 400,
      error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE" ? "The file must be 10 MB or smaller" : "Invalid upload"));
  });

  router.post("/ihwe/2027/submissions", async (req, res, next) => {
    parse(z.strictObject({}), req.query);
    if (!req.is("multipart/form-data")) throw new HttpError(415, "Send the form as multipart/form-data");
    // the bot checks run before any file is read
    const ticket = req.get("X-Form-Ticket") ?? "";
    if (!intake.timed(req, "contact", ticket, req.get("X-Form-Honeypot"))) { res.sendStatus(204); return; }
    await intake.captcha(req, "contact", req.get("X-Turnstile-Token"));
    res.locals.ingestTicket = ticket;
    next();
  }, multipart, async (req, res) => {
    const { fields } = parse(z.strictObject({ fields: z.string().max(64 * 1024) }), req.body);
    let decoded: unknown;
    try { decoded = JSON.parse(fields); } catch { throw new HttpError(400, "Invalid form fields"); }
    const uploaded = Object.values((req.files ?? {}) as Record<string, Express.Multer.File[]>).flat()[0];
    const file = uploaded && { field: uploaded.fieldname, name: displayName(uploaded.originalname) };
    // fields first (cheap, and they decide which file is allowed), then the file
    const page = await database().collection("ngt_site_pages").findOne({ key: "healthWellnessExpo" }, {
      projection: { "sections.upcomingEvent.dates": 1, "sections.upcomingEvent.venue": 1, publish: 1 },
    });
    if (page?.publish?.status === "Draft" || page?.publish?.visibility === "Private") throw new HttpError(403, "Registration is unavailable.");
    const range = page?.sections?.upcomingEvent?.dates;
    const dates = range == null ? ihweChoices.expoDates : ihweDates(range);
    if (!dates.length) throw new HttpError(503, "The expo schedule needs updating. Please contact the event team.");
    const data = parseIhweFields(decoded, file, dates);
    const venue = page?.sections?.upcomingEvent?.venue;
    // Keep the schedule used at submission time, including for later notification retries.
    const schedule = { expoDates: range ?? "19–21 August 2027", expoYear: dates[0]?.slice(0, 4),
      expoVenue: typeof venue === "string" ? venue.slice(0, 650) : "Hall No. 12, Pragati Maidan, New Delhi" };
    let stored: { contentType: PrivateContentType; content: Buffer } | undefined;
    if (uploaded) {
      await limit(req, "public-file-upload", ip(req), 10, 60 * 60_000);
      stored = await cleanIhweFile(config, uploaded, fileRules[data.formId]?.images ?? false);
    }
    req.body = { guard: { formTicket: res.locals.ingestTicket, website: "" }, fields: decoded };
    const reference = await intake.submit(req, "contact", {
      verifiedBot: true, bucket: "ihwe", prefix: "IHW",
      parseFields: async () => ({ ...data, ...schedule }),
      attach: async () => stored && uploaded ? savePrivateFiles(config, "contact", [{ field: uploaded.fieldname, ...stored }]) : [],
    });
    if (!reference) { res.sendStatus(204); return; }
    res.status(201).json({ success: true, data: { referenceNumber: reference } });
  });

  return router;
}
