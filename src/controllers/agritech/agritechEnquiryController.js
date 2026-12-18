import AgritechEnquiry from "../../models/agritech/AgritechEnquiryModel.js";
import { loadConfig } from "../../secure/env.ts";
import { sendAgritechEnquiryEmails } from "../../utils/agritechMailer.js";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function generateReferenceNumber() {
  const year = new Date().getFullYear();
  const prefix = `AGRI-ENQ-${year}-`;
  const latest = await AgritechEnquiry.findOne({
    referenceNumber: { $regex: `^${prefix}` },
  })
    .sort({ referenceNumber: -1, createdAt: -1 })
    .select("referenceNumber")
    .lean();

  let nextNumber = 1;
  if (latest?.referenceNumber) {
    const lastPart = latest.referenceNumber.split("-").pop();
    const parsed = parseInt(lastPart, 10);
    if (!Number.isNaN(parsed)) nextNumber = parsed + 1;
  }
  return `${prefix}${String(nextNumber).padStart(4, "0")}`;
}

export const createAgritechEnquiry = async (req, res, config = loadConfig()) => {
  try {
    let body = req.body || {};
    if (typeof body.payload === "string") {
      body = JSON.parse(body.payload);
    }

    const {
      formKey,
      enquiryType,
      templateId = "",
      assignedQueue = "",
      fields = {},
      consent,
      whatsappOptIn = false,
    } = body;

    const contactName = (
      fields.full_name ||
      fields.coordinator_name ||
      fields.founder_contact_name ||
      ""
    ).trim();
    const email = (fields.email_address || "").trim().toLowerCase();
    const mobile = (fields.mobile_number || "").trim();

    if (!formKey || !enquiryType || !contactName || !email || !consent) {
      return res.status(400).json({
        success: false,
        message: "Please complete all required fields.",
      });
    }

    if (!EMAIL_REGEX.test(email)) {
      return res.status(400).json({
        success: false,
        message: "Please enter a valid email address.",
      });
    }

    const referenceNumber = await generateReferenceNumber();
    const now = new Date();

    const enquiry = await AgritechEnquiry.create({
      referenceNumber,
      formKey,
      enquiryType,
      templateId,
      assignedQueue,
      contactName,
      email,
      mobile,
      fields,
      attachmentPath: req.file?.path || "",
      consent: Boolean(consent),
      consentTimestamp: now,
      whatsappOptIn: Boolean(whatsappOptIn),
      whatsappOptInTimestamp: whatsappOptIn ? now : null,
    });

    const emailStatus = await sendAgritechEnquiryEmails(enquiry, config);
    enquiry.visitorEmailSent = emailStatus.visitorEmailSent;
    enquiry.staffEmailSent = emailStatus.staffEmailSent;
    await enquiry.save();

    return res.status(201).json({
      success: true,
      message: "Agritech enquiry submitted successfully.",
      data: {
        _id: enquiry._id,
        referenceNumber: enquiry.referenceNumber,
        enquiryType: enquiry.enquiryType,
        whatsappOptIn: enquiry.whatsappOptIn,
        visitorEmailSent: enquiry.visitorEmailSent,
        staffEmailSent: enquiry.staffEmailSent,
      },
    });
  } catch (error) {
    console.error("createAgritechEnquiry error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to submit Agritech enquiry.",
    });
  }
};

export const getAllAgritechEnquiries = async (req, res) => {
  try {
    const items = await AgritechEnquiry.find().sort({ createdAt: -1 }).lean();
    return res.status(200).json({ success: true, data: items });
  } catch (error) {
    console.error("getAllAgritechEnquiries error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const updateAgritechEnquiryStatus = async (req, res) => {
  try {
    const updated = await AgritechEnquiry.findByIdAndUpdate(
      req.params.id,
      { status: req.body.status },
      { new: true }
    );
    if (!updated) {
      return res.status(404).json({ success: false, message: "Not found" });
    }
    return res.status(200).json({ success: true, data: updated });
  } catch (error) {
    console.error("updateAgritechEnquiryStatus error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const deleteAgritechEnquiry = async (req, res) => {
  try {
    const deleted = await AgritechEnquiry.findByIdAndDelete(req.params.id);
    if (!deleted) {
      return res.status(404).json({ success: false, message: "Not found" });
    }
    return res.status(200).json({ success: true, message: "Deleted" });
  } catch (error) {
    console.error("deleteAgritechEnquiry error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};
