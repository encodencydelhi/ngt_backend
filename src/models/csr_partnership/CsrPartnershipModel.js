import mongoose from "mongoose";

const { Schema, model } = mongoose;

const CsrPartnershipSchema = new Schema(
  {
    referenceNumber: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    purpose: {
      type: String,
      required: true,
      trim: true,
    },
    project: {
      type: String,
      required: true,
      trim: true,
    },
    missionName: {
      type: String,
      default: "",
      trim: true,
    },
    organisationName: {
      type: String,
      required: true,
      trim: true,
    },
    organisationType: {
      type: String,
      required: true,
      trim: true,
    },
    contactName: {
      type: String,
      required: true,
      trim: true,
    },
    workEmail: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
    },
    supportType: {
      type: String,
      default: "",
      trim: true,
    },
    location: {
      type: String,
      default: "",
      trim: true,
    },
    brief: {
      type: String,
      default: "",
      trim: true,
    },
    documentsNeeded: {
      type: String,
      default: "",
      trim: true,
    },
    consent: {
      type: Boolean,
      required: true,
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
    teamEmailSent: {
      type: Boolean,
      default: false,
    },
  },
  {
    timestamps: true,
  }
);

export default model("CsrPartnership", CsrPartnershipSchema);
