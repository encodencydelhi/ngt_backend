/**
 * Strict image buffer validation — accepts ONLY JPEG, PNG, WebP via magic bytes.
 * Rejects SVG, HTML, PDF, and any non-image files.
 * Returns { contentType, buffer } after Sharp normalization (like cleanUpload).
 */
import sharp from "sharp";
import { HttpError } from "./http.ts";

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const MAX_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB

export async function validateImageBuffer(buffer: Buffer): Promise<{ contentType: "image/jpeg" | "image/png" | "image/webp"; buffer: Buffer }> {
  if (buffer.length > MAX_IMAGE_BYTES) throw new HttpError(413, "Image must be at most 2 MB");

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
    const result = await sharp(buffer, { limitInputPixels: 16_000_000, animated: false, failOn: "warning" })
      .rotate()
      .resize({ width: 1920, height: 1920, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer();

    if (result.length > MAX_IMAGE_BYTES) throw new HttpError(413, "Image must be at most 2 MB");
    return { contentType: "image/webp", buffer: result };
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
 * Sanitize SEO header/footer code — allow ONLY known safe patterns.
 * Strips <script> tags except GTM/GA snippets; removes event handlers, javascript: URLs.
 */
export function sanitizeSeoCode(html: string): string {
  if (!html || typeof html !== "string") return "";

  let out = html;

  // 1) Remove all javascript: URLs in href/src
  out = out.replace(/(\b(href|src|action|data|formaction)\s*=\s*["'])javascript:[^"']*(["'])/gi, "$1$3");

  // 2) Remove event handlers (onclick, onload, onerror, etc.)
  out = out.replace(/\s+on\w+\s*=\s*["'][^"']*["']/gi, "");

  // 3) Remove <script> blocks EXCEPT known GTM/GA patterns
  // Keep Google Tag Manager: (function(w,d,s,l,i){...})('GTM-XXXX')
  // Keep Google Analytics: gtag('config', 'GA_MEASUREMENT_ID')
  // Keep GTM noscript iframe
  const allowedPatterns = [
    /<script[^>]*>[\s\S]*?\(function\(w,d,s,l,i\)\{[\s\S]*?'GTM-[A-Z0-9]+'[\s\S]*?\)[\s\S]*?<\/script>/gi,
    /<script[^>]*>[\s\S]*?gtag\([\s\S]*?['"]config['"][\s\S]*?<\/script>/gi,
    /<noscript>[\s\S]*?<iframe[^>]*src=["']https:\/\/www\.googletagmanager\.com\/ns\.html\?id=GTM-[A-Z0-9]+["'][^>]*>[\s\S]*?<\/iframe>[\s\S]*?<\/noscript>/gi,
  ];

  // Replace non-allowed scripts with placeholder, then remove them
  let placeholderId = 0;
  const placeholders: string[] = [];

  for (const pattern of allowedPatterns) {
    out = out.replace(pattern, (match) => {
      const ph = `{{ALLOWED_SCRIPT_${placeholderId++}}}`;
      placeholders.push(match);
      return ph;
    });
  }

  // Remove all remaining <script>...</script> blocks
  out = out.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");

  // Restore allowed scripts
  for (let i = 0; i < placeholders.length; i++) {
    out = out.replace(`{{ALLOWED_SCRIPT_${i}}}`, placeholders[i]);
  }

  // 4) Remove remaining noscript blocks that aren't GTM
  out = out.replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, (match) => {
    if (/googletagmanager\.com\/ns\.html\?id=GTM-[A-Z0-9]+/i.test(match)) return match;
    return "";
  });

  return out;
}