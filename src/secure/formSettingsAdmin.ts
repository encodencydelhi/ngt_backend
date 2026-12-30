// Admin → Form Settings of the Arogya Film Festival, Ayush Mitra, ICOA and AcharyaJiOnline.com: when their registration
// forms open and close, and the fee (rules in src/secure/formSettings.ts). Saving needs the
// authenticator code, like the TGMY event settings.
import { Router } from "express";
import { z } from "zod";
import type { Permission, createAuth } from "./auth.ts";
import type { Config } from "./env.ts";
import { pausedFeeMessages } from "./feeWording.ts";
import { FORMS, clearFormSettingsCache, formModes, formRule, formSettingsCollection, formStatus, savedSchedules, windowState, type FormKey } from "./formSettings.ts";
import { festivalWindow } from "./festivalIntake.ts";
import { HttpError, parse } from "./http.ts";
import { razorpay } from "./razorpay.ts";
import { siteSettings } from "./siteSettings.ts";
import { audit } from "./store.ts";
import { istDateTime } from "./tgmy/settings.ts";

/** The forms are submissions of these modules; the same people manage them */
const GROUPS = { "film-festival": "contact", "ayush-mitra": "ayushProvider", icoa: "contact", "acharyaji-online": "contact" } as const;
type Group = keyof typeof GROUPS;
const keys = Object.keys(FORMS) as FormKey[];
const formsOf = (group: Group) => keys.filter(key => FORMS[key].group === group);

const optionalTime = z.literal("").or(istDateTime);
const body = z.strictObject({
  mode: z.enum(formModes), opensAt: optionalTime, closesAt: optionalTime,
  feeRupees: z.number().int().min(1).max(100_000).optional(), version: z.number().int().min(0),
}).superRefine((value, ctx) => {
  if (value.opensAt && value.closesAt && value.closesAt <= value.opensAt) ctx.addIssue({ code: "custom", path: ["closesAt"], message: "Closing must be after opening" });
});

export function createFormSettings(config: Config, auth: ReturnType<typeof createAuth>) {
  const router = Router();

  async function show(key: FormKey) {
    const rule = formRule(key), saved = (await savedSchedules()).get(key);
    const page = rule.section && await festivalWindow(rule.section);
    const opensAt = saved?.opensAt ?? page?.opensAt.slice(0, 16) ?? "", closesAt = saved?.closesAt ?? page?.closesAt.slice(0, 16) ?? "";
    const mode = saved?.mode ?? "auto";
    const switches = (await siteSettings(config)).forms;
    const feeRupees = rule.feeRupees && (saved?.feeRupees ?? rule.feeRupees);
    return {
      key, label: rule.label, note: rule.note, mode, opensAt, closesAt, version: saved?.version ?? 0,
      state: page ? windowState(mode, page.opensAt, page.closesAt) : (await formStatus(key as Parameters<typeof formStatus>[0])).state,
      ...(feeRupees && { feeRupees, pausedMessages: await pausedFeeMessages(config, key, feeRupees) }),
      // Another switch keeps the form closed whatever is chosen here
      closedBy: page?.off ? "page" : !switches[key === "ayushProvider" ? "ayushProvider" : "contact"] ? "settings" : "",
    };
  }
  const showGroup = async (group: Group) => ({ forms: await Promise.all(formsOf(group).map(show)), onlinePayment: razorpay(config).configured });

  for (const group of Object.keys(GROUPS) as Group[]) {
    const permission = (action: "read" | "manage"): Permission => `${GROUPS[group]}.${action}`;
    const path = "/form-settings/admin/" + group;

    router.get(path, ...auth.requirePermission(permission("read")), async (req, res) => {
      parse(z.strictObject({}), req.query);
      res.json(await showGroup(group));
    });

    router.put(path + "/:form", ...auth.requirePermission(permission("manage"), true), async (req, res) => {
      parse(z.strictObject({}), req.query);
      const { form } = parse(z.strictObject({ form: z.enum(formsOf(group)) }), req.params);
      const { version, feeRupees, ...schedule } = parse(body, req.body);
      const rule = formRule(form);
      if (feeRupees !== undefined && !rule.feeRupees) throw new HttpError(400, "This form has no fee");
      clearFormSettingsCache();
      const before = await show(form);
      const fields = { ...schedule, ...(feeRupees !== undefined && { feeRupees }) };
      try {
        const result = await formSettingsCollection().updateOne({ _id: form, version },
          { $set: { ...fields, version: version + 1, updatedAt: new Date(), updatedBy: res.locals.actor._id } }, { upsert: version === 0 });
        if (!result.modifiedCount && !result.upsertedCount) throw new HttpError(409, "Settings changed. Reload before saving.");
      } catch (error) {
        if (error && typeof error === "object" && "code" in error && error.code === 11000) throw new HttpError(409, "Settings changed. Reload before saving.");
        throw error;
      }
      clearFormSettingsCache();
      await audit(req, "FORM_SETTINGS_UPDATED", "form_settings", form,
        { mode: before.mode, opensAt: before.opensAt, closesAt: before.closesAt, feeRupees: before.feeRupees }, fields);
      res.json(await showGroup(group));
    });
  }
  return router;
}
