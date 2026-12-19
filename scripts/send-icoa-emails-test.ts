import "dotenv/config";
import nodemailer from "nodemailer";
import { z } from "zod";
import { loadConfig } from "../src/secure/env.ts";
import { renderEventEmail } from "../src/secure/emailLayout.ts";

interface IcoaEmailCase {
  id: string;
  audience: "User" | "Staff";
  subject: string;
  headline: string;
  headlineAccent: string;
  reference: string;
  bodyText: string;
  note?: string;
}

const SAMPLE = {
  name: "Aarav Sharma",
  reference: "ICOA-MEM-2026-000124",
  category: "AYUSH Professional",
  discipline: "Ayurveda",
  type: "Research collaboration",
  organisation: "Sample AYUSH Institute",
  membership_id: "ICOA-M-000124",
  payment_reference: "PAY-SAMPLE-124",
  staff_link: "https://namogange.org/admin/icoa/records/ICOA-MEM-2026-000124",
  receipt_link: "https://namogange.org/icoa/receipt/ICOA-MEM-2026-000124",
  payment_link: "https://namogange.org/icoa/pay/ICOA-MEM-2026-000124",
  status_link: "https://namogange.org/icoa/status/ICOA-MEM-2026-000124",
};

const ICOA_EMAILS: IcoaEmailCase[] = [
  {
    id: "ICOA-MEM-USER",
    audience: "User",
    subject: `ICOA membership application received | ${SAMPLE.reference}`,
    headline: "Membership Application",
    headlineAccent: "Received",
    reference: SAMPLE.reference,
    bodyText: `Dear ${SAMPLE.name},

Thank you for applying to join the ICOA community. One-time lifetime membership fee: ₹2,000.
Reference: ${SAMPLE.reference}
Membership category: ${SAMPLE.category}
AYUSH discipline: ${SAMPLE.discipline}

Complete the ₹2,000 one-time lifetime membership payment. Membership confirmation follows payment verification.
This acknowledgement confirms receipt only; it does not activate membership, confirm payment or guarantee a service outcome.

Warm regards,
International Council of AYUSH (ICOA)`,
    note: "QA Test Email 1/16 · ICOA Membership Application (User)",
  },
  {
    id: "ICOA-MEM-STAFF",
    audience: "Staff",
    subject: `New ICOA Membership Application | ${SAMPLE.reference}`,
    headline: "New Membership",
    headlineAccent: "Application",
    reference: SAMPLE.reference,
    bodyText: `Hello ICOA Team,

A new application or request has been received.
Reference: ${SAMPLE.reference}
Contact: ${SAMPLE.name}
Membership category: ${SAMPLE.category}
AYUSH discipline: ${SAMPLE.discipline}

Review and update the secure record: ${SAMPLE.staff_link}
Review applicant category and profile; review payment status and support the applicant with the approved online payment flow. Do not activate or issue receipt before verified payment.

ICOA`,
    note: "QA Test Email 2/16 · ICOA Membership Application (Staff Alert)",
  },
  {
    id: "ICOA-PAR-USER",
    audience: "User",
    subject: `Research and partnership enquiry received | ICOA-PAR-2026-000124`,
    headline: "Research & Partnership",
    headlineAccent: "Enquiry Received",
    reference: "ICOA-PAR-2026-000124",
    bodyText: `Dear ${SAMPLE.name},

Thank you for sharing your interest in AYUSH research or institutional cooperation with ICOA.
Reference: ICOA-PAR-2026-000124
Area of collaboration: ${SAMPLE.type}

The ICOA team will review your research or collaboration proposal and discuss suitable next steps.
This acknowledgement confirms receipt only; it does not activate membership, confirm payment or guarantee a service outcome.

Warm regards,
International Council of AYUSH (ICOA)`,
    note: "QA Test Email 3/16 · Research & Partnership Enquiry (User)",
  },
  {
    id: "ICOA-PAR-STAFF",
    audience: "Staff",
    subject: `New Research & Partnership Enquiry | ICOA-PAR-2026-000124`,
    headline: "New Research &",
    headlineAccent: "Partnership Enquiry",
    reference: "ICOA-PAR-2026-000124",
    bodyText: `Hello ICOA Team,

A new application or request has been received.
Reference: ICOA-PAR-2026-000124
Contact: ${SAMPLE.name}
Area of collaboration: ${SAMPLE.type}

Review and update the secure record: ${SAMPLE.staff_link}
Review the research area or collaboration scope; route to the authorised research/partnership team.

ICOA`,
    note: "QA Test Email 4/16 · Research & Partnership Enquiry (Staff Alert)",
  },
  {
    id: "ICOA-LRN-USER",
    audience: "User",
    subject: `Member support request received | ICOA-LRN-2026-000124`,
    headline: "Member Support",
    headlineAccent: "Request Received",
    reference: "ICOA-LRN-2026-000124",
    bodyText: `Dear ${SAMPLE.name},

Thank you for reaching out to ICOA for professional support.
Reference: ICOA-LRN-2026-000124
AYUSH discipline: ${SAMPLE.discipline}
Support required: Training & skill development

The ICOA team will review your request for training, career assistance or AYUSH issue support and contact you regarding relevant assistance.
This acknowledgement confirms receipt only; it does not activate membership, confirm payment or guarantee a service outcome.

Warm regards,
International Council of AYUSH (ICOA)`,
    note: "QA Test Email 5/16 · Member Support Request (User)",
  },
  {
    id: "ICOA-LRN-STAFF",
    audience: "Staff",
    subject: `New Member Support Request | ICOA-LRN-2026-000124`,
    headline: "New Member",
    headlineAccent: "Support Request",
    reference: "ICOA-LRN-2026-000124",
    bodyText: `Hello ICOA Team,

A new application or request has been received.
Reference: ICOA-LRN-2026-000124
Contact: ${SAMPLE.name}
AYUSH discipline: ${SAMPLE.discipline}
Support required: Training & skill development

Review and update the secure record: ${SAMPLE.staff_link}
Route to training, career assistance, AYUSH issue support or research guidance according to the selected category. Do not promise job placement, licensing or resolution.

ICOA`,
    note: "QA Test Email 6/16 · Member Support Request (Staff Alert)",
  },
  {
    id: "ICOA-TRD-USER",
    audience: "User",
    subject: `Industry and trade enquiry received | ICOA-TRD-2026-000124`,
    headline: "Industry & Trade",
    headlineAccent: "Enquiry Received",
    reference: "ICOA-TRD-2026-000124",
    bodyText: `Dear ${SAMPLE.name},

Thank you for expressing interest in AYUSH industry and networking opportunities.
Reference: ICOA-TRD-2026-000124
Organisation: ${SAMPLE.organisation}
Participant type: Seller / Manufacturer
Product / service category: Herbal Formulations

The team may review your request and communicate relevant networking opportunities if available.
This acknowledgement confirms receipt only; it does not activate membership, confirm payment or guarantee a service outcome.

Warm regards,
International Council of AYUSH (ICOA)`,
    note: "QA Test Email 7/16 · Industry & Trade Enquiry (User)",
  },
  {
    id: "ICOA-TRD-STAFF",
    audience: "Staff",
    subject: `New Industry & Trade Enquiry | ICOA-TRD-2026-000124`,
    headline: "New Industry &",
    headlineAccent: "Trade Enquiry",
    reference: "ICOA-TRD-2026-000124",
    bodyText: `Hello ICOA Team,

A new application or request has been received.
Reference: ICOA-TRD-2026-000124
Contact: ${SAMPLE.name}
Organisation: ${SAMPLE.organisation}
Participant type: Seller / Manufacturer
Product / service category: Herbal Formulations

Review and update the secure record: ${SAMPLE.staff_link}
Review networking objectives and communicate verified opportunities if approved. No event booking or commercial agreement.

ICOA`,
    note: "QA Test Email 8/16 · Industry & Trade Enquiry (Staff Alert)",
  },
  {
    id: "ICOA-ENQ-USER",
    audience: "User",
    subject: `General enquiry received | ICOA-ENQ-2026-000124`,
    headline: "General ICOA",
    headlineAccent: "Enquiry Received",
    reference: "ICOA-ENQ-2026-000124",
    bodyText: `Dear ${SAMPLE.name},

Thank you for contacting the International Council of AYUSH.
Reference: ICOA-ENQ-2026-000124
Enquiry topic: Institutional information

The team may review your enquiry and contact you with relevant information.
This acknowledgement confirms receipt only; it does not activate membership, confirm payment or guarantee a service outcome.

Warm regards,
International Council of AYUSH (ICOA)`,
    note: "QA Test Email 9/16 · General ICOA Enquiry (User)",
  },
  {
    id: "ICOA-ENQ-STAFF",
    audience: "Staff",
    subject: `New General ICOA Enquiry | ICOA-ENQ-2026-000124`,
    headline: "New General",
    headlineAccent: "ICOA Enquiry",
    reference: "ICOA-ENQ-2026-000124",
    bodyText: `Hello ICOA Team,

A new application or request has been received.
Reference: ICOA-ENQ-2026-000124
Contact: ${SAMPLE.name}
Enquiry topic: Institutional information

Review and update the secure record: ${SAMPLE.staff_link}
Review the question and route it to an approved ICOA representative; avoid providing medical advice or licensing claims.

ICOA`,
    note: "QA Test Email 10/16 · General ICOA Enquiry (Staff Alert)",
  },
  {
    id: "ICOA-PAY-SUCCESS-USER",
    audience: "User",
    subject: `ICOA lifetime membership confirmed | ${SAMPLE.reference}`,
    headline: "Lifetime Membership",
    headlineAccent: "Confirmed",
    reference: SAMPLE.reference,
    bodyText: `Dear ${SAMPLE.name},

Your one-time payment of ₹2,000 has been verified and your ICOA lifetime membership is activated.
Membership number: ${SAMPLE.membership_id}
Application reference: ${SAMPLE.reference}
Payment reference: ${SAMPLE.payment_reference}
Receipt: ${SAMPLE.receipt_link}

Welcome to the ICOA community.

Warm regards,
International Council of AYUSH (ICOA)`,
    note: "QA Test Email 11/16 · Membership Payment Confirmed (User)",
  },
  {
    id: "ICOA-PAY-SUCCESS-STAFF",
    audience: "Staff",
    subject: `ICOA lifetime membership confirmed | ${SAMPLE.reference}`,
    headline: "Membership Payment",
    headlineAccent: "Verified",
    reference: SAMPLE.reference,
    bodyText: `Hello ICOA Team,

Verified payment received for ₹2,000. Membership activated.
Membership number: ${SAMPLE.membership_id}
Application: ${SAMPLE.reference}
Payment reference: ${SAMPLE.payment_reference}
Secure record: ${SAMPLE.staff_link}

ICOA`,
    note: "QA Test Email 12/16 · Membership Payment Confirmed (Staff Alert)",
  },
  {
    id: "ICOA-PAY-FAILED-USER",
    audience: "User",
    subject: `ICOA membership payment not completed | ${SAMPLE.reference}`,
    headline: "Payment Not",
    headlineAccent: "Completed",
    reference: SAMPLE.reference,
    bodyText: `Dear ${SAMPLE.name},

Your ₹2,000 lifetime membership payment has not been completed. Membership is not activated.
Application reference: ${SAMPLE.reference}
Check your payment status or retry using the secure payment link: ${SAMPLE.payment_link}

If you have already been debited, contact ICOA before retrying.

Warm regards,
International Council of AYUSH (ICOA)`,
    note: "QA Test Email 13/16 · Membership Payment Not Completed (User)",
  },
  {
    id: "ICOA-PAY-FAILED-STAFF",
    audience: "Staff",
    subject: `ICOA membership payment not completed | ${SAMPLE.reference}`,
    headline: "Membership Payment",
    headlineAccent: "Not Completed",
    reference: SAMPLE.reference,
    bodyText: `Hello ICOA Team,

Payment not completed or failed after status reconciliation.
Application: ${SAMPLE.reference}
Secure record: ${SAMPLE.staff_link}

Review status before allowing retry or sending any additional message; prevent duplicate charges.

ICOA`,
    note: "QA Test Email 14/16 · Membership Payment Not Completed (Staff Alert)",
  },
  {
    id: "ICOA-PAY-PENDING-USER",
    audience: "User",
    subject: `ICOA membership payment verification pending | ${SAMPLE.reference}`,
    headline: "Payment Verification",
    headlineAccent: "Pending",
    reference: SAMPLE.reference,
    bodyText: `Dear ${SAMPLE.name},

Your ₹2,000 lifetime membership payment is still being verified. Your membership is not activated yet.
Application reference: ${SAMPLE.reference}
Check payment status using the secure link: ${SAMPLE.status_link}

Do not pay again while verification is pending. We will update you once payment status is confirmed.

Warm regards,
International Council of AYUSH (ICOA)`,
    note: "QA Test Email 15/16 · Membership Payment Verification Pending (User)",
  },
  {
    id: "ICOA-PAY-PENDING-STAFF",
    audience: "Staff",
    subject: `ICOA membership payment verification pending | ${SAMPLE.reference}`,
    headline: "Payment Verification",
    headlineAccent: "Pending (Staff)",
    reference: SAMPLE.reference,
    bodyText: `Hello ICOA Team,

Payment status pending or ambiguous; no activation or retry permitted.
Application: ${SAMPLE.reference}
Secure record: ${SAMPLE.staff_link}

Reconcile the existing payment order before notifying success or allowing retry.

ICOA`,
    note: "QA Test Email 16/16 · Membership Payment Verification Pending (Staff Alert)",
  },
];

