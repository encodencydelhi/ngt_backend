import { z } from "zod";
import type { Config } from "../env.ts";
import { HttpError } from "../http.ts";
import type { TemplateVariable } from "./types.ts";

const ALLOWED_IMAGE_HOSTS = new Set(["res.cloudinary.com"]);

export const emptyQuery = z.strictObject({});
export const keyParams = z.strictObject({ key: z.string().trim().min(1).max(120) });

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
});

export const testTemplateSchema = previewTemplateSchema.extend({
  to: z.string().trim().min(3).max(200),
});

export function interpolateTemplateVars(text: string, vars: TemplateVariable[]): string {
  const map = new Map(vars.map((v) => [v.name, v.sample]));
  return text.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_m, key: string) => map.get(key) ?? `{{${key}}}`);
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
