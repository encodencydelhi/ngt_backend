import type { ObjectId } from "mongodb";
import { type Config } from "./env.ts";
import { log } from "./log.ts";
import { sendLetter } from "./mail.ts";
import { sendManaged } from "./messageTemplates/delivery.ts";
import { fill } from "./messageTemplates/render.ts";
import { deliveryOverride, teamAddress } from "./messageTemplates/store.ts";
import { pushNotification } from "./notifications.ts";
import { siteSettings } from "./siteSettings.ts";
import copy from "./yogshalaClinicMessageCopy.json" with { type: "json" };
import { yogshalaClinicInbox, yogshalaClinicTopic } from "./yogshalaClinicIntake.ts";

type Recipient = {
  _id: ObjectId;
  reference: string;
  name: string;
  email: string;
  mobile?: string;
  data: Record<string, unknown>;
};

type Message = {
  subject: string;
  next: string;
  teamTitle: string;
};

type YogshalaFlowId = "YSC-AYU" | "YSC-YOG" | "YSC-THR" | "YSC-PAN" | "YSC-ENQ";

const formToFlow: Record<string, YogshalaFlowId> = {
  ayurveda: "YSC-AYU",
  yoga: "YSC-YOG",
  therapy: "YSC-THR",
  panch: "YSC-PAN",
  enquiry: "YSC-ENQ",
};

const str = (value: unknown) => (typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "");

export function notifyYogshalaClinic(config: Config, row: Recipient, message: Message) {
  const { reference } = row;
  const flowId = formToFlow[String(row.data.form ?? "")] ?? "YSC-ENQ";
  const flowSlug = flowId.toLowerCase();
  const tpl = copy[flowId];
  const staffLink = yogshalaClinicInbox + "?open=" + row._id.toHexString();
  const adminOrigin = config.ADMIN_ORIGIN.replace(/\/$/, "");
  const fullStaffLink = adminOrigin ? adminOrigin + staffLink : staffLink;

  // Keep private care-arrangement details and medical data out of WhatsApp/email notifications.
  const templateVars: Record<string, string> = {
    name: row.name,
    reference,
    service: str(row.data.requestType),
    staff_link: fullStaffLink,
  };

  const visitorEmailKey = `copy.ysc.${flowSlug}.visitor.email`;
  const staffEmailKey = `copy.ysc.${flowSlug}.staff.email`;
  const visitorWaKey = `wa.ysc.${flowSlug}.visitor`;
  const staffWaKey = `wa.ysc.${flowSlug}.staff`;

  void (async () => {
    const { notifications } = await siteSettings(config);
    const pending: Promise<unknown>[] = [];

    if (notifications.visitorEmail && row.email && config.SMTP_HOST && config.SMTP_FROM) {
      const visitorSubject = fill(tpl.visitorEmailSubject, templateVars);
      const visitorBlocks = fill(tpl.visitorEmail, templateVars)
        .split(/\n\s*\n/)
        .map((block) => block.trim())
        .filter(Boolean);
      const visitorIntro = visitorBlocks.length > 2 ? visitorBlocks.slice(1, -1) : [message.next];
      pending.push(
        sendLetter(config, row.email, {
          templateKey: visitorEmailKey,
          templateVars,
          subject: visitorSubject || message.subject + " | " + reference,
          spec: {
            title: message.subject,
            preheader: message.next,
            department: yogshalaClinicTopic,
            eyebrow: "The Yogshala Clinic",
            headline: message.subject,
            headlineAccent: "",
            greeting: "Dear " + row.name + ",",
            intro: visitorIntro.length ? visitorIntro : [message.next],
            reference: {
              label: "Clinic reference",
              value: reference,
            },
            signoff: "The Yogshala Clinic\nNamo Gange Trust",
          },
        }),
      );
    }

    if (notifications.visitorWhatsApp && row.mobile && row.data.whatsappOptIn === true) {
      const fallbackBody = fill(tpl.visitorWhatsApp, templateVars);
      pending.push(
        sendManaged(config, row.mobile, fallbackBody, "ysc:visitor", visitorWaKey, templateVars, undefined, { optedIn: true }),
      );
    }

    pending.push(
      pushNotification({
        type: "ENQUIRY",
        title: message.teamTitle,
        team: yogshalaClinicTopic,
        message: reference,
        link: staffLink,
        permission: "contact.read",
        entity: { collection: "forms", id: row._id },
      }),
    );

    if (notifications.teamEmail && config.FORM_NOTIFY_EMAIL && config.SMTP_HOST && config.SMTP_FROM) {
      const staffOverride = await deliveryOverride(staffEmailKey);
      const recipients = teamAddress(staffOverride, config.FORM_NOTIFY_EMAIL);
      const staffSubject = fill(tpl.staffEmailSubject, templateVars);
      const staffBody = fill(tpl.staffEmail, templateVars);
      pending.push(
        sendLetter(config, recipients, {
          templateKey: staffEmailKey,
          templateVars,
          subject: staffSubject || message.teamTitle + " | " + reference,
          spec: {
            title: message.teamTitle,
            preheader: "Review in NGT Admin",
            department: yogshalaClinicTopic,
            eyebrow: "Internal · The Yogshala Clinic",
            headline: message.teamTitle,
            headlineAccent: "",
            greeting: "Dear Clinic Team,",
            intro: staffBody ? [staffBody] : ["Review the authorised clinic record in NGT Admin."],
            reference: { label: "Clinic reference", value: reference },
            buttons: [{ label: "Open submission", href: fullStaffLink }],
          },
        }),
      );
    }

    if (notifications.teamWhatsApp && config.ADMIN_WHATSAPP_NUMBERS.length > 0) {
      const staffWaBody = fill(tpl.staffWhatsApp, templateVars);
      for (const number of config.ADMIN_WHATSAPP_NUMBERS) {
        pending.push(
          sendManaged(config, number, staffWaBody, "ysc:team", staffWaKey, templateVars, undefined, { optedIn: true }),
        );
      }
    }

    const results = await Promise.allSettled(pending);
    if (results.some((result) => result.status === "rejected" || (result.status === "fulfilled" && result.value === false))) {
      log.warn({ event: "ysc_delivery_incomplete", formId: row._id });
    }
  })().catch(() => log.warn({ event: "ysc_delivery_unavailable", formId: row._id }));
}
