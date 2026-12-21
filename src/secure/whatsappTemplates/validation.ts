import { z } from "zod";
import { objectId, text } from "../validation.ts";

export const WhatsAppComponentTypeSchema = z.enum(["TEXT", "IMAGE", "VIDEO", "DOCUMENT"]);
export const WhatsAppButtonTypeSchema = z.enum(["WEBSITE_URL", "PHONE_NUMBER", "QUICK_REPLY", "COPY_CODE", "FLOW"]);
export const WhatsAppTemplateCategorySchema = z.enum(["UTILITY", "MARKETING", "AUTHENTICATION"]);
export const WhatsAppTemplateStatusSchema = z.enum(["DRAFT", "SUBMITTED", "PENDING", "APPROVED", "REJECTED"]);
export const WhatsAppMessageStatusSchema = z.enum(["SENT", "DELIVERED", "READ", "FAILED", "PENDING"]);
export const WhatsAppConsentSourceSchema = z.enum(["WEBSITE_FORM", "EVENT_REGISTRATION", "MANUAL"]);

const headerComponentSchema = z.strictObject({
  type: WhatsAppComponentTypeSchema,
  content: z.string().max(1024).optional(),
});

const bodyComponentSchema = z.strictObject({
  text: text(1, 1024),
  variables: z.array(z.string().regex(/^\{\{\d+\}\}$/)).max(10),
});

const footerComponentSchema = z.strictObject({
  text: z.string().max(512).optional(),
});

const buttonSchema = z.strictObject({
  type: WhatsAppButtonTypeSchema,
  label: z.string().trim().min(1).max(80),
  url: z.string().url().max(500).optional(),
  phoneNumber: z.string().trim().max(20).optional(),
  flowAction: z.string().trim().max(100).optional(),
});

const componentsSchema = z.strictObject({
  header: headerComponentSchema.optional(),
  body: bodyComponentSchema,
  footer: footerComponentSchema.optional(),
  buttons: z.array(buttonSchema).max(3).optional(),
});

export const createWhatsAppTemplateSchema = z.strictObject({
  name: text(2, 120),
  internalDescription: z.string().trim().max(500).optional(),
  service: z.string().trim().min(1).max(200),
  language: z.string().trim().min(2).max(10),
  category: WhatsAppTemplateCategorySchema,
  version: z.coerce.number().int().min(1).default(1),
  isActive: z.boolean().default(true),
  tags: z.array(z.string().trim().max(50)).max(10).default([]),
  components: componentsSchema,
  exampleValues: z.record(z.string(), z.string().max(500)).default({}),
  variableMapping: z.array(
    z.strictObject({
      variable: z.string().regex(/^\{\{\d+\}\}$/),
      dynamicSource: z.string().trim().min(1).max(200),
    })
  ).default([]),
});

export const updateWhatsAppTemplateSchema = z.strictObject({
  name: text(2, 120).optional(),
  internalDescription: z.string().trim().max(500).optional(),
  service: z.string().trim().min(1).max(200).optional(),
  language: z.string().trim().min(2).max(10).optional(),
  category: WhatsAppTemplateCategorySchema.optional(),
  version: z.coerce.number().int().min(1).optional(),
  isActive: z.boolean().optional(),
  tags: z.array(z.string().trim().max(50)).max(10).optional(),
  components: componentsSchema.optional(),
  exampleValues: z.record(z.string(), z.string().max(500)).optional(),
  variableMapping: z.array(
    z.strictObject({
      variable: z.string().regex(/^\{\{\d+\}\}$/),
      dynamicSource: z.string().trim().min(1).max(200),
    })
  ).optional(),
});

export const idParamsSchema = z.strictObject({ id: objectId });

export const listQuerySchema = z.strictObject({
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  search: z.string().trim().max(200).optional(),
  service: z.string().trim().max(200).optional(),
  category: WhatsAppTemplateCategorySchema.optional(),
  isActive: z.coerce.boolean().optional(),
  status: WhatsAppTemplateStatusSchema.optional(),
  sentTo: z.enum(["visitor", "team"]).optional(),
});

export const duplicateTemplateSchema = z.strictObject({
  name: text(2, 120).optional(),
});

export const consistencyCheckSchema = z.strictObject({
  templateId: objectId.optional(),
});

export const createNotificationRuleSchema = z.strictObject({
  trigger: z.string().trim().min(1).max(100),
  recipient: z.string().trim().min(1).max(100),
  service: z.string().trim().min(1).max(200),
  templateId: objectId,
  isActive: z.boolean().default(true),
});

export const updateNotificationRuleSchema = z.strictObject({
  trigger: z.string().trim().min(1).max(100).optional(),
  recipient: z.string().trim().min(1).max(100).optional(),
  service: z.string().trim().min(1).max(200).optional(),
  templateId: objectId.optional(),
  isActive: z.boolean().optional(),
});

export const submitTemplateSchema = z.strictObject({
  language: z.string().trim().min(2).max(10).optional(),
  category: WhatsAppTemplateCategorySchema.optional(),
});

export const createMessageLogSchema = z.strictObject({
  recipient: z.string().trim().min(10).max(20),
  templateId: objectId,
  notificationRuleId: objectId.optional(),
  messageId: z.string().trim().max(100).optional(),
  status: WhatsAppMessageStatusSchema,
  error: z.string().trim().max(500).optional(),
});

export const createConsentSchema = z.strictObject({
  contact: z.string().trim().min(10).max(20),
  consentSource: WhatsAppConsentSourceSchema,
  optOut: z.boolean().default(false),
  unsubscribeKeyword: z.string().trim().min(1).max(20).default("STOP"),
});

export const emailSentToSchema = z.enum(["visitor", "team"]);

export const createEmailTemplateSchema = z.strictObject({
  name: text(2, 120),
  internalDescription: z.string().trim().max(500).optional(),
  service: z.string().trim().min(1).max(200),
  sentTo: emailSentToSchema,
  language: z.string().trim().min(2).max(10),
  subject: z.string().trim().min(1).max(200),
  body: text(1, 4000),
  variables: z.array(z.string().regex(/^\{\{\d+\}\}$/)).max(10).default([]),
  exampleValues: z.record(z.string(), z.string().max(500)).default({}),
  isActive: z.boolean().default(true),
  tags: z.array(z.string().trim().max(50)).max(10).default([]),
});

export const updateEmailTemplateSchema = z.strictObject({
  name: text(2, 120).optional(),
  internalDescription: z.string().trim().max(500).optional(),
  service: z.string().trim().min(1).max(200).optional(),
  sentTo: emailSentToSchema.optional(),
  language: z.string().trim().min(2).max(10).optional(),
  subject: z.string().trim().min(1).max(200).optional(),
  body: text(1, 4000).optional(),
  variables: z.array(z.string().regex(/^\{\{\d+\}\}$/)).max(10).optional(),
  exampleValues: z.record(z.string(), z.string().max(500)).optional(),
  isActive: z.boolean().optional(),
  tags: z.array(z.string().trim().max(50)).max(10).optional(),
});
