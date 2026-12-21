import { Router } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import type { Config } from "./env.ts";
import type { createAuth } from "./auth.ts";
import { HttpError, parse } from "./http.ts";
import { audit } from "./store.ts";
import {
  whatsAppTemplatesCollection,
  whatsAppNotificationRulesCollection,
  whatsAppMessageLogsCollection,
  whatsAppConsentsCollection,
  emailTemplatesCollection,
  whatsAppTemplatesLive,
  whatsAppNotificationRulesLive,
  emailTemplatesLive,
} from "./whatsappTemplates/store.ts";
import type {
  WhatsAppTemplateDoc,
  WhatsAppNotificationRuleDoc,
  WhatsAppMessageLogDoc,
  WhatsAppConsentDoc,
  EmailTemplateDoc,
} from "./whatsappTemplates/types.ts";
import { media360Configured, listMedia360Templates } from "./whatsapp.ts";
import {
  createWhatsAppTemplateSchema,
  updateWhatsAppTemplateSchema,
  idParamsSchema,
  listQuerySchema,
  createNotificationRuleSchema,
  updateNotificationRuleSchema,
  submitTemplateSchema,
  createMessageLogSchema,
  createConsentSchema,
  createEmailTemplateSchema,
  updateEmailTemplateSchema,
  duplicateTemplateSchema,
  consistencyCheckSchema,
  WhatsAppTemplateStatusSchema,
} from "./whatsappTemplates/validation.ts";

function toObjectId(id: string): ObjectId {
  return new ObjectId(id);
}

function interpolateBody(text: string, exampleValues: Record<string, string>): string {
  return text.replace(/\{\{\s*(\d+)\s*\}\}/g, (_match, slot: string) => {
    const key = `{{${slot}}}`;
    return Object.hasOwn(exampleValues, key) ? exampleValues[key] : key;
  });
}

function buildPreview(template: WhatsAppTemplateDoc): { header?: string; body: string; footer?: string; buttons: Array<{ label: string; type: string; config?: string }> } {
  const body = interpolateBody(template.components.body.text, template.exampleValues);
  const header = template.components.header
    ? interpolateBody(template.components.header.content ?? "", template.exampleValues)
    : undefined;
  const footer = template.components.footer
    ? interpolateBody(template.components.footer.text ?? "", template.exampleValues)
    : undefined;
  const buttons = (template.components.buttons ?? []).map((btn) => {
    let config: string | undefined;
    if (btn.type === "WEBSITE_URL" && btn.url) config = btn.url;
    if (btn.type === "PHONE_NUMBER" && btn.phoneNumber) config = btn.phoneNumber;
    if (btn.type === "FLOW" && btn.flowAction) config = btn.flowAction;
    return { label: btn.label, type: btn.type, config };
  });
  return { header, body, footer, buttons };
}

export async function whatsAppTemplatesIndexes(): Promise<void> {
  await whatsAppTemplatesCollection().createIndex({ deletedAt: 1, updatedAt: -1 });
  await whatsAppTemplatesCollection().createIndex({ service: 1, isActive: 1, metaApprovalStatus: 1 });
  await whatsAppNotificationRulesCollection().createIndex({ deletedAt: 1, updatedAt: -1 });
  await whatsAppNotificationRulesCollection().createIndex({ trigger: 1, recipient: 1, service: 1, isActive: 1 });
  await whatsAppNotificationRulesCollection().createIndex({ templateId: 1 });
  await whatsAppMessageLogsCollection().createIndex({ sentAt: -1 });
  await whatsAppMessageLogsCollection().createIndex({ recipient: 1, sentAt: -1 });
  await whatsAppMessageLogsCollection().createIndex({ templateId: 1, status: 1 });
  await whatsAppConsentsCollection().createIndex({ contact: 1 }, { unique: true });
  await whatsAppConsentsCollection().createIndex({ optOut: 1, consentSource: 1 });
  await emailTemplatesCollection().createIndex({ deletedAt: 1, updatedAt: -1 });
  await emailTemplatesCollection().createIndex({ service: 1, sentTo: 1, isActive: 1 });
}

