import { log } from "../log.ts";
import { database } from "../store.ts";
import type { StoredTemplateDoc, TemplateOverride } from "./types.ts";

const CACHE_TTL_MS = 15_000;
const overrideCache = new Map<string, { expiresAt: number; value: TemplateOverride | null }>();

export const messageTemplatesCollection = () => database().collection<StoredTemplateDoc>("ngt_message_templates");

export function clearMessageTemplateCache(key?: string) {
  if (key) {
    overrideCache.delete(key);
    return;
  }
  overrideCache.clear();
}

export async function resolveMessageTemplateOverride(key: string): Promise<TemplateOverride | null> {
  const cached = overrideCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }
  try {
    // an archived document (deleted custom template, reset override) is not an override: the built-in copy applies
    const doc = await messageTemplatesCollection().findOne({ _id: key, deletedAt: null });
    const value: TemplateOverride | null = doc
      ? {
          enabled: doc.enabled ?? true,
          values: doc.values,
          campaignName: doc.campaignName,
          category: doc.category,
          headerImage: doc.headerImage,
          body: doc.body,
          opusBody: doc.opusBody,
        }
      : null;
    overrideCache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, value });
    return value;
  } catch (err) {
    log.warn({ event: "message_template_override_fallback", key, err: err instanceof Error ? err.message : String(err) });
    return null;
  }
}
