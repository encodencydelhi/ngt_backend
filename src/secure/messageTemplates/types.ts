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
  headerImage?: string;
  recipient: string;
  recipientEditable: boolean;
  params: string[];
  defaultParams: string[];
  bodyDefault?: string | null;
  opusBodyDefault?: string | null;
  opusVariables?: TemplateVariable[];
  variables: TemplateVariable[];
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
};
