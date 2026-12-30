import type { Request, Router } from "express";
import type { ObjectId } from "mongodb";
import { z } from "zod";
import { compareSecret, sha256 } from "./crypto.ts";
import type { Config } from "./env.ts";
import { HttpError, parse } from "./http.ts";
import { ip, limit } from "./rate.ts";
import { hmac } from "./razorpay.ts";
import { audit, database } from "./store.ts";
import { email, normalize, opaqueToken } from "./validation.ts";

type Values = Record<string, unknown>;
export type FeeApplication = {
  _id: ObjectId; reference: string; name: string; email: string; mobile?: string; data: Values;
  version: number; deletedAt: Date | null; createdAt: Date; updatedAt: Date;
};
export type FeeDetails = { name: string; email: string; mobile: string; data: Values };
type FeeStatus = "NOT_STARTED" | "PENDING" | "FAILED" | "PAID" | "REFUNDED";

/** What a form with a fee tells this module about itself */
export type FeeForm = {
  /** Public API path of its applications */
  path: string;
  /** Audit entity, also the rate-limit scope */
  entity: string;
  reference: RegExp;
  /** Query for its records, and the extra part that is true only until the fee is paid */
  match: Values;
  unpaid: Values;
  /** Where the record keeps its steps for staff, if it has them */
  history?: string;
  payToken(config: Pick<Config, "DATA_ENCRYPTION_KEY">, reference: string): string;
  /** The same person for the same thing: only one of the two may be paid (both have the same email here) */
  same(a: Pick<FeeApplication, "name" | "data">, b: Pick<FeeApplication, "name" | "data">): boolean;
  /** The values as the website form holds them */
  fields(row: Pick<FeeApplication, "name" | "email" | "mobile" | "data">): Values;
  /** A line that tells two applications of one email apart */
  detail?(row: Pick<FeeApplication, "data">): string;
  /** Stored values that are not part of the form and stay when the details change */
  keep?(data: Values): Values;
  /** The form's own rules for changed details, including "this person has already paid" */
  parse(input: unknown): Promise<FeeDetails>;
};

const intake = () => database().collection<FeeApplication>("ngt_public_intake");
const codes = () => database().collection<{ _id: string; destination: string; proofDigest?: string; expiresAt: Date }>("ngt_public_otp");
const quarter = 15 * 60_000;
const done = (status: FeeStatus) => status === "PAID" || status === "REFUNDED";

export const sameName = (a: string, b: string) => normalize(a).toLowerCase() === normalize(b).toLowerCase();
export const pick = (values: Values, keys: readonly string[]): Values =>
  Object.fromEntries(keys.filter(key => values[key] !== undefined && values[key] !== null).map(key => [key, values[key]]));

/** Lets the browser that saved an application, or proved its email, change the details until the fee is paid. Never in a link. */
export const feeEditToken = (config: Pick<Config, "DATA_ENCRYPTION_KEY">, reference: string) => hmac(config.DATA_ENCRYPTION_KEY, "fee-edit:" + reference);

/** Saves changed details on an application that is still unpaid and unchanged since it was read. Staff see which fields changed. */
async function saveDetails(req: Request, form: FeeForm, row: FeeApplication, details: FeeDetails) {
  const { name, email, mobile } = details;
  const kept = form.keep?.(row.data) ?? {};
  const data = Object.fromEntries(Object.entries({ ...kept, ...details.data }).filter(([, value]) => value !== undefined));
  const before = form.fields(row), after = form.fields({ name, email, mobile, data });
  const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
  if (!changed.length) return;
  const now = new Date();
  const saved = await intake().updateOne({ ...form.match, ...form.unpaid, _id: row._id, version: row.version, deletedAt: null }, {
    $set: { name, email, mobile, data, updatedAt: now }, $inc: { version: 1 },
    ...(form.history && { $push: { [form.history]: { at: now, byName: "Website", action: "DETAILS_UPDATED", note: "Changed: " + changed.join(", ") } } }),
  });
  if (!saved.matchedCount) throw new HttpError(409, "This application has just changed. Please try again.");
  await audit(req, "FEE_APPLICATION_UPDATED", form.entity, row._id.toHexString(), undefined, { reference: row.reference, changed });
}

