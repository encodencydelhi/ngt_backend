import { createHmac } from "node:crypto";
import express, { Router } from "express";
import { z } from "zod";
import { compareSecret, sha256 } from "./crypto.ts";
import type { Config } from "./env.ts";
import { HttpError, parse } from "./http.ts";
import { log } from "./log.ts";
import { database } from "./store.ts";

interface DeliveryEvent {
  _id: string;
  provider: string;
  status: string;
  recipientHash?: string;
  errorCode?: string;
  receivedAt: Date;
}

interface EmailSuppression {
  _id: string;
  reason: "bounce" | "complaint" | "unsubscribe";
  detail?: string;
  createdAt: Date;
  updatedAt: Date;
}

const deliveryEvents = () => database().collection<DeliveryEvent>("ngt_messaging_delivery_events");
export const emailSuppressions = () => database().collection<EmailSuppression>("ngt_email_suppressions");

export async function deliveryWebhookIndexes() {
  await Promise.all([
    deliveryEvents().createIndex({ receivedAt: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60 }),
    emailSuppressions().createIndex({ updatedAt: -1 }),
  ]);
}

function hmacHex(secret: string, body: Buffer): string {
  return createHmac("sha256", secret).update(body).digest("hex");
}

function verifyRawSignature(secret: string | undefined, body: unknown, header: string | undefined) {
  if (!secret) throw new HttpError(503, "Webhook verification not configured");
  if (!Buffer.isBuffer(body) || !header) throw new HttpError(401, "Invalid webhook signature");
  const normalized = header.replace(/^sha256=/i, "").trim().toLowerCase();
  if (!/^[\da-f]{64}$/.test(normalized) || !compareSecret(hmacHex(secret, body), normalized)) {
    throw new HttpError(401, "Invalid webhook signature");
  }
}

export function unsubscribeSignature(key: string, email: string): string {
  return createHmac("sha256", key).update("unsub:" + email.trim().toLowerCase()).digest("hex");
}

export async function recordEmailSuppression(email: string, reason: EmailSuppression["reason"], detail?: string) {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return;
  const now = new Date();
  try {
    await emailSuppressions().updateOne(
      { _id: sha256(normalized), ...(reason === "unsubscribe" && { reason: { $nin: ["bounce", "complaint"] } }) },
      {
        $setOnInsert: { createdAt: now },
        $set: { reason, ...(detail && { detail: detail.slice(0, 200) }), updatedAt: now },
      },
      { upsert: true },
    );
  } catch (error) {
    // An unsubscribe must never overwrite an existing bounce or complaint.
    if (!(reason === "unsubscribe" && error && typeof error === "object" && "code" in error && error.code === 11000)) throw error;
  }
}

