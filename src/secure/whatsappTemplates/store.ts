import { database } from "../store.ts";
import type {
  WhatsAppTemplateDoc,
  WhatsAppNotificationRuleDoc,
  WhatsAppMessageLogDoc,
  WhatsAppConsentDoc,
  EmailTemplateDoc,
} from "./types.ts";

export const whatsAppTemplatesCollection = () =>
  database().collection<WhatsAppTemplateDoc>("ngt_whatsapp_templates");

export const whatsAppNotificationRulesCollection = () =>
  database().collection<WhatsAppNotificationRuleDoc>("ngt_whatsapp_notification_rules");

export const whatsAppMessageLogsCollection = () =>
  database().collection<WhatsAppMessageLogDoc>("ngt_whatsapp_message_logs");

export const whatsAppConsentsCollection = () =>
  database().collection<WhatsAppConsentDoc>("ngt_whatsapp_consents");

export const whatsAppTemplatesLive = { deletedAt: null };
export const whatsAppNotificationRulesLive = { deletedAt: null };

export const emailTemplatesCollection = () =>
  database().collection<EmailTemplateDoc>("ngt_email_templates");

export const emailTemplatesLive = { deletedAt: null };

export async function emailTemplatesIndexes(): Promise<void> {
  await emailTemplatesCollection().createIndex({ deletedAt: 1, updatedAt: -1 });
  await emailTemplatesCollection().createIndex({ service: 1, sentTo: 1, isActive: 1 });
}
