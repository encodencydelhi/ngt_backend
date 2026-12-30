import type { ObjectId } from "mongodb";
import { type Config } from "./env.ts";
import { formatInr } from "./emailTemplates.ts";
import copy from "./icoaMessageCopy.json" with { type: "json" };
import { icoaFeePaise, icoaInbox, icoaResumeLink, icoaTopic } from "./icoaIntake.ts";
import { log } from "./log.ts";
import { sendLetter } from "./mail.ts";
import { sendManaged } from "./messageTemplates/delivery.ts";
import { fill } from "./messageTemplates/render.ts";
import { teamInbox, teamNumbers } from "./teamInbox.ts";
import { pushNotification } from "./notifications.ts";
import { siteSettings } from "./siteSettings.ts";

type Recipient = { _id: ObjectId; reference: string; name: string; email: string; mobile?: string; data: Record<string, unknown> };
/** `amountPaise`: the fee this message is about; without it the usual one */
type Message = { amountPaise?: number; subject: string; next: string; membership?: boolean; paid?: boolean; statusOnly?: boolean; teamTitle?: string };
type IcoaFlowId = keyof typeof copy;

const formToFlow: Record<string, IcoaFlowId> = {
  membership: "ICOA-MEM",
  partnership: "ICOA-PAR",
  learning: "ICOA-LRN",
  trade: "ICOA-TRD",
  general: "ICOA-ENQ",
};

function resolveIcoaFlow(row: Recipient, message: Message): IcoaFlowId {
  if (message.paid) return "ICOA-PAY-SUCCESS";
  if (message.statusOnly) return "ICOA-PAY-PENDING";
  if (message.teamTitle === "ICOA membership payment failed") return "ICOA-PAY-FAILED";
  return formToFlow[String(row.data.form ?? "")] ?? "ICOA-ENQ";
}

const str = (value: unknown) => (typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "");

