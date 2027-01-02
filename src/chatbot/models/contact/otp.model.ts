import mongoose, { Schema } from "mongoose";
import { softDelete } from "../softDelete.ts";

const otpSchema = new Schema(
  {
    phone: { type: String, trim: true, index: true },
    email: { type: String, trim: true, lowercase: true, index: true },
    // Only a keyed hash of the code is kept
    otpHash: { type: String, required: true },
    profile: { type: String, default: "CONTACT_ENQUIRY" },
    name: { type: String, default: "" },
    eventName: { type: String, default: "BOE2026" },
    isVerified: { type: Boolean, default: false },
    // wrong codes tried against this OTP: after 5 it is thrown away (a new one must be asked for)
    attempts: { type: Number, default: 0 },
    expiresAt: {
      type: Date,
      default: () => new Date(Date.now() + 10 * 60 * 1000), // 10 minutes TTL
      index: { expires: "10m" },
    },
  },
  { timestamps: true }
);

otpSchema.plugin(softDelete);

const Otp = mongoose.model("ChatbotOtp", otpSchema);
export default Otp;
