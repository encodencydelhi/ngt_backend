import "dotenv/config";
import mongoose from "mongoose";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { loadConfig } from "../src/secure/env.ts";
import { enforcePassword, hashPassword } from "../src/secure/crypto.ts";
import { audits, secureIndexes, staff } from "../src/secure/store.ts";
import { email, mobile, name } from "../src/secure/validation.ts";

async function run() {
  const config = loadConfig();
  const input = z.strictObject({ email, firstName: name, lastName: name, phone: mobile, password: z.string().min(12).max(128) }).parse({
    email: process.env.BOOTSTRAP_EMAIL, firstName: process.env.BOOTSTRAP_FIRST_NAME,
    lastName: process.env.BOOTSTRAP_LAST_NAME, phone: process.env.BOOTSTRAP_PHONE, password: process.env.BOOTSTRAP_PASSWORD,
  });
  const commit = process.argv.includes("--apply");
  await mongoose.connect(config.MONGO_URL, { serverSelectionTimeoutMS: 5000 });
  if (await staff().findOne({ superAdmin: true })) throw new Error("An initial super admin already exists");
  const existing = await staff().findOne({ email: input.email });
  if (existing) throw new Error("Use a new email for the first super admin. Existing records are preserved.");
  if (!commit) { console.info("Dry run passed; no record written."); return; }
  await enforcePassword(input.password, config.PASSWORD_BREACH_URL);
  if ([input.firstName, input.lastName, input.email.split("@")[0]].some(value => value.length >= 3 && input.password.toLowerCase().includes(value.toLowerCase()))) {
    throw new Error("Password contains identifying information");
  }
  await secureIndexes();
  const now = new Date();
  const id = new ObjectId();
  await staff().insertOne({ _id: id, first_name: input.firstName, last_name: input.lastName, email: input.email, username: input.email,
    mobile: input.phone, password: await hashPassword(input.password), status: "Active", superAdmin: true, selfEnrollment: true, version: 0, deletedAt: null, createdAt: now, updatedAt: now });
  await audits().insertOne({ actorName: "Bootstrap", action: "STAFF_BOOTSTRAP", entityType: "staff", entityId: id.toHexString(), ip: "local-console", at: now });
  console.info("Super admin created. The first sign-in requires authenticator enrolment.");
}

try { await run(); } catch { console.error("Bootstrap failed. Verify environment, input and database access."); process.exitCode = 1; }
finally { await mongoose.disconnect(); }
