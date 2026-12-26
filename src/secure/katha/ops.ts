import { sendManaged } from "../messageTemplates/delivery.ts";
import { log } from "../log.ts";
// Shrimad Bhagwat Katha after the website forms (handoff "Bhagwat Katha-Developer Handoff.xlsx", tabs "Form Fields" and
// "Popup Flows"; message wording in ./messages.ts).
//  • Katha Updates (kind "kathaUpdate"): updates only, never attendance registration. The confirmation goes on the one
//    channel the visitor chose (WhatsApp or email). "Confirmed Date and Venue" goes out later as one announcement.
//  • Hosting Enquiry (kind "kathaHosting"): never a booking. Confirmation by WhatsApp to the mobile in the form.
//  • Sewa Interest (kind "kathaSewa"): never assigns a role. Confirmation by email (when given) and WhatsApp.
// Each message is sent after the record is saved, only when its channel is switched on in Settings → Notifications,
// and what was sent is kept on the record. Team alerts link to the restricted record (template rule: no personal data
// in the alert). Permissions: kathaUpdate.*, kathaHosting.*, kathaSewa.*.
import { Router, type Request } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import type { Config } from "../env.ts";
import type { Permission, createAuth } from "../auth.ts";
import { HttpError, parse } from "../http.ts";
import { audit, database, type Staff } from "../store.ts";
import { sendLetter } from "../mail.ts";
import { alertTeam } from "../whatsapp.ts";
import { siteSettings } from "../siteSettings.ts";
import { teamInbox } from "../teamInbox.ts";
import { objectId, text } from "../validation.ts";
import * as m from "./messages.ts";

export const PAGE_PATH = "/event/shrimad-bhagwat-katha";
export const kathaKinds = ["kathaUpdate", "kathaHosting", "kathaSewa"] as const;
type Kind = typeof kathaKinds[number];
type Step = { at: Date; by?: ObjectId; byName: string; action: string; sent?: string[] };
type Row = {
  _id: ObjectId; kind: Kind; reference: string; name: string; email: string; mobile?: string;
  data: Record<string, unknown>; deletedAt: Date | null; createdAt: Date;
  katha?: { history?: Step[]; sent?: Record<string, Date> };
};
type AnnouncementRecord = m.Announcement & { _id: "announcement"; startedAt: Date; startedBy: ObjectId; startedByName: string; recipients: number };

const intake = () => database().collection<Row>("ngt_public_intake");
const kathaState = () => database().collection<AnnouncementRecord>("ngt_katha_state");
const str = (value: unknown) => typeof value === "string" ? value.trim() : "";
export const isKathaKind = (kind: string): kind is Kind => (kathaKinds as readonly string[]).includes(kind);

export async function kathaIndexes() {
  await intake().createIndex({ kind: 1, "katha.sent.ANNOUNCED": 1, deletedAt: 1 });
}

/** What each channel did, for the record's history ("WhatsApp to visitor (not delivered)") */
async function deliver(jobs: Array<[label: string, job: (() => Promise<unknown>) | false | null | undefined]>) {
  const sent: string[] = [];
  for (const [label, job] of jobs) {
    if (!job) continue;
    const ok = await job().then(result => result !== false, () => false);
    sent.push(label + (ok ? "" : " (not delivered)"));
  }
  return sent;
}

/**
 * The visitor's confirmation. Katha Updates follows the channel chosen in its form (and only that one); Hosting goes by
 * WhatsApp to its mobile (email only if an address exists); Sewa uses the optional email and the WhatsApp number.
 */
async function toVisitor(config: Config, row: Row, message: m.Message, label: string) {
  const { notifications } = await siteSettings(config);
  const channel = str(row.data.channel);
  const byEmail = row.kind === "kathaUpdate" ? channel === "Email" : true;
  const byWhatsApp = row.kind === "kathaUpdate" ? channel === "WhatsApp" : true;
  if (label === "katha:" + row.kind) {
    message.email.templateKey = "website.katha.visitor";
    message.email.templateVars = {name:row.name,reference:row.reference};
  }
  return deliver([
    ["Email to visitor", notifications.visitorEmail && byEmail && row.email ? () => sendLetter(config, row.email, message.email) : false],
    ["WhatsApp to visitor", notifications.visitorWhatsApp && byWhatsApp && row.mobile ? () => sendManaged(config,row.mobile!,message.whatsapp,label,"wa.katha.visitor",message.email.templateVars ?? { name: row.name, reference: row.reference },undefined,{ optedIn: byWhatsApp }) : false],
  ]);
}

const recordLink = (config: Config, row: Pick<Row, "_id" | "kind">) => config.ADMIN_ORIGIN.replace(/\/$/, "") + "/forms/" + row.kind + "?open=" + row._id.toHexString();

