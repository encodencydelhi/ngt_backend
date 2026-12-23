import { Router, type Request, type RequestHandler, type Response } from "express";
import { ObjectId } from "mongodb";
import multer from "multer";
import { z } from "zod";
import type { Config } from "./env.ts";
import type { createAuth, Permission } from "./auth.ts";
import { defaultBlogCategories, publicBlogCategoryNames } from "./blogCategories.ts";
import { blogDeliveryStates, queueBlogMessages, type BlogCode, type BlogTarget } from "./blogNotifications.ts";
import { packSecret, readableReference, sha256, unpackSecret } from "./crypto.ts";
import { inspectPdf, virusScan } from "./fileScan.ts";
import type { createForms } from "./forms.ts";
import { HttpError, parse } from "./http.ts";
import { pushNotification } from "./notifications.ts";
import { ip, limit as rateLimit } from "./rate.ts";
import { audit, database, live } from "./store.ts";
import { email, name, objectId, opaqueToken, text } from "./validation.ts";

/**
 * Blog community intake and editorial moderation (NGT_Blog_Page_Developer_Handoff.xlsx, "Forms" and "Fields"):
 * comment (BLOG-CMT), newsletter (BLOG-NEWS), contributor registration (BLOG-CON) and article submission (BLOG-ART).
 * Every public write goes through the shared intake guard (signed form ticket, honeypot, Turnstile, Website Forms switch),
 * gets a server reference, and is idempotent per form ticket: a retried request returns the same reference and a changed
 * payload on a used ticket is refused. Emails are queued only after the record is saved (blogNotifications.ts).
 */
const empty = z.strictObject({});
const slugParam = z.string().trim().toLowerCase().max(180).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const idParams = z.strictObject({ id: objectId });
const mb = 1024 * 1024;
const hour = 60 * 60_000;

/** The five editorial pillars: the categories the public forms accept until staff publish their own (blogCategories.ts) */
export const blogPillars = defaultBlogCategories;
export const blogLanguages = ["English", "Hindi", "English / Hindi"] as const;
/** Consent wording logged with each record (the handoff's "Log consent version and timestamp") */
export const blogConsent = {
  comment: "I agree to the comment guidelines and privacy notice.",
  newsletter: "I consent to receive the editorial newsletter and have read the privacy notice.",
  contributor: "I confirm these details are accurate and agree to the contributor guidelines and privacy notice.",
  article: "I declare this is original work and confirm my rights to submitted media.",
} as const;
const consentVersion = "blog-v1";

/** A category name; checked against the published categories in the route (see categoryOf) */
const pillar = text(2, 100);
const longText = (minimum: number, maximum: number) => z.string().max(maximum * 2)
  .transform(value => value.replace(/\r\n?/g, "\n").split("\n").map(line => line.replace(/[^\S\n]+/g, " ").trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim())
  .pipe(z.string().min(minimum).max(maximum));
const httpsUrl = z.string().trim().max(500).refine(value => {
  try { const url = new URL(value); return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password; }
  catch { return false; }
}, "Enter a valid web link starting with https://");

const commentInput = z.strictObject({
  name,
  email,
  comment: longText(5, 2000),
  consent: z.literal(true),
});

const contributorInput = z.strictObject({
  fullName: name,
  email,
  profession: text(2, 160),
  primaryCategory: pillar,
  bio: longText(10, 1200),
  portfolioUrl: z.preprocess(value => typeof value === "string" && !value.trim() ? undefined : value, httpsUrl.optional()),
  consent: z.literal(true),
});

const submissionInput = z.strictObject({
  contributorRef: text(3, 160),
  title: text(4, 220),
  category: pillar,
  language: z.enum(blogLanguages).default("English / Hindi"),
  summary: longText(10, 1000),
  draftText: z.preprocess(value => value ?? "", longText(0, 50_000)),
  sourcesAndRights: longText(3, 1000),
  consent: z.literal(true),
});

const newsletterInput = z.strictObject({
  email,
  topics: z.array(pillar).max(50).optional().default([]).transform(values => [...new Set(values)]),
  consent: z.literal(true),
});

export const SUBMISSION_STATUSES = ["Received", "In Review", "Revision Requested", "Approved", "Scheduled", "Published", "Declined", "Archived"] as const;
export const CONTRIBUTOR_STATUSES = ["Pending", "Clarification Requested", "Approved", "Declined"] as const;
export const COMMENT_STATUSES = ["Pending", "Approved", "Rejected"] as const;
export const NEWSLETTER_STATUSES = ["Pending", "Active", "Unsubscribed"] as const;
/** Statuses that need a reason sent to the visitor */
const reasonRequired = new Set(["Clarification Requested", "Revision Requested"]);
/** Article statuses the visitor is told about with the "Editorial decision" message */
const decisionStatuses = new Set(["Approved", "Scheduled", "Published", "Declined"]);

const reason = z.preprocess(value => typeof value === "string" && !value.trim() ? undefined : value, longText(3, 500).optional());
const notify = z.boolean().default(true);

type DraftFileInfo = {
  filename: string;
  contentType: "application/pdf" | "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  size: number;
  encrypted: string;
};

function detectDraftType(buffer: Buffer, originalName: string): DraftFileInfo["contentType"] {
  const lower = originalName.toLowerCase();
  if (lower.endsWith(".pdf") && buffer.subarray(0, 5).toString("ascii") === "%PDF-") {
    if (!/%%EOF\s*$/.test(buffer.subarray(-1024).toString("latin1"))) throw new HttpError(400, "Invalid PDF draft file");
    inspectPdf(buffer);
    return "application/pdf";
  }
  // DOCX is a ZIP container (PK\x03\x04) whose entries live under word/
  if (lower.endsWith(".docx") && buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])) && buffer.includes("word/")) {
    return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  }
  throw new HttpError(400, "Please attach a valid DOCX or PDF file");
}

