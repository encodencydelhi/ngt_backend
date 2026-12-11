// Upload safety for PDFs: a structural check that refuses active content, and a ClamAV virus scan.
// Images do not need this: sharp decodes and re-encodes them, so nothing but pixels survives.
import { connect } from "node:net";
import { inflateSync } from "node:zlib";
import { HttpError } from "./http.ts";

const mb = 1024 * 1024;
/** Names that make a PDF run code, open other programs, carry hidden files or post data elsewhere. */
const activeNames = /\/(JavaScript|JS|Launch|EmbeddedFiles?|RichMedia|XFA|SubmitForm|ImportData|GoToE|Sound|Movie)(?![A-Za-z0-9])/;

/** PDF names may spell letters as #xx (for example /J#61vaScript); undo that before matching. */
const plainNames = (text: string) => text.replace(/#([0-9A-Fa-f]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));

/**
 * Splits a PDF into its structure (everything outside stream bodies) and the inflated text of its object streams,
 * where objects can hide in compressed form. Image and font streams are skipped: their bytes are binary and could
 * spell a name like /JS by chance, and they cannot carry actions anyway.
 */
function readPdf(pdf: Buffer) {
  const structure: string[] = [];
  const objectStreams: string[] = [];
  let budget = 40 * mb;
  let at = 0;
  for (;;) {
    const start = pdf.indexOf("stream", at, "latin1");
    const end = start < 0 ? -1 : pdf.indexOf("endstream", start + 6, "latin1");
    if (start < 0 || end < 0) { structure.push(pdf.toString("latin1", at)); break; }
    if (pdf.toString("latin1", start - 3, start) === "end") { structure.push(pdf.toString("latin1", at, start + 6)); at = start + 6; continue; }
    const head = pdf.toString("latin1", at, start);
    structure.push(head);
    let body = start + 6;
    if (pdf[body] === 13) body++;
    if (pdf[body] === 10) body++;
    at = end + 9;
    const dictionary = plainNames(head.slice(head.lastIndexOf(" obj")));
    if (!/\/ObjStm(?![A-Za-z0-9])/.test(dictionary)) continue;
    if (!/\/FlateDecode(?![A-Za-z0-9])/.test(dictionary)) { objectStreams.push(pdf.toString("latin1", body, end)); continue; }
    try {
      const inflated = inflateSync(pdf.subarray(body, end), { maxOutputLength: Math.max(1, Math.min(budget, 20 * mb)) });
      budget -= inflated.length;
      objectStreams.push(inflated.toString("latin1"));
    } catch {
      // An object stream that cannot be read, or that inflates past the budget, cannot be checked: refuse it.
      throw new HttpError(400, "This PDF cannot be checked, please upload a scan or a plain PDF");
    }
    if (budget <= 0) throw new HttpError(400, "This PDF cannot be checked, please upload a scan or a plain PDF");
  }
  return { structure: plainNames(structure.join("\n")), objectStreams: objectStreams.map(plainNames) };
}

/** Refuses encrypted PDFs (they cannot be inspected) and PDFs with scripts, launch actions, attachments or forms that post data. */
export function inspectPdf(pdf: Buffer) {
  const { structure, objectStreams } = readPdf(pdf);
  if (/\/Encrypt(?![A-Za-z0-9])/.test(structure)) throw new HttpError(400, "Password-protected PDFs are not accepted");
  if ([structure, ...objectStreams].some(text => activeNames.test(text))) {
    throw new HttpError(400, "This PDF contains scripts or attachments and is not accepted");
  }
}

export interface ScanConfig { CLAMAV_HOST?: string; CLAMAV_PORT: number }

/** Sends the file to clamd (INSTREAM). Fails closed: if the scanner is configured but cannot answer, the upload is refused. */
export async function virusScan(config: ScanConfig, content: Buffer): Promise<void> {
  if (!config.CLAMAV_HOST) return;
  const verdict = await new Promise<string>((resolve, reject) => {
    const socket = connect({ host: config.CLAMAV_HOST, port: config.CLAMAV_PORT });
    const chunks: Buffer[] = [];
    socket.setTimeout(20_000, () => socket.destroy(new Error("timeout")));
    socket.on("error", reject);
    socket.on("data", (chunk: Buffer) => chunks.push(chunk));
    socket.on("end", () => resolve(Buffer.concat(chunks).toString("utf8").replace(/\0/g, "").trim()));
    socket.on("connect", () => {
      socket.write("zINSTREAM\0");
      for (let at = 0; at < content.length; at += 64 * 1024) {
        const part = content.subarray(at, at + 64 * 1024);
        const size = Buffer.alloc(4);
        size.writeUInt32BE(part.length);
        socket.write(size);
        socket.write(part);
      }
      socket.end(Buffer.alloc(4));
    });
  }).catch(() => { throw new HttpError(503, "File check is unavailable, please try again later"); });
  if (/FOUND$/.test(verdict)) throw new HttpError(400, "This file was flagged by the virus check and is not accepted");
  if (!/: OK$/.test(verdict)) throw new HttpError(503, "File check is unavailable, please try again later");
}
