import { log } from "../log.ts";
import { database } from "../store.ts";
import type { StoredTemplateDoc, TemplateOverride } from "./types.ts";

// Required acknowledgements may have overrides saved before the toggle was protected.
const required = new Set([
  "website.contact.visitor",
  "website.volunteer.visitor",
  "website.donation.receipt",
  "careers.application.received",
  "wa.donation.receipt",
  "wa.careers.otp",
]);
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
  const cached = key.startsWith("wa.am.") ? undefined : overrideCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }
  try {
    // an archived document (deleted custom template, reset override) is not an override: the built-in copy applies
    const doc = await messageTemplatesCollection().findOne({ _id: key, deletedAt: null });
    const value: TemplateOverride | null = doc
      ? {
          enabled: required.has(key) || (doc.enabled ?? true),
          values: doc.values,
          params: doc.params,
          campaignName: doc.campaignName,
          category: doc.category,
          headerImage: doc.headerImage,
          body: doc.body,
          opusBody: doc.opusBody,
          approvalStatus: doc.approvalStatus ?? (key.startsWith("wa.am.") ? "pending" : "approved"),
          purpose: doc.purpose ?? (doc.category === "MARKETING" ? "marketing" : "transactional"),
        }
      : null;
    overrideCache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, value });
    return value;
  } catch (err) {
    log.warn({
      event: "message_template_override_fallback",
      key,
      err: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

const services: Record<string, string> = {
  contact: "/contact",
  volunteer: "/join/volunteer",
  member: "/join/memberForm",
  support: "/support",
  csr: "/join/csr",
  campus: "/join/campus",
  career: "/careers",
  donation: "/donate",
  ayush: "/activities/missions/ayush-mitra",
  tgmy: "/event/the-grand-master-of-yoga",
  katha: "/event/shrimad-bhagwat-katha",
  aff: "/event/arogya-film-festival",
  ihwe: "/event/international-health-wellness-expo",
  agritech: "/event/agritech-innovate-india",
  boe: "/event/bharat-organic-expo",
  bdwe: "/event/bharat-development-welfare-expo",
  "aviral-ganga": "/activities/missions/aviral-ganga",
  mbma: "/activities/missions/meri-beti-mera-abhiman",
  "ngt-farms": "/activities/missions/ngt-farms",
  ica: "/activities/missions/indian-folk-tribal-art",
  "ann-sewa": "/activities/missions/ann-sewa",
  ssbs: "/activities/missions/swachh-swasth-bharat-sankalp",
  ihex: "/event/indo-himalayan-expo",
  phwe: "/event/punjab-health-wellness-expo",
  icoa: "/activities/missions/icoa",
  ajo: "/activities/missions/acharyaji-online",
  yj: "/activities/missions/yogshala-jobs",
  vcl: "/activities/missions/vaidhyashala-clinic",
  blog: "/blog",
};
const aliases: Record<string, string> = { ag: "aviral-ganga", ntf: "ngt-farms", as: "ann-sewa", ayushProvider: "ayush" };
export const serviceCode = (prefix: string) => aliases[prefix] ?? prefix;
export const servicePath = (code: string) => services[serviceCode(code)];
export function supportsCustom(path: string, channel: string, audience: string) {
  const code = Object.keys(services).find((key) => services[key] === path);
  if (!code) return false;
  if (
    channel === "whatsapp" &&
    (code === "ica" || code === "ann-sewa" || code === "blog" ||
      (audience === "team" &&
        ["contact", "support", "member", "volunteer", "csr", "campus", "career", "ayush"].includes(code)))
  )
    return false;
  if (
    audience === "team" &&
    (["tgmy", "katha", "aff", "ihwe"].includes(code) || (channel === "whatsapp" && code === "agritech"))
  )
    return false;
  return !(channel === "whatsapp" && code === "csr" && audience === "visitor");
}

export function teamAddress(override: TemplateOverride | null, fallback: string | string[]) {
  const recipients = override?.values?.notifyEmails?.split(/[,;\s]+/).filter(Boolean);
  return recipients?.length ? recipients : fallback;
}

// Specific edits override service defaults. One explicitly activated custom template
// replaces the wording at this trigger. It never adds a recipient or a second send.
export async function deliveryOverride(key: string, base?: string): Promise<TemplateOverride | null> {
  const primary = await resolveMessageTemplateOverride(key);
  const general = base && base !== key ? await resolveMessageTemplateOverride(base) : null;
  if (key.startsWith("wa.") && (primary?.approvalStatus && primary.approvalStatus !== "approved" || general?.approvalStatus && general.approvalStatus !== "approved")) {
    return { enabled: false, approvalStatus: primary?.approvalStatus === "rejected" || general?.approvalStatus === "rejected" ? "rejected" : "pending" };
  }
  if (primary?.enabled === false || general?.enabled === false) return { enabled: false };
  const specific = Object.fromEntries(Object.entries(primary ?? {}).filter(([, v]) => v !== undefined));
  const result = general ? { ...general, ...specific, values: { ...general.values, ...primary?.values } } : primary;
  const parts = (base || key).split(".");
  const path = servicePath(parts[0] === "careers" ? "career" : parts[1]);
  if (!path || parts[0] === "admin" || key === "wa.careers.otp") return result;
  const channel = key.startsWith("wa.") ? "whatsapp" : "email";
  const audience = /\.(team|staff)(\.|$)/.test(key) ? "team" : "visitor";
  try {
    const doc = await messageTemplatesCollection().findOne(
      { custom: true, bound: true, enabled: true, deletedAt: null, servicePath: path, channel, audience },
      { sort: { updatedAt: -1 } },
    );
  if (doc)
      return {
        enabled: true,
        values: { ...result?.values, ...doc.values },
        body: doc.body,
        opusBody: doc.opusBody,
        campaignName: doc.campaignName,
        params: doc.params,
        approvalStatus: doc.approvalStatus ?? "pending",
        purpose: doc.purpose ?? (doc.category === "MARKETING" ? "marketing" : "transactional"),
      };
  } catch {
    log.warn({ event: "template_binding_unavailable", key });
  }
  return result;
}