export function createWhatsAppTemplates(config: Config, auth: ReturnType<typeof createAuth>) {
  const router = Router();

  // ---------- Templates ----------

  router.get("/admin/whatsapp/templates", ...auth.requirePermission("whatsapp.read"), async (req, res) => {
    const { page, limit: limitSize, search, service, category, isActive, status } = parse(listQuerySchema, req.query);
    const filter: Record<string, unknown> = { ...whatsAppTemplatesLive };
    if (search) {
      filter.name = { $regex: search, $options: "i" };
    }
    if (service) filter.service = service;
    if (category) filter.category = category;
    if (isActive !== undefined) filter.isActive = isActive;
    if (status) filter.metaApprovalStatus = status;
    const [items, total] = await Promise.all([
      whatsAppTemplatesCollection()
        .find(filter)
        .sort({ updatedAt: -1 })
        .skip((page - 1) * limitSize)
        .limit(limitSize)
        .toArray(),
      whatsAppTemplatesCollection().countDocuments(filter),
    ]);
    res.json({ success: true, data: items, page, limit: limitSize, total });
  });

  router.post("/admin/whatsapp/templates", ...auth.requirePermission("whatsapp.create"), async (req, res) => {
    const input = parse(createWhatsAppTemplateSchema, req.body);
    const now = new Date();
    const actor = res.locals.actor?.name ?? "Admin";

    // Validate that all {{n}} variables in body have example values
    const bodyVars = input.components.body.variables;
    for (const v of bodyVars) {
      if (!Object.hasOwn(input.exampleValues, v)) {
        throw new HttpError(400, `Missing example value for variable ${v}`);
      }
    }

    // Validate header content for media types
    if (input.components.header && (input.components.header.type === "IMAGE" || input.components.header.type === "VIDEO" || input.components.header.type === "DOCUMENT")) {
      if (!input.components.header.content) {
        throw new HttpError(400, `Header content is required for ${input.components.header.type} type`);
      }
    }

    // Validate button configurations
    for (const btn of input.components.buttons ?? []) {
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

    const doc: WhatsAppTemplateDoc = {
      _id: new ObjectId(),
      name: input.name,
      internalDescription: input.internalDescription ?? undefined,
      service: input.service,
      language: input.language,
      category: input.category,
      version: input.version,
      isActive: input.isActive,
      tags: input.tags,
      components: input.components,
      exampleValues: input.exampleValues,
      variableMapping: input.variableMapping,
      metaTemplateId: null,
      metaApprovalStatus: "DRAFT",
      rejectionReason: null,
      lastSubmittedAt: null,
      qualityRating: null,
      deletedAt: null,
      deletedBy: null,
      createdAt: now,
      updatedAt: now,
      updatedBy: actor,
      versionHistory: [
        {
          version: input.version,
          at: now,
          by: actor,
          snapshot: {
            name: input.name,
            service: input.service,
            language: input.language,
            category: input.category,
            components: input.components,
            exampleValues: input.exampleValues,
            variableMapping: input.variableMapping,
          },
        },
      ],
    };

    await whatsAppTemplatesCollection().insertOne(doc);
    await audit(req, "WHATSAPP_TEMPLATE_CREATED", "whatsapp_template", doc._id.toHexString(), undefined, {
      name: doc.name,
      service: doc.service,
      language: doc.language,
      category: doc.category,
      metaApprovalStatus: doc.metaApprovalStatus,
    });
    res.status(201).json({ success: true, data: doc });
  });

  router.get("/admin/whatsapp/templates/:id", ...auth.requirePermission("whatsapp.read"), async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    const template = await whatsAppTemplatesCollection().findOne({ _id: new ObjectId(id), ...whatsAppTemplatesLive });
    if (!template) throw new HttpError(404, "WhatsApp template not found");
    res.json({ success: true, data: template });
  });

  router.put("/admin/whatsapp/templates/:id", ...auth.requirePermission("whatsapp.update"), async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    const input = parse(updateWhatsAppTemplateSchema, req.body);

    const before = await whatsAppTemplatesCollection().findOne({ _id: new ObjectId(id), ...whatsAppTemplatesLive });
    if (!before) throw new HttpError(404, "WhatsApp template not found");

    const updateFields: Partial<WhatsAppTemplateDoc> = { updatedAt: new Date(), updatedBy: res.locals.actor?.name ?? "Admin" };

    if (input.name !== undefined) updateFields.name = input.name;
    if (input.internalDescription !== undefined) updateFields.internalDescription = input.internalDescription ?? null;
    if (input.service !== undefined) updateFields.service = input.service;
    if (input.language !== undefined) updateFields.language = input.language;
    if (input.category !== undefined) updateFields.category = input.category;
    if (input.version !== undefined) updateFields.version = input.version;
    if (input.isActive !== undefined) updateFields.isActive = input.isActive;
    if (input.tags !== undefined) updateFields.tags = input.tags;
    if (input.components !== undefined) {
      // Validate variables have example values
      if (input.components.body.variables.length > 0) {
        for (const v of input.components.body.variables) {
          const exVals = input.exampleValues ?? before.exampleValues;
          if (!Object.hasOwn(exVals, v)) {
            throw new HttpError(400, `Missing example value for variable ${v}`);
          }
        }
      }
      // Validate button configurations
      for (const btn of input.components.buttons ?? []) {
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
      updateFields.components = input.components;
    }
    if (input.exampleValues !== undefined) updateFields.exampleValues = input.exampleValues;
    if (input.variableMapping !== undefined) updateFields.variableMapping = input.variableMapping;

    // If content changed and template was approved or submitted, reset to DRAFT for re-submission
    const contentChanged = input.components !== undefined || input.language !== undefined || input.category !== undefined;
    if (contentChanged && (before.metaApprovalStatus === "APPROVED" || before.metaApprovalStatus === "SUBMITTED")) {
      updateFields.metaApprovalStatus = "DRAFT";
      updateFields.metaTemplateId = null;
      updateFields.rejectionReason = null;
      updateFields.lastSubmittedAt = null;
      updateFields.qualityRating = null;
    }

    // Track version history on content changes
    let versionPush: Record<string, unknown> | undefined;
    if (contentChanged || input.name !== undefined || input.tags !== undefined || input.isActive !== undefined) {
      const nextVersion = (before.version ?? 1) + 1;
      updateFields.version = nextVersion;
      const snapshot: Record<string, unknown> = {};
      if (input.name !== undefined) snapshot.name = input.name;
      if (input.service !== undefined) snapshot.service = input.service;
      if (input.language !== undefined) snapshot.language = input.language;
      if (input.category !== undefined) snapshot.category = input.category;
      if (input.components !== undefined) snapshot.components = input.components;
      if (input.exampleValues !== undefined) snapshot.exampleValues = input.exampleValues;
      if (input.variableMapping !== undefined) snapshot.variableMapping = input.variableMapping;
      if (input.tags !== undefined) snapshot.tags = input.tags;
      if (input.isActive !== undefined) snapshot.isActive = input.isActive;
      versionPush = {
        versionHistory: {
          $each: [{
            version: nextVersion,
            at: new Date(),
            by: res.locals.actor?.name ?? "Admin",
            snapshot,
          }],
          $slice: -30,
        },
      };
    }

    const update: Record<string, unknown> = { $set: updateFields };
    if (versionPush) update.$push = versionPush;

    const result = await whatsAppTemplatesCollection().findOneAndUpdate(
      { _id: new ObjectId(id), ...whatsAppTemplatesLive },
      update,
      { returnDocument: "after" }
    );
    if (!result) throw new HttpError(404, "WhatsApp template not found");

    await audit(req, "WHATSAPP_TEMPLATE_UPDATED", "whatsapp_template", id, before, {
      name: result.name,
      service: result.service,
      metaApprovalStatus: result.metaApprovalStatus,
      updatedAt: result.updatedAt,
    });
    res.json({ success: true, data: result });
  });

  router.post("/admin/whatsapp/templates/:id/archive", ...auth.requirePermission("whatsapp.archive"), async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    const actorId = res.locals.actor?._id as ObjectId;
    const before = await whatsAppTemplatesCollection().findOne({ _id: new ObjectId(id), ...whatsAppTemplatesLive });
    if (!before) throw new HttpError(404, "WhatsApp template not found");

    const result = await whatsAppTemplatesCollection().findOneAndUpdate(
      { _id: new ObjectId(id), ...whatsAppTemplatesLive },
      { $set: { deletedAt: new Date(), deletedBy: actorId, updatedAt: new Date(), updatedBy: res.locals.actor?.name ?? "Admin" } },
      { returnDocument: "after" }
    );
    if (!result) throw new HttpError(404, "WhatsApp template not found");

    await audit(req, "WHATSAPP_TEMPLATE_ARCHIVED", "whatsapp_template", id, before, { deletedAt: result.deletedAt });
    res.json({ success: true });
  });

  router.post("/admin/whatsapp/templates/:id/restore", ...auth.requirePermission("whatsapp.restore"), async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    const before = await whatsAppTemplatesCollection().findOne({ _id: new ObjectId(id), deletedAt: { $ne: null } });
    if (!before) throw new HttpError(404, "WhatsApp template not found");

    const result = await whatsAppTemplatesCollection().findOneAndUpdate(
      { _id: new ObjectId(id), deletedAt: { $ne: null } },
      { $set: { deletedAt: null, deletedBy: null, updatedAt: new Date(), updatedBy: res.locals.actor?.name ?? "Admin" } },
      { returnDocument: "after" }
    );
    if (!result) throw new HttpError(404, "WhatsApp template not found");

    await audit(req, "WHATSAPP_TEMPLATE_RESTORED", "whatsapp_template", id, before, { deletedAt: result.deletedAt });
    res.json({ success: true });
  });

  router.post("/admin/whatsapp/templates/:id/submit", ...auth.requirePermission("whatsapp.manage"), async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    const input = parse(submitTemplateSchema, req.body);

    const before = await whatsAppTemplatesCollection().findOne({ _id: new ObjectId(id), ...whatsAppTemplatesLive });
    if (!before) throw new HttpError(404, "WhatsApp template not found");

    if (before.metaApprovalStatus === "APPROVED") {
      throw new HttpError(400, "Template is already approved.");
    }

    const now = new Date();
    const actor = res.locals.actor?.name ?? "Admin";

    const updateFields: Partial<WhatsAppTemplateDoc> = {
      metaApprovalStatus: "SUBMITTED",
      lastSubmittedAt: now,
      updatedAt: now,
      updatedBy: actor,
    };
    if (input.language) updateFields.language = input.language;
    if (input.category) updateFields.category = input.category;

    const result = await whatsAppTemplatesCollection().findOneAndUpdate(
      { _id: new ObjectId(id), ...whatsAppTemplatesLive },
      { $set: updateFields },
      { returnDocument: "after" }
    );
    if (!result) throw new HttpError(404, "WhatsApp template not found");

    await audit(req, "WHATSAPP_TEMPLATE_SUBMITTED", "whatsapp_template", id, before, {
      metaApprovalStatus: result.metaApprovalStatus,
      lastSubmittedAt: result.lastSubmittedAt,
      language: result.language,
      category: result.category,
    });
    res.json({ success: true, data: result });
  });

  router.post("/admin/whatsapp/templates/:id/duplicate", ...auth.requirePermission("whatsapp.create"), async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    const input = parse(duplicateTemplateSchema, req.body);
    const now = new Date();
    const actor = res.locals.actor?.name ?? "Admin";

    const before = await whatsAppTemplatesCollection().findOne({ _id: new ObjectId(id), ...whatsAppTemplatesLive });
    if (!before) throw new HttpError(404, "WhatsApp template not found");

    const duplicateName = input.name ?? `${before.name} (Copy)`;
    const doc: WhatsAppTemplateDoc = {
      _id: new ObjectId(),
      name: duplicateName,
      internalDescription: before.internalDescription,
      service: before.service,
      language: before.language,
      category: before.category,
      version: 1,
      isActive: false,
      tags: before.tags,
      components: before.components,
      exampleValues: before.exampleValues,
      variableMapping: before.variableMapping,
      metaTemplateId: null,
      metaApprovalStatus: "DRAFT",
      rejectionReason: null,
      lastSubmittedAt: null,
      qualityRating: null,
      deletedAt: null,
      deletedBy: null,
      createdAt: now,
      updatedAt: now,
      updatedBy: actor,
      versionHistory: [
        {
          version: 1,
          at: now,
          by: actor,
          snapshot: {
            name: duplicateName,
            service: before.service,
            language: before.language,
            category: before.category,
            components: before.components,
            exampleValues: before.exampleValues,
            variableMapping: before.variableMapping,
          },
        },
      ],
    };

    await whatsAppTemplatesCollection().insertOne(doc);
    await audit(req, "WHATSAPP_TEMPLATE_DUPLICATED", "whatsapp_template", doc._id.toHexString(), undefined, {
      name: doc.name,
      service: doc.service,
      sourceTemplateId: id,
    });
    res.status(201).json({ success: true, data: doc });
  });

  router.post("/admin/whatsapp/templates/:id/consistency-check", ...auth.requirePermission("whatsapp.read"), async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    const { templateId } = parse(consistencyCheckSchema, req.body);

    const template = await whatsAppTemplatesCollection().findOne({ _id: new ObjectId(templateId ?? id), ...whatsAppTemplatesLive });
    if (!template) throw new HttpError(404, "WhatsApp template not found");

    const bodyVars = template.components.body.variables;

    const issues: Array<{ field: string; message: string }> = [];

    // Check all {{n}} variables have example values
    for (const v of bodyVars) {
      if (!Object.hasOwn(template.exampleValues, v)) {
        issues.push({ field: `variables.${v}`, message: `Missing example value for variable ${v}` });
      }
    }

    // Check header content for media types
    if (template.components.header && (template.components.header.type === "IMAGE" || template.components.header.type === "VIDEO" || template.components.header.type === "DOCUMENT")) {
      if (!template.components.header.content) {
        issues.push({ field: "header.content", message: `Header content is required for ${template.components.header.type} type` });
      }
    }

    // Check button configurations
    for (const btn of template.components.buttons ?? []) {
      if (btn.type === "WEBSITE_URL" && !btn.url) {
        issues.push({ field: `buttons.${btn.label}`, message: "URL is required for website button" });
      }
      if (btn.type === "PHONE_NUMBER" && !btn.phoneNumber) {
        issues.push({ field: `buttons.${btn.label}`, message: "Phone number is required for call button" });
      }
      if (btn.type === "FLOW" && !btn.flowAction) {
        issues.push({ field: `buttons.${btn.label}`, message: "Flow action is required for WhatsApp Flow button" });
      }
    }

    // Check Media360 consistency if configured
    let media360Consistency: { configured: boolean; matched: boolean | null; providerStatus: string | null; messageDiffers: boolean | null } | null = null;
    if (media360Configured(config) && template.metaTemplateId) {
      const providerTemplates = await listMedia360Templates(config, "admin:consistency-check");
      const match = providerTemplates.find((t: { name?: string; status?: string }) => t.name?.toLowerCase() === template.metaTemplateId!.toLowerCase());
      media360Consistency = {
        configured: true,
        matched: match ? true : false,
        providerStatus: match?.status ?? null,
        messageDiffers: match ? match.status?.toLowerCase() !== "approved" : null,
      };
    }

    res.json({
      success: true,
      data: {
        templateId: template._id.toHexString(),
        name: template.name,
        metaApprovalStatus: template.metaApprovalStatus,
        issues,
        isValid: issues.length === 0,
        media360Consistency,
        variables: bodyVars,
      },
    });
  });

  // ---------- Notification Rules ----------

  router.get("/admin/whatsapp/notification-rules", ...auth.requirePermission("whatsapp.read"), async (req, res) => {
    const { page, limit: limitSize } = parse(listQuerySchema, req.query);
    const filter: Record<string, unknown> = { ...whatsAppNotificationRulesLive };
    const [items, total] = await Promise.all([
      whatsAppNotificationRulesCollection()
        .find(filter)
        .sort({ updatedAt: -1 })
        .skip((page - 1) * limitSize)
        .limit(limitSize)
        .toArray(),
      whatsAppNotificationRulesCollection().countDocuments(filter),
    ]);
    res.json({ success: true, data: items, page, limit: limitSize, total });
  });

  router.post("/admin/whatsapp/notification-rules", ...auth.requirePermission("whatsapp.create"), async (req, res) => {
    const input = parse(createNotificationRuleSchema, req.body);
    const now = new Date();

    const templateExists = await whatsAppTemplatesCollection().findOne({ _id: toObjectId(input.templateId), ...whatsAppTemplatesLive });
    if (!templateExists) throw new HttpError(400, "Referenced WhatsApp template not found");

    const doc: WhatsAppNotificationRuleDoc = {
      _id: new ObjectId(),
      trigger: input.trigger,
      recipient: input.recipient,
      service: input.service,
      templateId: toObjectId(input.templateId),
      isActive: input.isActive,
      deletedAt: null,
      deletedBy: null,
      createdAt: now,
      updatedAt: now,
    };

    await whatsAppNotificationRulesCollection().insertOne(doc);
    await audit(req, "WHATSAPP_NOTIFICATION_RULE_CREATED", "whatsapp_notification_rule", doc._id.toHexString(), undefined, {
      trigger: doc.trigger,
      recipient: doc.recipient,
      service: doc.service,
      templateId: doc.templateId.toHexString(),
    });
    res.status(201).json({ success: true, data: doc });
  });

  router.put("/admin/whatsapp/notification-rules/:id", ...auth.requirePermission("whatsapp.update"), async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    const input = parse(updateNotificationRuleSchema, req.body);

    const before = await whatsAppNotificationRulesCollection().findOne({ _id: new ObjectId(id), ...whatsAppNotificationRulesLive });
    if (!before) throw new HttpError(404, "Notification rule not found");

    const updateFields: Partial<WhatsAppNotificationRuleDoc> = { updatedAt: new Date() };
    if (input.trigger !== undefined) updateFields.trigger = input.trigger;
    if (input.recipient !== undefined) updateFields.recipient = input.recipient;
    if (input.service !== undefined) updateFields.service = input.service;
    if (input.templateId !== undefined) {
      const templateExists = await whatsAppTemplatesCollection().findOne({ _id: toObjectId(input.templateId), ...whatsAppTemplatesLive });
      if (!templateExists) throw new HttpError(400, "Referenced WhatsApp template not found");
      updateFields.templateId = toObjectId(input.templateId);
    }
    if (input.isActive !== undefined) updateFields.isActive = input.isActive;

    const result = await whatsAppNotificationRulesCollection().findOneAndUpdate(
      { _id: new ObjectId(id), ...whatsAppNotificationRulesLive },
      { $set: updateFields },
      { returnDocument: "after" }
    );
    if (!result) throw new HttpError(404, "Notification rule not found");

    await audit(req, "WHATSAPP_NOTIFICATION_RULE_UPDATED", "whatsapp_notification_rule", id, before, {
      trigger: result.trigger,
      recipient: result.recipient,
      isActive: result.isActive,
    });
    res.json({ success: true, data: result });
  });

  router.post("/admin/whatsapp/notification-rules/:id/archive", ...auth.requirePermission("whatsapp.archive"), async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    const actorId = res.locals.actor?._id as ObjectId;
    const before = await whatsAppNotificationRulesCollection().findOne({ _id: new ObjectId(id), ...whatsAppNotificationRulesLive });
    if (!before) throw new HttpError(404, "Notification rule not found");

    await whatsAppNotificationRulesCollection().findOneAndUpdate(
      { _id: new ObjectId(id), ...whatsAppNotificationRulesLive },
      { $set: { deletedAt: new Date(), deletedBy: actorId, updatedAt: new Date() } }
    );
    await audit(req, "WHATSAPP_NOTIFICATION_RULE_ARCHIVED", "whatsapp_notification_rule", id, before);
    res.json({ success: true });
  });

  router.post("/admin/whatsapp/notification-rules/:id/restore", ...auth.requirePermission("whatsapp.restore"), async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    const before = await whatsAppNotificationRulesCollection().findOne({ _id: new ObjectId(id), deletedAt: { $ne: null } });
    if (!before) throw new HttpError(404, "Notification rule not found");

    await whatsAppNotificationRulesCollection().findOneAndUpdate(
      { _id: new ObjectId(id), deletedAt: { $ne: null } },
      { $set: { deletedAt: null, deletedBy: null, updatedAt: new Date() } }
    );
    await audit(req, "WHATSAPP_NOTIFICATION_RULE_RESTORED", "whatsapp_notification_rule", id, before);
    res.json({ success: true });
  });

  // ---------- Email Templates ----------

  router.get("/admin/whatsapp/email-templates", ...auth.requirePermission("whatsapp.read"), async (req, res) => {
    const { page, limit: limitSize, search, service, isActive, sentTo } = parse(listQuerySchema, req.query);
    const filter: Record<string, unknown> = { ...emailTemplatesLive };
    if (search) {
      filter.name = { $regex: search, $options: "i" };
    }
    if (service) filter.service = service;
    if (isActive !== undefined) filter.isActive = isActive;
    if (sentTo) filter.sentTo = sentTo;
    const [items, total] = await Promise.all([
      emailTemplatesCollection()
        .find(filter)
        .sort({ updatedAt: -1 })
        .skip((page - 1) * limitSize)
        .limit(limitSize)
        .toArray(),
      emailTemplatesCollection().countDocuments(filter),
    ]);
    res.json({ success: true, data: items, page, limit: limitSize, total });
  });

  router.post("/admin/whatsapp/email-templates", ...auth.requirePermission("whatsapp.create"), async (req, res) => {
    const input = parse(createEmailTemplateSchema, req.body);
    const now = new Date();
    const actor = res.locals.actor?.name ?? "Admin";

    // Validate that all {{n}} variables in body have example values
    for (const v of input.variables) {
      if (!Object.hasOwn(input.exampleValues, v)) {
        throw new HttpError(400, `Missing example value for variable ${v}`);
      }
    }

    const doc: EmailTemplateDoc = {
      _id: new ObjectId(),
      name: input.name,
      internalDescription: input.internalDescription ?? null,
      service: input.service,
      sentTo: input.sentTo,
      language: input.language,
      subject: input.subject,
      body: input.body,
      variables: input.variables,
      exampleValues: input.exampleValues,
      isActive: input.isActive,
      tags: input.tags,
      version: 1,
      deletedAt: null,
      deletedBy: null,
      createdAt: now,
      updatedAt: now,
      updatedBy: actor,
      versionHistory: [
        {
          version: 1,
          at: now,
          by: actor,
          snapshot: {
            name: input.name,
            service: input.service,
            sentTo: input.sentTo,
            language: input.language,
            subject: input.subject,
            body: input.body,
            variables: input.variables,
            exampleValues: input.exampleValues,
          },
        },
      ],
    };

    await emailTemplatesCollection().insertOne(doc);
    await audit(req, "EMAIL_TEMPLATE_CREATED", "email_template", doc._id.toHexString(), undefined, {
      name: doc.name,
      service: doc.service,
      sentTo: doc.sentTo,
      language: doc.language,
    });
    res.status(201).json({ success: true, data: doc });
  });

  router.get("/admin/whatsapp/email-templates/:id", ...auth.requirePermission("whatsapp.read"), async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    const template = await emailTemplatesCollection().findOne({ _id: new ObjectId(id), ...emailTemplatesLive });
    if (!template) throw new HttpError(404, "Email template not found");
    res.json({ success: true, data: template });
  });

  router.put("/admin/whatsapp/email-templates/:id", ...auth.requirePermission("whatsapp.update"), async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    const input = parse(updateEmailTemplateSchema, req.body);

    const before = await emailTemplatesCollection().findOne({ _id: new ObjectId(id), ...emailTemplatesLive });
    if (!before) throw new HttpError(404, "Email template not found");

    const updateFields: Partial<EmailTemplateDoc> = { updatedAt: new Date(), updatedBy: res.locals.actor?.name ?? "Admin" };

    if (input.name !== undefined) updateFields.name = input.name;
    if (input.internalDescription !== undefined) updateFields.internalDescription = input.internalDescription ?? null;
    if (input.service !== undefined) updateFields.service = input.service;
    if (input.sentTo !== undefined) updateFields.sentTo = input.sentTo;
    if (input.language !== undefined) updateFields.language = input.language;
    if (input.subject !== undefined) updateFields.subject = input.subject;
    if (input.body !== undefined) updateFields.body = input.body;
    if (input.variables !== undefined) {
      for (const v of input.variables) {
        const exVals = input.exampleValues ?? before.exampleValues;
        if (!Object.hasOwn(exVals, v)) {
          throw new HttpError(400, `Missing example value for variable ${v}`);
        }
      }
      updateFields.variables = input.variables;
    }
    if (input.exampleValues !== undefined) updateFields.exampleValues = input.exampleValues;
    if (input.isActive !== undefined) updateFields.isActive = input.isActive;
    if (input.tags !== undefined) updateFields.tags = input.tags;

    // Track version history on content changes
    const emailContentChanged = input.subject !== undefined || input.body !== undefined || input.language !== undefined || input.sentTo !== undefined;
    let emailVersionPush: Record<string, unknown> | undefined;
    if (emailContentChanged || input.name !== undefined || input.tags !== undefined || input.isActive !== undefined) {
      const nextVersion = (before.version ?? 1) + 1;
      updateFields.version = nextVersion;
      const snapshot: Record<string, unknown> = {};
      if (input.name !== undefined) snapshot.name = input.name;
      if (input.service !== undefined) snapshot.service = input.service;
      if (input.sentTo !== undefined) snapshot.sentTo = input.sentTo;
      if (input.language !== undefined) snapshot.language = input.language;
      if (input.subject !== undefined) snapshot.subject = input.subject;
      if (input.body !== undefined) snapshot.body = input.body;
      if (input.variables !== undefined) snapshot.variables = input.variables;
      if (input.exampleValues !== undefined) snapshot.exampleValues = input.exampleValues;
      if (input.tags !== undefined) snapshot.tags = input.tags;
      if (input.isActive !== undefined) snapshot.isActive = input.isActive;
      emailVersionPush = {
        versionHistory: {
          $each: [{
            version: nextVersion,
            at: new Date(),
            by: res.locals.actor?.name ?? "Admin",
            snapshot,
          }],
          $slice: -30,
        },
      };
    }

    const emailUpdate: Record<string, unknown> = { $set: updateFields };
    if (emailVersionPush) emailUpdate.$push = emailVersionPush;

    const result = await emailTemplatesCollection().findOneAndUpdate(
      { _id: new ObjectId(id), ...emailTemplatesLive },
      emailUpdate,
      { returnDocument: "after" }
    );
    if (!result) throw new HttpError(404, "Email template not found");

    await audit(req, "EMAIL_TEMPLATE_UPDATED", "email_template", id, before, {
      name: result.name,
      service: result.service,
      sentTo: result.sentTo,
      updatedAt: result.updatedAt,
    });
    res.json({ success: true, data: result });
  });

  router.post("/admin/whatsapp/email-templates/:id/archive", ...auth.requirePermission("whatsapp.archive"), async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    const actorId = res.locals.actor?._id as ObjectId;
    const before = await emailTemplatesCollection().findOne({ _id: new ObjectId(id), ...emailTemplatesLive });
    if (!before) throw new HttpError(404, "Email template not found");

    const result = await emailTemplatesCollection().findOneAndUpdate(
      { _id: new ObjectId(id), ...emailTemplatesLive },
      { $set: { deletedAt: new Date(), deletedBy: actorId, updatedAt: new Date(), updatedBy: res.locals.actor?.name ?? "Admin" } },
      { returnDocument: "after" }
    );
    if (!result) throw new HttpError(404, "Email template not found");

    await audit(req, "EMAIL_TEMPLATE_ARCHIVED", "email_template", id, before, { deletedAt: result.deletedAt });
    res.json({ success: true });
  });

  router.post("/admin/whatsapp/email-templates/:id/restore", ...auth.requirePermission("whatsapp.restore"), async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    const before = await emailTemplatesCollection().findOne({ _id: new ObjectId(id), deletedAt: { $ne: null } });
    if (!before) throw new HttpError(404, "Email template not found");

    const result = await emailTemplatesCollection().findOneAndUpdate(
      { _id: new ObjectId(id), deletedAt: { $ne: null } },
      { $set: { deletedAt: null, deletedBy: null, updatedAt: new Date(), updatedBy: res.locals.actor?.name ?? "Admin" } },
      { returnDocument: "after" }
    );
    if (!result) throw new HttpError(404, "Email template not found");

    await audit(req, "EMAIL_TEMPLATE_RESTORED", "email_template", id, before, { deletedAt: result.deletedAt });
    res.json({ success: true });
  });

  router.post("/admin/whatsapp/email-templates/:id/duplicate", ...auth.requirePermission("whatsapp.create"), async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    const input = parse(duplicateTemplateSchema, req.body);
    const now = new Date();
    const actor = res.locals.actor?.name ?? "Admin";

    const before = await emailTemplatesCollection().findOne({ _id: new ObjectId(id), ...emailTemplatesLive });
    if (!before) throw new HttpError(404, "Email template not found");

    const emailDuplicateName = input.name ?? `${before.name} (Copy)`;
    const doc: EmailTemplateDoc = {
      _id: new ObjectId(),
      name: emailDuplicateName,
      internalDescription: before.internalDescription,
      service: before.service,
      sentTo: before.sentTo,
      language: before.language,
      subject: before.subject,
      body: before.body,
      variables: before.variables,
      exampleValues: before.exampleValues,
      isActive: false,
      tags: before.tags,
      version: 1,
      deletedAt: null,
      deletedBy: null,
      createdAt: now,
      updatedAt: now,
      updatedBy: actor,
      versionHistory: [
        {
          version: 1,
          at: now,
          by: actor,
          snapshot: {
            name: emailDuplicateName,
            service: before.service,
            sentTo: before.sentTo,
            language: before.language,
            subject: before.subject,
            body: before.body,
            variables: before.variables,
            exampleValues: before.exampleValues,
          },
        },
      ],
    };

    await emailTemplatesCollection().insertOne(doc);
    await audit(req, "EMAIL_TEMPLATE_DUPLICATED", "email_template", doc._id.toHexString(), undefined, {
      name: doc.name,
      service: doc.service,
      sourceTemplateId: id,
    });
    res.status(201).json({ success: true, data: doc });
  });

  router.post("/admin/whatsapp/email-templates/:id/preview", ...auth.requirePermission("whatsapp.read"), async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    const { exampleValues } = parse(z.strictObject({ exampleValues: z.record(z.string(), z.string().max(500)).default({}) }), req.body);

    const template = await emailTemplatesCollection().findOne({ _id: new ObjectId(id), ...emailTemplatesLive });
    if (!template) throw new HttpError(404, "Email template not found");

    const mergedExampleValues = { ...template.exampleValues, ...exampleValues };
    const subject = interpolateBody(template.subject, mergedExampleValues);
    const body = interpolateBody(template.body, mergedExampleValues);

    res.json({ success: true, data: { templateId: id, subject, body, exampleValues: mergedExampleValues } });
  });

  // ---------- Message Logs ----------

  router.get("/admin/whatsapp/message-logs", ...auth.requirePermission("whatsapp.read"), async (req, res) => {
    const { page, limit: limitSize } = parse(listQuerySchema, req.query);
    const [items, total] = await Promise.all([
      whatsAppMessageLogsCollection()
        .find({})
        .sort({ sentAt: -1 })
        .skip((page - 1) * limitSize)
        .limit(limitSize)
        .toArray(),
      whatsAppMessageLogsCollection().countDocuments({}),
    ]);
    res.json({ success: true, data: items, page, limit: limitSize, total });
  });

  router.post("/admin/whatsapp/message-logs", ...auth.requirePermission("whatsapp.create"), async (req, res) => {
    const input = parse(createMessageLogSchema, req.body);
    const now = new Date();

    const templateExists = await whatsAppTemplatesCollection().findOne({ _id: toObjectId(input.templateId), ...whatsAppTemplatesLive });
    if (!templateExists) throw new HttpError(400, "Referenced WhatsApp template not found");

    const doc: WhatsAppMessageLogDoc = {
      _id: new ObjectId(),
      recipient: input.recipient,
      templateId: toObjectId(input.templateId),
      notificationRuleId: input.notificationRuleId ? toObjectId(input.notificationRuleId) : null,
      messageId: input.messageId ?? null,
      status: input.status,
      error: input.error ?? null,
      sentAt: now,
    };

    await whatsAppMessageLogsCollection().insertOne(doc);
    res.status(201).json({ success: true, data: doc });
  });

  // ---------- Consents ----------

  router.post("/admin/whatsapp/consents", ...auth.requirePermission("whatsapp.create"), async (req, res) => {
    const input = parse(createConsentSchema, req.body);
    const now = new Date();

    const existing = await whatsAppConsentsCollection().findOne({ contact: input.contact });
    if (existing) {
      const result = await whatsAppConsentsCollection().findOneAndUpdate(
        { contact: input.contact },
        {
          $set: {
            consentSource: input.consentSource,
            consentTimestamp: now,
            optOut: input.optOut,
            unsubscribeKeyword: input.unsubscribeKeyword,
            updatedAt: now,
          },
        },
        { returnDocument: "after" }
      );
      res.json({ success: true, data: result });
      return;
    }

    const doc: WhatsAppConsentDoc = {
      _id: new ObjectId(),
      contact: input.contact,
      consentSource: input.consentSource,
      consentTimestamp: now,
      optOut: input.optOut,
      unsubscribeKeyword: input.unsubscribeKeyword,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    };

    await whatsAppConsentsCollection().insertOne(doc);
    res.status(201).json({ success: true, data: doc });
  });

  // ---------- Preview ----------

  router.post("/admin/whatsapp/templates/:id/preview", ...auth.requirePermission("whatsapp.read"), async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    const { exampleValues } = parse(z.strictObject({ exampleValues: z.record(z.string(), z.string().max(500)).default({}) }), req.body);

    const template = await whatsAppTemplatesCollection().findOne({ _id: new ObjectId(id), ...whatsAppTemplatesLive });
    if (!template) throw new HttpError(404, "WhatsApp template not found");

    const mergedExampleValues = { ...template.exampleValues, ...exampleValues };
    const preview = buildPreview({ ...template, exampleValues: mergedExampleValues });

    res.json({ success: true, data: { templateId: id, preview, exampleValues: mergedExampleValues } });
  });

  // ---------- Meta approval status update ----------

  router.post("/admin/whatsapp/templates/:id/meta-status", ...auth.requirePermission("whatsapp.manage"), async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    const input = parse(
      z.strictObject({
        metaTemplateId: z.string().trim().max(100).optional(),
        metaApprovalStatus: WhatsAppTemplateStatusSchema,
        rejectionReason: z.string().trim().max(500).optional(),
        qualityRating: z.string().trim().max(50).optional(),
      }),
      req.body
    );

    const before = await whatsAppTemplatesCollection().findOne({ _id: new ObjectId(id), ...whatsAppTemplatesLive });
    if (!before) throw new HttpError(404, "WhatsApp template not found");

    const updateFields: Partial<WhatsAppTemplateDoc> = {
      metaApprovalStatus: input.metaApprovalStatus,
      updatedAt: new Date(),
      updatedBy: res.locals.actor?.name ?? "Admin",
    };
    if (input.metaTemplateId !== undefined) updateFields.metaTemplateId = input.metaTemplateId;
    if (input.rejectionReason !== undefined) updateFields.rejectionReason = input.rejectionReason ?? null;
    if (input.qualityRating !== undefined) updateFields.qualityRating = input.qualityRating;
    if (input.metaApprovalStatus === "APPROVED") updateFields.lastSubmittedAt = null;

    const result = await whatsAppTemplatesCollection().findOneAndUpdate(
      { _id: new ObjectId(id), ...whatsAppTemplatesLive },
      { $set: updateFields },
      { returnDocument: "after" }
    );
    if (!result) throw new HttpError(404, "WhatsApp template not found");

    await audit(req, "WHATSAPP_TEMPLATE_META_STATUS_UPDATED", "whatsapp_template", id, before, {
      metaApprovalStatus: result.metaApprovalStatus,
      metaTemplateId: result.metaTemplateId,
      rejectionReason: result.rejectionReason,
      qualityRating: result.qualityRating,
    });
    res.json({ success: true, data: result });
  });

  return router;
}