export function createDeliveryWebhooks(config: Config) {
  const webhookRouter = Router();

  webhookRouter.get("/callbacks/messaging/delivery", (req, res) => {
    const mode = req.query["hub.mode"];
    const token = req.query["hub.verify_token"];
    const challenge = req.query["hub.challenge"];
    if (
      mode === "subscribe"
      && typeof token === "string"
      && typeof challenge === "string"
      && config.MESSAGING_WEBHOOK_VERIFY_TOKEN
      && compareSecret(config.MESSAGING_WEBHOOK_VERIFY_TOKEN, token)
    ) {
      res.status(200).type("text/plain").send(challenge);
      return;
    }
    throw new HttpError(403, "Webhook verification failed");
  });

  webhookRouter.post("/callbacks/messaging/delivery", express.raw({ type: "application/json", limit: "100kb" }), async (req, res) => {
    const sig = req.get("X-Hub-Signature-256") ?? req.get("X-Webhook-Signature");
    verifyRawSignature(config.MESSAGING_WEBHOOK_SECRET, req.body, sig);
    let payload: unknown;
    try {
      payload = JSON.parse((req.body as Buffer).toString("utf8"));
    } catch {
      throw new HttpError(400, "Invalid JSON payload");
    }

    const parsed = parse(z.object({
      provider: z.string().max(40).default("meta"),
      messageId: z.string().max(120).optional(),
      status: z.string().max(40).optional(),
      recipient: z.string().max(40).optional(),
      errorCode: z.string().max(40).optional(),
      entry: z.array(z.object({
        changes: z.array(z.object({
          value: z.object({
            statuses: z.array(z.object({
              id: z.string().max(120),
              status: z.string().max(40),
              recipient_id: z.string().max(40).optional(),
              errors: z.array(z.object({ code: z.union([z.string(), z.number()]).optional() })).optional(),
            })).optional(),
          }).optional(),
        })).optional(),
      })).optional(),
    }), payload);

    const items: DeliveryEvent[] = [];
    const now = new Date();
    if (parsed.entry?.length) {
      for (const entry of parsed.entry) {
        for (const change of entry.changes ?? []) {
          for (const st of change.value?.statuses ?? []) {
            items.push({
              _id: `${st.id}:${st.status}`,
              provider: "meta",
              status: st.status,
              ...(st.recipient_id && { recipientHash: sha256(st.recipient_id) }),
              ...(st.errors?.[0]?.code !== undefined && { errorCode: String(st.errors[0].code) }),
              receivedAt: now,
            });
          }
        }
      }
    } else if (parsed.messageId && parsed.status) {
      items.push({
        _id: `${parsed.messageId}:${parsed.status}`,
        provider: parsed.provider,
        status: parsed.status,
        ...(parsed.recipient && { recipientHash: sha256(parsed.recipient) }),
        ...(parsed.errorCode && { errorCode: parsed.errorCode }),
        receivedAt: now,
      });
    }

    for (const item of items) {
      await deliveryEvents().updateOne({ _id: item._id }, { $setOnInsert: item }, { upsert: true }).catch(() => {});
    }
    log.info({ event: "messaging_delivery_webhook", count: items.length });
    res.sendStatus(204);
  });

  webhookRouter.post("/callbacks/email/bounce", express.raw({ type: "application/json", limit: "100kb" }), async (req, res) => {
    verifyRawSignature(config.EMAIL_BOUNCE_WEBHOOK_SECRET, req.body, req.get("X-Webhook-Signature"));
    let payload: unknown;
    try {
      payload = JSON.parse((req.body as Buffer).toString("utf8"));
    } catch {
      throw new HttpError(400, "Invalid JSON payload");
    }
    const data = parse(z.object({
      event: z.enum(["bounce", "complaint"]).default("bounce"),
      email: z.string().email().max(200),
      reason: z.string().max(200).optional(),
    }), payload);
    await recordEmailSuppression(data.email, data.event, data.reason);
    log.warn({ event: "email_bounce_recorded", kind: data.event });
    res.sendStatus(204);
  });

  const unsubRouter = Router();
  const handleUnsubscribe = async (emailRaw: unknown, sigRaw: unknown) => {
    const email = parse(z.string().email().max(200), emailRaw).trim().toLowerCase();
    const sig = parse(z.string().regex(/^[\da-f]{64}$/i), sigRaw).toLowerCase();
    if (!compareSecret(unsubscribeSignature(config.ACCESS_TOKEN_KEY, email), sig)) {
      throw new HttpError(403, "Invalid unsubscribe link");
    }
    await recordEmailSuppression(email, "unsubscribe");
  };

  unsubRouter.get("/notifications/unsubscribe", async (req, res) => {
    await handleUnsubscribe(req.query.email, req.query.sig);
    res.status(200).type("text/plain").send("You have been unsubscribed from non-essential emails.");
  });
  unsubRouter.post("/notifications/unsubscribe", async (req, res) => {
    const email = req.query.email ?? (req.body as Record<string, unknown> | undefined)?.email;
    const sig = req.query.sig ?? (req.body as Record<string, unknown> | undefined)?.sig;
    await handleUnsubscribe(email, sig);
    res.status(200).json({ success: true });
  });

  return { webhookRouter, unsubRouter };
}
