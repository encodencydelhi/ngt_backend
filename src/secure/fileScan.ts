// Upload safety for PDFs: a structural check that refuses active content, and a ClamAV virus scan.
// Images do not need this: sharp decodes and re-encodes them, so nothing but pixels survives.
import { connect } from "node:net";
import { constants, inflateSync } from "node:zlib";
import { HttpError } from "./http.ts";

const mb = 1024 * 1024;
/** Names that make a PDF run code, open other programs, carry hidden files or post data elsewhere. */
const activeNames = /\/(JavaScript|JS|Launch|EmbeddedFiles?|RichMedia|XFA|SubmitForm|ImportData|GoToE|Sound|Movie)(?![A-Za-z0-9])/;

/** PDF names may spell letters as #xx (for example /J#61vaScript); undo that before matching. */
const plainNames = (text: string) => text.replace(/#([0-9A-Fa-f]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));

/**
 * C2PA "Content Credentials": a signed provenance record that many PDF and AI tools now attach to the files they make,
 * as an embedded file of type application/c2pa. It is a JUMBF box store, not a document a reader can open or run,
 * so it is the one kind of embedded file accepted. Its bytes must start with a JUMBF superbox ("jumb") whose
 * description box ("jumd") has the type "c2pa".
 */
const c2paType = /\/Subtype\s*\/application\/c2pa(?![A-Za-z0-9])/;
const isC2paStore = (data: Buffer) => data.length >= 20 && data.toString("latin1", 4, 8) === "jumb" && data.toString("latin1", 12, 20) === "jumdc2pa";

/**
 * Splits a PDF into its structure (everything outside stream bodies) and the inflated text of its object streams,
 * where objects can hide in compressed form. Image and font streams are skipped: their bytes are binary and could
 * spell a name like /JS by chance, and they cannot carry actions anyway. Also lists, by "number generation", the
 * streams that are C2PA manifests; a number defined again later as anything else (an incremental update) loses that.
 */
function readPdf(pdf: Buffer) {
  const structure: string[] = [];
  const objectStreams: string[] = [];
  const manifests = new Map<string, boolean>();
  let budget = 40 * mb;
  let inflates = 16;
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
    const objectAt = head.lastIndexOf(" obj");
    const dictionary = plainNames(head.slice(objectAt));
    const id = objectAt < 0 ? null : /(\d+)\s+(\d+)\s*$/.exec(head.slice(0, objectAt));
    if (id) {
      const key = Number(id[1]) + " " + Number(id[2]);
      let manifest = c2paType.test(dictionary);
      if (manifest) {
        const compressed = /\/Filter(?![A-Za-z0-9])/.test(dictionary);
        // At most 16 compressed manifests are opened; past that none counts as one
        manifest = (!compressed || inflates-- > 0) && isC2paStore(streamStart(pdf.subarray(body, end), dictionary));
      }
      manifests.set(key, (manifests.get(key) ?? true) && manifest);
    }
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
  const c2pa = new Set([...manifests].filter(([, ok]) => ok).map(([key]) => key));
  return { structure: plainNames(structure.join("\n")), objectStreams: objectStreams.map(plainNames), c2pa };
}

/**
 * The first bytes of a stream: as stored, or for a stream with only FlateDecode, what its first 512 stored bytes
 * inflate to (at most 64 KB). Any other filter gives nothing, so such a stream never counts as a manifest.
 */
function streamStart(data: Buffer, dictionary: string) {
  if (!/\/Filter(?![A-Za-z0-9])/.test(dictionary)) return data;
  if (!/\/Filter\s*\/FlateDecode(?![A-Za-z0-9])/.test(dictionary) || /\/DecodeParms(?![A-Za-z0-9])/.test(dictionary)) return Buffer.alloc(0);
  try {
    return inflateSync(data.subarray(0, 512), { finishFlush: constants.Z_SYNC_FLUSH, maxOutputLength: 64 * 1024 });
  } catch {
    return Buffer.alloc(0);
  }
}

const attachments = () => new HttpError(400, "This PDF contains scripts or attachments and is not accepted");

/**
 * Refuses encrypted PDFs (they cannot be inspected) and PDFs with scripts, launch actions, attachments or forms that
 * post data. Every embedded file is reached through a file specification's /EF dictionary (from the /EmbeddedFiles
 * list, a file attachment annotation or /AF), so each /EF must point straight at a C2PA manifest stream.
 */
export function inspectPdf(pdf: Buffer) {
  const { structure, objectStreams, c2pa } = readPdf(pdf);
  if (/\/Encrypt(?![A-Za-z0-9])/.test(structure)) throw new HttpError(400, "Password-protected PDFs are not accepted");
  const texts = [structure, ...objectStreams];
  const embedded = texts.flatMap(text => [...text.matchAll(/\/EF(?![A-Za-z0-9])\s*(<<[^<>]*>>)?/g)].map(match => match[1] ?? ""));
  const onlyCredentials = embedded.length > 0 && embedded.every(files => {
    const targets = [...files.matchAll(/(\d+)\s+(\d+)\s+R(?![A-Za-z0-9])/g)].map(match => Number(match[1]) + " " + Number(match[2]));
    return targets.length > 0 && targets.every(target => c2pa.has(target));
  });
  if (embedded.length > 0 && !onlyCredentials) throw attachments();
  const checked = onlyCredentials ? texts.map(text => text.replace(/\/EmbeddedFiles?(?![A-Za-z0-9])/g, "")) : texts;
  if (checked.some(text => activeNames.test(text))) throw attachments();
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
