/*
 * The chatbot's WhatsApp messages go through the backend's managed delivery (src/secure/messageTemplates/delivery.ts), which
 * checks each template's approval (Admin → Message Templates). Only templates in that catalog are used: the verification code
 * and the team alert. The chatbot has no approved visitor template yet, so its visitor messages are not sent.
 */
import type { Config } from "../../secure/env.ts";
import { sendManaged } from "../../secure/messageTemplates/delivery.ts";
import { otpWhatsApp } from "../../secure/whatsappMessages.ts";
import { logger } from "../utils/logger.ts";

let bound: Config | undefined;
export const bindConfig = (config: Config) => {
  bound = config;
};

/** Indian 10-digit numbers get the 91 country code (a stray leading 0 is dropped first); anything else is sent as digits only. */
export const toWhatsAppNumber = (phone: string): string => {
  let digits = phone.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return digits.length === 10 ? `91${digits}` : digits;
};

export const sendOtpWhatsApp = async (phone: string, code: string): Promise<boolean> =>
  bound ? sendManaged(bound, phone, otpWhatsApp(code), "chatbot-otp", "wa.careers.otp", { otp: code }) : false;

/** No visitor message of the chatbot is in the catalog yet: nothing may be offered to visitors on WhatsApp (chat.packages) */
export const VISITOR_WHATSAPP: boolean = false;

// The messages that go to the team, by their source
const TEAM_SOURCE = /(?:-admin|-alert)$/;

/** Sends a team message as the approved team alert. Returns false instead of throwing; a visitor message is not sent (above). */
export const sendWhatsAppTemplate = async (opts: {
  campaignName: string;
  phone: string;
  userName: string;
  templateParams: string[];
  source: string;
  opusText?: string;
}): Promise<boolean> => {
  if (!bound || !opts.opusText) return false;
  if (!TEAM_SOURCE.test(opts.source)) {
    logger.info(`WhatsApp "${opts.source}" not sent: it has no approved visitor template in the catalog`);
    return false;
  }
  return sendManaged(bound, opts.phone, opts.opusText, opts.source, "wa.admin.alert", { message: opts.opusText });
};
