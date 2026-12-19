export type IcoaMessageId =
  | "ICOA-MEM"
  | "ICOA-PAR"
  | "ICOA-LRN"
  | "ICOA-TRD"
  | "ICOA-ENQ"
  | "ICOA-PAY-SUCCESS"
  | "ICOA-PAY-FAILED"
  | "ICOA-PAY-PENDING"
  | "ICOA-MKT-OUTREACH"
  | "ICOA-MKT-INVITE"
  | "ICOA-AUTH-OTP";

export type IcoaWhatsAppChannel = "visitorWhatsApp" | "staffWhatsApp";
export type IcoaMetaCategory = "Utility" | "Marketing" | "Authentication";

export interface IcoaMedia360TemplateSpec {
  id: string;
  formId: IcoaMessageId;
  channel: IcoaWhatsAppChannel;
  name: string;
  category: IcoaMetaCategory;
  language: "English";
  parameterKeys: readonly string[];
  body: string;
  variables: Record<string, string>;
  submit: true;
}

const ADMIN_SAMPLE_RECORD = "https://admin.namogange.org/icoa-submissions?open=ICOA-MEM-2026-000124";

/**
 * Media360 / Meta WhatsApp API template definitions for International Council of AYUSH (ICOA).
 * Separated into Utility (transactional), Marketing (outreach/campaigns), and Authentication (OTP).
 */
