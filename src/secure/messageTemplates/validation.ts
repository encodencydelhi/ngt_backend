import { z } from "zod";
import type { Config } from "../env.ts";
import { HttpError } from "../http.ts";
import type { TemplateVariable } from "./types.ts";

export const WhatsAppComponentTypeSchema = z.enum(["TEXT", "IMAGE", "VIDEO", "DOCUMENT"]);
export const WhatsAppButtonTypeSchema = z.enum(["WEBSITE_URL", "PHONE_NUMBER", "QUICK_REPLY", "COPY_CODE", "FLOW"]);

const ALLOWED_IMAGE_HOSTS = new Set(["res.cloudinary.com"]);

export const emptyQuery = z.strictObject({});
export const keyParams = z.strictObject({ key: z.string().trim().min(1).max(120) });

const headerComponentSchema = z.strictObject({
  type: WhatsAppComponentTypeSchema,
  content: z.string().max(1024).optional(),
});

const bodyComponentSchema = z.strictObject({
  text: z.string().min(1).max(4000),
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

const variableMappingSchema = z.strictObject({
  variable: z.string().regex(/^\{\{\d+\}\}$/),
  dynamicSource: z.string().trim().min(1).max(200),
});

const emailAttachmentSchema = z.strictObject({
  filename: z.string().trim().min(1).max(200),
  url: z.string().url().max(500),
  mimeType: z.string().trim().min(1).max(100),
});

export const createTemplateSchema = z.strictObject({
  name: z.string().trim().min(2).max(120),
  audience: z.enum(["team", "visitor"]),
  servicePath: z.string().trim().min(1).max(200),
  channel: z.enum(["email", "whatsapp"]).default("email"),
  campaignName: z.string().trim().max(120).optional(),
  category: z.enum(["UTILITY", "MARKETING", "AUTHENTICATION"]).optional(),
  headerImage: z.string().trim().max(500).optional(),
  body: z.string().max(4000).optional(),
  language: z.string().trim().min(2).max(20).optional(),
  purpose: z.enum(["transactional", "marketing"]).optional(),
  internalDescription: z.string().trim().max(500).optional(),
  components: componentsSchema.optional(),
  variableMapping: z.array(variableMappingSchema).default([]),
  preheader: z.string().trim().max(200).optional(),
  attachments: z.array(emailAttachmentSchema).max(10).optional(),
  variableFallbacks: z.record(z.string(), z.string().max(500)).default({}),
  values: z.record(z.string(), z.string().max(4000)).optional(),
});

export const updateTemplateSchema = z.strictObject({
  enabled: z.boolean().optional(),
  name: z.string().trim().min(2).max(120).optional(),
  values: z.record(z.string(), z.string().max(4000)).optional(),
  campaignName: z.string().trim().max(120).optional(),
  category: z.enum(["UTILITY", "MARKETING", "AUTHENTICATION"]).optional(),
  headerImage: z.string().trim().max(500).optional(),
  recipient: z.string().trim().max(120).optional(),
  params: z.array(z.string().max(200)).max(20).optional(),
  body: z.string().max(4000).nullable().optional(),
  opusBody: z.string().max(4000).nullable().optional(),
  language: z.string().trim().min(2).max(20).optional(),
  purpose: z.enum(["transactional", "marketing"]).optional(),
  internalDescription: z.string().trim().max(500).optional(),
  components: componentsSchema.optional(),
  variableMapping: z.array(variableMappingSchema).optional(),
  preheader: z.string().trim().max(200).optional(),
  attachments: z.array(emailAttachmentSchema).max(10).optional(),
  variableFallbacks: z.record(z.string(), z.string().max(500)).optional(),
});

export const previewTemplateSchema = z.strictObject({
  values: z.record(z.string(), z.string().max(4000)).optional(),
  campaignName: z.string().max(120).optional(),
  category: z.enum(["UTILITY", "MARKETING", "AUTHENTICATION"]).optional(),
  headerImage: z.string().trim().max(500).optional(),
  params: z.array(z.string().max(200)).max(20).optional(),
  body: z.string().max(4000).optional(),
  opusBody: z.string().max(4000).optional(),
  language: z.string().trim().min(2).max(20).optional(),
  purpose: z.enum(["transactional", "marketing"]).optional(),
  optedIn: z.boolean().optional(),
  components: componentsSchema.optional(),
  variableMapping: z.array(variableMappingSchema).optional(),
  variableFallbacks: z.record(z.string(), z.string().max(500)).optional(),
});

export const testTemplateSchema = previewTemplateSchema.extend({
  to: z.string().trim().min(3).max(200),
});

export function interpolateTemplateVars(text: string, vars: TemplateVariable[]): string {
  const map = new Map(vars.map((v) => [v.name, v.sample]));
  return text.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_m, key: string) => map.get(key) ?? `{{${key}}}`);
}

