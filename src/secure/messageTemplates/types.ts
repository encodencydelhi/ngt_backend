import type { ObjectId } from "mongodb";

export interface TemplateVariable {
  name: string;
  label: string;
  sample: string;
}

export interface TemplateField {
  key: string;
  label: string;
  section: string;
  default: string;
  multiline?: boolean;
  max?: number;
  type?: "text" | "image" | "emails";
  builtIn?: string;
  essential?: boolean;
  rich?: boolean;
}

export type WhatsAppComponentType = "TEXT" | "IMAGE" | "VIDEO" | "DOCUMENT";
export type WhatsAppButtonType = "WEBSITE_URL" | "PHONE_NUMBER" | "QUICK_REPLY" | "COPY_CODE" | "FLOW";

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

export interface EmailTemplateDef {
  key: string;
  channel: "email";
  name: string;
  group: "Careers" | "Website" | "Chatbot" | "AI Calling";
  trigger: string;
  live: boolean;
  editsLive: boolean;
  required: boolean;
  layout: "designed" | "simple" | "visitor";
  kind?: "service" | "contact" | "prebooking" | null;
  audience: "team" | "visitor" | null;
  servicePath: string | null;
  serviceLabel: string | null;
  variables: TemplateVariable[];
  fields: TemplateField[];
  preheader?: string | null;
  attachments?: Array<{ filename: string; url: string; mimeType: string }>;
  variableFallbacks?: Record<string, string>;
  internalDescription?: string | null;
}

export interface WhatsAppTemplateDef {
  key: string;
  channel: "whatsapp";
  name: string;
  group: "Careers" | "Website" | "Chatbot" | "AI Calling";
  trigger: string;
  live: boolean;
  editsLive: boolean;
  required: boolean;
  campaignName: string;
  campaignEnv: string;
  category?: "UTILITY" | "MARKETING" | "AUTHENTICATION";
  components?: WhatsAppComponents;
  headerImage?: string;
  recipient: string;
  recipientEditable: boolean;
  params: string[];
  defaultParams: string[];
  bodyDefault?: string | null;
  opusBodyDefault?: string | null;
  opusVariables?: TemplateVariable[];
  variables: TemplateVariable[];
  variableMapping?: WhatsAppVariableMapping[];
  internalDescription?: string | null;
  servicePath?: string | null;
  serviceLabel?: string | null;
}

export type StoredTemplateDoc = {
  _id: string;
  bound?: boolean;
  custom?: boolean;
  channel?: "email" | "whatsapp";
  name?: string;
  group?: "Careers" | "Website" | "Chatbot" | "AI Calling";
  audience?: "team" | "visitor" | null;
  servicePath?: string | null;
  serviceLabel?: string | null;
  enabled?: boolean;
  values?: Record<string, string>;
  campaignName?: string;
  category?: "UTILITY" | "MARKETING" | "AUTHENTICATION";
  headerImage?: string;
  recipient?: string;
  params?: string[];
  body?: string | null;
  opusBody?: string | null;
  approvalStatus?: "pending" | "approved" | "rejected";
  /** WhatsApp: the on/off state when the current review began. Approval brings it back, so an approved edit never stops a live message. */
  enabledBeforeReview?: boolean;
  approvalRequestedAt?: Date | null;
  approvalRequestedBy?: string | null;
  reviewedAt?: Date | null;
  reviewedBy?: string | null;
  rejectionReason?: string | null;
  language?: string;
  purpose?: "transactional" | "marketing";
  history?: { at: Date; by: string; action: string; snapshot: Record<string, unknown> }[];
  updatedAt?: Date | null;
  updatedBy?: string | null;
  /** WhatsApp component-based fields */
  components?: WhatsAppComponents;
  variableMapping?: WhatsAppVariableMapping[];
  internalDescription?: string | null;
  /** Email-specific fields */
  preheader?: string | null;
  attachments?: Array<{ filename: string; url: string; mimeType: string }>;
  /** Variable fallbacks for missing values */
  variableFallbacks?: Record<string, string>;
  /** Archived: a deleted custom template, or a built-in override that was reset. Readers skip it; it is never hard-deleted. */
  deletedAt?: Date | null;
  deletedBy?: ObjectId | null;
};

export type TemplateOverride = {
  params?: string[];
  enabled: boolean;
  values?: Record<string, string>;
  campaignName?: string;
  category?: "UTILITY" | "MARKETING" | "AUTHENTICATION";
  headerImage?: string;
  body?: string | null;
  opusBody?: string | null;
  approvalStatus?: "pending" | "approved" | "rejected";
  purpose?: "transactional" | "marketing";
  /** WhatsApp component overrides */
  components?: WhatsAppComponents;
  variableMapping?: WhatsAppVariableMapping[];
  internalDescription?: string | null;
  /** Email overrides */
  preheader?: string | null;
  attachments?: Array<{ filename: string; url: string; mimeType: string }>;
  variableFallbacks?: Record<string, string>;
};
