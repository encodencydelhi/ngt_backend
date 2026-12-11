import multer from "multer";
import path from "path";
import fs from "fs";
import { validateImageBuffer, validateSeoCodeFileBuffer } from "../secure/imageValidation.ts";
import { HttpError } from "../secure/http.ts";

const uploadDir = path.join(process.cwd(), "uploads");

if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.memoryStorage();

const upload = multer({
  storage,
  limits: {
    fileSize: 5 * 1024 * 1024,
  },
});

/**
 * Middleware that validates any uploaded image buffers are JPEG/PNG/WebP
 * via magic bytes (rejects SVG, HTML, PDF). Adds validated+normalized
 * buffer back to req.file.buffer.
 */
export function validateImageUpload(req, res, next) {
  const filesList = [
    ...(req.file ? [req.file] : []),
    ...(req.files ? Object.values(req.files).flat() : []),
  ];
  if (filesList.length === 0) return next();

  (async () => {
    try {
      for (const file of filesList) {
        const validated = await validateImageBuffer(file.buffer);
        file.buffer = validated.buffer;
        file.mimetype = validated.contentType;
      }
      next();
    } catch (error) {
      if (error instanceof HttpError) return next(error);
      next(new HttpError(error.status ?? 400, error.message ?? "Invalid upload"));
    }
  })().catch((error) => next(new HttpError(error.status ?? 400, error.message ?? "Invalid upload")));
}

/**
 * Middleware that validates SEO code text/xml/html uploads (.html, .txt, .xml).
 */
export function validateSeoCodeUpload(req, res, next) {
  const filesList = [
    ...(req.file ? [req.file] : []),
    ...(req.files ? Object.values(req.files).flat() : []),
  ];
  if (filesList.length === 0) return next();

  try {
    for (const file of filesList) {
      validateSeoCodeFileBuffer(file.fieldname, file.originalname, file.buffer);
    }
    next();
  } catch (error) {
    if (error instanceof HttpError) return next(error);
    next(new HttpError(error.status ?? 400, error.message ?? "Invalid SEO file upload"));
  }
}

export default upload;
