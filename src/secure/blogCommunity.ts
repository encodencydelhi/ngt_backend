import { Router, type RequestHandler } from "express";
import { randomInt } from "node:crypto";
import { ObjectId } from "mongodb";
import multer from "multer";
import { z } from "zod";
import type { Config } from "./env.ts";
import type { createAuth, Permission } from "./auth.ts";
import { packSecret, unpackSecret } from "./crypto.ts";
import { inspectPdf, virusScan } from "./fileScan.ts";
import { HttpError, parse } from "./http.ts";
import { ip, limit as rateLimit } from "./rate.ts";
import { audit, database, live } from "./store.ts";
import { email, objectId, text } from "./validation.ts";

const empty = z.strictObject({});
const slugParam = z.string().trim().toLowerCase().max(180).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const mb = 1024 * 1024;

const commentInput = z.strictObject({
  name: text(2, 100),
  email: email,
  comment: text(5, 2000),
  consent: z.literal(true),
});

const contributorInput = z.strictObject({
  fullName: text(2, 120),
  email: email,
  profession: text(2, 160),
  primaryCategory: text(2, 100),
  bio: text(10, 1200),
  portfolioUrl: z.string().trim().max(500).optional().default(""),
  consent: z.literal(true),
});

const submissionInput = z.strictObject({
  contributorRef: text(3, 160),
  title: text(4, 220),
  category: text(2, 100),
  language: z.enum(["English", "Hindi", "English / Hindi"]).default("English / Hindi"),
  summary: text(10, 1000),
  draftText: z.string().trim().max(50_000).optional().default(""),
  sourcesAndRights: text(3, 1000),
  consent: z.boolean().refine(v => v === true, "Declaration is required"),
});

const newsletterInput = z.strictObject({
  email: email,
  topics: z.array(text(1, 80)).max(15).optional().default([]),
  consent: z.literal(true),
});

const SUBMISSION_STATUSES = [
  "Received",
  "In Review",
  "Revision Requested",
  "Approved",
  "Scheduled",
  "Published",
  "Declined",
  "Archived",
] as const;

type DraftFileInfo = {
  filename: string;
  contentType: "application/pdf" | "application/vnd.openxmlformats-officedocument.wordprocessingml.document" | "application/msword";
  size: number;
  encrypted: string;
};

function detectDraftType(buffer: Buffer, originalName: string): DraftFileInfo["contentType"] {
  const lower = originalName.toLowerCase();
  if (buffer.subarray(0, 5).toString("ascii") === "%PDF-") {
    if (!/%%EOF\s*$/.test(buffer.subarray(-1024).toString("latin1"))) {
      throw new HttpError(400, "Invalid PDF draft file");
    }
    inspectPdf(buffer);
    return "application/pdf";
  }
  // DOCX is a ZIP container (PK\x03\x04)
  if (lower.endsWith(".docx") && buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) {
    return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  }
  // Legacy DOC (OLE compound file)
  if (lower.endsWith(".doc") && buffer.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0]))) {
    return "application/msword";
  }
  throw new HttpError(400, "Please attach a valid DOCX, DOC, or PDF file");
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function textToHtml(textValue: string) {
  const paragraphs = textValue
    .split(/\n{2,}/)
    .map(p => p.trim())
    .filter(Boolean);
  if (!paragraphs.length) return "<p>Draft content pending editorial formatting.</p>";
  return paragraphs.map(p => `<p>${escapeHtml(p).replace(/\n/g, "<br />")}</p>`).join("\n");
}

