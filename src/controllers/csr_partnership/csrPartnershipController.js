import CsrPartnership from "../../models/csr_partnership/CsrPartnershipModel.js";
import { sendCsrPartnershipEmails } from "../../utils/csrPartnershipMailer.js";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const generateReferenceNumber = async () => {
  const year = new Date().getFullYear();
  const prefix = `NGT-CSR-${year}-`;
  const latest = await CsrPartnership.findOne({
    referenceNumber: { $regex: `^${prefix}` },
  })
    .sort({ createdAt: -1 })
    .select("referenceNumber")
    .lean();

  let nextNumber = 1;
  if (latest?.referenceNumber) {
    const parts = latest.referenceNumber.split("-");
    const parsed = parseInt(parts[parts.length - 1], 10);
    if (!Number.isNaN(parsed)) {
      nextNumber = parsed + 1;
    }
  }

  return `${prefix}${String(nextNumber).padStart(4, "0")}`;
};

export const createCsrPartnership = async (req, res) => {
  try {
    const {
      purpose,
      project,
      missionName = "",
      organisationName,
      organisationType,
      contactName,
      workEmail,
      supportType = "",
      location = "",
      brief = "",
      documentsNeeded = "",
      consent,
    } = req.body || {};

    if (
      !purpose ||
      !project ||
      !organisationName?.trim() ||
      !organisationType ||
      !contactName?.trim() ||
      !workEmail?.trim() ||
      !consent
    ) {
      return res.status(400).json({
        success: false,
        message: "Please complete all required fields.",
      });
    }

    if (!EMAIL_REGEX.test(workEmail.trim())) {
      return res.status(400).json({
        success: false,
        message: "Please enter a valid work email address.",
      });
    }

    if (purpose === "Request project documents" && !documentsNeeded?.trim()) {
      return res.status(400).json({
        success: false,
        message: "Please list the documents you would like the Trust to share.",
      });
    }

    if (
      purpose !== "Request project documents" &&
      project === "Other mission" &&
      !missionName?.trim()
    ) {
      return res.status(400).json({
        success: false,
        message: "Please enter the name of the mission or initiative.",
      });
    }

    const referenceNumber = await generateReferenceNumber();

    const enquiry = await CsrPartnership.create({
      referenceNumber,
      purpose: purpose.trim(),
      project: project.trim(),
      missionName: missionName.trim(),
      organisationName: organisationName.trim(),
      organisationType: organisationType.trim(),
      contactName: contactName.trim(),
      workEmail: workEmail.trim().toLowerCase(),
      supportType: supportType.trim(),
      location: location.trim(),
      brief: brief.trim(),
      documentsNeeded: documentsNeeded.trim(),
      consent: Boolean(consent),
    });

    const emailStatus = await sendCsrPartnershipEmails(enquiry);

    enquiry.visitorEmailSent = emailStatus.visitorEmailSent;
    enquiry.teamEmailSent = emailStatus.teamEmailSent;
    await enquiry.save();

    return res.status(201).json({
      success: true,
      message: "Partnership enquiry submitted successfully.",
      data: {
        _id: enquiry._id,
        referenceNumber: enquiry.referenceNumber,
        purpose: enquiry.purpose,
        project: enquiry.project,
        missionName: enquiry.missionName,
        contactName: enquiry.contactName,
        visitorEmailSent: enquiry.visitorEmailSent,
        teamEmailSent: enquiry.teamEmailSent,
      },
    });
  } catch (error) {
    console.error("createCsrPartnership error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to submit partnership enquiry.",
    });
  }
};

export const getAllCsrPartnerships = async (req, res) => {
  try {
    const items = await CsrPartnership.find().sort({ createdAt: -1 }).lean();
    return res.status(200).json({ success: true, data: items });
  } catch (error) {
    console.error("getAllCsrPartnerships error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const getCsrPartnershipById = async (req, res) => {
  try {
    const item = await CsrPartnership.findById(req.params.id).lean();
    if (!item) {
      return res.status(404).json({ success: false, message: "Not found" });
    }
    return res.status(200).json({ success: true, data: item });
  } catch (error) {
    console.error("getCsrPartnershipById error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const updateCsrPartnershipStatus = async (req, res) => {
  try {
    const updated = await CsrPartnership.findByIdAndUpdate(
      req.params.id,
      { status: req.body.status },
      { new: true }
    );
    if (!updated) {
      return res.status(404).json({ success: false, message: "Not found" });
    }
    return res.status(200).json({ success: true, data: updated });
  } catch (error) {
    console.error("updateCsrPartnershipStatus error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const deleteCsrPartnership = async (req, res) => {
  try {
    const deleted = await CsrPartnership.findByIdAndDelete(req.params.id);
    if (!deleted) {
      return res.status(404).json({ success: false, message: "Not found" });
    }
    return res.status(200).json({ success: true, message: "Deleted" });
  } catch (error) {
    console.error("deleteCsrPartnership error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};