/**
 * The form was filled in again: returns the reference of this person's unpaid application, now holding the new values,
 * or null when there is none. Name, email and mobile must all match, so it tells a visitor nothing they did not type.
 */
export async function continueUnpaid(req: Request, form: FeeForm, details: FeeDetails): Promise<string | null> {
  const rows = await intake().find({ ...form.match, ...form.unpaid, email: details.email, deletedAt: null }).sort({ createdAt: -1 }).limit(50).toArray();
  const row = rows.find(item => item.mobile === details.mobile && sameName(item.name, details.name) && form.same(item, details));
  if (!row) return null;
  await saveDetails(req, form, row, details);
  return row.reference;
}

/** `status` reads the fee's state and settles a payment that went through while the browser was closed */
export function mountFeeResume(router: Router, config: Config, form: FeeForm, status: (req: Request, id: ObjectId) => Promise<FeeStatus>) {
  // The proof comes from POST /otp/verify-otp and works once
  router.post(form.path + "/resume", async (req, res) => {
    parse(z.strictObject({}), req.query);
    const body = parse(z.strictObject({ email, proof: opaqueToken }), req.body);
    await limit(req, "fee-resume-ip:" + form.entity, ip(req), 20, quarter);
    const proven = await codes().findOneAndUpdate(
      { destination: body.email, proofDigest: sha256(body.proof), expiresAt: { $gt: new Date() } }, { $unset: { proofDigest: "" } });
    if (!proven) throw new HttpError(400, "Your verification has expired. Please request a new code.");

    const rows = await intake().find({ ...form.match, email: body.email, deletedAt: null }).sort({ createdAt: -1 }).limit(50).toArray();
    const found = await Promise.all(rows.map(async row => ({ row, status: await status(req, row._id) })));
    // An unpaid copy is left out when the same person has paid, or has a newer unpaid one
    const applications = found.filter((item, index) => done(item.status) || !found.some((other, at) => other !== item && form.same(other.row, item.row)
      && (other.status === "PAID" || (at < index && !done(other.status)))));
    await audit(req, "FEE_APPLICATIONS_RESUMED", form.entity, undefined, undefined, { references: applications.map(({ row }) => row.reference) });
    res.json({ success: true, data: { applications: applications.map(({ row, status: state }) => ({
      reference: row.reference, name: row.name, detail: form.detail?.(row) ?? "", appliedAt: row.createdAt, status: done(state) ? state : "UNPAID",
      paymentToken: form.payToken(config, row.reference),
      ...(!done(state) && { editToken: feeEditToken(config, row.reference), fields: form.fields(row) }),
    })) } });
  });

  router.post(form.path + "/:reference/details", async (req, res) => {
    parse(z.strictObject({}), req.query);
    const { reference } = parse(z.strictObject({ reference: z.string().regex(form.reference) }), req.params);
    const body = parse(z.strictObject({ token: z.string().max(80), fields: z.unknown() }), req.body);
    await limit(req, "fee-details-ip:" + form.entity, ip(req), 30, quarter);
    if (!compareSecret(feeEditToken(config, reference), body.token)) throw new HttpError(403, "These details can no longer be changed here. Please verify your email again.");
    const load = async () => {
      const row = await intake().findOne({ ...form.match, reference, deletedAt: null });
      if (!row) throw new HttpError(404, "Application not found");
      return row;
    };
    const state = await status(req, (await load())._id);
    // a paid application stays as it is; the website goes on and shows the payment
    if (!done(state)) await saveDetails(req, form, await load(), await form.parse(body.fields));
    res.json({ success: true, data: { referenceNumber: reference, paymentToken: form.payToken(config, reference), status: done(state) ? state : "UNPAID" } });
  });
}
