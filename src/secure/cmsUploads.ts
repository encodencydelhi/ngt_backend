import { log } from "./log.ts";
import { Router, type Request, type Response } from "express";
import { mkdtemp, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import multer from "multer";
import sharp from "sharp";
import { z } from "zod";
import type { Config } from "./env.ts";
import type { Permission, createAuth } from "./auth.ts";
import { HttpError, parse, rejectUnsafeKeys } from "./http.ts";
import { inspectPdf, virusScan } from "./fileScan.ts";
import { validateImageBuffer } from "./imageValidation.ts";
import { limit } from "./rate.ts";
import { audit, type Staff } from "./store.ts";
import cloudinary, { isCloudinaryConfigured } from "./media/deps.ts";

const mb = 1024 * 1024;
type Kind = "image" | "pdf" | "video";
const maxBytes: Record<Kind, number> = { image: 5 * mb, pdf: 10 * mb, video: 50 * mb };
const rule = (permission: Permission, ...kinds: Kind[]) => ({ permission, kinds });
const cmsImage = rule("content.update", "image");
const cmsPdf = rule("content.update", "pdf");
const folders = {
  "namo-gange/avatars": rule("staff.update", "image"),
  "namo-gange/chatbot": rule("chatbot.update", "image"),
  "namo-gange/system-services": rule("system.update", "image", "pdf"),
  "namo-gange/email-templates": rule("settings.update", "image"),
  "namo-gange/brochures": cmsPdf,
  "namo-gange/blog-reports": cmsPdf,
  "namo-gange/downloads": cmsPdf,
  "namo-gange/videos": rule("content.update", "video"),
  "namo-gange/testimonials": cmsImage,
  "namo-gange/exhibitor-testimonials": cmsImage,
  "namo-gange/partners": cmsImage,
  "namo-gange/content": cmsImage,
  "namo-gange/pages": cmsImage,
  "namo-gange/seo": rule("seo.update", "image"),
  "namo-gange/advisory": cmsImage,
  "namo-gange/blogs": cmsImage,
  "namo-gange/blog-categories": cmsImage,
  "namo-gange/blog-experts": cmsImage,
  "namo-gange/blog-updates": cmsImage,
  "namo-gange/home/banners": cmsImage,
} as const;
type Folder = keyof typeof folders;
const folderQuery = z.strictObject({ folder: z.enum(Object.keys(folders) as Folder[]).optional() });
type UploadSource = Buffer | { path: string };
type UploadOptions = { folder: Folder; resource_type: "image" | "video"; timeout: number; overwrite: false };
type UploadResult = { secure_url: string; public_id: string };
export type CmsUploadDeps = { upload?: (source: UploadSource, options: UploadOptions) => Promise<UploadResult> };

async function uploadFile(source: UploadSource, options: UploadOptions): Promise<UploadResult> {
  if (!isCloudinaryConfigured()) throw new Error("Cloudinary unavailable");
  if (!Buffer.isBuffer(source)) return cloudinary.uploader.upload(source.path, options);
  return new Promise((resolve, reject) => {
    cloudinary.uploader
      .upload_stream(options, (error, result) => {
        if (error || !result) reject(error ?? new Error("Upload failed"));
        else resolve(result);
      })
      .end(source);
  });
}

async function readFile(req: Request, res: Response, kinds: Kind[], directory?: string) {
  const multipart = multer({
    storage: directory ? multer.diskStorage({ destination: directory }) : multer.memoryStorage(),
    limits: { files: 1, fields: 0, parts: 2, fieldSize: 100, headerPairs: 20, fileSize: Math.max(...kinds.map(kind => maxBytes[kind])) + 1 },
  }).single("file");
  await new Promise<void>((resolve, reject) =>
    multipart(req, res, error => {
      if (!error) resolve();
      else reject(new HttpError(error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE" ? 413 : 400, "Invalid upload"));
    }),
  );
  if (!req.file) throw new HttpError(400, "No file provided");
  return req.file;
}

async function imageBuffer(buffer: Buffer) {
  if (buffer.length > maxBytes.image) throw new HttpError(413, "Image must be at most 5 MB");
  try {
    const image = sharp(buffer, { limitInputPixels: 16_000_000, animated: false, failOn: "warning" });
    const meta = await image.metadata();
    if (meta.format === "gif" || meta.format === "svg") {
      // DTDs can reference external resources. Only decode ordinary SVG documents.
      if (meta.format === "svg" && /<!DOCTYPE|<!ENTITY/i.test(buffer.toString("utf8"))) throw new HttpError(400, "Unsupported file type");
      const converted = await image.rotate().webp({ quality: 90 }).toBuffer();
      if (converted.length > maxBytes.image) throw new HttpError(413, "Image must be at most 5 MB");
      return converted;
    }
    return (await validateImageBuffer(buffer, { maxBytes: maxBytes.image, preserveFormat: true })).buffer;
  } catch (error) {
    if (error instanceof HttpError && error.status === 413) throw error;
    throw new HttpError(400, "Unsupported file type");
  }
}

async function inspectVideo(path: string) {
  const file = await open(path, "r");
  try {
    const header = Buffer.alloc(12);
    const { bytesRead } = await file.read(header, 0, header.length, 0);
    if (bytesRead >= 12 && header.toString("ascii", 4, 8) === "ftyp") return;
    if (bytesRead >= 4 && header.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) return;
    throw new HttpError(400, "Unsupported file type");
  } finally {
    await file.close();
  }
}

export function createCmsUploads(config: Config, auth: ReturnType<typeof createAuth>, deps: CmsUploadDeps = {}) {
  const router = Router();
  router.post(
    "/uploads",
    auth.authenticate,
    async (req, res, next) => {
      let folder: Folder;
      try {
        folder = parse(folderQuery, req.query).folder ?? "namo-gange/content";
      } catch {
        throw new HttpError(400, "Invalid upload folder");
      }
      const { permission, kinds } = folders[folder];
      auth.checkPermission(res, permission);
      const actor: Staff = res.locals.actor;
      await limit(req, "cms-upload", actor._id.toHexString(), 60, 15 * 60_000);
      res.locals.cmsUpload = { folder, kinds };
      next();
    },
    rejectUnsafeKeys,
    async (req, res) => {
      const { folder, kinds } = res.locals.cmsUpload as { folder: Folder; kinds: Kind[] };
      if (!req.is("multipart/form-data")) throw new HttpError(400, "Invalid upload");
      const directory = kinds.includes("video") ? await mkdtemp(join(tmpdir(), "ngt-cms-")) : undefined;
      let result: UploadResult;
      try {
        const file = await readFile(req, res, kinds, directory);
        let kind: Kind;
        let source: UploadSource;
        if (directory) {
          kind = "video";
          if (file.size > maxBytes.video) throw new HttpError(413, "Video must be at most 50 MB");
          await inspectVideo(file.path);
          source = { path: file.path };
        } else if (file.buffer.subarray(0, 5).toString("ascii") === "%PDF-") {
          if (!kinds.includes("pdf")) throw new HttpError(400, "Unsupported file type");
          kind = "pdf";
          if (file.size > maxBytes.pdf) throw new HttpError(413, "PDF must be at most 10 MB");
          if (!/%%EOF\s*$/.test(file.buffer.subarray(-1024).toString("latin1"))) throw new HttpError(400, "Invalid PDF upload");
          inspectPdf(file.buffer);
          await virusScan(config, file.buffer);
          source = file.buffer;
        } else {
          if (!kinds.includes("image")) throw new HttpError(400, "Unsupported file type");
          kind = "image";
          source = await imageBuffer(file.buffer);
        }
        try {
          result = await (deps.upload ?? uploadFile)(source, { folder, resource_type: kind === "video" ? "video" : "image", timeout: 120_000, overwrite: false });
        } catch {
          log.warn({ event: "cms_upload_failed", requestId: res.locals.requestId, folder });
          throw new HttpError(502, "Upload failed");
        }
        await audit(req, "CMS_FILE_UPLOADED", "cms_upload", result.public_id, undefined, { folder, kind, bytes: file.size });
      } finally {
        if (directory) await rm(directory, { recursive: true, force: true });
      }
      res.json({ success: true, data: { url: result.secure_url, publicId: result.public_id } });
    },
  );
  return router;
}
