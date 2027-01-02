/* The text of a PDF (pdf-parse v2, as the careers CV reader uses it), in the shape the reference's pdf-parse v1 gave: { text } */
import { PDFParse } from "pdf-parse";

export const pdfParse = async (buffer: Buffer): Promise<{ text: string; numpages: number }> => {
  const parser = new PDFParse({ data: new Uint8Array(buffer) });
  try {
    const result = await parser.getText();
    return { text: String(result?.text ?? ""), numpages: Number((result as { total?: number })?.total) || 0 };
  } finally {
    await parser.destroy().catch(() => undefined);
  }
};
