import { mail } from "../secure/mail.ts";
import { log } from "../secure/log.ts";
import { renderEventEmailHtml } from "../secure/emailLayout.ts";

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
  const fullName = String(enquiry.contactName || "").trim();
  const ref = String(enquiry.referenceNumber || "").trim();

  const subject = `Agritech Innovate India 2027 | ${meta.enquiryType} received | ${ref}`;
  const text = [
    `Namo Gange Namaskar, ${fullName} ji.`,
    "",
    meta.visitorIntro,
    "",
    "Event: 21–23 September 2027, Pragati Maidan, New Delhi",
    `Enquiry Type: ${meta.enquiryType} | Reference: ${ref}`,
    "",
    `${meta.visitorLine} Your enquiry does not constitute confirmed registration, booking or participation. Please quote your reference when contacting us.`,
    "",
    "Warm regards,",
    "Agritech Innovate India Team | Namo Gange Trust",
    "info@namogange.org | +91 96549 00525",
  ].join("\n");

  const html = renderEventEmailHtml({
    subject,
    department: "Agritech Innovate India 2027",
    eyebrow: "Agritech Innovate India 2027",
    headline: `${meta.enquiryType} received`,
    headlineAccent: "Agritech Innovate India 2027",
    reference: ref,
    bodyText: text,
  });

  return { subject, text, html, templateId: `${meta.id}-V-EM` };
}

export function buildStaffAgritechEmail(enquiry, adminOrigin) {
  const crmRecordUrl = new URL("/agritech-innovate-india-submissions", adminOrigin);
  crmRecordUrl.searchParams.set("ref", enquiry.referenceNumber);
  const meta = TEMPLATE_META[enquiry.formKey] || TEMPLATE_META.general;
  const ref = String(enquiry.referenceNumber || "").trim();
  const queue = String(enquiry.assignedQueue || meta.queue).trim();

  const subject = `New Agritech 2027 ${meta.enquiryType} | ${ref}`;
  const text = [
    "Dear Team,",
    "",
    meta.staffIntro,
    "",
    `Enquiry Type: ${meta.enquiryType} | Reference: ${ref}`,
    `Assigned queue: ${queue}`,
    `Contact: ${enquiry.contactName} (${enquiry.email}${enquiry.mobile ? `, ${enquiry.mobile}` : ""})`,
    "",
    `Action: ${meta.staffAction}`,
    `CRM Record: ${crmRecordUrl.href}`,
    "",
    "Namo Gange Trust | Agritech Enquiry Desk",
  ].join("\n");

  const html = renderEventEmailHtml({
    subject,
    department: "Agritech Innovate India 2027",
    eyebrow: "Internal · Agritech Desk",
    headline: `New ${meta.enquiryType}`,
    headlineAccent: ref,
    reference: ref,
    bodyText: text,
    actionUrl: crmRecordUrl.href,
  });

  return { subject, text, html, templateId: `${meta.id}-S-EM` };
}

export function buildVisitorAgritechWhatsApp(enquiry) {
  const meta = TEMPLATE_META[enquiry.formKey] || TEMPLATE_META.general;
  const fullName = String(enquiry.contactName || "").trim();
  const ref = String(enquiry.referenceNumber || "").trim();
  return {
    templateId: `${meta.id}-V-WA`,
    text: [
      `Namo Gange Namaskar, ${fullName} ji.`,
      `${meta.visitorIntro} 21–23 September 2027, Pragati Maidan, New Delhi.`,
      `Enquiry Type: ${meta.enquiryType} | Reference: ${ref}`,
      `${meta.visitorLine} This acknowledges your enquiry only. It does not confirm booking or participation.`,
      "Namo Gange Trust | +91 96549 00525",
    ].join("\n"),
  };
}

export function buildStaffAgritechWhatsApp(enquiry) {
  const meta = TEMPLATE_META[enquiry.formKey] || TEMPLATE_META.general;
  const ref = String(enquiry.referenceNumber || "").trim();
  const queue = String(enquiry.assignedQueue || meta.queue).trim();
  return {
    templateId: `${meta.id}-S-WA`,
    text: [
      `New Agritech Innovate India 2027 ${meta.enquiryType.toLowerCase()}.`,
      "21–23 September 2027, Pragati Maidan, New Delhi.",
      `Enquiry Type: ${meta.enquiryType} | Reference: ${ref}`,
      `Queue: ${queue}`,
      "Review the enquiry in the authorised CRM and follow up as appropriate. No booking or participation is confirmed.",
    ].join("\n"),
  };
}

export async function sendAgritechEnquiryEmails(enquiry) {
  const transporter = createTransporter();
  const fromAddress = process.env.SMTP_FROM || process.env.SMTP_USER || "info@namogange.org";
  const teamEmail = process.env.AGRITECH_TEAM_EMAIL || process.env.SMTP_USER || "info@namogange.org";
  const adminBase = process.env.ADMIN_URL || "http://localhost:3003";
  const crmRecordUrl = `${adminBase}/agritech-innovate-india-submissions?ref=${encodeURIComponent(enquiry.referenceNumber)}`;

  const visitorPayload = buildVisitorAgritechEmail(enquiry);
  const staffPayload = buildStaffAgritechEmail(enquiry, config.ADMIN_ORIGIN);
  const [visitorRes, staffRes] = await Promise.allSettled([
    mail(config, enquiry.email, visitorPayload.subject, visitorPayload.text, { html: visitorPayload.html }),
    teamEmail
      ? mail(config, teamEmail, staffPayload.subject, staffPayload.text, { html: staffPayload.html, replyTo: enquiry.email })
      : Promise.reject(new Error("Agritech team email is not configured")),
  ]);
  if (visitorRes.status === "rejected") log.warn({ event: "agritech_visitor_email_failed", enquiryId: enquiry._id });
  if (staffRes.status === "rejected") log.warn({ event: "agritech_staff_email_failed", enquiryId: enquiry._id });
  return { visitorEmailSent: visitorRes.status === "fulfilled", staffEmailSent: staffRes.status === "fulfilled" };
}
