import { log } from "./log.ts";
// Admin → bell: one feed of what needs the team's attention (new form submissions, online donations).
// Each notification names the permission needed to see it, so staff only get alerts for the modules their role covers.
// Read state and "dismiss" are per person (readBy / dismissedBy); nothing is ever deleted.
import { Router } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import type { createAuth, Permission } from "./auth.ts";
import { HttpError, parse } from "./http.ts";
import { database } from "./store.ts";
import { objectId } from "./validation.ts";

export type NotificationType = "ENQUIRY" | "CSR" | "SUPPORT" | "VOLUNTEER" | "MEMBER" | "CAMPUS" | "CAREER" | "AYUSH" | "TGMY" | "KATHA" | "DONATION" | "SYSTEM";

interface AdminNotification {
  _id: ObjectId;
  type: NotificationType;
  title: string;
  message: string;
  /** admin page that opens the record */
  link: string;
  team: string;
  /** who may see it: staff whose role has this permission (super admins see all) */
  permission: Permission;
  /** the record it is about; a form submission still marked NEW counts as "action required" */
  entity?: { collection: "forms" | "donations"; id: ObjectId };
  readBy: ObjectId[];
  dismissedBy: ObjectId[];
  createdAt: Date;
  deletedAt: null;
}

const notifications = () => database().collection<AdminNotification>("ngt_admin_notifications");
const LIST_SIZE = 50;
/** An admin page without the record it opens, such as /forms/contact. Only characters that mean nothing in a pattern. */
const pagePath = z.string().max(120).regex(/^(?:\/[A-Za-z0-9-]+){1,4}$/);

export async function notificationIndexes(ttlDays = 180) {
  await Promise.all([
    notifications().createIndex({ permission: 1, deletedAt: 1, createdAt: -1 }),
    notifications().createIndex({ createdAt: 1 }, { expireAfterSeconds: ttlDays * 24 * 60 * 60 }),
  ]);
}

/** Adds a notification. Never throws: an alert must not fail the submission or payment that caused it. */
export async function pushNotification(input: Omit<AdminNotification, "_id" | "readBy" | "dismissedBy" | "createdAt" | "deletedAt">) {
  try {
    await notifications().insertOne({ ...input, _id: new ObjectId(), readBy: [], dismissedBy: [], createdAt: new Date(), deletedAt: null });
  } catch {
    log.warn({ event: "admin_notification_unavailable", type: input.type });
  }
}

export function createNotifications(auth: ReturnType<typeof createAuth>) {
  const router = Router();
  const empty = z.strictObject({});

  /** what this person may see and has not dismissed */
  const visibleTo = (actor: ObjectId, permissions: Permission[]) => ({ deletedAt: null, permission: { $in: permissions }, dismissedBy: { $ne: actor } });
  const who = (res: import("express").Response) => ({ actor: res.locals.actor._id as ObjectId, permissions: res.locals.permissions as Permission[] });

  router.get("/notifications/admin", auth.authenticate, async (req, res) => {
    parse(empty, req.query);
    const { actor, permissions } = who(res);
    const filter = visibleTo(actor, permissions);
    const unread = { ...filter, readBy: { $ne: actor } };
    const [rows, unreadCount, pages] = await Promise.all([
      notifications().aggregate<AdminNotification & { isRead: boolean; form: { status: string }[] }>([
        { $match: filter }, { $sort: { createdAt: -1 } }, { $limit: LIST_SIZE },
        { $addFields: { isRead: { $in: [actor, "$readBy"] } } },
        // "action required" stays true while the submission is still NEW and not archived
        { $lookup: { from: "ngt_public_intake", localField: "entity.id", foreignField: "_id", as: "form",
          pipeline: [{ $match: { deletedAt: null } }, { $project: { status: 1 } }] } },
        { $project: { readBy: 0, dismissedBy: 0, permission: 0 } },
      ]).toArray(),
      notifications().countDocuments(unread),
      // The numbers beside the admin's menu. A submission with two alerts (received, then paid) is still one.
      notifications().aggregate<{ _id: string; count: number }>([
        { $match: unread },
        { $group: { _id: { page: { $arrayElemAt: [{ $split: ["$link", "?"] }, 0] }, record: { $ifNull: ["$entity.id", "$_id"] } } } },
        { $group: { _id: "$_id.page", count: { $sum: 1 } } },
      ]).toArray(),
    ]);
    res.json({
      unreadCount,
      newByPage: Object.fromEntries(pages.map(({ _id, count }) => [_id, count])),
      notifications: rows.map(({ form, entity, ...row }) => ({
        ...row, actionRequired: entity?.collection === "forms" && form[0]?.status === "NEW",
      })),
    });
  });

  router.patch("/notifications/admin/read-all", auth.authenticate, async (req, res) => {
    parse(empty, req.body ?? {});
    const { actor, permissions } = who(res);
    await notifications().updateMany({ ...visibleTo(actor, permissions), readBy: { $ne: actor } }, { $addToSet: { readBy: actor } });
    res.sendStatus(204);
  });

  // Opening a page in the admin: everything it lists is no longer new for this person.
  router.patch("/notifications/admin/read-page", auth.authenticate, async (req, res) => {
    const { page } = parse(z.strictObject({ page: pagePath }), req.body);
    const { actor, permissions } = who(res);
    await notifications().updateMany({ ...visibleTo(actor, permissions), readBy: { $ne: actor }, link: { $regex: "^" + page + "(?:\\?|$)" } },
      { $addToSet: { readBy: actor } });
    res.sendStatus(204);
  });

  router.patch("/notifications/admin/:id/read", auth.authenticate, async (req, res) => {
    const { id } = parse(z.strictObject({ id: objectId }), req.params);
    const { read } = parse(z.strictObject({ read: z.boolean() }), req.body);
    const { actor, permissions } = who(res);
    const result = await notifications().updateOne({ _id: new ObjectId(id), ...visibleTo(actor, permissions) },
      read ? { $addToSet: { readBy: actor } } : { $pull: { readBy: actor } });
    if (!result.matchedCount) throw new HttpError(404, "Notification not found");
    res.sendStatus(204);
  });

  // "Dismiss": hidden for this person only; the notification stays for everyone else and in the database.
  router.delete("/notifications/admin/:id", auth.authenticate, async (req, res) => {
    const { id } = parse(z.strictObject({ id: objectId }), req.params);
    const { actor, permissions } = who(res);
    const result = await notifications().updateOne({ _id: new ObjectId(id), ...visibleTo(actor, permissions) },
      { $addToSet: { dismissedBy: actor, readBy: actor } });
    if (!result.matchedCount) throw new HttpError(404, "Notification not found");
    res.sendStatus(204);
  });

  return { router };
}