function escapeHtml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function textToHtml(textValue: string) {
  const paragraphs = textValue.split(/\n{2,}/).map(p => p.trim()).filter(Boolean);
  if (!paragraphs.length) return "<p>Draft content pending editorial formatting.</p>";
  return paragraphs.map(p => `<p>${escapeHtml(p).replace(/\n/g, "<br />")}</p>`).join("\n");
}

function toSlug(value: string) {
  return value.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 160).replace(/-+$/g, "");
}

/** The published category matching a submitted name (case-insensitive), or a 400 naming the field */
async function categoryOf(value: string, field: string, names?: string[]) {
  const match = (names ?? await publicBlogCategoryNames()).find(nameValue => nameValue.toLowerCase() === value.toLowerCase());
  if (!match) throw new HttpError(400, "Invalid fields: " + field);
  return match;
}

const duplicate = (error: unknown) => Boolean(error && typeof error === "object" && "code" in error && error.code === 11000);
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export async function blogCommunityIndexes() {
  const db = database();
  await Promise.all([
    db.collection("blog_comments").createIndex({ blogSlug: 1, status: 1, createdAt: -1 }),
    db.collection("blog_comments").createIndex({ ticketHash: 1 }, { unique: true, sparse: true }),
    db.collection("blog_comments").createIndex({ referenceNumber: 1 }, { unique: true, sparse: true }),
    db.collection("blog_contributors").createIndex({ referenceNumber: 1 }, { unique: true }),
    db.collection("blog_contributors").createIndex({ email: 1, createdAt: -1 }),
    db.collection("blog_contributors").createIndex({ ticketHash: 1 }, { unique: true, sparse: true }),
    db.collection("blog_submissions").createIndex({ referenceNumber: 1 }, { unique: true }),
    db.collection("blog_submissions").createIndex({ createdAt: -1 }),
    db.collection("blog_submissions").createIndex({ ticketHash: 1 }, { unique: true, sparse: true }),
    db.collection("blog_newsletter_subscribers").createIndex({ email: 1 }, { unique: true }),
    db.collection("blog_newsletter_subscribers").createIndex({ confirmTokenHash: 1 }, { sparse: true }),
    db.collection("blog_newsletter_subscribers").createIndex({ unsubscribeTokenHash: 1 }, { sparse: true }),
  ]);
}

