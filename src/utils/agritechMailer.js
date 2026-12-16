import nodemailer from "nodemailer";

const escapeHtml = (value = "") =>
  String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const createTransporter = () => {
  const port = parseInt(process.env.SMTP_PORT || "587", 10);
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure: port === 465,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });
};

const TEMPLATE_META = {
  exhibitor: {
    id: "AGRI-01",
    enquiryType: "Exhibitor Interest",
    queue: "Exhibitor Relations",
    visitorIntro: "Thank you for submitting your exhibitor interest enquiry for Agritech Innovate India 2027.",
    visitorLine: "Our team will review your exhibition sector and stall requirements.",
    staffIntro: "A new exhibitor interest enquiry has been recorded for Agritech Innovate India 2027 (21–23 September 2027, Pragati Maidan, New Delhi).",
    staffAction: "Review the organisation, exhibition sector, preferred stall area and display requirements. Record the outcome and next step in the CRM. Do not communicate confirmed booking or participation until approved.",
  },
  visitor: {
    id: "AGRI-02",
    enquiryType: "Visitor Interest",
    queue: "Visitor Relations",
    visitorIntro: "Thank you for submitting your visitor interest enquiry for Agritech Innovate India 2027.",
    visitorLine: "Our team will review your areas of interest and share available visitor information.",
    staffIntro: "A new visitor interest enquiry has been recorded for Agritech Innovate India 2027 (21–23 September 2027, Pragati Maidan, New Delhi).",
    staffAction: "Review the visitor’s profession, interests and purpose of enquiry. Record the outcome and next step in the CRM. Do not communicate confirmed booking or participation until approved.",
  },
  partnership: {
    id: "AGRI-03",
    enquiryType: "Partnership & Sponsorship",
    queue: "Partnerships & Sponsorship",
    visitorIntro: "Thank you for submitting your partnership or sponsorship enquiry for Agritech Innovate India 2027.",
    visitorLine: "Our team will review the proposed collaboration and discuss suitable opportunities.",
    staffIntro: "A new partnership or sponsorship enquiry has been recorded for Agritech Innovate India 2027 (21–23 September 2027, Pragati Maidan, New Delhi).",
    staffAction: "Review the organisation, enquiry type and collaboration proposal. Record the outcome and next step in the CRM. Do not communicate confirmed booking or participation until approved.",
  },
  "buyer-seller": {
    id: "AGRI-04",
    enquiryType: "Buyer–Seller Meet",
    queue: "Business Networking",
    visitorIntro: "Thank you for submitting your buyer–seller meeting enquiry for Agritech Innovate India 2027.",
    visitorLine: "Our team will review your sourcing or supply requirements.",
    staffIntro: "A new buyer–seller meeting enquiry has been recorded for Agritech Innovate India 2027 (21–23 September 2027, Pragati Maidan, New Delhi).",
    staffAction: "Review the participation type, sector and meeting requirements. Record the outcome and next step in the CRM. Do not communicate confirmed booking or participation until approved.",
  },
  group: {
    id: "AGRI-05",
    enquiryType: "Group Interest",
    queue: "Group Coordination",
    visitorIntro: "Thank you for submitting your group interest enquiry for Agritech Innovate India 2027.",
    visitorLine: "Our team will review your group size, objectives and areas of interest.",
    staffIntro: "A new group interest enquiry has been recorded for Agritech Innovate India 2027 (21–23 September 2027, Pragati Maidan, New Delhi).",
    staffAction: "Review the institution or group, group type, expected size and objectives. Record the outcome and next step in the CRM. Do not communicate confirmed booking or participation until approved.",
  },
  general: {
    id: "AGRI-06",
    enquiryType: "General Enquiry",
    queue: "Event Enquiries",
    visitorIntro: "Thank you for submitting your general enquiry for Agritech Innovate India 2027.",
    visitorLine: "Our team will review your question and direct it to the relevant team.",
    staffIntro: "A new general enquiry has been recorded for Agritech Innovate India 2027 (21–23 September 2027, Pragati Maidan, New Delhi).",
    staffAction: "Review the subject and message; route to the appropriate event team. Record the outcome and next step in the CRM. Do not communicate confirmed booking or participation until approved.",
  },
  knowledge: {
    id: "AGRI-07",
    enquiryType: "Knowledge Interest",
    queue: "Knowledge Programme",
    visitorIntro: "Thank you for submitting your knowledge session interest enquiry for Agritech Innovate India 2027.",
    visitorLine: "Our team will review your delegate category and session interests.",
    staffIntro: "A new knowledge session interest enquiry has been recorded for Agritech Innovate India 2027 (21–23 September 2027, Pragati Maidan, New Delhi).",
    staffAction: "Review the delegate category, discipline and session interests. Record the outcome and next step in the CRM. Do not communicate confirmed booking or participation until approved.",
  },
  speaker: {
    id: "AGRI-08",
    enquiryType: "Speaker Enquiry",
    queue: "Speaker Coordination",
    visitorIntro: "Thank you for submitting your speaker and expert session enquiry for Agritech Innovate India 2027.",
    visitorLine: "Our team will review your proposed topic and supporting profile.",
    staffIntro: "A new speaker and expert session enquiry has been recorded for Agritech Innovate India 2027 (21–23 September 2027, Pragati Maidan, New Delhi).",
    staffAction: "Review the proposed topic, expertise, session summary and any supporting file. Record the outcome and next step in the CRM. Do not communicate confirmed booking or participation until approved.",
  },
  startup: {
    id: "AGRI-09",
    enquiryType: "Startup Interest",
    queue: "Startup Showcase",
    visitorIntro: "Thank you for submitting your startup and innovation showcase enquiry for Agritech Innovate India 2027.",
    visitorLine: "Our team will review your innovation and possible participation opportunities.",
    staffIntro: "A new startup and innovation showcase enquiry has been recorded for Agritech Innovate India 2027 (21–23 September 2027, Pragati Maidan, New Delhi).",
    staffAction: "Review the innovation category, development stage, summary and any supporting brochure. Record the outcome and next step in the CRM. Do not communicate confirmed booking or participation until approved.",
  },
};

