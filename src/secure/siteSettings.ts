import { Router } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import type { Config } from "./env.ts";
import type { createAuth } from "./auth.ts";
import { HttpError, parse } from "./http.ts";
import { email, text } from "./validation.ts";
import { audit, database } from "./store.ts";

// Site-wide switches the admin can change without a deployment: contact details shown to visitors,
// which website forms accept submissions, and which notifications go out.
const flag = z.boolean();
// Actions that ask for a fresh authenticator code after login. Login itself and saving settings always need a code.
export const stepUpActions = ["exportData", "offlineDonation", "editDonation", "refund", "viewPan", "restoreForms"] as const;
export type StepUpAction = typeof stepUpActions[number];
const phoneText = text(0, 30).refine(value => value === "" || /^\+?[\d\s()-]{8,20}$/.test(value), "Use a valid phone number");
export const siteSettingsSchema = z.strictObject({
  general: z.strictObject({
    siteName: text(2, 100),
    helplineNumber: phoneText,
    whatsappNumber: phoneText,
    supportEmail: z.literal("").or(email),
    address: text(0, 300),
  }),
  forms: z.strictObject({ turnstile: flag, contact: flag, csr: flag, support: flag, volunteer: flag, member: flag, campus: flag, career: flag, ayush: flag, ayushProvider: flag, tgmy: flag, tgmyEnquiry: flag, tgmyUpdate: flag, kathaUpdate: flag, kathaHosting: flag, kathaSewa: flag }),
  notifications: z.strictObject({ teamEmail: flag, teamWhatsApp: flag, visitorEmail: flag, visitorWhatsApp: flag }),
  security: z.strictObject({ exportData: flag, offlineDonation: flag, editDonation: flag, refund: flag, viewPan: flag, restoreForms: flag }),
  version: z.number().int().min(0),
});
export type SiteSettings = z.infer<typeof siteSettingsSchema>;
type StoredSettings = Omit<SiteSettings, "version"> & { _id: string; version: number; updatedAt: Date; updatedBy: ObjectId };

const collection = () => database().collection<StoredSettings>("ngt_site_settings");
const empty = z.strictObject({});
const cacheMs = 15_000;
let cached: { value: SiteSettings; until: number } | undefined;

export function defaultSiteSettings(config: Pick<Config, "WHATSAPP_CONTACT_PHONE">): SiteSettings {
  return {
    general: { siteName: "Namo Gange Trust", helplineNumber: config.WHATSAPP_CONTACT_PHONE ?? "", whatsappNumber: config.WHATSAPP_CONTACT_PHONE ?? "",
      supportEmail: "info@namogange.org", address: "" },
    forms: { turnstile: true, contact: true, csr: true, support: true, volunteer: true, member: true, campus: true, career: true, ayush: true, ayushProvider: true, tgmy: true, tgmyEnquiry: true, tgmyUpdate: true, kathaUpdate: true, kathaHosting: true, kathaSewa: true },
    notifications: { teamEmail: true, teamWhatsApp: true, visitorEmail: true, visitorWhatsApp: true },
    security: { exportData: true, offlineDonation: true, editDonation: true, refund: true, viewPan: true, restoreForms: true },
    version: 0,
  };
}

// Read on every submission and payment, so it is cached briefly; a save in this process clears the cache at once.
export async function siteSettings(config: Pick<Config, "WHATSAPP_CONTACT_PHONE">): Promise<SiteSettings> {
  if (cached && cached.until > Date.now()) return cached.value;
  const defaults = defaultSiteSettings(config);
  const saved = await collection().findOne({ _id: "site" });
  const value: SiteSettings = saved
    ? { general: { ...defaults.general, ...saved.general }, forms: { ...defaults.forms, ...saved.forms },
      notifications: { ...defaults.notifications, ...saved.notifications }, security: { ...defaults.security, ...saved.security }, version: saved.version }
    : defaults;
  cached = { value, until: Date.now() + cacheMs };
  return value;
}

export function clearSiteSettingsCache() { cached = undefined; }

// Number printed at the end of visitor WhatsApp messages.
export function contactPhone(settings: SiteSettings, config: Pick<Config, "WHATSAPP_CONTACT_PHONE">) {
  return settings.general.whatsappNumber || settings.general.helplineNumber || config.WHATSAPP_CONTACT_PHONE;
}

export function createSiteSettings(config: Config, auth: ReturnType<typeof createAuth>) {
  const router = Router();

  // What the public website needs: contact details and which forms are open. Nothing internal.
  router.get("/settings/public", async (req, res) => {
    parse(empty, req.query);
    const { general, forms } = await siteSettings(config);
    res.set("Cache-Control", "public, max-age=30").json({ general, forms });
  });

  router.get("/settings/admin", ...auth.requirePermission("settings.read"), async (req, res) => {
    parse(empty, req.query);
    res.json(await siteSettings(config));
  });

  router.put("/settings/admin", ...auth.requirePermission("settings.manage", true), async (req, res) => {
    parse(empty, req.query);
    const { version, ...fields } = parse(siteSettingsSchema, req.body);
    clearSiteSettingsCache();
    const previous = await siteSettings(config);
    try {
      const result = await collection().updateOne({ _id: "site", version },
        { $set: { ...fields, version: version + 1, updatedAt: new Date(), updatedBy: res.locals.actor._id } }, { upsert: version === 0 });
      if (!result.modifiedCount && !result.upsertedCount) throw new HttpError(409, "Settings changed. Reload before saving.");
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === 11000) throw new HttpError(409, "Settings changed. Reload before saving.");
      throw error;
    }
    clearSiteSettingsCache();
    const { version: _previousVersion, ...before } = previous;
    await audit(req, "SITE_SETTINGS_UPDATED", "site_settings", "site", before, fields);
    res.json(await siteSettings(config));
  });

  return { router };
}