export function notifyIcoa(config: Config, row: Recipient, message: Message) {
  const { reference } = row;
  const flowId = resolveIcoaFlow(row, message);
  const flowSlug = flowId.toLowerCase();
  const tpl = copy[flowId];
  const resume = message.membership ? icoaResumeLink(config, reference) : undefined;
  const membershipId = message.paid ? String(row.data.membershipId) : undefined;
  const receiptNumber = message.paid ? String(row.data.receiptNumber) : undefined;
  const paymentReference = message.paid ? str(row.data.paymentReference) : "";
  const usualFee = formatInr(icoaFeePaise), amount = formatInr(message.amountPaise ?? icoaFeePaise);
  const writtenFee = amount === usualFee ? undefined : usualFee;
  const title = message.subject;
  const staffLink = icoaInbox + "?open=" + row._id.toHexString();
  const adminOrigin = config.ADMIN_ORIGIN.replace(/\/$/, "");
  const fullStaffLink = adminOrigin ? adminOrigin + staffLink : staffLink;

  const templateVars: Record<string, string> = {
    name: row.name,
    reference,
    subject: title,
    amount,
    category: str(row.data.category),
    discipline: str(row.data.discipline),
    type: str(row.data.type),
    organisation: str(row.data.organisation),
    membership_id: membershipId ?? "",
    receipt_number: receiptNumber ?? "",
    payment_reference: paymentReference,
    staff_link: fullStaffLink,
    receipt_link: resume ?? "",
    payment_link: resume ?? "",
    status_link: resume ?? "",
  };

  const visitorEmailKey = `copy.icoa.${flowSlug}.visitor.email`;
  const staffEmailKey = `copy.icoa.${flowSlug}.staff.email`;
  const visitorWaKey = `wa.icoa.${flowSlug}.visitor`;
  const staffWaKey = `wa.icoa.${flowSlug}.staff`;

  void (async () => {
    const { notifications } = await siteSettings(config);
    const pending: Promise<unknown>[] = [];

    if (notifications.visitorEmail && config.SMTP_HOST && config.SMTP_FROM) {
      const visitorSubject = fill(tpl.visitorEmailSubject, templateVars);
      const visitorBlocks = fill(tpl.visitorEmail, templateVars)
        .split(/\n\s*\n/)
        .map((b) => b.trim())
        .filter(Boolean);
      const visitorIntro = visitorBlocks.length > 2 ? visitorBlocks.slice(1, -1) : [message.next];
      pending.push(
        sendLetter(config, row.email, {
          templateKey: visitorEmailKey,
          templateVars,
          writtenFee,
          subject: visitorSubject || title + " | " + reference,
          spec: {
            title,
            preheader: message.next,
            department: icoaTopic,
            eyebrow: "International Council of AYUSH",
            headline: title,
            headlineAccent: "",
            greeting: "Dear " + row.name + ",",
            intro: visitorIntro.length ? visitorIntro : [message.next],
            reference: {
              label: "ICOA reference",
              value: reference,
              fields: message.paid
                ? [
                    [
                      ["Membership number", membershipId],
                      ["Receipt number", receiptNumber],
                    ],
                    [
                      ["Amount paid", amount],
                      ["Payment date", String(row.data.paidOn)],
                      ["Payment reference", paymentReference],
                    ],
                  ]
                : undefined,
            },
            buttons: resume
              ? [{ label: message.statusOnly || message.paid ? "Check membership status" : "Open membership application", href: resume }]
              : undefined,
            signoff: "International Council of AYUSH",
          },
        }),
      );
    }

    if (notifications.visitorWhatsApp && row.mobile && row.data.whatsappOptIn === true) {
      const fallbackBody = fill(tpl.visitorWhatsApp, templateVars);
      pending.push(
        sendManaged(config, row.mobile, fallbackBody, "icoa:visitor", visitorWaKey, templateVars, undefined, { optedIn: true, writtenFee }),
      );
    }

    if (message.teamTitle) {
      pending.push(
        pushNotification({
          type: "ENQUIRY",
          title: message.teamTitle,
          team: icoaTopic,
          message: reference,
          link: staffLink,
          permission: "contact.read",
          entity: { collection: "forms", id: row._id },
        }),
      );

      const inbox = teamInbox(config, "ICOA_TEAM_EMAIL");
      if (notifications.teamEmail && inbox && config.SMTP_HOST && config.SMTP_FROM) {
        const staffSubject = fill(tpl.staffEmailSubject, templateVars);
        const staffBody = fill(tpl.staffEmail, templateVars);
        pending.push(
          sendLetter(config, inbox, {
            templateKey: staffEmailKey,
            templateVars,
            writtenFee,
            subject: staffSubject || message.teamTitle + " | " + reference,
            spec: {
              title,
              preheader: "Review in NGT Admin",
              department: icoaTopic,
              eyebrow: "Internal · ICOA",
              headline: message.teamTitle,
              headlineAccent: "",
              greeting: "ICOA team,",
              intro: staffBody ? [staffBody] : ["Review the application and its current status in NGT Admin."],
              reference: { label: "ICOA reference", value: reference },
              buttons: [{ label: "Open submission", href: fullStaffLink }],
            },
          }),
        );
      }

      if (notifications.teamWhatsApp) {
        const staffWaBody = fill(tpl.staffWhatsApp, templateVars);
        for (const number of teamNumbers(config, "ICOA_TEAM_EMAIL")) {
          pending.push(
            sendManaged(config, number, staffWaBody, "icoa:team", staffWaKey, templateVars, undefined, { optedIn: true, writtenFee }),
          );
        }
      }
    }

    const results = await Promise.allSettled(pending);
    if (results.some((result) => result.status === "rejected" || (result.status === "fulfilled" && result.value === false))) {
      log.warn({ event: "icoa_delivery_incomplete", formId: row._id });
    }
  })().catch(() => log.warn({ event: "icoa_delivery_unavailable", formId: row._id }));
}
