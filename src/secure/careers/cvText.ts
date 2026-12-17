import { log } from "../log.ts";
import { PDFParse } from "pdf-parse";
import mammoth from "mammoth";

/*
 * Text of an uploaded CV. Only PDF and DOCX are accepted (the old binary .doc cannot be read reliably, and Moksha
 * Voyage's fallback of reading raw bytes as text fed garbage to the analysis). Scanned CVs have no text layer; there
 * is no OCR here (it needs more memory than the server has), so an empty result asks the candidate for a text CV.
 */

export type CvKind = "pdf" | "docx";

/** The file's real type from its first bytes, whatever its name or the browser claims. */
export function sniffCv(buffer: Buffer): CvKind | null {
  if (buffer.length > 4 && buffer.subarray(0, 5).toString("latin1") === "%PDF-") return "pdf";
  // DOCX is a ZIP holding word/document.xml
  if (buffer.length > 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04
    && buffer.includes(Buffer.from("word/"))) return "docx";
  return null;
}

const clean = (text: string) => text.replace(/\u0000/g, " ").replace(/[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]/g, " ").replace(/[ \t]+\n/g, "\n").trim();

export async function extractCvText(buffer: Buffer, kind: CvKind): Promise<string> {
  try {
    if (kind === "pdf") {
      const parser = new PDFParse({ data: new Uint8Array(buffer) });
      try {
        const result = await parser.getText();
        return clean(String(result?.text ?? "")).slice(0, 60_000);
      } finally {
        await parser.destroy().catch(() => undefined);
      }
    }
    const result = await mammoth.extractRawText({ buffer });
    return clean(result.value ?? "").slice(0, 60_000);
  } catch (error) {
    log.warn({ event: "career_cv_text_failed", kind, error: error instanceof Error ? error.message : String(error) });
    return "";
  }
}