export const ICOA_MEDIA360_TEMPLATES: readonly IcoaMedia360TemplateSpec[] = [
  // ── UTILITY TEMPLATES (Transactional & Operational) ────────────────────────────
  {
    id: "ICOA-MEM-VW",
    formId: "ICOA-MEM",
    channel: "visitorWhatsApp",
    name: "ngt_icoa_mem_visitor",
    category: "Utility",
    language: "English",
    parameterKeys: ["name", "reference", "category", "discipline"],
    body:
      "Dear {{1}},\n\nThank you for applying to join the ICOA community.\n\nOne-time lifetime membership fee: ₹2,000.\nReference: {{2}}\nMembership category: {{3}}\nAYUSH discipline: {{4}}\n\nComplete the ₹2,000 one-time lifetime membership payment. Membership confirmation follows payment verification.\n\nInternational Council of AYUSH (ICOA)",
    variables: { "1": "Aarav Sharma", "2": "ICOA-MEM-2026-000124", "3": "AYUSH Professional", "4": "Ayurveda" },
    submit: true,
  },
  {
    id: "ICOA-MEM-SW",
    formId: "ICOA-MEM",
    channel: "staffWhatsApp",
    name: "ngt_icoa_mem_staff",
    category: "Utility",
    language: "English",
    parameterKeys: ["reference", "name", "category", "discipline", "staff_link"],
    body:
      "New ICOA enquiry: ICOA Membership Application\nReference: {{1}}\nContact: {{2}}\nMembership category: {{3}}\nAYUSH discipline: {{4}}\nSecure record: {{5}}\n\nReview applicant category and profile; review payment status and support the applicant with the approved online payment flow. Do not activate or issue receipt before verified payment.",
    variables: { "1": "ICOA-MEM-2026-000124", "2": "Aarav Sharma", "3": "AYUSH Professional", "4": "Ayurveda", "5": ADMIN_SAMPLE_RECORD },
    submit: true,
  },
  {
    id: "ICOA-PAR-VW",
    formId: "ICOA-PAR",
    channel: "visitorWhatsApp",
    name: "ngt_icoa_par_visitor",
    category: "Utility",
    language: "English",
    parameterKeys: ["name", "reference", "type"],
    body:
      "Dear {{1}},\n\nThank you for sharing your interest in AYUSH research or institutional cooperation with ICOA.\n\nReference: {{2}}\nArea of collaboration: {{3}}\n\nThe ICOA team will review your research or collaboration proposal and discuss suitable next steps.\n\nInternational Council of AYUSH (ICOA)",
    variables: { "1": "Aarav Sharma", "2": "ICOA-PAR-2026-000124", "3": "AYUSH Research" },
    submit: true,
  },
  {
    id: "ICOA-PAR-SW",
    formId: "ICOA-PAR",
    channel: "staffWhatsApp",
    name: "ngt_icoa_par_staff",
    category: "Utility",
    language: "English",
    parameterKeys: ["reference", "name", "type", "staff_link"],
    body:
      "New ICOA enquiry: Research & Partnership Enquiry\nReference: {{1}}\nContact: {{2}}\nArea of collaboration: {{3}}\nSecure record: {{4}}\n\nReview the research area or collaboration scope; route to the authorised research/partnership team.",
    variables: { "1": "ICOA-PAR-2026-000124", "2": "Aarav Sharma", "3": "AYUSH Research", "4": ADMIN_SAMPLE_RECORD },
    submit: true,
  },
  {
    id: "ICOA-LRN-VW",
    formId: "ICOA-LRN",
    channel: "visitorWhatsApp",
    name: "ngt_icoa_lrn_visitor",
    category: "Utility",
    language: "English",
    parameterKeys: ["name", "reference", "discipline", "type"],
    body:
      "Dear {{1}},\n\nThank you for reaching out to ICOA for professional support.\n\nReference: {{2}}\nAYUSH discipline: {{3}}\nSupport required: {{4}}\n\nThe ICOA team will review your request for training, career assistance or AYUSH issue support and contact you regarding relevant assistance.\n\nInternational Council of AYUSH (ICOA)",
    variables: { "1": "Aarav Sharma", "2": "ICOA-LRN-2026-000124", "3": "Ayurveda", "4": "Training & skill development" },
    submit: true,
  },
  {
    id: "ICOA-LRN-SW",
    formId: "ICOA-LRN",
    channel: "staffWhatsApp",
    name: "ngt_icoa_lrn_staff",
    category: "Utility",
    language: "English",
    parameterKeys: ["reference", "name", "discipline", "type", "staff_link"],
    body:
      "New ICOA enquiry: Member Support Request\nReference: {{1}}\nContact: {{2}}\nAYUSH discipline: {{3}}\nSupport required: {{4}}\nSecure record: {{5}}\n\nRoute to training, career assistance, AYUSH issue support or research guidance according to the selected category. Do not promise job placement, licensing or resolution.",
    variables: { "1": "ICOA-LRN-2026-000124", "2": "Aarav Sharma", "3": "Ayurveda", "4": "Training & skill development", "5": ADMIN_SAMPLE_RECORD },
    submit: true,
  },
  {
    id: "ICOA-TRD-VW",
    formId: "ICOA-TRD",
    channel: "visitorWhatsApp",
    name: "ngt_icoa_trd_visitor",
    category: "Utility",
    language: "English",
    parameterKeys: ["name", "reference", "organisation", "type", "category"],
    body:
      "Dear {{1}},\n\nThank you for expressing interest in AYUSH industry and networking opportunities.\n\nReference: {{2}}\nOrganisation: {{3}}\nParticipant type: {{4}}\nProduct / service category: {{5}}\n\nThe team may review your request and communicate relevant networking opportunities if available.\n\nInternational Council of AYUSH (ICOA)",
    variables: { "1": "Aarav Sharma", "2": "ICOA-TRD-2026-000124", "3": "Sample AYUSH Institute", "4": "Seller / Manufacturer", "5": "Herbal Formulations" },
    submit: true,
  },
  {
    id: "ICOA-TRD-SW",
    formId: "ICOA-TRD",
    channel: "staffWhatsApp",
    name: "ngt_icoa_trd_staff",
    category: "Utility",
    language: "English",
    parameterKeys: ["reference", "name", "organisation", "type", "category", "staff_link"],
    body:
      "New ICOA enquiry: Industry & Trade Enquiry\nReference: {{1}}\nContact: {{2}}\nOrganisation: {{3}}\nParticipant type: {{4}}\nProduct / service category: {{5}}\nSecure record: {{6}}\n\nReview networking objectives and communicate verified opportunities if approved. No event booking or commercial agreement.",
    variables: { "1": "ICOA-TRD-2026-000124", "2": "Aarav Sharma", "3": "Sample AYUSH Institute", "4": "Seller / Manufacturer", "5": "Herbal Formulations", "6": ADMIN_SAMPLE_RECORD },
    submit: true,
  },
  {
    id: "ICOA-ENQ-VW",
    formId: "ICOA-ENQ",
    channel: "visitorWhatsApp",
    name: "ngt_icoa_enq_visitor",
    category: "Utility",
    language: "English",
    parameterKeys: ["name", "reference", "type"],
    body:
      "Dear {{1}},\n\nThank you for contacting the International Council of AYUSH.\n\nReference: {{2}}\nEnquiry topic: {{3}}\n\nThe team may review your enquiry and contact you with relevant information.\n\nInternational Council of AYUSH (ICOA)",
    variables: { "1": "Aarav Sharma", "2": "ICOA-ENQ-2026-000124", "3": "Institutional information" },
    submit: true,
  },
  {
    id: "ICOA-ENQ-SW",
    formId: "ICOA-ENQ",
    channel: "staffWhatsApp",
    name: "ngt_icoa_enq_staff",
    category: "Utility",
    language: "English",
    parameterKeys: ["reference", "name", "type", "staff_link"],
    body:
      "New ICOA enquiry: General ICOA Enquiry\nReference: {{1}}\nContact: {{2}}\nEnquiry topic: {{3}}\nSecure record: {{4}}\n\nReview the question and route it to an approved ICOA representative; avoid providing medical advice or licensing claims.",
    variables: { "1": "ICOA-ENQ-2026-000124", "2": "Aarav Sharma", "3": "Institutional information", "4": ADMIN_SAMPLE_RECORD },
    submit: true,
  },
  {
    id: "ICOA-PAY-SUCCESS-VW",
    formId: "ICOA-PAY-SUCCESS",
    channel: "visitorWhatsApp",
    name: "ngt_icoa_pay_success_visitor",
    category: "Utility",
    language: "English",
    parameterKeys: ["name", "membership_id", "reference", "payment_reference", "receipt_link"],
    body:
      "Dear {{1}},\n\nYour one-time payment of ₹2,000 has been verified and your ICOA lifetime membership is activated.\n\nMembership number: {{2}}\nApplication reference: {{3}}\nPayment reference: {{4}}\nReceipt: {{5}}\n\nWelcome to the ICOA community.\n\nInternational Council of AYUSH (ICOA)",
    variables: { "1": "Aarav Sharma", "2": "ICOA-M-000124", "3": "ICOA-MEM-2026-000124", "4": "PAY-SAMPLE-124", "5": "https://namogange.org/icoa/receipt/ICOA-MEM-2026-000124" },
    submit: true,
  },
  {
    id: "ICOA-PAY-SUCCESS-SW",
    formId: "ICOA-PAY-SUCCESS",
    channel: "staffWhatsApp",
    name: "ngt_icoa_pay_success_staff",
    category: "Utility",
    language: "English",
    parameterKeys: ["membership_id", "reference", "payment_reference", "staff_link"],
    body:
      "Verified payment received for ₹2,000. Membership activated.\nMembership number: {{1}}\nApplication: {{2}}\nPayment reference: {{3}}\nSecure record: {{4}}",
    variables: { "1": "ICOA-M-000124", "2": "ICOA-MEM-2026-000124", "3": "PAY-SAMPLE-124", "4": ADMIN_SAMPLE_RECORD },
    submit: true,
  },
  {
    id: "ICOA-PAY-FAILED-VW",
    formId: "ICOA-PAY-FAILED",
    channel: "visitorWhatsApp",
    name: "ngt_icoa_pay_failed_visitor",
    category: "Utility",
    language: "English",
    parameterKeys: ["name", "reference", "payment_link"],
    body:
      "Dear {{1}},\n\nYour ₹2,000 lifetime membership payment has not been completed. Membership is not activated.\n\nApplication reference: {{2}}\nCheck your payment status or retry using the secure payment link: {{3}}\n\nIf you have already been debited, contact ICOA before retrying.\n\nInternational Council of AYUSH (ICOA)",
    variables: { "1": "Aarav Sharma", "2": "ICOA-MEM-2026-000124", "3": "https://namogange.org/icoa/pay/ICOA-MEM-2026-000124" },
    submit: true,
  },
  {
    id: "ICOA-PAY-FAILED-SW",
    formId: "ICOA-PAY-FAILED",
    channel: "staffWhatsApp",
    name: "ngt_icoa_pay_failed_staff",
    category: "Utility",
    language: "English",
    parameterKeys: ["reference", "staff_link"],
    body:
      "Payment not completed or failed after status reconciliation.\nApplication: {{1}}\nSecure record: {{2}}\n\nReview status before allowing retry or sending any additional message; prevent duplicate charges.",
    variables: { "1": "ICOA-MEM-2026-000124", "2": ADMIN_SAMPLE_RECORD },
    submit: true,
  },
  {
    id: "ICOA-PAY-PENDING-VW",
    formId: "ICOA-PAY-PENDING",
    channel: "visitorWhatsApp",
    name: "ngt_icoa_pay_pending_visitor",
    category: "Utility",
    language: "English",
    parameterKeys: ["name", "reference", "status_link"],
    body:
      "Dear {{1}},\n\nYour ₹2,000 lifetime membership payment is still being verified. Your membership is not activated yet.\n\nApplication reference: {{2}}\nCheck payment status using the secure link: {{3}}\n\nDo not pay again while verification is pending. We will update you once payment status is confirmed.\n\nInternational Council of AYUSH (ICOA)",
    variables: { "1": "Aarav Sharma", "2": "ICOA-MEM-2026-000124", "3": "https://namogange.org/icoa/status/ICOA-MEM-2026-000124" },
    submit: true,
  },
  {
    id: "ICOA-PAY-PENDING-SW",
    formId: "ICOA-PAY-PENDING",
    channel: "staffWhatsApp",
    name: "ngt_icoa_pay_pending_staff",
    category: "Utility",
    language: "English",
    parameterKeys: ["reference", "staff_link"],
    body:
      "Payment status pending or ambiguous; no activation or retry permitted.\nApplication: {{1}}\nSecure record: {{2}}\n\nReconcile the existing payment order before notifying success or allowing retry.",
    variables: { "1": "ICOA-MEM-2026-000124", "2": ADMIN_SAMPLE_RECORD },
    submit: true,
  },

  // ── MARKETING TEMPLATES (Opted-in Outreach & Community) ──────────────────────
  {
    id: "ICOA-MKT-OUTREACH-VW",
    formId: "ICOA-MKT-OUTREACH",
    channel: "visitorWhatsApp",
    name: "ngt_icoa_community_outreach",
    category: "Marketing",
    language: "English",
    parameterKeys: ["name", "programme_title", "official_url"],
    body:
      "Namaste {{1}},\n\nInternational Council of AYUSH (ICOA) invites you to explore our upcoming AYUSH initiative: {{2}}.\n\nConnect with AYUSH doctors, researchers, students, and industry leaders across Ayurveda, Yoga & Naturopathy, Unani, Siddha, Sowa-Rigpa, and Homoeopathy.\n\nLearn more: {{3}}\n\nReply STOP to opt out of ICOA community updates.",
    variables: { "1": "Aarav Sharma", "2": "AYUSH Training & Research Dialogue 2026", "3": "https://namogange.org/activities/missions/icoa" },
    submit: true,
  },
  {
    id: "ICOA-MKT-INVITE-VW",
    formId: "ICOA-MKT-INVITE",
    channel: "visitorWhatsApp",
    name: "ngt_icoa_membership_invite",
    category: "Marketing",
    language: "English",
    parameterKeys: ["name", "official_url"],
    body:
      "Namaste {{1}},\n\nStrengthen the AYUSH ecosystem with the International Council of AYUSH (ICOA). Join AYUSH students, practitioners, researchers, and industry participants for training support, career guidance, and collaborative research.\n\nExplore ICOA membership: {{2}}\n\nReply STOP to opt out of ICOA promotional messages.",
    variables: { "1": "Aarav Sharma", "2": "https://namogange.org/activities/missions/icoa#membership" },
    submit: true,
  },

  // ── AUTHENTICATION TEMPLATES (OTP & Verification) ────────────────────────────
  {
    id: "ICOA-AUTH-OTP-VW",
    formId: "ICOA-AUTH-OTP",
    channel: "visitorWhatsApp",
    name: "ngt_icoa_otp_verification",
    category: "Authentication",
    language: "English",
    parameterKeys: ["otp"],
    body:
      "Your International Council of AYUSH (ICOA) verification code is {{1}}. This code is valid for 5 minutes. Do not share this code with anyone.",
    variables: { "1": "482910" },
    submit: true,
  },
];