function toSlug(value: string) {
  return value.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

function makeReference(prefix: "BLOG-CON" | "BLOG-ART") {
  return `${prefix}-${randomInt(100000, 999999)}`;
}

export async function blogCommunityIndexes() {
  const db = database();
  await Promise.all([
    db.collection("blog_comments").createIndex({ blogSlug: 1, status: 1, createdAt: -1 }),
    db.collection("blog_contributors").createIndex({ referenceNumber: 1 }, { unique: true }),
    db.collection("blog_contributors").createIndex({ email: 1, createdAt: -1 }),
    db.collection("blog_submissions").createIndex({ referenceNumber: 1 }, { unique: true }),
    db.collection("blog_submissions").createIndex({ createdAt: -1 }),
    db.collection("blog_newsletter_subscribers").createIndex({ email: 1 }, { unique: true }),
  ]);
}

export function createBlogCommunity(config: Config, auth: ReturnType<typeof createAuth>) {
  const router = Router();
  const permit = (verb: "read" | "create" | "update" | "archive") => auth.requirePermission(("content." + verb) as Permission);

  const commentsCol = () => database().collection<Record<string, unknown>>("blog_comments");
  const contributorsCol = () => database().collection<Record<string, unknown>>("blog_contributors");
  const submissionsCol = () => database().collection<Record<string, unknown>>("blog_submissions");
  const newsletterCol = () => database().collection<Record<string, unknown>>("blog_newsletter_subscribers");
  const blogsCol = () => database().collection<Record<string, unknown>>("blogs");

  const draftUpload = multer({
    storage: multer.memoryStorage(),
    limits: { files: 1, fileSize: 5 * mb, fields: 15, fieldSize: 100 * 1024 },
  }).single("draftFile");

  const handleDraftMultipart: RequestHandler = (req, res, next) => {
    if (!req.is("multipart/form-data")) return next();
    draftUpload(req, res, err => {
      if (!err) return next();
      next(new HttpError(err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE" ? 413 : 400, "Invalid draft upload (max 5 MB)"));
    });
  };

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

  router.post("/blog/slug/:slug/comments", async (req, res) => {
    await rateLimit(req, "blog:comments:write", ip(req), 15, 60 * 60_000);
    parse(empty, req.query);
    const slug = parse(slugParam, req.params.slug);
    const input = parse(commentInput, req.body);

    const now = new Date();
    const doc = {
      _id: new ObjectId(),
      blogSlug: slug,
      name: input.name,
      email: input.email,
      comment: input.comment,
      consent: true,
      status: "Pending",
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    await commentsCol().insertOne(doc);

    res.status(201).json({
      success: true,
      message: "Thank you for your comment. Your comment is awaiting moderation.",
      data: { _id: doc._id, status: doc.status },
    });
  });

  /* ================= PUBLIC: CONTRIBUTOR REGISTRATION ================= */
  router.post("/blog/contributors", async (req, res) => {
    await rateLimit(req, "blog:contributors:write", ip(req), 10, 60 * 60_000);
    parse(empty, req.query);
    const input = parse(contributorInput, req.body);

    if (input.portfolioUrl && !/^https?:\/\//i.test(input.portfolioUrl)) {
      throw new HttpError(400, "Portfolio link must start with http:// or https://");
    }

    const now = new Date();
    const referenceNumber = makeReference("BLOG-CON");
    const doc = {
      _id: new ObjectId(),
      referenceNumber,
      fullName: input.fullName,
      email: input.email,
      profession: input.profession,
      primaryCategory: input.primaryCategory,
      bio: input.bio,
      portfolioUrl: input.portfolioUrl,
      consent: true,
      status: "Pending",
      notes: "",
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    await contributorsCol().insertOne(doc);

    res.status(201).json({
      success: true,
      message: "Registration received",
      data: {
        _id: doc._id,
        referenceNumber,
        status: doc.status,
      },
    });
  });

  /* ================= PUBLIC: ARTICLE SUBMISSIONS ================= */
  router.post("/blog/submissions", handleDraftMultipart, async (req, res) => {
    await rateLimit(req, "blog:submissions:write", ip(req), 10, 60 * 60_000);
    parse(empty, req.query);

    const rawBody = {
      contributorRef: req.body?.contributorRef,
      title: req.body?.title,
      category: req.body?.category,
      language: req.body?.language || "English / Hindi",
      summary: req.body?.summary,
      draftText: req.body?.draftText || "",
      sourcesAndRights: req.body?.sourcesAndRights,
      consent: req.body?.consent === true || req.body?.consent === "true",
    };

    const input = parse(submissionInput, rawBody);
    const file = req.file;
    if (!input.draftText && !file) {
      throw new HttpError(400, "Please paste your article draft or attach a DOCX/PDF file");
    }

    let draftFile: DraftFileInfo | null = null;
    if (file) {
      const contentType = detectDraftType(file.buffer, file.originalname);
      if (contentType === "application/pdf") {
        await virusScan(config, file.buffer);
      }
      const id = new ObjectId();
      draftFile = {
        filename: file.originalname.slice(0, 180),
        contentType,
        size: file.size,
        encrypted: packSecret(file.buffer.toString("base64"), config.DATA_ENCRYPTION_KEY, "blog-draft:" + id.toHexString()),
      };
    }

    const now = new Date();
    const referenceNumber = makeReference("BLOG-ART");
    const doc = {
      _id: new ObjectId(),
      referenceNumber,
      contributorRef: input.contributorRef,
      title: input.title,
      category: input.category,
      language: input.language,
      summary: input.summary,
      draftText: input.draftText,
      draftFile,
      sourcesAndRights: input.sourcesAndRights,
      consent: true,
      status: "Received",
      editorialNotes: "",
      convertedBlogId: null,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    await submissionsCol().insertOne(doc);

    res.status(201).json({
      success: true,
      message: "Article received",
      data: {
        _id: doc._id,
        referenceNumber,
        status: doc.status,
      },
    });
  });

  /* ================= PUBLIC: EDITORIAL NEWSLETTER ================= */
  router.post("/blog/newsletter/subscribe", async (req, res) => {
    await rateLimit(req, "blog:newsletter:subscribe", ip(req), 20, 60 * 60_000);
    parse(empty, req.query);
    const input = parse(newsletterInput, req.body);

    const now = new Date();
    await newsletterCol().updateOne(
      { email: input.email },
      {
        $set: {
          topics: input.topics,
          consent: true,
          status: "Active",
          updatedAt: now,
        },
        $setOnInsert: {
          _id: new ObjectId(),
          email: input.email,
          createdAt: now,
        },
      },
      { upsert: true },
    );

    res.status(201).json({
      success: true,
      message: "You are subscribed to editorial updates.",
    });
  });

  /* ================= ADMIN: COMMENTS MODERATION ================= */
  router.get("/blog/admin/comments", ...permit("read"), async (req, res) => {
    const status = typeof req.query.status === "string" ? req.query.status : undefined;
    const filter: Record<string, unknown> = { deletedAt: null, ...(status && status !== "All" ? { status } : {}) };
    const rows = await commentsCol().find(filter).sort({ createdAt: -1 }).limit(500).toArray();
    res.json({ success: true, data: rows });
  });

  router.put("/blog/admin/comments/:id", ...permit("update"), async (req, res) => {
    const id = new ObjectId(parse(objectId, req.params.id));
    const input = parse(z.strictObject({ status: z.enum(["Pending", "Approved", "Rejected"]) }), req.body);
    const updated = await commentsCol().findOneAndUpdate(
      { _id: id, deletedAt: null },
      { $set: { status: input.status, updatedAt: new Date() } },
      { returnDocument: "after" },
    );
    if (!updated) throw new HttpError(404, "Comment not found");
    await audit(req, "BLOG_COMMENT_MODERATED", "blog_comment", id.toHexString(), undefined, { status: input.status });
    res.json({ success: true, data: updated });
  });

  router.delete("/blog/admin/comments/:id", ...permit("archive"), async (req, res) => {
    const id = new ObjectId(parse(objectId, req.params.id));
    const resDel = await commentsCol().updateOne({ _id: id, deletedAt: null }, { $set: { deletedAt: new Date() } });
    if (!resDel.matchedCount) throw new HttpError(404, "Comment not found");
    res.sendStatus(204);
  });

  /* ================= ADMIN: CONTRIBUTORS ================= */
  router.get("/blog/admin/contributors", ...permit("read"), async (_req, res) => {
    const rows = await contributorsCol().find({ deletedAt: null }).sort({ createdAt: -1 }).limit(500).toArray();
    res.json({ success: true, data: rows });
  });

  router.put("/blog/admin/contributors/:id", ...permit("update"), async (req, res) => {
    const id = new ObjectId(parse(objectId, req.params.id));
    const input = parse(z.strictObject({
      status: z.enum(["Pending", "Approved", "Declined"]),
      notes: text(0, 500).optional(),
    }), req.body);
    const updated = await contributorsCol().findOneAndUpdate(
      { _id: id, deletedAt: null },
      { $set: { ...input, updatedAt: new Date() } },
      { returnDocument: "after" },
    );
    if (!updated) throw new HttpError(404, "Contributor application not found");
    await audit(req, "BLOG_CONTRIBUTOR_UPDATED", "blog_contributor", id.toHexString(), undefined, { status: input.status });
    res.json({ success: true, data: updated });
  });

  router.delete("/blog/admin/contributors/:id", ...permit("archive"), async (req, res) => {
    const id = new ObjectId(parse(objectId, req.params.id));
    const resDel = await contributorsCol().updateOne({ _id: id, deletedAt: null }, { $set: { deletedAt: new Date() } });
    if (!resDel.matchedCount) throw new HttpError(404, "Contributor application not found");
    res.sendStatus(204);
  });

  /* ================= ADMIN: ARTICLE SUBMISSIONS ================= */
  router.get("/blog/admin/submissions", ...permit("read"), async (_req, res) => {
    const rows = await submissionsCol()
      .find({ deletedAt: null }, { projection: { "draftFile.encrypted": 0 } })
      .sort({ createdAt: -1 })
      .limit(500)
      .toArray();
    res.json({ success: true, data: rows });
  });

  router.get("/blog/admin/submissions/:id/file", ...permit("read"), async (req, res) => {
    const id = new ObjectId(parse(objectId, req.params.id));
    const row = await submissionsCol().findOne({ _id: id, deletedAt: null });
    const draftFile = row?.draftFile as DraftFileInfo | null | undefined;
    if (!row || !draftFile?.encrypted) throw new HttpError(404, "Draft file not found");
    const base64 = unpackSecret(draftFile.encrypted, config.DATA_ENCRYPTION_KEY, "blog-draft:" + String(row._id));
    const buf = Buffer.from(base64, "base64");
    res.setHeader("Content-Type", draftFile.contentType);
    res.setHeader("Content-Disposition", `attachment; filename="${draftFile.filename.replace(/"/g, "")}"`);
    res.send(buf);
  });

  router.put("/blog/admin/submissions/:id", ...permit("update"), async (req, res) => {
    const id = new ObjectId(parse(objectId, req.params.id));
    const input = parse(z.strictObject({
      status: z.enum(SUBMISSION_STATUSES),
      editorialNotes: text(0, 1000).optional(),
    }), req.body);
    const updated = await submissionsCol().findOneAndUpdate(
      { _id: id, deletedAt: null },
      { $set: { ...input, updatedAt: new Date() } },
      { returnDocument: "after", projection: { "draftFile.encrypted": 0 } },
    );
    if (!updated) throw new HttpError(404, "Submission not found");
    await audit(req, "BLOG_SUBMISSION_UPDATED", "blog_submission", id.toHexString(), undefined, { status: input.status });
    res.json({ success: true, data: updated });
  });

  router.post("/blog/admin/submissions/:id/convert", ...permit("create"), async (req, res) => {
    const id = new ObjectId(parse(objectId, req.params.id));
    const sub = await submissionsCol().findOne({ _id: id, deletedAt: null });
    if (!sub) throw new HttpError(404, "Submission not found");

    const baseSlug = toSlug(String(sub.title || "submitted-article")) || `article-${Date.now()}`;
    let finalSlug = baseSlug;
    let suffix = 1;
    while (await blogsCol().findOne({ slug: finalSlug, ...live })) {
      finalSlug = `${baseSlug}-${suffix++}`;
    }

    const now = new Date();
    const blogId = new ObjectId();
    const blogDoc = {
      _id: blogId,
      title: String(sub.title || ""),
      slug: finalSlug,
      editorSlug: finalSlug,
      category: String(sub.category || "Namo Gange Trust"),
      author: String(sub.contributorRef || "Guest Contributor"),
      language: String(sub.language || "English / Hindi"),
      readingTime: "4 min read",
      excerpt: String(sub.summary || ""),
      description: textToHtml(String(sub.draftText || sub.summary || "")),
      image: "",
      image_alt: "",
      tags: [],
      views: 0,
      status: "Inactive", // Created as draft for editorial review
      featured: false,
      isEditorsPick: false,
      isExpertInsight: false,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    await blogsCol().insertOne(blogDoc);
    await submissionsCol().updateOne(
      { _id: id },
      { $set: { status: "Approved", convertedBlogId: blogId, updatedAt: now } },
    );
    await audit(req, "BLOG_SUBMISSION_CONVERTED", "blog", blogId.toHexString());
    res.status(201).json({ success: true, data: { blogId, slug: finalSlug } });
  });

  router.delete("/blog/admin/submissions/:id", ...permit("archive"), async (req, res) => {
    const id = new ObjectId(parse(objectId, req.params.id));
    const resDel = await submissionsCol().updateOne({ _id: id, deletedAt: null }, { $set: { deletedAt: new Date() } });
    if (!resDel.matchedCount) throw new HttpError(404, "Submission not found");
    res.sendStatus(204);
  });

  /* ================= ADMIN: NEWSLETTER SUBSCRIBERS ================= */
  router.get("/blog/admin/newsletter", ...permit("read"), async (_req, res) => {
    const rows = await newsletterCol().find({}).sort({ createdAt: -1 }).limit(1000).toArray();
    res.json({ success: true, data: rows });
  });

  return router;
}