const listQuery = z.strictObject({
  status: z.string().trim().max(40).optional(),
  q: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

export function createBlogCommunity(config: Config, auth: ReturnType<typeof createAuth>, intake: ReturnType<typeof createForms>) {
  const router = Router();
  const permit = (verb: "read" | "create" | "update" | "archive") => auth.requirePermission(("content." + verb) as Permission);

  type Doc = Record<string, unknown> & { _id: ObjectId };
  const commentsCol = () => database().collection<Doc>("blog_comments");
  const contributorsCol = () => database().collection<Doc>("blog_contributors");
  const submissionsCol = () => database().collection<Doc>("blog_submissions");
  const newsletterCol = () => database().collection<Doc>("blog_newsletter_subscribers");
  const blogsCol = () => database().collection<Doc>("blogs");
  const collections = { comment: commentsCol, contributor: contributorsCol, submission: submissionsCol, newsletter: newsletterCol };

  const draftUpload = multer({
    storage: multer.memoryStorage(),
    limits: { files: 1, fileSize: 10 * mb, fields: 15, fieldSize: 100 * 1024, parts: 20 },
  }).single("draftFile");

  const handleDraftMultipart: RequestHandler = (req, res, next) => {
    if (!req.is("multipart/form-data")) return next();
    draftUpload(req, res, err => {
      if (!err) return next();
      next(new HttpError(err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE" ? 413 : 400, "Invalid draft upload (PDF or DOCX, max 10 MB)"));
    });
  };

  /**
   * The shared intake guard, read from headers so it also covers the multipart article form: a bot is dropped silently
   * (204), a first use of the ticket must pass Turnstile, and a ticket already saved with a record is a retry of it.
   */
  const guard = (target: BlogTarget, scope: string, max: number): RequestHandler => async (req, res, next) => {
    parse(empty, req.query);
    await rateLimit(req, scope, ip(req), max, hour);
    const ticket = req.get("X-Form-Ticket") ?? "";
    if (!intake.timed(req, "contact", ticket, req.get("X-Form-Honeypot"))) { res.sendStatus(204); return; }
    const ticketHash = sha256(ticket);
    res.locals.ticketHash = ticketHash;
    if (!await collections[target]().findOne({ ticketHash }, { projection: { _id: 1 } })) {
      await intake.ensureOpen("contact");
      await intake.captcha(req, "contact", req.get("X-Turnstile-Token"), ticket);
    }
    next();
  };

  /** Same ticket and same details: the saved reference again. Same ticket, other details: refused. */
  async function replay(target: BlogTarget, res: Response, payloadHash: string, respond: (row: Doc) => void) {
    const existing = await collections[target]().findOne({ ticketHash: res.locals.ticketHash as string });
    if (!existing) return false;
    if (existing.payloadHash !== payloadHash) throw new HttpError(409, "This form was already submitted. Start a new form to send other details.");
    respond(existing);
    return true;
  }

  /** Inserts a new intake record, or answers with the record a concurrent retry of the same ticket saved first */
  async function save(target: BlogTarget, res: Response, row: Doc, payloadHash: string, respond: (row: Doc, created: boolean) => void) {
    try { await collections[target]().insertOne(row); }
    catch (error) {
      if (duplicate(error) && await replay(target, res, payloadHash, saved => respond(saved, false))) return false;
      throw error;
    }
    return true;
  }

  const consentFields = (form: keyof typeof blogConsent, now: Date) => ({
    consent: true, consentAt: now, consentVersion, consentWording: blogConsent[form],
  });

  const bell = (title: string, reference: string, tab: string, id: ObjectId) => void pushNotification({
    type: "ENQUIRY", title, team: "Blog", message: reference,
    link: "/blogs?tab=" + tab + "&open=" + id.toHexString(), permission: "content.read",
  });

  /* ================= PUBLIC: COMMENTS ================= */
  router.get("/blog/slug/:slug/comments", async (req, res) => {
    await rateLimit(req, "blog:comments:read", ip(req), 120, 15 * 60_000);
    parse(empty, req.query);
    const slug = parse(slugParam, req.params.slug);
    const rows = await commentsCol()
      .find({ blogSlug: slug, status: "Approved", deletedAt: null }, { projection: { _id: 1, name: 1, comment: 1, createdAt: 1 } })
      .sort({ createdAt: -1 })
      .limit(100)
      .toArray();
    res.json({ success: true, data: rows });
  });

  router.post("/blog/slug/:slug/comments", guard("comment", "blog:comments:write", 15), async (req, res) => {
    if (!req.is("application/json")) throw new HttpError(415, "Send the form as JSON");
    const slug = parse(slugParam, req.params.slug);
    const input = parse(commentInput, req.body);
    const payloadHash = sha256(JSON.stringify(["comment", slug, input]));
    const respond = (row: Doc, created: boolean) => res.status(created ? 201 : 200).json({
      success: true,
      message: "Thank you for your comment. Your comment is awaiting moderation.",
      data: { _id: row._id, referenceNumber: row.referenceNumber, status: row.status },
    });
    if (await replay("comment", res, payloadHash, row => respond(row, false))) return;
    // Comments are open only on a published article; the website's sample articles are not in the database
    const article = await blogsCol().findOne({ slug, ...live, $or: [{ status: { $in: ["Active", "active"] } }, { status: { $exists: false } }] }, { projection: { _id: 1, title: 1 } });
    if (!article) throw new HttpError(404, "Comments are open only on published articles.");

    const now = new Date();
    const _id = new ObjectId();
    const row: Doc = {
      _id, referenceNumber: readableReference("BLOG-CMT", _id.toHexString(), now), blogSlug: slug, blogTitle: article.title ?? "",
      name: input.name, email: input.email, comment: input.comment, ...consentFields("comment", now),
      status: "Pending", ticketHash: res.locals.ticketHash, payloadHash, createdAt: now, updatedAt: now, deletedAt: null,
    };
    if (!await save("comment", res, row, payloadHash, respond)) return;
    await audit(req, "BLOG_COMMENT_SUBMITTED", "blog_comment", _id.toHexString(), undefined, { reference: row.referenceNumber });
    await queueBlogMessages(config, "comment", _id, "comment", ["visitorEmail", "staffEmail"], "received");
    bell("New blog comment", String(row.referenceNumber), "comments", _id);
    respond(row, true);
  });

  /* ================= PUBLIC: CONTRIBUTOR REGISTRATION ================= */
  router.post("/blog/contributors", guard("contributor", "blog:contributors:write", 10), async (req, res) => {
    if (!req.is("application/json")) throw new HttpError(415, "Send the form as JSON");
    const input = parse(contributorInput, req.body);
    input.primaryCategory = await categoryOf(input.primaryCategory, "primaryCategory");
    const payloadHash = sha256(JSON.stringify(["contributor", input]));
    const respond = (row: Doc, created: boolean) => res.status(created ? 201 : 200).json({
      success: true, message: "Registration received",
      data: { _id: row._id, referenceNumber: row.referenceNumber, status: row.status },
    });
    if (await replay("contributor", res, payloadHash, row => respond(row, false))) return;

    const now = new Date();
    const _id = new ObjectId();
    const row: Doc = {
      _id, referenceNumber: readableReference("BLOG-CON", _id.toHexString(), now),
      fullName: input.fullName, email: input.email, profession: input.profession, primaryCategory: input.primaryCategory,
      bio: input.bio, portfolioUrl: input.portfolioUrl ?? "", ...consentFields("contributor", now),
      status: "Pending", notes: "", ticketHash: res.locals.ticketHash, payloadHash, createdAt: now, updatedAt: now, deletedAt: null,
    };
    if (!await save("contributor", res, row, payloadHash, respond)) return;
    await audit(req, "BLOG_CONTRIBUTOR_SUBMITTED", "blog_contributor", _id.toHexString(), undefined, { reference: row.referenceNumber });
    await queueBlogMessages(config, "contributor", _id, "contributor", ["visitorEmail", "staffEmail"], "received");
    bell("New blog contributor application", String(row.referenceNumber), "contributors", _id);
    respond(row, true);
  });

  /* ================= PUBLIC: ARTICLE SUBMISSIONS ================= */
  router.post("/blog/submissions", guard("submission", "blog:submissions:write", 10), handleDraftMultipart, async (req, res) => {
    if (!req.is(["application/json", "multipart/form-data"])) throw new HttpError(415, "Invalid submission format");
    const body = (req.body ?? {}) as Record<string, unknown>;
    const input = parse(submissionInput, {
      ...body,
      ...(typeof body.consent === "string" && { consent: body.consent === "true" }),
    });
    input.category = await categoryOf(input.category, "category");
    const file = req.file;
    if (!input.draftText && !file) throw new HttpError(400, "Please paste your article draft or attach a DOCX/PDF file");
    const fileHash = file ? sha256(file.buffer.toString("base64")) : "";
    const payloadHash = sha256(JSON.stringify(["article", input, fileHash]));
    const respond = (row: Doc, created: boolean) => res.status(created ? 201 : 200).json({
      success: true, message: "Article received",
      data: { _id: row._id, referenceNumber: row.referenceNumber, status: row.status },
    });
    if (await replay("submission", res, payloadHash, row => respond(row, false))) return;

    const _id = new ObjectId();
    let draftFile: DraftFileInfo | null = null;
    if (file) {
      const contentType = detectDraftType(file.buffer, file.originalname);
      await virusScan(config, file.buffer);
      draftFile = {
        filename: file.originalname.replace(/[^\w .()-]/g, "_").slice(0, 180) || "draft",
        contentType,
        size: file.size,
        encrypted: packSecret(file.buffer.toString("base64"), config.DATA_ENCRYPTION_KEY, "blog-draft:" + _id.toHexString()),
      };
    }

    // "Contributor email or ID": matched against an approved contributor so staff see whether the author is verified.
    // The answer to the visitor is the same either way, so the form cannot be used to look up contributors.
    // A registration still under review (or awaiting clarification) gives the acknowledgement its address, but only an
    // approved one marks the article as verified. Declined registrations are ignored.
    const byEmail = email.safeParse(input.contributorRef);
    const registered = await contributorsCol().find({
      ...live, status: { $in: ["Approved", "Pending", "Clarification Requested"] },
      ...(byEmail.success ? { email: byEmail.data } : { referenceNumber: new RegExp("^" + escapeRegex(input.contributorRef) + "$", "i") }),
    }, { projection: { _id: 1, fullName: 1, email: 1, status: 1 } }).sort({ createdAt: -1 }).limit(5).toArray();
    const contributor = registered.find(row => row.status === "Approved") ?? null;
    const known = contributor ?? registered[0] ?? null;

    const now = new Date();
    const row: Doc = {
      _id, referenceNumber: readableReference("BLOG-ART", _id.toHexString(), now),
      contributorRef: input.contributorRef, contributorId: contributor?._id ?? null, contributorVerified: Boolean(contributor),
      contactName: known?.fullName ?? "", contactEmail: known?.email ?? (byEmail.success ? byEmail.data : ""),
      title: input.title, category: input.category, language: input.language, summary: input.summary,
      draftText: input.draftText, draftFile, sourcesAndRights: input.sourcesAndRights, ...consentFields("article", now),
      status: "Received", editorialNotes: "", convertedBlogId: null,
      ticketHash: res.locals.ticketHash, payloadHash, createdAt: now, updatedAt: now, deletedAt: null,
    };
    if (!await save("submission", res, row, payloadHash, respond)) return;
    await audit(req, "BLOG_SUBMISSION_RECEIVED", "blog_submission", _id.toHexString(), undefined, { reference: row.referenceNumber });
    await queueBlogMessages(config, "submission", _id, "article", ["visitorEmail", "staffEmail"], "received");
    bell("New blog article submission", String(row.referenceNumber), "submissions", _id);
    respond(row, true);
  });

  /* ================= PUBLIC: EDITORIAL NEWSLETTER (double opt-in) ================= */
  const newsletterReply = { success: true, message: "Thank you. Please confirm your subscription from the email we have sent you." };

  router.post("/blog/newsletter/subscribe", guard("newsletter", "blog:newsletter:subscribe", 20), async (req, res) => {
    if (!req.is("application/json")) throw new HttpError(415, "Send the form as JSON");
    const input = parse(newsletterInput, req.body);
    const names = await publicBlogCategoryNames();
    const topics: string[] = [];
    for (const topic of input.topics) topics.push(await categoryOf(topic, "topics", names));
    input.topics = [...new Set(topics)];
    const ticketHash = res.locals.ticketHash as string;
    // The same answer whether or not the address is already subscribed, so the form cannot reveal subscribers
    const used = await newsletterCol().findOne({ ticketHash }, { projection: { _id: 1 } });
    if (used) { res.status(200).json(newsletterReply); return; }

    const now = new Date();
    const existing = await newsletterCol().findOne({ email: input.email });
    if (existing?.status === "Active") {
      await newsletterCol().updateOne({ _id: existing._id }, { $set: { topics: input.topics, ticketHash, updatedAt: now } });
      res.status(200).json(newsletterReply);
      return;
    }
    const _id = existing?._id ?? new ObjectId();
    const reference = typeof existing?.referenceNumber === "string" ? existing.referenceNumber : readableReference("BLOG-NEWS", _id.toHexString(), now);
    try {
      await newsletterCol().updateOne(
        { email: input.email, status: { $ne: "Active" } },
        {
          $set: { topics: input.topics, ...consentFields("newsletter", now), status: "Pending", ticketHash, referenceNumber: reference, requestedAt: now, updatedAt: now, deletedAt: null },
          $unset: { confirmTokenHash: "", confirmExpiresAt: "", unsubscribedAt: "" },
          $setOnInsert: { _id, email: input.email, createdAt: now },
        },
        { upsert: true },
      );
    } catch (error) {
      // Two requests for one new address at once: the other one saved it
      if (!duplicate(error)) throw error;
      res.status(200).json(newsletterReply);
      return;
    }
    await audit(req, "BLOG_NEWSLETTER_REQUESTED", "blog_newsletter", _id.toHexString(), undefined, { reference });
    // One confirmation per request: a new form ticket is a new request (the ticket is single-use)
    await queueBlogMessages(config, "newsletter", _id, "newsletter", ["visitorEmail", "staffEmail"], ticketHash.slice(0, 16));
    res.status(201).json(newsletterReply);
  });

  const tokenBody = z.strictObject({ token: opaqueToken });

  router.post("/blog/newsletter/confirm", async (req, res) => {
    parse(empty, req.query);
    await rateLimit(req, "blog:newsletter:confirm", ip(req), 30, hour);
    const { token } = parse(tokenBody, req.body);
    const now = new Date();
    const row = await newsletterCol().findOneAndUpdate(
      { confirmTokenHash: sha256(token), status: "Pending", confirmExpiresAt: { $gt: now }, ...live },
      { $set: { status: "Active", confirmedAt: now, updatedAt: now }, $unset: { confirmTokenHash: "", confirmExpiresAt: "" } },
      { returnDocument: "after", projection: { _id: 1, referenceNumber: 1 } },
    );
    if (!row) throw new HttpError(400, "This confirmation link has expired or was already used. Please subscribe again.");
    await audit(req, "BLOG_NEWSLETTER_CONFIRMED", "blog_newsletter", row._id.toHexString());
    await queueBlogMessages(config, "newsletter", row._id, "newsletter-confirmed", ["visitorEmail"], String(now.getTime()));
    res.json({ success: true, message: "Your newsletter subscription is confirmed." });
  });

  router.post("/blog/newsletter/unsubscribe", async (req, res) => {
    parse(empty, req.query);
    await rateLimit(req, "blog:newsletter:unsubscribe", ip(req), 30, hour);
    const { token } = parse(tokenBody, req.body);
    const now = new Date();
    const row = await newsletterCol().findOneAndUpdate(
      { unsubscribeTokenHash: sha256(token), status: "Active", ...live },
      { $set: { status: "Unsubscribed", unsubscribedAt: now, updatedAt: now }, $unset: { unsubscribeTokenHash: "" } },
      { returnDocument: "after", projection: { _id: 1 } },
    );
    if (!row) throw new HttpError(400, "This unsubscribe link has expired or was already used.");
    await audit(req, "BLOG_NEWSLETTER_UNSUBSCRIBED", "blog_newsletter", row._id.toHexString());
    res.json({ success: true, message: "You have been unsubscribed from the Namo Gange Trust Blog newsletter." });
  });

  /* ================= ADMIN HELPERS ================= */
  function listFilter(query: z.infer<typeof listQuery>, statuses: readonly string[], fields: string[]) {
    const filter: Record<string, unknown> = { ...live };
    if (query.status && query.status !== "All") {
      if (!statuses.includes(query.status)) throw new HttpError(400, "Unknown status");
      filter.status = query.status;
    }
    if (query.q) {
      const rx = new RegExp(escapeRegex(query.q), "i");
      filter.$or = fields.map(field => ({ [field]: rx }));
    }
    return filter;
  }

  async function list(req: Request, res: Response, target: BlogTarget, statuses: readonly string[], fields: string[], projection: Record<string, 0>) {
    const query = parse(listQuery, req.query);
    const filter = listFilter(query, statuses, fields);
    const [rows, total] = await Promise.all([
      collections[target]().find(filter, { projection: { ticketHash: 0, payloadHash: 0, confirmTokenHash: 0, unsubscribeTokenHash: 0, ...projection } })
        .sort({ createdAt: -1, _id: -1 }).skip((query.page - 1) * query.limit).limit(query.limit).toArray(),
      collections[target]().countDocuments(filter),
    ]);
    const deliveries = await blogDeliveryStates(target, rows.map(row => row._id));
    res.json({
      success: true, total, page: query.page, limit: query.limit,
      data: rows.map(row => ({ ...row, deliveries: deliveries.get(row._id.toHexString()) ?? [] })),
    });
  }

  async function archive(req: Request, res: Response, target: BlogTarget, entity: string, action: string, missing: string) {
    const { id } = parse(idParams, req.params);
    const actor = res.locals.actor as { _id: ObjectId };
    const before = await collections[target]().findOneAndUpdate(
      { _id: new ObjectId(id), ...live },
      { $set: { deletedAt: new Date(), deletedBy: actor._id } },
      { projection: { status: 1, referenceNumber: 1 } },
    );
    if (!before) throw new HttpError(404, missing);
    await audit(req, action, entity, id, { status: before.status, reference: before.referenceNumber });
    res.sendStatus(204);
  }

  /**
   * One status change: conditional on the status the record had when read, so two staff members cannot overwrite each
   * other, and the visitor message is queued once per change (its dedupe key is the change itself).
   */
  async function changeStatus(req: Request, target: BlogTarget, id: string, next: { status: string; notes?: { field: string; value: string } },
    message: { code: BlogCode; values?: { status?: string; reason?: string } } | null, entity: string, action: string, missing: string) {
    const _id = new ObjectId(id);
    const before = await collections[target]().findOne({ _id, ...live }, { projection: { status: 1 } });
    if (!before) throw new HttpError(404, missing);
    const now = new Date();
    const changed = before.status !== next.status;
    const updated = await collections[target]().findOneAndUpdate(
      { _id, ...live, status: before.status },
      { $set: { status: next.status, updatedAt: now, ...(next.notes && { [next.notes.field]: next.notes.value }), ...(changed && { statusChangedAt: now }) } },
      { returnDocument: "after", projection: { ticketHash: 0, payloadHash: 0, "draftFile.encrypted": 0, confirmTokenHash: 0, unsubscribeTokenHash: 0 } },
    );
    if (!updated) throw new HttpError(409, "This record was changed by someone else. Reload and try again.");
    await audit(req, action, entity, id, { status: before.status }, { status: next.status });
    if (changed && message) {
      await queueBlogMessages(config, target, _id, message.code, ["visitorEmail"], next.status + ":" + now.getTime(), message.values);
    }
    return { updated, notified: Boolean(changed && message) };
  }

  /* ================= ADMIN: COMMENTS MODERATION ================= */
  router.get("/blog/admin/comments", ...permit("read"), (req, res) =>
    list(req, res, "comment", COMMENT_STATUSES, ["name", "email", "comment", "blogSlug", "referenceNumber"], {}));

  router.put("/blog/admin/comments/:id", ...permit("update"), async (req, res) => {
    const { id } = parse(idParams, req.params);
    const input = parse(z.strictObject({ status: z.enum(COMMENT_STATUSES), notify }), req.body);
    const message = input.notify && input.status !== "Pending" ? { code: "comment-moderation" as const, values: { status: input.status } } : null;
    const { updated, notified } = await changeStatus(req, "comment", id, { status: input.status }, message, "blog_comment", "BLOG_COMMENT_MODERATED", "Comment not found");
    res.json({ success: true, data: updated, notified });
  });

  router.delete("/blog/admin/comments/:id", ...permit("archive"), (req, res) =>
    archive(req, res, "comment", "blog_comment", "BLOG_COMMENT_ARCHIVED", "Comment not found"));

  /* ================= ADMIN: CONTRIBUTORS ================= */
  router.get("/blog/admin/contributors", ...permit("read"), (req, res) =>
    list(req, res, "contributor", CONTRIBUTOR_STATUSES, ["fullName", "email", "profession", "primaryCategory", "referenceNumber"], {}));

  router.put("/blog/admin/contributors/:id", ...permit("update"), async (req, res) => {
    const { id } = parse(idParams, req.params);
    const input = parse(z.strictObject({ status: z.enum(CONTRIBUTOR_STATUSES), notes: longText(0, 500).optional(), reason, notify }), req.body);
    if (reasonRequired.has(input.status) && input.notify && !input.reason) throw new HttpError(400, "Add the clarification you need from the contributor");
    const message = !input.notify ? null
      : input.status === "Approved" ? { code: "contributor-verified" as const }
        : input.status === "Clarification Requested" ? { code: "clarification" as const, values: { reason: input.reason } } : null;
    const { updated, notified } = await changeStatus(req, "contributor", id,
      { status: input.status, ...(input.notes !== undefined && { notes: { field: "notes", value: input.notes } }) },
      message, "blog_contributor", "BLOG_CONTRIBUTOR_UPDATED", "Contributor application not found");
    res.json({ success: true, data: updated, notified });
  });

  router.delete("/blog/admin/contributors/:id", ...permit("archive"), (req, res) =>
    archive(req, res, "contributor", "blog_contributor", "BLOG_CONTRIBUTOR_ARCHIVED", "Contributor application not found"));

  /* ================= ADMIN: ARTICLE SUBMISSIONS ================= */
  router.get("/blog/admin/submissions", ...permit("read"), (req, res) =>
    list(req, res, "submission", SUBMISSION_STATUSES, ["title", "contributorRef", "category", "referenceNumber", "contactName"], { "draftFile.encrypted": 0 }));

  router.get("/blog/admin/submissions/:id/file", ...permit("read"), async (req, res) => {
    const { id } = parse(idParams, req.params);
    parse(empty, req.query);
    const row = await submissionsCol().findOne({ _id: new ObjectId(id), ...live });
    const draftFile = row?.draftFile as DraftFileInfo | null | undefined;
    if (!row || !draftFile?.encrypted) throw new HttpError(404, "Draft file not found");
    const base64 = unpackSecret(draftFile.encrypted, config.DATA_ENCRYPTION_KEY, "blog-draft:" + String(row._id));
    res.setHeader("Content-Type", draftFile.contentType);
    res.attachment(draftFile.filename);
    res.send(Buffer.from(base64, "base64"));
  });

  router.put("/blog/admin/submissions/:id", ...permit("update"), async (req, res) => {
    const { id } = parse(idParams, req.params);
    const input = parse(z.strictObject({ status: z.enum(SUBMISSION_STATUSES), editorialNotes: longText(0, 1000).optional(), reason, notify }), req.body);
    if (reasonRequired.has(input.status) && input.notify && !input.reason) throw new HttpError(400, "Add the revisions you need from the contributor");
    const message = !input.notify ? null
      : input.status === "Revision Requested" ? { code: "article-revision" as const, values: { reason: input.reason } }
        : decisionStatuses.has(input.status) ? { code: "article-decision" as const, values: { status: input.status } } : null;
    const { updated, notified } = await changeStatus(req, "submission", id,
      { status: input.status, ...(input.editorialNotes !== undefined && { notes: { field: "editorialNotes", value: input.editorialNotes } }) },
      message, "blog_submission", "BLOG_SUBMISSION_UPDATED", "Submission not found");
    res.json({ success: true, data: updated, notified });
  });

  router.post("/blog/admin/submissions/:id/convert", ...permit("create"), async (req, res) => {
    const { id } = parse(idParams, req.params);
    parse(z.union([empty, z.undefined()]), req.body);
    const sub = await submissionsCol().findOne({ _id: new ObjectId(id), ...live });
    if (!sub) throw new HttpError(404, "Submission not found");
    if (sub.convertedBlogId) throw new HttpError(409, "This submission already has a blog draft");

    const baseSlug = toSlug(String(sub.title || "submitted-article")) || `article-${Date.now()}`;
    let finalSlug = baseSlug;
    for (let suffix = 1; await blogsCol().findOne({ slug: finalSlug, ...live }, { projection: { _id: 1 } }); suffix++) {
      if (suffix > 50) throw new HttpError(409, "Choose a different title before converting");
      finalSlug = `${baseSlug}-${suffix}`;
    }

    const now = new Date();
    const blogId = new ObjectId();
    // Claim the conversion first, so a double click creates one draft only
    const claimed = await submissionsCol().updateOne({ _id: sub._id, ...live, convertedBlogId: null }, { $set: { convertedBlogId: blogId, updatedAt: now } });
    if (!claimed.modifiedCount) throw new HttpError(409, "This submission already has a blog draft");
    await blogsCol().insertOne({
      _id: blogId, title: String(sub.title || ""), slug: finalSlug, editorSlug: finalSlug,
      category: String(sub.category || "Namo Gange Trust"), author: String(sub.contactName || sub.contributorRef || "Guest Contributor"),
      language: String(sub.language || "English / Hindi"), readingTime: "4 min read", excerpt: String(sub.summary || ""),
      description: textToHtml(String(sub.draftText || sub.summary || "")), image: "", image_alt: "", tags: [], views: 0,
      // Created as a draft: an editor reviews and publishes it from the blog editor
      status: "Inactive", featured: false, isEditorsPick: false, isExpertInsight: false,
      sourceSubmissionId: sub._id, createdAt: now, updatedAt: now, deletedAt: null,
    });
    await audit(req, "BLOG_SUBMISSION_CONVERTED", "blog", blogId.toHexString(), undefined, { submission: id });
    res.status(201).json({ success: true, data: { blogId, slug: finalSlug } });
  });

  router.delete("/blog/admin/submissions/:id", ...permit("archive"), (req, res) =>
    archive(req, res, "submission", "blog_submission", "BLOG_SUBMISSION_ARCHIVED", "Submission not found"));

  /* ================= ADMIN: NEWSLETTER SUBSCRIBERS ================= */
  router.get("/blog/admin/newsletter", ...permit("read"), async (req, res) => {
    const query = parse(listQuery, req.query);
    const filter = listFilter(query, NEWSLETTER_STATUSES, ["email", "referenceNumber"]);
    const [rows, total, counts] = await Promise.all([
      newsletterCol().find(filter, { projection: { ticketHash: 0, payloadHash: 0, confirmTokenHash: 0, unsubscribeTokenHash: 0, confirmExpiresAt: 0 } })
        .sort({ createdAt: -1, _id: -1 }).skip((query.page - 1) * query.limit).limit(query.limit).toArray(),
      newsletterCol().countDocuments(filter),
      Promise.all(NEWSLETTER_STATUSES.map(status => newsletterCol().countDocuments({ ...live, status }))),
    ]);
    res.json({
      success: true, total, page: query.page, limit: query.limit, data: rows,
      counts: Object.fromEntries(NEWSLETTER_STATUSES.map((status, index) => [status, counts[index]])),
    });
  });

  router.delete("/blog/admin/newsletter/:id", ...permit("archive"), (req, res) =>
    archive(req, res, "newsletter", "blog_newsletter", "BLOG_NEWSLETTER_ARCHIVED", "Subscriber not found"));

  return router;
}