export function interpolateWithFallbacks(text: string, vars: Record<string, string>, fallbacks: Record<string, string>): string {
  return text.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_m, key: string) => {
    if (vars[key] !== undefined && vars[key] !== "") return vars[key];
    return fallbacks[key] ?? `{{${key}}}`;
  });
}

function allowedHosts(config: Config): Set<string> {
  const hosts = new Set(ALLOWED_IMAGE_HOSTS);
  for (const raw of [config.WEBSITE_URL, config.ADMIN_ORIGIN]) {
    if (!raw) continue;
    try {
      hosts.add(new URL(raw).hostname.toLowerCase());
    } catch {
      // ignore invalid config URL
    }
  }
  return hosts;
}

export function validateHeroImageUrl(url: string, config: Config) {
  const trimmed = url.trim();
  if (!trimmed) return;
  if (trimmed.startsWith("/api/v1/files/")) return;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new HttpError(400, "Hero image must be a valid HTTPS URL.");
  }
  if (parsed.username || parsed.password || parsed.protocol !== "https:") {
    throw new HttpError(400, "Hero image URL must use HTTPS.");
  }
  if (!allowedHosts(config).has(parsed.hostname.toLowerCase())) {
    throw new HttpError(400, `Hero image host "${parsed.hostname}" is not allowed. Upload via Cloudinary or use the built-in artwork.`);
  }
}

export function validateSafeText(values: Record<string, string>) {
  for (const [field, value] of Object.entries(values)) {
    if (/<\s*script\b/i.test(value) || /javascript:/i.test(value) || /\bon[a-z]+\s*=/i.test(value)) {
      throw new HttpError(400, `Unsafe script content is not allowed in "${field}".`);
    }
  }
}

export function validateTemplateVariables(texts: string[], allowed: TemplateVariable[]) {
  const allowedSet = new Set(allowed.map((v) => v.name));
  const unknown = new Set<string>();
  for (const text of texts) {
    for (const match of text.matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)) {
      const name = match[1];
      if (!allowedSet.has(name)) unknown.add(name);
    }
  }
  if (unknown.size > 0) {
    throw new HttpError(
      400,
      `Unknown variable(s): ${[...unknown].map((v) => `{{${v}}}`).join(", ")}. Allowed: ${allowed.map((v) => `{{${v.name}}}`).join(", ")}`,
    );
  }
}

export function validateWhatsAppComponents(components: z.infer<typeof componentsSchema>, exampleValues: Record<string, string>, config: Config) {
  // Validate header content for media types
  if (components.header && (components.header.type === "IMAGE" || components.header.type === "VIDEO" || components.header.type === "DOCUMENT")) {
    if (!components.header.content) {
      throw new HttpError(400, `Header content is required for ${components.header.type} type`);
    }
  }

  // Validate button configurations
  for (const btn of components.buttons ?? []) {
    if (btn.type === "WEBSITE_URL" && !btn.url) {
      throw new HttpError(400, "URL is required for website button");
    }
    if (btn.type === "PHONE_NUMBER" && !btn.phoneNumber) {
      throw new HttpError(400, "Phone number is required for call button");
    }
    if (btn.type === "FLOW" && !btn.flowAction) {
      throw new HttpError(400, "Flow action is required for WhatsApp Flow button");
    }
  }

  // Validate all {{n}} variables have example values
  for (const v of components.body.variables) {
    if (!Object.hasOwn(exampleValues, v)) {
      throw new HttpError(400, `Missing example value for variable ${v}`);
    }
  }
}

export function validateEmailAttachments(attachments: Array<{ filename: string; url: string; mimeType: string }>, config: Config) {
  for (const att of attachments) {
    if (att.url.startsWith("/api/v1/files/")) continue;
    try {
      const parsed = new URL(att.url);
      if (parsed.protocol !== "https:") {
        throw new HttpError(400, `Attachment URL must use HTTPS: ${att.filename}`);
      }
      if (!allowedHosts(config).has(parsed.hostname.toLowerCase())) {
        throw new HttpError(400, `Attachment host "${parsed.hostname}" is not allowed: ${att.filename}`);
      }
    } catch {
      throw new HttpError(400, `Invalid attachment URL: ${att.filename}`);
    }
  }
}
