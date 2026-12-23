import { Router } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import type { createAuth } from "./auth.ts";
import { unpackSecret } from "./crypto.ts";
import type { Config } from "./env.ts";
import { HttpError, parse } from "./http.ts";
import { audit, database } from "./store.ts";
import { objectId, text } from "./validation.ts";
import { yjProtectedFields, yjTopic } from "./yogshalaJobsIntake.ts";
import { notifyYj, yjChannels, yjRecordDelivery, type YjChannel, type YjStage } from "./yogshalaJobsNotifications.ts";

type YjRow = {
  _id: ObjectId; kind: string; reference: string; name: string; email: string; mobile?: string; data: Record<string, unknown>;
  status: "NEW" | "IN_PROGRESS" | "CLOSED"; version: number; createdAt: Date; updatedAt: Date; updatedBy?: ObjectId;
  deletedAt: Date | null; protectedConcern?: string;
  yjHistory?: Array<{ at: string; type: "status" | "info" | "close"; status?: string; by: string }>;
};
const records = () => database().collection<YjRow>("ngt_public_intake");
const live = { kind: "contact", "data.enquiryType": yjTopic, deletedAt: null };
const empty = z.strictObject({});
const idParams = z.strictObject({ id: objectId });

/** Approved status updates (YJ_STATUS). None declares a placement, vacancy or approval that has not been verified. */
export const yjStatusChoices = {
  UNDER_REVIEW: "Under review", IN_PROGRESS: "In progress", VERIFIED: "Verified", REFERRED: "Referred to the relevant team",
} as const;
/** Approved closures (YJ_CLOSE); "Completed" never implies that a concern was resolved unless staff confirmed it */
export const yjCloseChoices = {
  CLOSED: "Closed", COMPLETED: "Completed", NOT_PROCEEDED: "Not taken forward", WITHDRAWN: "Withdrawn at your request",
} as const;
/** Staff wording sent to the visitor: plain text, no links, no codes (the templates add the support address) */
const note = (min: number, max: number) => text(min, max).refine(value => !/https?:\/\/|www\./i.test(value), "Do not include links");
const followUp = z.discriminatedUnion("type", [
  z.strictObject({ version: z.number().int().min(0), type: z.literal("status"), status: z.enum(Object.keys(yjStatusChoices) as [keyof typeof yjStatusChoices]), caseUpdate: note(10, 600), nextStep: note(5, 300) }),
  z.strictObject({ version: z.number().int().min(0), type: z.literal("info"), missingItems: note(5, 300) }),
  z.strictObject({ version: z.number().int().min(0), type: z.literal("close"), status: z.enum(Object.keys(yjCloseChoices) as [keyof typeof yjCloseChoices]), caseUpdate: note(10, 600) }),
]);

/**
 * Staff actions on The Yogshala Jobs requests (Admin → The Yogshala Jobs Requests):
 * follow-up: an approved status update, a request for information or a closure, sent with the shared templates;
 * retry: resends only the acknowledgement channels that failed, never a second case or a second copy of a sent one;
 * concern: the restricted text of a recruitment concern, one audited reveal at a time.
 */
