import mongoose, { Schema, Document } from "mongoose";

export interface IContactEnquiry extends Document {
  registrationNumber?: string;
  name: string;
  email: string;
  phone: string;
  alternatePhone?: string;
  subject?: string;
  service?: string;
  message: string;
  eventName?: string;
  source?: string;
  consent?: boolean;
  status: "pending" | "contacted" | "resolved";
  /** The team's own note (admin only), who wrote it and when */
  adminNote?: string;
  notedBy?: string;
  notedAt?: Date;
  /** Who last changed the status, and when */
  statusBy?: string;
  statusAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export const SARTHI_ENQUIRY_SERVICE = "Chatbot (Ganga)";

// The legacy event label was also applied to Moksha submissions. Keep those
// which have a Moksha registration number or came from the website chatbot.
export const mokshaContactFilter = {
  $or: [
    { eventName: "Namo Gange Trust" },
    { registrationNumber: /^MV-(?:CU|ME)-[0-9]{4}-[0-9]+$/ },
    { service: SARTHI_ENQUIRY_SERVICE },
  ],
};

const contactEnquirySchema = new Schema<IContactEnquiry>(
  {
    registrationNumber: {
      type: String,
      default: "",
      trim: true,
    },
    name: { type: String, required: true, trim: true },
    // Optional: the Contact Us form asks for it as optional, the chatbot only asks name + mobile
    email: { type: String, default: "", trim: true, lowercase: true },
    // Optional here: a chat visitor may share only an email (the Contact Us form requires it)
    phone: { type: String, default: "", trim: true },
    alternatePhone: { type: String, default: "", trim: true },
    subject: { type: String, default: "", trim: true },
    service: { type: String, default: "", trim: true },
    message: { type: String, default: "", trim: true },
    eventName: { type: String, default: "Namo Gange Trust", trim: true },
    // Where it came from: "contact-page" for the Contact Us page form (unset for older entries)
    source: { type: String, default: "", trim: true },
    // "I agree to be contacted about my enquiry"
    consent: { type: Boolean, default: false },
    status: {
      type: String,
      default: "pending",
      enum: ["pending", "contacted", "resolved"],
    },
    adminNote: { type: String, trim: true, maxlength: 4000 },
    notedBy: { type: String, trim: true },
    notedAt: { type: Date },
    statusBy: { type: String, trim: true },
    statusAt: { type: Date },
  },
  { timestamps: true }
);

contactEnquirySchema.index({ registrationNumber: 1 });

const ContactEnquiry = mongoose.model<IContactEnquiry>(
  "OrganicContactEnquiry",
  contactEnquirySchema
);
export default ContactEnquiry;
