import type { ObjectId } from "mongodb";

export type WhatsAppComponentType = "TEXT" | "IMAGE" | "VIDEO" | "DOCUMENT";
export type WhatsAppButtonType = "WEBSITE_URL" | "PHONE_NUMBER" | "QUICK_REPLY" | "COPY_CODE" | "FLOW";
export type WhatsAppTemplateCategory = "UTILITY" | "MARKETING" | "AUTHENTICATION";
export type WhatsAppTemplateStatus = "DRAFT" | "SUBMITTED" | "PENDING" | "APPROVED" | "REJECTED";
export type WhatsAppMessageStatus = "SENT" | "DELIVERED" | "READ" | "FAILED" | "PENDING";
export type WhatsAppConsentSource = "WEBSITE_FORM" | "EVENT_REGISTRATION" | "MANUAL";

export interface WhatsAppHeaderComponent {
  type: WhatsAppComponentType;
  content?: string;
}

export interface WhatsAppBodyComponent {
  text: string;
  variables: string[];
}

export interface WhatsAppFooterComponent {
  text?: string;
}

export interface WhatsAppButton {
  type: WhatsAppButtonType;
  label: string;
  url?: string;
  phoneNumber?: string;
  flowAction?: string;
}

export interface WhatsAppComponents {
  header?: WhatsAppHeaderComponent;
  body: WhatsAppBodyComponent;
  footer?: WhatsAppFooterComponent;
  buttons?: WhatsAppButton[];
}

export interface WhatsAppVariableMapping {
  variable: string;
  dynamicSource: string;
}

export interface WhatsAppTemplateDoc {
  _id: ObjectId;
  name: string;
  internalDescription?: string | null;
  service: string;
  language: string;
  category: WhatsAppTemplateCategory;
  version: number;
  isActive: boolean;
  tags: string[];
  components: WhatsAppComponents;
  exampleValues: Record<string, string>;
  variableMapping: WhatsAppVariableMapping[];
  metaTemplateId?: string | null;
  metaApprovalStatus: WhatsAppTemplateStatus;
  rejectionReason?: string | null;
  lastSubmittedAt?: Date | null;
  qualityRating?: string | null;
  deletedAt: Date | null;
  deletedBy: ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
  updatedBy?: string | null;
  versionHistory?: Array<{
    version: number;
    at: Date;
    by: string;
    snapshot: Record<string, unknown>;
  }>;
}

export interface WhatsAppNotificationRuleDoc {
  _id: ObjectId;
  trigger: string;
  recipient: string;
  service: string;
  templateId: ObjectId;
  isActive: boolean;
  deletedAt: Date | null;
  deletedBy: ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface WhatsAppMessageLogDoc {
  _id: ObjectId;
  recipient: string;
  templateId: ObjectId;
  notificationRuleId?: ObjectId | null;
  messageId?: string | null;
  status: WhatsAppMessageStatus;
  error?: string | null;
  sentAt: Date;
}

export interface WhatsAppConsentDoc {
  _id: ObjectId;
  contact: string;
  consentSource: WhatsAppConsentSource;
  consentTimestamp: Date;
  optOut: boolean;
  unsubscribeKeyword: string;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type EmailSentTo = "visitor" | "team";

export interface EmailTemplateDoc {
  _id: ObjectId;
  name: string;
  internalDescription?: string | null;
  service: string;
  sentTo: EmailSentTo;
  language: string;
  subject: string;
  body: string;
  variables: string[];
  exampleValues: Record<string, string>;
  isActive: boolean;
  tags: string[];
  version: number;
  deletedAt: Date | null;
  deletedBy: ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
  updatedBy?: string | null;
  versionHistory?: Array<{
    version: number;
    at: Date;
    by: string;
    snapshot: Record<string, unknown>;
  }>;
}
