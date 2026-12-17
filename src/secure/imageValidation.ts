/**
 * Strict image buffer validation — accepts ONLY JPEG, PNG, WebP via magic bytes.
 * Rejects SVG, HTML, PDF, and any non-image files.
 * Returns { contentType, buffer } after Sharp normalization (like cleanUpload).
 */
import sharp from "sharp";
import { HttpError } from "./http.ts";

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const MAX_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB

export async function validateImageBuffer(buffer: Buffer, options?: { maxBytes: number; preserveFormat: true }): Promise<{ contentType: "image/jpeg" | "image/png" | "image/webp"; buffer: Buffer }> {
  const maxBytes = options?.maxBytes ?? MAX_IMAGE_BYTES;
  const sizeMessage = `Image must be at most ${maxBytes / (1024 * 1024)} MB`;
  if (buffer.length > maxBytes) throw new HttpError(413, sizeMessage);

  const head = buffer.subarray(0, 12);
  const isJpeg = head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  const isWebp = head.toString("ascii", 0, 4) === "RIFF" && head.toString("ascii", 8, 12) === "WEBP";
  const isPng = head.subarray(0, 8).equals(PNG_SIG);

  if (!isJpeg && !isWebp && !isPng) {
    throw new HttpError(400, "Use a JPEG, PNG, or WebP image");
  }

  let contentType: "image/jpeg" | "image/png" | "image/webp";
  if (isJpeg) contentType = "image/jpeg";
  else if (isPng) contentType = "image/png";
  else contentType = "image/webp";

  try {
    const image = sharp(buffer, { limitInputPixels: 16_000_000, animated: false, failOn: "warning" }).rotate();
    if (options?.preserveFormat) {
      if (isJpeg) image.jpeg({ quality: 90 });
      else if (isPng) image.png();
      else image.webp({ quality: 90 });
    } else {
      image.resize({ width: 1920, height: 1920, fit: "inside", withoutEnlargement: true }).webp({ quality: 82 });
      contentType = "image/webp";
    }
    const result = await image.toBuffer();
    if (result.length > maxBytes) throw new HttpError(413, sizeMessage);
    return { contentType, buffer: result };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, "Image cannot be decoded");
  }
}

/**
 * Validate a string URL is a Cloudinary URL.
 * For SEO string fields (page_banner, open_graph) passed as URLs.
 */
export function validateCloudinaryUrl(url: string): string {
  if (!url.startsWith("https://res.cloudinary.com/")) {
    throw new HttpError(400, "Image URL must be a Cloudinary URL");
  }
  return url;
}

/**
 * Strictly validate SEO tracking code: ONLY GTM (GTM-XXXX) or GA (G-XXXX / UA-XXXX-X)
 * IDs are accepted. Raw HTML/script injection is rejected, and canonical snippets are
 * generated in code.
 */
const GTM_ID_REGEX = /\bGTM-[A-Z0-9]{4,12}\b/;
const GA4_ID_REGEX = /\bG-[A-Z0-9]{6,14}\b/;
const UA_ID_REGEX = /\bUA-\d{4,10}-\d{1,4}\b/;

export function sanitizeSeoCode(input: string, position: "header" | "footer" = "header"): string {
  if (!input || typeof input !== "string") return "";
  const trimmed = input.trim();
  if (!trimmed) return "";

  const gtmMatch = GTM_ID_REGEX.exec(trimmed);
  if (gtmMatch) {
    const id = gtmMatch[0];
    if (position === "footer") {
      return `<noscript><iframe src="https://www.googletagmanager.com/ns.html?id=${id}" height="0" width="0" style="display:none;visibility:hidden"></iframe></noscript>`;
    }
    return `<script>(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','${id}');</script>`;
  }

  const ga4Match = GA4_ID_REGEX.exec(trimmed) ?? UA_ID_REGEX.exec(trimmed);
  if (ga4Match) {
    const id = ga4Match[0];
    return `<script async src="https://www.googletagmanager.com/gtag/js?id=${id}"></script><script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','${id}');</script>`;
  }

  throw new HttpError(400, "Only valid Google Tag Manager (GTM-...) or Google Analytics (G-... / UA-...) IDs are allowed");
}

const ALLOWED_SEO_FILES: Record<string, { ext: string; mimePrefix: string[] }> = {
  google_search_console: { ext: ".html", mimePrefix: ["text/html", "text/plain"] },
  report: { ext: ".txt", mimePrefix: ["text/plain"] },
  sitemap: { ext: ".xml", mimePrefix: ["application/xml", "text/xml", "text/plain"] },
};

/**
 * Validate non-image SEO verification/sitemap files (.html, .txt, .xml).
 * Rejects binary/executable/null-byte payloads and mismatched extensions.
 */
export function validateSeoCodeFileBuffer(fieldName: string, originalName: string, buffer: Buffer): void {
  const rule = ALLOWED_SEO_FILES[fieldName];
  if (!rule) {
    throw new HttpError(400, `Unexpected file field: ${fieldName}`);
  }
  const lower = (originalName || "").toLowerCase();
  if (!lower.endsWith(rule.ext)) {
    throw new HttpError(400, `${fieldName} must be a ${rule.ext} file`);
  }
  if (!buffer || buffer.length === 0) {
    throw new HttpError(400, `${fieldName} file is empty`);
  }
  if (buffer.includes(0)) {
    throw new HttpError(400, `${fieldName} contains invalid binary content`);
  }
  if (fieldName === "sitemap") {
    const text = buffer.toString("utf8").trimStart();
    if (!text.startsWith("<?xml") && !text.startsWith("<urlset") && !text.startsWith("<sitemapindex")) {
      throw new HttpError(400, "sitemap must be a valid XML sitemap");
    }
  }
}