async function main() {
  const recipient = process.argv[2];
  if (!z.email().safeParse(recipient).success) {
    console.error("Usage: node scripts/send-icoa-emails-test.ts <recipient-email>");
    process.exitCode = 1;
    return;
  }

  const config = loadConfig();
  if (!config.SMTP_HOST || !config.SMTP_FROM) {
    throw new Error("SMTP is not configured in .env");
  }

  const transporter = nodemailer.createTransport({
    pool: true,
    maxConnections: 3,
    host: config.SMTP_HOST,
    port: config.SMTP_PORT,
    secure: config.SMTP_SECURE,
    auth: config.SMTP_USER && config.SMTP_PASS ? { user: config.SMTP_USER, pass: config.SMTP_PASS } : undefined,
  });

  console.info(`Sending ${ICOA_EMAILS.length} ICOA test emails to ${recipient}...`);

  for (const item of ICOA_EMAILS) {
    const rendered = renderEventEmail({
      subject: `[ICOA TEST] ${item.subject}`,
      department: "International Council of AYUSH (ICOA)",
      eyebrow: `ICOA · ${item.audience} Notification`,
      headline: item.headline,
      headlineAccent: item.headlineAccent,
      reference: item.reference,
      bodyText: item.bodyText,
      note: item.note,
    });

    await transporter.sendMail({
      from: config.SMTP_FROM,
      to: recipient,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
    });
    console.info(`✓ Sent ${item.id} -> ${rendered.subject}`);
  }

  transporter.close();
  console.info("All 16 ICOA emails sent successfully.");
}

await main();
