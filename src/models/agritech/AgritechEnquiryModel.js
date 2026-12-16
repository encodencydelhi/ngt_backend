import mongoose from "mongoose";

const { Schema, model } = mongoose;

const AgritechEnquirySchema = new Schema(
  {
    referenceNumber: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    formKey: {
      type: String,
      required: true,
      trim: true,
    },
    enquiryType: {
      type: String,
      required: true,
      trim: true,
    },
    templateId: {
      type: String,
      default: "",
      trim: true,
    },
    assignedQueue: {
      type: String,
      default: "",
      trim: true,
    },
    contactName: {
      type: String,
      required: true,
      trim: true,
    },
    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
    },
    mobile: {
      type: String,
      default: "",
      trim: true,
    },
    fields: {
      type: Schema.Types.Mixed,
      default: {},
    },
    attachmentPath: {
      type: String,
      default: "",
    },
    consent: {
      type: Boolean,
      required: true,
    },
    consentTimestamp: {
      type: Date,
      default: Date.now,
    },
    whatsappOptIn: {
      type: Boolean,
      default: false,
    },
    whatsappOptInTimestamp: {
      type: Date,
      default: null,
    },
    status: {
      type: String,
      enum: ["New", "In Review", "Contacted", "Closed"],
      default: "New",
    },
    visitorEmailSent: {
      type: Boolean,
      default: false,
    },
    staffEmailSent: {
      type: Boolean,
      default: false,
    },
  },
  {
    timestamps: true,
  }
);

export default model("AgritechEnquiry", AgritechEnquirySchema);
