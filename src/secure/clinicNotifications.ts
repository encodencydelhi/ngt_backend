import type { ObjectId } from "mongodb";
import copy from "./clinicMessageCopy.json" with { type: "json" };
import { clinicTopic } from "./clinicIntake.ts";
import type { Config } from "./env.ts";
import type { Letter } from "./emailTemplates.ts";
import { log } from "./log.ts";
import { sendLetter } from "./mail.ts";
import { fill } from "./messageTemplates/render.ts";
import { siteSettings } from "./siteSettings.ts";
import { database, live } from "./store.ts";

const followUpTemplates = { appointment: "appointment-confirmed", free: "eligibility-update", enquiry: "enquiry-response" } as const;
type RequestForm = keyof typeof followUpTemplates;
type MailJob = { state: "pending" | "sending" | "sent" | "skipped" | "review"; attempts: number; nextAt: Date };
type Row = { _id: ObjectId; name: string; email: string; reference: string; data: { form: RequestForm; clinicFollowUp?: Record<string, string> }; clinicEmail: MailJob; clinicFollowUpEmail?: MailJob };
const intake = () => database().collection<Row>("ngt_public_intake");
const leaseMs = 5 * 60_000;

export const clinicEmailJob = (email: string, now: Date): MailJob | undefined =>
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

export async function clinicDeliveryIndexes() {
  try {
    await Promise.all([
      intake().createIndex({ "clinicEmail.state": 1, "clinicEmail.nextAt": 1 }, { sparse: true }),
      intake().createIndex({ "clinicFollowUpEmail.state": 1, "clinicFollowUpEmail.nextAt": 1 }, { sparse: true }),
    ]);
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === 67) {
      log.warn({ event: "clinic_delivery_index_limit_reached" });
      return;
    }
    throw error;
  }
}

async function deliver(config: Config, path: "clinicEmail" | "clinicFollowUpEmail") {
  const stateField = path + ".state", nextField = path + ".nextAt";
  const now = new Date();
  await intake().updateMany({ [stateField]: "sending", [nextField]: { $lte: now } }, { $set: { [stateField]: "review" } });
  const { notifications } = await siteSettings(config);
  if (!notifications.visitorEmail) return;
  const row = await intake().findOneAndUpdate(
    { ...live, [stateField]: "pending", [nextField]: { $lte: now } },
    { $set: { [stateField]: "sending", [nextField]: new Date(now.getTime() + leaseMs) }, $inc: { [path + ".attempts"]: 1 } },
    { sort: { [nextField]: 1 }, returnDocument: "after" },
  );
  if (!row) return;
  let state: MailJob["state"] = "review";
  try {
    state = await sendLetter(config, row.email, clinicAcknowledgement(row, path === "clinicFollowUpEmail")) === false ? "skipped" : "sent";
  } catch (error) {
    const responseCode = error && typeof error === "object" && "responseCode" in error ? Number(error.responseCode) : 0;
    if (responseCode >= 400 && responseCode < 500 && (row[path]?.attempts ?? 3) < 3) state = "pending";
  }
  if (state === "review") log.warn({ event: "clinic_acknowledgement_needs_review", formId: row._id });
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
      await Promise.all([deliver(config, "clinicEmail"), deliver(config, "clinicFollowUpEmail")]);
    } catch {
      log.warn({ event: "clinic_acknowledgement_worker_unavailable" });
    } finally {
      running = false;
    }
  }, 3000);
  timer.unref();
  return () => clearInterval(timer);
}
