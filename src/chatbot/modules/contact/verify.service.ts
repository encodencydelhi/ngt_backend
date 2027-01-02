import crypto from "node:crypto";
import Otp from "../../models/contact/otp.model.ts";
import { archive } from "../../models/softDelete.ts";
import { env } from "../../config/env.ts";
import { sendOtpWhatsApp } from "../../services/whatsapp.service.ts";

// How long a verified OTP stays valid as proof of ownership for a later step of the chat
const VERIFIED_OTP_TTL_MS = 2 * 60 * 60 * 1000;
// Wrong codes allowed against one OTP; then it is thrown away and a new one must be asked for
const MAX_WRONG_TRIES = 5;
const TOO_MANY = "Too many wrong codes. Please ask for a new OTP.";

const hashOf = (phone: string, code: string) => crypto.createHmac("sha256", env.ACCESS_TOKEN_SECRET).update(`chat-otp:${phone}:${code}`).digest("hex");

/** A wrong code for this phone, counted on its live OTP(s). True when they were thrown away, so codes can't be guessed in turn. */
async function countWrongTry(phone: string): Promise<boolean> {
  const live = { phone, isVerified: false, expiresAt: { $gt: new Date() } };
  await Otp.updateMany(live, { $inc: { attempts: 1 } });
  return (await archive(Otp, { ...live, attempts: { $gte: MAX_WRONG_TRIES } })) > 0;
}

/** A 6-digit code to this mobile on WhatsApp, with the site's approved verification template. The code is never logged or returned. */
export const sendPhoneOtpService = async (
  phone: string,
  profile: string = "CONTACT_ENQUIRY",
  name: string = "",
  eventName: string = "Namo Gange Trust",
  // keepEarlier: the codes sent before for this number stay good until they expire
  options: { keepEarlier?: boolean } = {}
) => {
  const code = crypto.randomInt(100000, 1000000).toString();
  if (!(await sendOtpWhatsApp(phone, code))) return { success: false, message: "Could not send the WhatsApp OTP. Please try again." };
  if (!options.keepEarlier) await archive(Otp, { phone, isVerified: false });
  await Otp.create({ phone, otpHash: hashOf(phone, code), profile, name, eventName, expiresAt: new Date(Date.now() + 10 * 60 * 1000) });
  return { success: true, message: "OTP sent successfully to your WhatsApp number." };
};

export const verifyPhoneOtpService = async (phone: string, code: string): Promise<{ success: boolean; expired?: boolean; message: string }> => {
  const otpHash = hashOf(phone, code);
  const now = new Date();
  // One step, so one code can't be used twice at the same moment
  const record = await Otp.findOneAndUpdate(
    { phone, otpHash, isVerified: false, expiresAt: { $gt: now }, attempts: { $lt: MAX_WRONG_TRIES } },
    { $set: { isVerified: true, expiresAt: new Date(now.getTime() + VERIFIED_OTP_TTL_MS) } }
  );
  if (record) return { success: true, message: "Phone number verified successfully." };
  // The right code, but past its 10 minutes (kept a while after: the TTL index): said so, not "wrong"
  const expired = (await Otp.countDocuments({ phone, otpHash, isVerified: false })) > 0;
  if (!expired && (await countWrongTry(phone))) return { success: false, expired: true, message: TOO_MANY };
  return { success: false, expired, message: expired ? "This OTP has expired. Please ask for a new one." : "Invalid or expired OTP. Please enter correct OTP." };
};
