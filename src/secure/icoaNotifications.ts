import type { ObjectId } from "mongodb";
import { type Config } from "./env.ts";
import { formatInr } from "./emailTemplates.ts";
import { icoaFeePaise, icoaInbox, icoaResumeLink, icoaTopic } from "./icoaIntake.ts";
import { log } from "./log.ts";
import { sendLetter } from "./mail.ts";
import { sendManaged } from "./messageTemplates/delivery.ts";
import { pushNotification } from "./notifications.ts";
import { siteSettings } from "./siteSettings.ts";

type Recipient = { _id: ObjectId; reference: string; name: string; email: string; mobile?: string; data: Record<string, unknown> };
type Message = { subject: string; next: string; membership?: boolean; paid?: boolean; statusOnly?: boolean; teamTitle?: string };

export function notifyIcoa(config: Config, row: Recipient, message: Message) {
  const { reference } = row;
  const resume = message.membership ? icoaResumeLink(config, reference) : undefined;
  const membershipId = message.paid ? String(row.data.membershipId) : undefined;
  const receiptNumber = message.paid ? String(row.data.receiptNumber) : undefined;
  const amount = formatInr(icoaFeePaise);
  const title = message.subject;
  const staffLink = icoaInbox + "?open=" + row._id.toHexString();
  void (async () => {
    const { notifications } = await siteSettings(config);
    const pending: Promise<unknown>[] = [];
    if (notifications.visitorEmail && config.SMTP_HOST && config.SMTP_FROM) pending.push(sendLetter(config, row.email, {
      subject: title + " | " + reference,
      spec: {
        title, preheader: message.next, department: icoaTopic, eyebrow: "International Council of AYUSH",
        headline: title, headlineAccent: "", greeting: "Dear " + row.name + ",",
        intro: [message.next], reference: { label: "ICOA reference", value: reference,
          fields: message.paid ? [[["Membership number", membershipId], ["Receipt number", receiptNumber]],
            [["Amount paid", amount], ["Payment date", String(row.data.paidOn)], ["Payment reference", String(row.data.paymentReference)]]] : undefined },
        buttons: resume ? [{ label: message.statusOnly || message.paid ? "Check membership status" : "Open membership application", href: resume }] : undefined,
        signoff: "International Council of AYUSH",
      },
    }));
    if (notifications.visitorWhatsApp && row.mobile && row.data.whatsappOptIn === true) {
      const body = [title, "Reference: " + reference, message.paid ? "Membership: " + membershipId + " | Receipt: " + receiptNumber + " | Paid: INR 2,000" : "",
        message.next, resume].filter(Boolean).join("\n");
      pending.push(sendManaged(config, row.mobile, body, "icoa:visitor", "wa.icoa.visitor", {
        name: row.name, reference, subject: title, amount, membership_id: membershipId ?? "", receipt_number: receiptNumber ?? "", status_link: resume ?? "",
      }));
    }
    if (message.teamTitle) {
      pending.push(pushNotification({
        type: "ENQUIRY", title: message.teamTitle, team: icoaTopic, message: reference, link: staffLink,
        permission: "contact.read", entity: { collection: "forms", id: row._id },
      }));
      if (notifications.teamEmail && config.FORM_NOTIFY_EMAIL && config.SMTP_HOST && config.SMTP_FROM) pending.push(sendLetter(config, config.FORM_NOTIFY_EMAIL, {
        subject: message.teamTitle + " | " + reference,
        spec: {
          title, preheader: "Review in NGT Admin", department: icoaTopic, eyebrow: "Internal · ICOA",
          headline: message.teamTitle, headlineAccent: "", greeting: "ICOA team,", intro: ["Review the application and its current status in NGT Admin."],
          reference: { label: "ICOA reference", value: reference },
          buttons: [{ label: "Open submission", href: config.ADMIN_ORIGIN.replace(/\/$/, "") + staffLink }],
        },
      }));
    }
    const results = await Promise.allSettled(pending);
    if (results.some(result => result.status === "rejected" || (result.status === "fulfilled" && result.value === false))) {
      log.warn({ event: "icoa_delivery_incomplete", formId: row._id });
    }
  })().catch(() => log.warn({ event: "icoa_delivery_unavailable", formId: row._id }));
}
