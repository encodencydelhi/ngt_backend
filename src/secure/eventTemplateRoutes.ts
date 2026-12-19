import { deliveryOverride } from "./messageTemplates/store.ts";
import { applyEmail } from "./messageTemplates/render.ts";
import { whatsappText } from "./messageTemplates/delivery.ts";
import { Router } from "express";
import { z } from "zod";
import type { createAuth } from "./auth.ts";
import { renderEmail } from "./emailLayout.ts";
import { eventMessageList, isEventMessageId, sampleEventMessage } from "./eventMessages.ts";
import { HttpError, parse } from "./http.ts";

export function createEventTemplateRoutes(auth: ReturnType<typeof createAuth>) {
  const router = Router();
  const empty = z.strictObject({});
  router.get("/admin/event-templates", ...auth.requirePermission("enquiry.update"), async (req, res) => {
    parse(empty, req.query);
    res.json(eventMessageList());
  });
  router.get("/admin/event-templates/:id/preview", ...auth.requirePermission("enquiry.update"), async (req, res) => {
    parse(empty, req.query);
    const { id } = parse(z.strictObject({ id: z.string().max(20) }), req.params);
    if (!isEventMessageId(id)) throw new HttpError(404, "Event template not found");
    const sample = sampleEventMessage(id);
    const key = "wa."+id.toLowerCase()+".visitor";
    const [email,wa]=await Promise.all([deliveryOverride(sample.letter.templateKey!,"website.aff.visitor"),deliveryOverride(key,"wa.aff.visitor")]);
    const letter = applyEmail(sample.letter,email?.values);
    const whatsapp = whatsappText({key,vars:letter.templateVars!,override:wa},sample.whatsapp);
    const { html, text } = renderEmail(letter.spec, "download");
    res.json({ subject: letter.subject, html, text, whatsapp, whatsappApprovalStatus: wa?.approvalStatus ?? "approved" });
  });
  return router;
}