/** Called by the forms module right after a Katha form is stored. Never throws: messages must not fail a submission. */
export async function kathaAfterSubmit(config: Config, row: Row) {
  const link = recordLink(config, row);
  let message: m.Message, alert: m.Alert;
  if (row.kind === "kathaUpdate") {
    message = m.updateReceived(row);
    alert = m.updateAlert({ reference: row.reference, channel: str(row.data.channel) }, link);
  } else if (row.kind === "kathaHosting") {
    const cityOrDistrict = str(row.data.cityDistrict);
    message = m.hostingReceived({ name: row.name, reference: row.reference, cityOrDistrict });
    alert = m.hostingAlert({ reference: row.reference, cityOrDistrict }, link);
  } else {
    message = m.sewaReceived(row);
    alert = m.sewaAlert({ reference: row.reference, city: str(row.data.city), support: str(row.data.support) }, link);
  }
  const sent = await toVisitor(config, row, message, "katha:" + row.kind);
  const { notifications } = await siteSettings(config);
  if (notifications.teamWhatsApp) alertTeam(config, "KATHA_TEAM_EMAIL", alert.whatsapp, "katha:" + row.kind + ":team");
  const inbox = teamInbox(config, "KATHA_TEAM_EMAIL");
  if (notifications.teamEmail && inbox) {
    sent.push(...await deliver([["Alert to the team", () => sendLetter(config, inbox, alert.email)]]));
  }
  await intake().updateOne({ _id: row._id }, { $push: { "katha.history": { at: new Date(), byName: "Website", action: "ACKNOWLEDGED", sent } } });
}

const https = z.url({ protocol: /^https$/ }).max(500);

export function createKathaOps(config: Config, auth: ReturnType<typeof createAuth>) {
  const router = Router();
  const can = (permission: Permission, fresh: Parameters<typeof auth.requirePermission>[1] = false) => auth.requirePermission(permission, fresh);
  const actorOf = (req: Request) => {
    const actor = req.res?.locals.actor as Staff;
    return { by: actor._id, byName: (actor.first_name + " " + actor.last_name).trim() };
  };

  // Confirmed Date and Venue: one message to every update request, in the background. Each record keeps the date it
  // got the announcement, so starting it twice (or a restart part-way) never sends anyone the message twice.
  let running = false;

  router.get("/bhagwat-katha/admin/announcement", ...can("kathaUpdate.read"), async (req, res) => {
    parse(z.strictObject({}), req.query);
    const [subscribers, announced, last] = await Promise.all([
      intake().countDocuments({ kind: "kathaUpdate", deletedAt: null }),
      intake().countDocuments({ kind: "kathaUpdate", deletedAt: null, "katha.sent.ANNOUNCED": { $exists: true } }),
      kathaState().findOne({ _id: "announcement" }),
    ]);
    res.json({ running, subscribers, announced, pending: subscribers - announced,
      last: last && { eventDates: last.eventDates, venueName: last.venueName, venueAddress: last.venueAddress, programmeUrl: last.programmeUrl,
        startedAt: last.startedAt, startedByName: last.startedByName, recipients: last.recipients } });
  });

  router.post("/bhagwat-katha/admin/announcement", ...can("kathaUpdate.manage", true), async (req, res) => {
    const input = parse(z.strictObject({ eventDates: text(2, 120), venueName: text(2, 160), venueAddress: text(2, 300), programmeUrl: https }), req.body);
    if (running) throw new HttpError(409, "The announcement is still sending. Try again when it has finished.");
    const rows = await intake().find({ kind: "kathaUpdate", deletedAt: null, "katha.sent.ANNOUNCED": { $exists: false } }).limit(10_000).toArray();
    if (!rows.length) throw new HttpError(409, "Every update request has already received the announcement.");
    running = true;
    const actor = actorOf(req);
    await kathaState().updateOne({ _id: "announcement" }, { $set: { ...input, startedAt: new Date(), startedBy: actor.by, startedByName: actor.byName, recipients: rows.length } }, { upsert: true });
    await audit(req, "KATHA_ANNOUNCEMENT_STARTED", "kathaUpdate", undefined, undefined, { recipients: rows.length, eventDates: input.eventDates, venueName: input.venueName });
    void (async () => {
      let delivered = 0;
      try {
        for (const row of rows) {
          const claimed = await intake().updateOne({ _id: row._id, "katha.sent.ANNOUNCED": { $exists: false } }, { $set: { "katha.sent.ANNOUNCED": new Date() } });
          if (!claimed.modifiedCount) continue;
          const sent = await toVisitor(config, row, m.announcement(row.name, row.reference, input), "katha:announcement");
          await intake().updateOne({ _id: row._id }, { $push: { "katha.history": { at: new Date(), ...actor, action: "ANNOUNCEMENT_SENT", sent } } });
          if (sent.some(item => !item.endsWith("(not delivered)"))) delivered++;
        }
      } finally {
        running = false;
        log.info({ event: "katha_announcement_finished", recipients: rows.length, delivered });
      }
    })();
    res.status(202).json({ queued: rows.length });
  });

  /** What was sent for one record, for the admin record view */
  for (const kind of kathaKinds) {
    router.get("/bhagwat-katha/admin/" + kind + "/:id/history", ...can((kind + ".read") as Permission), async (req, res) => {
      parse(z.strictObject({}), req.query);
      const { id } = parse(z.strictObject({ id: objectId }), req.params);
      const row = await intake().findOne({ _id: new ObjectId(id), kind });
      if (!row) throw new HttpError(404, "Record not found");
      res.json({ history: (row.katha?.history ?? []).map(step => ({ at: step.at, byName: step.byName, action: step.action, sent: step.sent ?? [] })),
        announcedAt: row.katha?.sent?.ANNOUNCED ?? null });
    });
  }

  return { router };
}