export function buildVisitorAgritechEmail(enquiry) {
  const meta = TEMPLATE_META[enquiry.formKey] || TEMPLATE_META.general;
  const fullName = escapeHtml(enquiry.contactName);
  const ref = escapeHtml(enquiry.referenceNumber);

  const subject = `Agritech Innovate India 2027 | ${meta.enquiryType} received | ${enquiry.referenceNumber}`;
  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; background: #fffdf8; border: 1px solid #e1d8ca; border-top: 4px solid #aa3f27; border-radius: 8px; overflow: hidden;">
      <div style="background: #13283a; color: #ffffff; padding: 20px 24px;">
        <div style="font-size: 11px; letter-spacing: 0.14em; color: #f2c7aa; text-transform: uppercase; font-weight: 700;">AGRITECH INNOVATE INDIA 2027</div>
        <div style="font-size: 20px; font-weight: 700; margin-top: 4px;">${escapeHtml(meta.enquiryType)} Received</div>
        <div style="font-size: 12px; color: #cbd5e1; margin-top: 4px;">21–23 September 2027 | Pragati Maidan, New Delhi</div>
      </div>
      <div style="padding: 24px; color: #142839; font-size: 14px; line-height: 1.6;">
        <p style="margin: 0 0 12px;"><strong>Namo Gange Namaskar, ${fullName} ji.</strong></p>
        <p style="margin: 0 0 14px;">${escapeHtml(meta.visitorIntro)}</p>
        <div style="background: #f3e4d1; border: 1px solid #e7d1b7; border-left: 3px solid #aa3f27; border-radius: 6px; padding: 14px 16px; margin-bottom: 16px;">
          <div style="font-size: 11px; font-weight: 700; color: #9a452d; text-transform: uppercase;">Enquiry Type: ${escapeHtml(meta.enquiryType)}</div>
          <div style="font-size: 18px; font-weight: 700; color: #142839; margin-top: 4px;">Reference: ${ref}</div>
        </div>
        <p style="margin: 0 0 12px;">${escapeHtml(meta.visitorLine)} Your enquiry does not constitute confirmed registration, booking or participation. Please quote your reference when contacting us.</p>
        <p style="margin: 16px 0 0; color: #536069; font-size: 13px;">
          Warm regards,<br/>
          <strong style="color: #142839;">Agritech Innovate India Team | Namo Gange Trust</strong><br/>
          info@namogange.org | +91 96549 00525
        </p>
      </div>
    </div>
  `;
  return { subject, html, templateId: `${meta.id}-V-EM` };
}

export function buildStaffAgritechEmail(enquiry, crmRecordUrl) {
  const meta = TEMPLATE_META[enquiry.formKey] || TEMPLATE_META.general;
  const ref = escapeHtml(enquiry.referenceNumber);
  const queue = escapeHtml(enquiry.assignedQueue || meta.queue);
  const crmUrl = escapeHtml(crmRecordUrl);

  const subject = `New Agritech 2027 ${meta.enquiryType} | ${enquiry.referenceNumber}`;
  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; background: #fffdf8; border: 1px solid #e1d8ca; border-top: 4px solid #aa3f27; border-radius: 8px; overflow: hidden;">
      <div style="background: #13283a; color: #ffffff; padding: 18px 24px;">
        <div style="font-size: 11px; letter-spacing: 0.14em; color: #f2c7aa; text-transform: uppercase; font-weight: 700;">${escapeHtml(meta.id)}-S-EM &middot; STAFF NOTIFICATION</div>
        <div style="font-size: 19px; font-weight: 700; margin-top: 4px;">New Agritech 2027 ${escapeHtml(meta.enquiryType)}</div>
      </div>
      <div style="padding: 24px; color: #142839; font-size: 14px; line-height: 1.6;">
        <p style="margin: 0 0 12px;"><strong>Dear Team,</strong></p>
        <p style="margin: 0 0 14px;">${escapeHtml(meta.staffIntro)}</p>
        <div style="background: #f3e9dc; border: 1px solid #eadcc9; border-radius: 6px; padding: 14px 16px; margin-bottom: 16px;">
          <div><strong>Enquiry Type:</strong> ${escapeHtml(meta.enquiryType)} | <strong>Reference:</strong> ${ref}</div>
          <div style="margin-top: 4px;"><strong>Assigned queue:</strong> ${queue}</div>
          <div style="margin-top: 4px;"><strong>CRM record:</strong> <a href="${crmUrl}" style="color: #aa3f27;">${crmUrl}</a></div>
        </div>
        <p style="margin: 0 0 14px;"><strong>Action:</strong> ${escapeHtml(meta.staffAction)}</p>
        <p style="margin: 16px 0 0; color: #536069; font-size: 13px;">
          Namo Gange Trust | Agritech Enquiry Desk
        </p>
      </div>
    </div>
  `;
  return { subject, html, templateId: `${meta.id}-S-EM` };
}

