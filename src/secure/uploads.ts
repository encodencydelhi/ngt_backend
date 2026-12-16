import { Router, type Request, type RequestHandler } from "express";
import { ObjectId } from "mongodb";
import multer from "multer";
import sharp from "sharp";
import { z } from "zod";
import { HttpError, parse } from "./http.ts";
import type { Config } from "./env.ts";
import type { Permission, createAuth } from "./auth.ts";
import type { createForms, Kind } from "./forms.ts";
import { compareSecret, packSecret, unpackSecret } from "./crypto.ts";
import { hmac } from "./donations.ts";
import { audit, database } from "./store.ts";
import { ip, limit } from "./rate.ts";
import { objectId } from "./validation.ts";
import { inspectPdf, virusScan } from "./fileScan.ts";

const mb = 1024 * 1024;
const empty = z.strictObject({});
/** What a private upload is stored as: PDFs, Word documents (IHWE abstracts and award material) and re-encoded images */
export type PrivateContentType = "application/pdf" | "image/webp" | "application/msword"
  | "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const fileExtensions: Record<PrivateContentType, string> = { "application/pdf": "pdf", "image/webp": "webp", "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx" };
interface FileRecord {
  _id: ObjectId;
  kind: Kind;
  field: string;
  contentType: PrivateContentType;
  encrypted: string;
  createdAt: Date;
  updatedAt: Date;
  version: number;
  deletedAt: null;
}
const privateFiles = () => database().collection<FileRecord>("ngt_private_files");
const recordFiles = () => database().collection<{ _id: ObjectId; kind: Kind; fileIds?: ObjectId[] }>("ngt_public_intake");
const headerNames = ["profileImage", "identityProof"] as const;
export async function cleanUpload(field: string, content: Buffer) {
  if (!headerNames.some(name => name === field)) throw new HttpError(400, "Unknown upload field");
  const isPdf = content.subarray(0, 5).toString("ascii") === "%PDF-";
  if (isPdf) {
    if (field !== "identityProof" || content.length > 5 * mb || !/%%EOF\s*$/.test(content.subarray(-1024).toString("latin1"))) {
      throw new HttpError(400, "Invalid PDF upload");
    }
    inspectPdf(content);
    return { contentType: "application/pdf" as const, content };
  }
  if (content.length > 2 * mb) throw new HttpError(413, "Image must be at most 2 MB");
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const head = content.subarray(0, 12);
  const jpeg = head[0] === 255 && head[1] === 216 && head[2] === 255;
  const webp = head.toString("ascii", 0, 4) === "RIFF" && head.toString("ascii", 8, 12) === "WEBP";
  if (!jpeg && !webp && !head.subarray(0, 8).equals(png)) throw new HttpError(400, "Use a JPEG, PNG, WebP or permitted PDF");
  try {
    const result = await sharp(content, { limitInputPixels: 16_000_000, animated: false, failOn: "warning" })
      .rotate().resize({ width: 1920, height: 1920, fit: "inside", withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
    if (result.length > 2 * mb) throw new HttpError(413, "Image must be at most 2 MB");
    return { contentType: "image/webp" as const, content: result };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, "Image cannot be decoded");
  }
}

/** Stores checked uploads encrypted (AES-GCM, bound to the file id) and returns their ids for the form record */
export async function savePrivateFiles(config: Config, kind: Kind, files: Array<{ field: string; contentType: PrivateContentType; content: Buffer }>) {
  const now = new Date();
  const records = files.map(({ field, contentType, content }) => {
    const id = new ObjectId();
    return { _id: id, kind, field, contentType, version: 0, deletedAt: null as null, createdAt: now, updatedAt: now,
      encrypted: packSecret(content.toString("base64"), config.DATA_ENCRYPTION_KEY, "file:" + id) };
  });
  if (records.length) await privateFiles().insertMany(records);
  return records.map(record => record._id);
}

export function createUploads(config: Config, auth: ReturnType<typeof createAuth>, intake: ReturnType<typeof createForms>) {
  const router = Router();
  const buffer = multer({ storage: multer.memoryStorage(), limits: { files: 3, fileSize: 5 * mb, fields: 1, fieldSize: 100 * 1024, parts: 4, headerPairs: 20 } })
    .fields(headerNames.map(name => ({ name, maxCount: 1 })));
  const multipart: RequestHandler = (req, res, next) => buffer(req, res, error => {
    if (!error) return next();
    next(new HttpError(error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE" ? 413 : 400, "Invalid upload"));
  });

  for (const [path, kind] of [["/members/create", "member"], ["/volunteers/create", "volunteer"]] as const) {
    router.post(path, async (req, res, next) => {
      if (!req.is("multipart/form-data")) { next("route"); return; }
      parse(empty, req.query);
      await limit(req, "public-file-upload", ip(req), 10, 60 * 60_000);
      const ticket = req.get("X-Form-Ticket") ?? "";
      if (!intake.timed(req, kind, ticket, req.get("X-Form-Honeypot"))) { res.sendStatus(204); return; }
      await intake.captcha(req, kind, req.get("X-Turnstile-Token"));
      res.locals.ingestTicket = ticket;
      next();
    }, multipart, async (req, res) => {
      const { fields } = parse(z.strictObject({ fields: z.string().max(100_000) }), req.body);
      const fileMap = req.files as Record<string, Express.Multer.File[]> | undefined;
      let decoded: unknown;
      try { decoded = JSON.parse(fields); } catch { throw new HttpError(400, "Invalid form fields"); }
      if (kind === "member" && !fileMap?.profileImage?.length) throw new HttpError(400, "A profile photo is required");
      req.body = { guard: { formTicket: res.locals.ingestTicket, website: "" }, fields: decoded };
      const reference = await intake.submit(req, kind, { verifiedBot: true, attach: async () => {
        const validated = await Promise.all(Object.values(fileMap ?? {}).flat().map(async file => {
          const sanitized = await cleanUpload(file.fieldname, file.buffer);
          if (sanitized.contentType === "application/pdf") await virusScan(config, sanitized.content);
          return { file, sanitized };
        }));
        return savePrivateFiles(config, kind, validated.map(({ file, sanitized }) => ({ field: file.fieldname, ...sanitized })));
      } });
      if (!reference) { res.sendStatus(204); return; }
      res.status(201).json({ success: true, data: { referenceNumber: reference } });
    });
  }

  // Signed one-minute download links for staff who can read the record (IHWE abstracts and award material are contact records)
  for (const kind of ["member", "volunteer", "contact"] as const) {
    router.post("/forms/admin/" + kind + "/:id/files/:file", ...auth.requirePermission((kind + ".read") as Permission), async (req, res) => {
      parse(empty, req.query);
      parse(empty, req.body);
      const { id, file } = parse(z.strictObject({ id: objectId, file: objectId }), req.params);
      const record = await recordFiles().findOne({ _id: new ObjectId(id), kind, fileIds: new ObjectId(file) });
      if (!record) throw new HttpError(404, "Attachment not found");
      const expires = Date.now() + 60_000;
      const actor = res.locals.actor._id.toHexString();
      const ticket = hmac(config.ACCESS_TOKEN_KEY, "file:" + file + ":" + actor + ":" + expires);
      await audit(req, "ATTACHMENT_LINK_ISSUED", kind, id, undefined, { fileId: file });
      res.json({ url: "/api/v1/files/" + file + "?actor=" + actor + "&expires=" + expires + "&signature=" + ticket });
    });
  }

  router.get("/files/:file", async (req, res) => {
    const { file } = parse(z.strictObject({ file: objectId }), req.params);
    const { actor, expires, signature } = parse(z.strictObject({ actor: objectId, expires: z.coerce.number().int(), signature: z.string().regex(/^[a-f\d]{64}$/) }), req.query);
    const expected = hmac(config.ACCESS_TOKEN_KEY, "file:" + file + ":" + actor + ":" + expires);
    if (expires < Date.now() || expires > Date.now() + 60_000 || !compareSecret(expected, signature)) throw new HttpError(403, "Attachment link expired or invalid");
    const item = await privateFiles().findOne({ _id: new ObjectId(file) });
    if (!item) throw new HttpError(404, "Attachment not found");
    await audit(req, "ATTACHMENT_DOWNLOADED", item.kind, file, undefined, { authorizedActor: actor });
    res.set("Content-Disposition", 'attachment; filename="' + file + "." + (fileExtensions[item.contentType] ?? "bin") + '"');
    res.set("X-Content-Type-Options", "nosniff");
    res.type(item.contentType).send(Buffer.from(unpackSecret(item.encrypted, config.DATA_ENCRYPTION_KEY, "file:" + file), "base64"));
  });

  return router;
}
