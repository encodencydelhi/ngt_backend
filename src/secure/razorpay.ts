// Razorpay client for the Ayush Mitra registration fee. Donations keep their own client in donations.ts; both use
// the Trust's Razorpay account (RAZORPAY_* settings) but nothing else is shared: orders, payment records, receipts and
// webhooks are separate.
import { createHmac } from "node:crypto";
import { z } from "zod";
import type { Config } from "./env.ts";
import { HttpError } from "./http.ts";

export const hmac = (secret: string, payload: string | Buffer) => createHmac("sha256", secret).update(payload).digest("hex");

export const razorpayPayment = z.object({
  id: z.string(), order_id: z.string().nullable().optional(), amount: z.number().int(), currency: z.string(), status: z.string(),
  created_at: z.number().int(), method: z.string().optional(),
});

export function razorpay(config: Config) {
  const configured = Boolean(config.RAZORPAY_API_ORIGIN && config.RAZORPAY_KEY_ID && config.RAZORPAY_KEY_SECRET && config.RAZORPAY_WEBHOOK_SECRET);
  async function call<T>(endpoint: string, schema: z.ZodType<T>, payload?: Record<string, unknown>): Promise<T> {
    if (!configured) throw new HttpError(503, "Online payment not available");
    try {
      const reply = await fetch(config.RAZORPAY_API_ORIGIN + "/v1" + endpoint, {
        method: payload ? "POST" : "GET", redirect: "error", signal: AbortSignal.timeout(10_000),
        headers: { Authorization: "Basic " + Buffer.from(config.RAZORPAY_KEY_ID + ":" + config.RAZORPAY_KEY_SECRET).toString("base64"), "Content-Type": "application/json" },
        body: payload ? JSON.stringify(payload) : undefined,
      });
      if (!reply.ok) throw new Error("Payment provider error");
      return schema.parse(await reply.json());
    } catch {
      throw new HttpError(503, "Payment provider temporarily unavailable");
    }
  }
  return { configured, call };
}