export function createYogshalaJobsOps(config: Config, auth: ReturnType<typeof createAuth>) {
  const router = Router();

  async function load(id: string) {
    const row = await records().findOne({ _id: new ObjectId(id), ...live });
    if (!row) throw new HttpError(404, "Request not found");
    return row;
  }

  router.post("/admin/yogshala-jobs/submissions/:id/follow-up", ...auth.requirePermission("contact.update"), async (req, res) => {
    parse(empty, req.query);
    const { id } = parse(idParams, req.params);
    const body = parse(followUp, req.body);
    const row = await load(id);
    if (row.status === "CLOSED") throw new HttpError(409, "This request is closed. Reopen it before sending another message.");
    const label = body.type === "status" ? yjStatusChoices[body.status] : body.type === "close" ? yjCloseChoices[body.status] : "Information requested";
    const text = body.type === "info" ? body.missingItems : body.caseUpdate;
    if (row.data.lastFollowUpType === body.type && row.data.caseStatus === label && row.data.lastFollowUpText === text) {
      throw new HttpError(409, "This message was already sent with the same wording.");
    }
    const now = new Date();
    const actor = (res.locals.actor._id as ObjectId).toHexString();
    const updated = await records().findOneAndUpdate({ _id: row._id, ...live, version: body.version, status: { $ne: "CLOSED" } }, {
      $set: {
        "data.caseStatus": label, "data.lastFollowUpType": body.type, "data.lastFollowUpText": text, "data.lastFollowUpAt": now.toISOString(),
        ...(body.type === "status" && { "data.caseUpdate": body.caseUpdate, "data.nextStep": body.nextStep }),
        ...(body.type === "info" && { "data.missingItems": body.missingItems }),
        ...(body.type === "close" && { "data.caseUpdate": body.caseUpdate, "data.closedAt": now.toISOString() }),
        status: body.type === "close" ? "CLOSED" : "IN_PROGRESS", updatedAt: now, updatedBy: res.locals.actor._id,
      },
      $push: { yjHistory: { $each: [{ at: now.toISOString(), type: body.type, ...(body.type !== "info" && { status: label }), by: actor }], $slice: -50 } },
      $inc: { version: 1 },
    }, { returnDocument: "after" });
    if (!updated) throw new HttpError(409, "Record changed. Reload before saving.");
    await audit(req, "YJ_FOLLOW_UP_" + body.type.toUpperCase(), "contact", id, { caseStatus: row.data.caseStatus ?? null }, { caseStatus: label });
    // The templates speak in a sentence ("is now under review"), so the status goes in lower case
    const stage: YjStage = body.type === "status" ? { stage: "status", status: label.toLowerCase(), caseUpdate: body.caseUpdate, nextStep: body.nextStep }
      : body.type === "info" ? { stage: "info", missingItems: body.missingItems }
        : { stage: "close", status: label.toLowerCase(), caseUpdate: body.caseUpdate };
    const delivery = await notifyYj(config, updated, stage);
    await records().updateOne({ _id: updated._id }, { $set: { "data.lastFollowUpEmail": delivery.visitorEmail ?? "skipped", "data.lastFollowUpWhatsApp": delivery.visitorWhatsApp ?? "skipped" } });
    res.json({ id: updated._id, status: updated.status, version: updated.version,
      data: { ...updated.data, lastFollowUpEmail: delivery.visitorEmail ?? "skipped", lastFollowUpWhatsApp: delivery.visitorWhatsApp ?? "skipped" },
      history: updated.yjHistory ?? [], delivery });
  });

  router.post("/admin/yogshala-jobs/submissions/:id/retry", ...auth.requirePermission("contact.update"), async (req, res) => {
    parse(empty, req.query);
    const { id } = parse(idParams, req.params);
    const body = parse(z.strictObject({ version: z.number().int().min(0) }), req.body);
    const row = await load(id);
    const failed = yjChannels.filter(channel => row.data[channel + "Delivery"] === "failed");
    if (!failed.length) throw new HttpError(409, "No failed message to retry.");
    // Claimed with the version, so two clicks (or two staff members) retry once; the channels go to "retrying" meanwhile
    const claimed = await records().findOneAndUpdate({ _id: row._id, ...live, version: body.version }, {
      $set: { ...Object.fromEntries(failed.map(channel => ["data." + channel + "Delivery", "retrying"])), updatedAt: new Date(), updatedBy: res.locals.actor._id },
      $inc: { version: 1 },
    }, { returnDocument: "after" });
    if (!claimed) throw new HttpError(409, "Record changed. Reload before retrying.");
    await audit(req, "YJ_DELIVERY_RETRIED", "contact", id, undefined, { channels: failed });
    const delivery = await notifyYj(config, claimed, { stage: "received" }, failed as readonly YjChannel[]);
    // A channel the retry could not reach (settings switched off meanwhile) is left as failed for a later retry
    const outcome = Object.fromEntries(failed.map(channel => [channel, delivery[channel] ?? "failed"]));
    await yjRecordDelivery(claimed._id, outcome);
    res.json({ id: claimed._id, status: claimed.status, version: claimed.version,
      data: { ...claimed.data, ...Object.fromEntries(failed.map(channel => [channel + "Delivery", outcome[channel]])) }, delivery: outcome });
  });

  router.post("/admin/yogshala-jobs/submissions/:id/concern", ...auth.requirePermission("contact.update"), async (req, res) => {
    parse(empty, req.query);
    parse(empty, req.body ?? {});
    const { id } = parse(idParams, req.params);
    const row = await load(id);
    if (row.data.form !== "concern" || !row.protectedConcern) throw new HttpError(404, "This request has no restricted details");
    const stored = z.record(z.string(), z.string()).parse(JSON.parse(unpackSecret(row.protectedConcern, config.DATA_ENCRYPTION_KEY, "yj-concern:" + row._id.toHexString())));
    await audit(req, "YJ_CONCERN_VIEWED", "contact", id, undefined, { reference: row.reference });
    res.set("Cache-Control", "no-store").json(Object.fromEntries(yjProtectedFields.map(key => [key, stored[key] ?? ""])));
  });

  return router;
}
