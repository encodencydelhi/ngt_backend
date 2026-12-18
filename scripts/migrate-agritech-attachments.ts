import "dotenv/config";
import { constants } from "node:fs";
import { open, realpath, lstat } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { type ObjectId } from "mongodb";
import mongoose from "mongoose";
import { sealAgritechAttachment, type AgritechAttachment } from "../src/secure/agritech.ts";
import { loadConfig } from "../src/secure/env.ts";
import { audits, database } from "../src/secure/store.ts";

const maxBytes = 5 * 1024 * 1024;
function extension(buffer: Buffer) {
  if (buffer.subarray(0, 5).equals(Buffer.from("%PDF-"))) return ".pdf";
  if (buffer.subarray(0, 4).equals(Buffer.from("504b0304", "hex"))) return ".docx";
  if (buffer.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"))) return ".jpg";
  if (buffer.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) return ".png";
  throw new Error("Unsupported attachment");
}

async function run() {
  const config = loadConfig();
  const [root, flag, ...extra] = process.argv.slice(2);
  if (!root || (flag && flag !== "--apply") || extra.length) {
    throw new Error("Usage: node scripts/migrate-agritech-attachments.ts <legacy-uploads-directory> [--apply]");
  }
  const directory = await realpath(resolve(root));
  await mongoose.connect(config.MONGO_URL, { serverSelectionTimeoutMS: 5000 });
  const rows = database().collection<{ _id: ObjectId; attachmentPath: string; attachment?: AgritechAttachment }>("agritechenquiries");
  let ready = 0;
  let skipped = 0;
  for await (const row of rows.find({ attachmentPath: { $type: "string", $ne: "" }, attachment: { $exists: false } }, { projection: { attachmentPath: 1 } })) {
    try {
      const expected = /^uploads[\\/]([a-f0-9]{32})$/i.exec(row.attachmentPath);
      if (!expected) throw new Error("Invalid legacy attachment name");
      const path = join(directory, expected[1]);
      const canonical = await realpath(path);
      if (dirname(canonical) !== directory || basename(canonical) !== expected[1] || !(await lstat(path)).isFile()) {
        throw new Error("Attachment is outside the legacy directory");
      }
      const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      let buffer: Buffer;
      try {
        const stat = await file.stat();
        if (!stat.isFile() || stat.size > maxBytes) throw new Error("Invalid attachment size");
        const bytes = Buffer.alloc(maxBytes + 1);
        const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
        if (bytesRead !== stat.size) throw new Error("Attachment changed during read");
        buffer = bytes.subarray(0, bytesRead);
      } finally { await file.close(); }
      const attachment = await sealAgritechAttachment(config, row._id, { originalname: "attachment" + extension(buffer), buffer });
      if (flag === "--apply") {
        const updated = await rows.updateOne({ _id: row._id, attachmentPath: row.attachmentPath, attachment: { $exists: false } }, { $set: { attachment } });
        if (!updated.modifiedCount) continue;
        await audits().insertOne({ actorName: "Agritech migration", entityId: row._id.toHexString(), entityType: "agritech",
          action: "AGRITECH_ATTACHMENT_MIGRATED", ip: "local", at: new Date() });
      }
      ready++;
    } catch {
      skipped++;
      console.warn("Attachment requires manual review", row._id.toHexString());
    }
  }
  console.info(flag === "--apply" ? "Attachments imported" : "Attachments ready to import", ready, "requiring review", skipped);
  if (skipped) process.exitCode = 1;
}

run().catch(() => { console.error("Agritech attachment migration could not complete"); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
