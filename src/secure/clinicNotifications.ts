import type { ObjectId } from "mongodb";
import copy from "./clinicMessageCopy.json" with { type: "json" };
import { clinicInbox, clinicTopic } from "./clinicIntake.ts";
import type { Config } from "./env.ts";
import type { Letter } from "./emailTemplates.ts";
import { log } from "./log.ts";
import { sendLetter } from "./mail.ts";
import { fill } from "./messageTemplates/render.ts";
import { siteSettings } from "./siteSettings.ts";
import { database, live } from "./store.ts";
import { teamInbox } from "./teamInbox.ts";
import { sendManaged } from "./messageTemplates/delivery.ts";
import { alertTeam } from "./whatsapp.ts";

const followUpTemplates = { appointment: "appointment-confirmed", free: "eligibility-update", enquiry: "enquiry-response" } as const;
type RequestForm = keyof typeof followUpTemplates;
type MailJob = { state: "pending" | "sending" | "sent" | "skipped" | "review"; attempts: number; nextAt: Date };
type Row = { _id: ObjectId; name: string; email: string; reference: string; data: { form: RequestForm; clinicFollowUp?: Record<string, string> }; clinicEmail?: MailJob; clinicTeamEmail?: MailJob; clinicFollowUpEmail?: MailJob };
const intake = () => database().collection<Row>("ngt_public_intake");
const leaseMs = 5 * 60_000;

export const clinicEmailJob = (email: string | undefined, now: Date): MailJob | undefined =>
  email ? { state: "pending", attempts: 0, nextAt: now } : undefined;

export function clinicAcknowledgement(row: Pick<Row, "data" | "name" | "reference">, followUp = false): Letter {
  const code = followUp ? followUpTemplates[row.data.form] : row.data.form;
  const template = copy[code];
  const firstName = row.name.trim().split(/\s+/)[0] || "Visitor";
  const templateVars = { ...(followUp && row.data.clinicFollowUp), first_name: firstName, reference: row.reference };
  const subject = fill(template.visitorEmailSubject, templateVars);
  const blocks = fill(template.visitorEmail, templateVars)
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter(Boolean);
  const intro = blocks.length > 1 && /^dear\b/i.test(blocks[0]) ? blocks.slice(1) : blocks;
  return {
    subject,
    templateKey: "copy.vcl." + code + ".visitor.email",
    templateVars,
    spec: {
      title: subject,
      preheader: template.label,
      department: clinicTopic,
      eyebrow: clinicTopic,
      headline: template.label,
      headlineAccent: "",
      greeting: `Dear ${firstName},`,
      intro,
      reference: { label: "Request reference", value: row.reference },
      signoff: "Vaidhyashala Clinic\nNamo Gange Trust",
    },
  };
}

const teamVariables = (config: Config, row: Pick<Row, "_id" | "reference">) => ({
  name: "Team", reference: row.reference, secure_record_url: config.ADMIN_ORIGIN.replace(/\/$/, "") + clinicInbox + "?open=" + row._id.toHexString(),
});

/** WhatsApp for a new request. The person's message is only sent once its template is approved (see sendConfigured). */
export async function notifyClinicWhatsApp(config: Config, row: { _id: ObjectId; name: string; mobile?: string; reference: string; form: RequestForm }) {
  if (!config.CLINIC_NOTIFICATIONS_ENABLED) return;
  const { notifications } = await siteSettings(config);
  const template = copy[row.form];
  if (notifications.teamWhatsApp) alertTeam(config, "VCL_TEAM_EMAIL", fill(template.staffEmail, teamVariables(config, row)), "clinic");
  if (notifications.visitorWhatsApp && row.mobile) {
    const vars = { first_name: row.name.trim().split(/\s+/)[0] || "Visitor", reference: row.reference };
    await sendManaged(config, row.mobile, fill(template.visitorWhatsApp, vars), "clinic:visitor", "wa.vcl." + row.form + ".visitor", vars);
  }
}

/** Team alert: the reference and the admin link only, no details of the person */
export function clinicTeamLetter(config: Config, row: Pick<Row, "_id" | "data" | "reference">): Letter {
  const template = copy[row.data.form];
  const templateVars = teamVariables(config, row);
  const subject = fill(template.staffEmailSubject, templateVars);
  return {
    subject, templateKey: "copy.vcl." + row.data.form + ".staff.email", templateVars,
    spec: {
      title: subject, preheader: template.label, department: clinicTopic, eyebrow: "Internal · " + clinicTopic,
      headline: template.label, headlineAccent: "", greeting: "Clinic team,", intro: [fill(template.staffEmail, templateVars)],
      reference: { label: "Request reference", value: row.reference },
      buttons: [{ label: "Open the request", href: templateVars.secure_record_url }],
      signoff: "Vaidhyashala Clinic\nNamo Gange Trust",
    },
  };
}

async function deliver(config: Config, path: "clinicEmail" | "clinicTeamEmail" | "clinicFollowUpEmail") {
  const stateField = path + ".state", nextField = path + ".nextAt";
  const now = new Date();
  await intake().updateMany({ [stateField]: "sending", [nextField]: { $lte: now } }, { $set: { [stateField]: "review" } });
  const { notifications } = await siteSettings(config);
  const team = path === "clinicTeamEmail", inbox = teamInbox(config, "VCL_TEAM_EMAIL");
  if (team ? !notifications.teamEmail || !inbox : !notifications.visitorEmail) return;
  const row = await intake().findOneAndUpdate(
    { ...live, [stateField]: "pending", [nextField]: { $lte: now } },
    { $set: { [stateField]: "sending", [nextField]: new Date(now.getTime() + leaseMs) }, $inc: { [path + ".attempts"]: 1 } },
    { sort: { [nextField]: 1 }, returnDocument: "after" },
  );
  if (!row) return;
  let state: MailJob["state"] = "review";
  try {
    const sent = team && inbox ? await sendLetter(config, inbox, clinicTeamLetter(config, row))
      : await sendLetter(config, row.email, clinicAcknowledgement(row, path === "clinicFollowUpEmail"));
    state = sent === false ? "skipped" : "sent";
  } catch (error) {
    const responseCode = error && typeof error === "object" && "responseCode" in error ? Number(error.responseCode) : 0;
    if (responseCode >= 400 && responseCode < 500 && (row[path]?.attempts ?? 3) < 3) state = "pending";
  }
  if (state === "review") log.warn({ event: "clinic_email_needs_review", job: path, formId: row._id });
  await intake().updateOne({ _id: row._id, [stateField]: "sending" }, {
    $set: { [stateField]: state, [nextField]: new Date(now.getTime() + leaseMs) },
  });
}

export function startClinicNotifications(config: Config) {
  if (config.NODE_ENV === "test" || !config.CLINIC_NOTIFICATIONS_ENABLED) return () => {};
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await Promise.all([deliver(config, "clinicEmail"), deliver(config, "clinicTeamEmail"), deliver(config, "clinicFollowUpEmail")]);
    } catch {
      log.warn({ event: "clinic_acknowledgement_worker_unavailable" });
    } finally {
      running = false;
    }
  }, 3000);
  timer.unref();
  return () => clearInterval(timer);
}