export async function sendAgritechEnquiryEmails(enquiry) {
  const transporter = createTransporter();
  const fromAddress = process.env.SMTP_FROM || process.env.SMTP_USER || "info@namogange.org";
  const teamEmail = process.env.AGRITECH_TEAM_EMAIL || process.env.SMTP_USER || "info@namogange.org";
  const adminBase = process.env.ADMIN_URL || "http://localhost:3003";
  const crmRecordUrl = `${adminBase}/agritech-innovate-india-submissions?ref=${encodeURIComponent(enquiry.referenceNumber)}`;

  const visitorPayload = buildVisitorAgritechEmail(enquiry);
  const staffPayload = buildStaffAgritechEmail(enquiry, crmRecordUrl);

  const [visitorRes, staffRes] = await Promise.allSettled([
    transporter.sendMail({
      from: fromAddress,
      to: enquiry.email,
      subject: visitorPayload.subject,
      html: visitorPayload.html,
    }),
    transporter.sendMail({
      from: fromAddress,
      to: teamEmail,
      replyTo: enquiry.email,
      subject: staffPayload.subject,
      html: staffPayload.html,
    }),
  ]);

  if (visitorRes.status === "rejected") {
    console.error("Agritech visitor email failed:", visitorRes.reason?.message || visitorRes.reason);
  }
  if (staffRes.status === "rejected") {
    console.error("Agritech staff email failed:", staffRes.reason?.message || staffRes.reason);
  }

  return {
    visitorEmailSent: visitorRes.status === "fulfilled",
    staffEmailSent: staffRes.status === "fulfilled",
  };
}
