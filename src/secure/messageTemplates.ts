import { sendConfigured } from "./messageTemplates/delivery.ts";
import { applyEmail, colourKeys, hexColour } from "./messageTemplates/render.ts";
import { sanitizeRichHtml } from "./richHtml.ts";
import { Router } from "express";
import { readdirSync, readFileSync } from "node:fs";
import { z } from "zod";
import type { Config } from "./env.ts";
import type { createAuth } from "./auth.ts";
import { EMAIL_DIYA_URL, EMAIL_LOGO_URL, renderEmail } from "./emailLayout.ts";
import { formatInr, teamLetter, visitorLetter, type FormKind } from "./emailTemplates.ts";
import { isEventMessageId, festivalMessages, eventMessageList, sampleEventMessage } from "./eventMessages.ts";
import { HttpError, parse } from "./http.ts";
import { mail } from "./mail.ts";
import { supportsCustom, clearMessageTemplateCache, messageTemplatesCollection as collection, resolveMessageTemplateOverride } from "./messageTemplates/store.ts";
import type { EmailTemplateDef, StoredTemplateDoc, TemplateField, TemplateVariable, WhatsAppTemplateDef, WhatsAppComponents } from "./messageTemplates/types.ts";
import {
  createTemplateSchema as createSchema,
  emptyQuery as empty,
  interpolateTemplateVars as interpolate,
  keyParams,
  previewTemplateSchema as previewSchema,
  testTemplateSchema as testSchema,
  updateTemplateSchema as updateSchema,
  validateHeroImageUrl,
  validateSafeText,
  validateTemplateVariables,
  validateWhatsAppComponents,
  validateEmailAttachments,
} from "./messageTemplates/validation.ts";
import { limit, ip } from "./rate.ts";
import { audit } from "./store.ts";
import { createMedia360Template, listMedia360Templates, media360Configured, whatsappProviderHealth } from "./whatsapp.ts";
import { AVIRAL_GANGA_MEDIA360_TEMPLATES } from "./aviralGangaMetaTemplates.ts";
import { IHEX_MEDIA360_TEMPLATES } from "./ihexMetaTemplates.ts";
import { ICOA_MEDIA360_TEMPLATES } from "./icoaMetaTemplates.ts";
import { icoaFeePaise } from "./icoaIntake.ts";
import { ajoFeePaise } from "./ajoIntake.ts";
import { PHWE_MEDIA360_TEMPLATES } from "./phweMetaTemplates.ts";

export { clearMessageTemplateCache, resolveMessageTemplateOverride };
export type { EmailTemplateDef, TemplateField, TemplateVariable, WhatsAppTemplateDef };

const REGISTRATION_SERVICES: { path: string; label: string }[] = [
  { path: "/event/indo-himalayan-expo", label: "Indo Himalayan Expo" },
  { path: "/event/punjab-health-wellness-expo", label: "Punjab Health & Wellness Expo" },
  { path: "/contact", label: "Contact Us" },
  { path: "/join/volunteer", label: "Volunteer Registration" },
  { path: "/join/memberForm", label: "Member Registration" },
  { path: "/support", label: "Support Requests" },
  { path: "/join/csr", label: "CSR Partnerships" },
  { path: "/join/campus", label: "Student & Campus Engagement" },
  { path: "/donate", label: "Donations & 80G Receipts" },
  { path: "/careers", label: "Careers & Job Applications" },
  { path: "/activities/missions/ayush-mitra", label: "Ayush Mitra" },
  { path: "/event/the-grand-master-of-yoga", label: "The Grand Master of Yoga 2027" },
  { path: "/event/shrimad-bhagwat-katha", label: "Shrimad Bhagwat Katha" },
  { path: "/event/arogya-film-festival", label: "Arogya Film Festival 2027" },
  { path: "/event/international-health-wellness-expo", label: "IHWE 2027" },
  { path: "/event/agritech-innovate-india", label: "Agritech Innovate India" },
  { path: "/event/bharat-organic-expo", label: "Bharat Organic Expo" },
  { path: "/event/bharat-development-welfare-expo", label: "Bharat Development & Welfare Expo" },
  { path: "/activities/missions/aviral-ganga", label: "Aviral Ganga" },
  { path: "/activities/missions/meri-beti-mera-abhiman", label: "Meri Beti Mera Abhiman" },
  { path: "/activities/missions/ngt-farms", label: "NGT Farms" },
  { path: "/activities/missions/indian-folk-tribal-art", label: "Indian Folk & Tribal Art (ICA)" },
  { path: "/activities/missions/vaidhyashala-clinic", label: "Vaidhyashala Clinic" },
  { path: "/activities/missions/ann-sewa", label: "Ann Sewa" },
  { path: "/activities/missions/swachh-swasth-bharat-sankalp", label: "Swachh & Swasth Bharat Sankalp" },
  { path: "/activities/missions/icoa", label: "International Council of AYUSH (ICOA)" },
  { path: "/activities/missions/acharyaji-online", label: "AcharyaJiOnline.com" },
  { path: "/activities/missions/yogshala-jobs", label: "The Yogshala Jobs" },
  { path: "/activities/missions/the-yogshala-clinic", label: "The Yogshala Clinic" },
  { path: "/activities/missions/bachchon-ki-rangshala", label: "Bachchon Ki Rangshala" },
  { path: "/activities/missions/arogya-mantra", label: "Arogya Mantra" },
  { path: "/blog", label: "Blog" },
];

const visitorFields = (subject: string, heading: string, intro: string, outro: string): TemplateField[] => [
  { key: "heroImage", label: "Hero / Diya Artwork", section: "Artwork", default: "", type: "image", builtIn: EMAIL_DIYA_URL, max: 500, rich: false },
  { key: "logoUrl", label: "Trust Logo URL", section: "Artwork", default: EMAIL_LOGO_URL, type: "image", max: 500, rich: false },
  { key: "subject", label: "Email Subject", section: "Header", default: subject, max: 180, essential: true, rich: false },
  { key: "heading", label: "Banner Heading", section: "Header", default: heading, max: 120, rich: false },
  { key: "headlineAccent", label: "Accent Subheading", section: "Header", default: "सेवा ही साधना है", max: 120, rich: false },
  { key: "intro", label: "Opening Message", section: "Body", default: intro, multiline: true, max: 1200, essential: true, rich: true },
  { key: "outro", label: "Closing Note", section: "Footer", default: outro, multiline: true, max: 600, rich: true },
  { key: "accentColor", label: "Accent Colour (rust brand)", section: "Theme", default: "#A94328", max: 20, rich: false },
  { key: "bgColor", label: "Page Background", section: "Theme", default: "#F1E9DE", max: 20, rich: false },
  { key: "cardBg", label: "Card Background", section: "Theme", default: "#FFFDFA", max: 20, rich: false },
  { key: "heroBg", label: "Hero Banner Background", section: "Theme", default: "#111D2D", max: 20, rich: false },
  { key: "footerBg", label: "Footer Background", section: "Theme", default: "#101928", max: 20, rich: false },
  { key: "borderColor", label: "Light Border Colour", section: "Theme", default: "#E3D7C8", max: 20, rich: false },
  { key: "accentBorderColor", label: "Accent Border Colour", section: "Theme", default: "#A94328", max: 20, rich: false },
  { key: "textColor", label: "Primary Text Colour", section: "Theme", default: "#192538", max: 20, rich: false },
  { key: "mutedColor", label: "Muted Text Colour", section: "Theme", default: "#50596B", max: 20, rich: false },
  { key: "headingColor", label: "Heading Colour (on dark)", section: "Theme", default: "#FFFFFF", max: 20, rich: false },
  { key: "eyebrowColor", label: "Eyebrow / Kicker Colour", section: "Theme", default: "#F3C890", max: 20, rich: false },
  { key: "footerTextColor", label: "Footer Muted Text Colour", section: "Theme", default: "#CBD5E1", max: 20, rich: false },
];

const teamFields = (subject: string, heading: string, intro: string): TemplateField[] => [
  { key: "heroImage", label: "Hero / Banner Artwork", section: "Artwork", default: "", type: "image", builtIn: EMAIL_DIYA_URL, max: 500, rich: false },
  { key: "logoUrl", label: "Trust Logo URL", section: "Artwork", default: EMAIL_LOGO_URL, type: "image", max: 500, rich: false },
  { key: "subject", label: "Email Subject", section: "Header", default: subject, max: 180, essential: true, rich: false },
  { key: "heading", label: "Alert Heading", section: "Header", default: heading, max: 120, rich: false },
  { key: "intro", label: "Summary Intro", section: "Body", default: intro, multiline: true, max: 1000, essential: true, rich: true },
  { key: "notifyEmails", label: "Team Notification Emails", section: "Recipients", default: "", type: "emails", max: 500, rich: false },
  { key: "accentColor", label: "Accent Colour (rust brand)", section: "Theme", default: "#A94328", max: 20, rich: false },
  { key: "bgColor", label: "Page Background", section: "Theme", default: "#F1E9DE", max: 20, rich: false },
  { key: "cardBg", label: "Card Background", section: "Theme", default: "#FFFDFA", max: 20, rich: false },
  { key: "heroBg", label: "Hero Banner Background", section: "Theme", default: "#111D2D", max: 20, rich: false },
  { key: "footerBg", label: "Footer Background", section: "Theme", default: "#101928", max: 20, rich: false },
  { key: "borderColor", label: "Light Border Colour", section: "Theme", default: "#E3D7C8", max: 20, rich: false },
  { key: "accentBorderColor", label: "Accent Border Colour", section: "Theme", default: "#A94328", max: 20, rich: false },
  { key: "textColor", label: "Primary Text Colour", section: "Theme", default: "#192538", max: 20, rich: false },
  { key: "mutedColor", label: "Muted Text Colour", section: "Theme", default: "#50596B", max: 20, rich: false },
  { key: "headingColor", label: "Heading Colour (on dark)", section: "Theme", default: "#FFFFFF", max: 20, rich: false },
  { key: "eyebrowColor", label: "Eyebrow / Kicker Colour", section: "Theme", default: "#F3C890", max: 20, rich: false },
  { key: "footerTextColor", label: "Footer Muted Text Colour", section: "Theme", default: "#CBD5E1", max: 20, rich: false },
];

const makeVisitorEmail = (
  key: string,
  name: string,
  servicePath: string,
  serviceLabel: string,
  sampleRef: string,
  editsLive = true,
): EmailTemplateDef => ({
  key,
  channel: "email",
  name,
  group: "Website",
  trigger: `Sent automatically when a visitor submits a ${serviceLabel} form.`,
  live: true,
  editsLive,
  required: false,
  layout: "visitor",
  kind: "service",
  audience: "visitor",
  servicePath,
  serviceLabel,
  variables: [
    { name: "name", label: "Applicant Name", sample: "Aarav Sharma" },
    { name: "reference", label: "Reference ID", sample: sampleRef },
  ],
  fields: visitorFields(
    `${serviceLabel} — Submission Received ({{reference}})`,
    serviceLabel,
    `Dear {{name}},\n\nThank you for your submission to ${serviceLabel}. Your reference ID is {{reference}} and our team will contact you shortly.`,
    `Warm regards,\nNamo Gange Trust — ${serviceLabel}`,
  ),
});

const BUILTIN_EMAIL_TEMPLATES: EmailTemplateDef[] = [
  {
    key: "website.contact.visitor",
    channel: "email",
    name: "Contact Us — Visitor Acknowledgement",
    group: "Website",
    trigger: "Sent automatically when a visitor submits the Contact Us form.",
    live: true,
    editsLive: true,
    required: true,
    layout: "visitor",
    kind: "contact",
    audience: "visitor",
    servicePath: "/contact",
    serviceLabel: "Contact Us",
    variables: [
      { name: "name", label: "Visitor Name", sample: "Aarav Sharma" },
      { name: "reference", label: "Reference ID", sample: "NGT-CNT-2026-1042" },
    ],
    fields: visitorFields(
      "We’ve received your enquiry | {{reference}}",
      "We have heard you,",
      "May Maa Ganga’s grace guide our efforts to serve with compassion and dignity. Thank you for writing to us. We’ve received your message.",
      "Our team will read your message and reply by email. If you write to us again in the meantime, please mention your reference number.",
    ),
  },
  {
    key: "website.contact.team",
    channel: "email",
    name: "Contact Us — Team Alert",
    group: "Website",
    trigger: "Sent to the NGT team when a new Contact Us enquiry arrives.",
    live: true,
    editsLive: true,
    required: false,
    layout: "designed",
    kind: "contact",
    audience: "team",
    servicePath: "/contact",
    serviceLabel: "Contact Us",
    variables: [
      { name: "name", label: "Visitor Name", sample: "Aarav Sharma" },
      { name: "reference", label: "Reference ID", sample: "NGT-CNT-2026-1042" },
    ],
    fields: teamFields(
      "New contact enquiry | {{reference}}",
      "A new message",
      "May Maa Ganga guide us in serving with care. {{name}} sent a message through the website contact form.",
    ),
  },
  {
    key: "website.volunteer.visitor",
    channel: "email",
    name: "Volunteer Application — Confirmation",
    group: "Website",
    trigger: "Sent to applicants after submitting the Volunteer form.",
    live: true,
    editsLive: true,
    required: true,
    layout: "visitor",
    kind: "service",
    audience: "visitor",
    servicePath: "/join/volunteer",
    serviceLabel: "Volunteer Registration",
    variables: [
      { name: "name", label: "Applicant Name", sample: "Priya Verma" },
      { name: "reference", label: "Reference ID", sample: "NGT-VOL-2026-0812" },
    ],
    fields: visitorFields(
      "Volunteer Application Received — {{reference}}",
      "Welcome to the Namo Gange Volunteer Community",
      "Dear {{name}},\n\nThank you for applying to volunteer with Namo Gange Trust. Your application reference is {{reference}}. Our coordinator will contact you soon.",
      "Warm regards,\nVolunteer Desk, Namo Gange Trust",
    ),
  },
  {
    key: "website.donation.receipt",
    channel: "email",
    name: "Donation Receipt & 80G Confirmation",
    group: "Website",
    trigger: "Sent immediately after a Razorpay donation payment is captured.",
    live: true,
    editsLive: true,
    required: true,
    layout: "visitor",
    kind: "service",
    audience: "visitor",
    servicePath: "/donate",
    serviceLabel: "Donations & 80G Receipts",
    variables: [
      { name: "name", label: "Donor Name", sample: "Rohan Mehta" },
      { name: "amount", label: "Donation Amount", sample: "₹2,100" },
      { name: "receiptNumber", label: "Receipt Number", sample: "NGT-80G-2026-0419" },
    ],
    fields: visitorFields(
      "Your donation receipt | {{receiptNumber}}",
      "Thank you for",
      "May Maa Ganga’s grace guide our efforts to serve with compassion and dignity. Thank you for your contribution of {{amount}} (Receipt {{receiptNumber}}).",
      "With gratitude,\nAccounts & Donor Relations, Namo Gange Trust",
    ),
  },
  {
    key: "website.ayush.visitor",
    channel: "email",
    name: "Ayush Mitra — Request Acknowledgement",
    group: "Website",
    trigger: "Sent when a citizen or practitioner submits an Ayush Mitra request.",
    live: true,
    editsLive: true,
    required: false,
    layout: "visitor",
    kind: "service",
    audience: "visitor",
    servicePath: "/activities/missions/ayush-mitra",
    serviceLabel: "Ayush Mitra",
    variables: [
      { name: "name", label: "Applicant Name", sample: "Dr. Kavita Joshi" },
      { name: "reference", label: "Reference ID", sample: "NGT-AYU-2026-0301" },
    ],
    fields: visitorFields(
      "Ayush Mitra Request Received — {{reference}}",
      "Ayush Mitra Acknowledgement",
      "Dear {{name}},\n\nYour Ayush Mitra request ({{reference}}) has been received. Our mission coordinator will review and get in touch.",
      "Namo Gange Trust — Ayush Mitra",
    ),
  },
  {
    key: "website.tgmy.visitor",
    channel: "email",
    name: "TGMY 2027 — Registration Confirmation",
    group: "Website",
    trigger: "Sent after a participant registers for The Grand Master of Yoga 2027.",
    live: true,
    editsLive: true,
    required: false,
    layout: "visitor",
    kind: "service",
    audience: "visitor",
    servicePath: "/event/the-grand-master-of-yoga",
    serviceLabel: "The Grand Master of Yoga 2027",
    variables: [
      { name: "name", label: "Participant Name", sample: "Ananya Nair" },
      { name: "reference", label: "Registration ID", sample: "TGMY-2027-0194" },
    ],
    fields: visitorFields(
      "TGMY 2027 Registration Confirmed — {{reference}}",
      "The Grand Master of Yoga 2027",
      "Dear {{name}},\n\nYour registration for The Grand Master of Yoga 2027 is recorded under {{reference}}.",
      "Namo Gange Trust — TGMY 2027",
    ),
  },
  {
    key: "website.ihwe.visitor",
    channel: "email",
    name: "IHWE 2027 — Expo & Awards Confirmation",
    group: "Website",
    trigger: "Sent on exhibitor, delegate, speaker, or award submission on IHWE 2027.",
    live: true,
    editsLive: true,
    required: false,
    layout: "visitor",
    kind: "service",
    audience: "visitor",
    servicePath: "/event/international-health-wellness-expo",
    serviceLabel: "IHWE 2027",
    variables: [
      { name: "name", label: "Contact Name", sample: "Vikram Malhotra" },
      { name: "reference", label: "Reference ID", sample: "IHWE-2027-0512" },
    ],
    fields: visitorFields(
      "IHWE 2027 Submission Received — {{reference}}",
      "International Health & Wellness Expo 2027",
      "Dear {{name}},\n\nThank you for your IHWE 2027 submission ({{reference}}). Our event desk will reach out with next steps.",
      "Namo Gange Trust — IHWE 2027",
    ),
  },
  {
    key: "website.agritech.visitor",
    channel: "email",
    name: "Agritech Innovate India — Enquiry Receipt",
    group: "Website",
    trigger: "Sent when an exhibitor or visitor submits an Agritech Innovate India form.",
    live: true,
    editsLive: true,
    required: false,
    layout: "visitor",
    kind: "service",
    audience: "visitor",
    servicePath: "/event/agritech-innovate-india",
    serviceLabel: "Agritech Innovate India",
    variables: [
      { name: "name", label: "Applicant Name", sample: "Suresh Patel" },
      { name: "reference", label: "Reference ID", sample: "AGRI-2027-0118" },
    ],
    fields: visitorFields(
      "Agritech Innovate India Enquiry — {{reference}}",
      "Agritech Innovate India",
      "Dear {{name}},\n\nWe have received your Agritech Innovate India enquiry ({{reference}}). Our team will connect with you shortly.",
      "Namo Gange Trust — Agritech Desk",
    ),
  },
  {
    key: "careers.application.received",
    channel: "email",
    name: "Careers — Application Received",
    group: "Careers",
    trigger: "Sent when a candidate completes their job application.",
    live: true,
    editsLive: true,
    required: true,
    layout: "visitor",
    kind: "service",
    audience: "visitor",
    servicePath: "/careers",
    serviceLabel: "Careers & Job Applications",
    variables: [
      { name: "name", label: "Candidate Name", sample: "Neha Kapoor" },
      { name: "role", label: "Job Title", sample: "Programme Coordinator" },
      { name: "reference", label: "Application ID", sample: "NGT-JOB-2026-0087" },
    ],
    fields: visitorFields(
      "Application Received for {{role}} — {{reference}}",
      "Thank You for Applying to Namo Gange Trust",
      "Dear {{name}},\n\nWe have received your application for {{role}} (Reference: {{reference}}). Our HR team will review your profile and update you.",
      "HR Team, Namo Gange Trust",
    ),
  },
  {
    key: "admin.staff.invite",
    channel: "email",
    name: "Staff Invitation — Account Setup",
    group: "Website",
    trigger: "Sent to a new staff member to set up their admin account and password.",
    live: true,
    editsLive: true,
    required: false,
    layout: "visitor",
    kind: null,
    audience: "team",
    servicePath: null,
    serviceLabel: "Admin Access",
    variables: [
      { name: "name", label: "Staff Name", sample: "Aarav Sharma" },
      { name: "email", label: "Sign-in Email", sample: "aarav@namogange.org" },
      { name: "employeeId", label: "Staff ID", sample: "NGT-STAFF-001" },
      { name: "roleName", label: "Role", sample: "Programme Coordinator" },
      { name: "code", label: "One-time Setup Code", sample: "A1B2C3" },
      { name: "validity", label: "Code Validity", sample: "48 hours" },
    ],
    fields: visitorFields(
      "Your Namo Gange Trust admin account is ready | {{employeeId}}",
      "Welcome to",
      "Dear {{name}},\n\nAn administrator has created your Namo Gange Trust admin account. Your one-time setup code is {{code}} (valid for {{validity}}). Use it to choose your own password and set up your authenticator app.",
      "If you did not expect this email, ignore it and nothing will change.\nWarm regards,\nAdmin Team, Namo Gange Trust",
    ),
  },
  {
    key: "admin.staff.reset",
    channel: "email",
    name: "Staff Password Reset",
    group: "Website",
    trigger: "Sent to a staff member who requested a password reset for their admin account.",
    live: true,
    editsLive: true,
    required: false,
    layout: "visitor",
    kind: null,
    audience: "team",
    servicePath: null,
    serviceLabel: "Admin Access",
    variables: [
      { name: "name", label: "Staff Name", sample: "Aarav Sharma" },
      { name: "code", label: "One-time Reset Code", sample: "A1B2C3" },
      { name: "minutes", label: "Code Validity (minutes)", sample: "15" },
      { name: "email", label: "Sign-in Email", sample: "aarav@namogange.org" },
    ],
    fields: visitorFields(
      "Reset your Namo Gange Trust admin password | {{email}}",
      "Reset your",
      "Dear {{name}},\n\nWe received a request to reset the password for your admin account. Your one-time reset code is {{code}} (valid for {{minutes}} minutes). Use it to choose a new password.",
      "If you did not ask for this, ignore this email. Your password will not change.\nWarm regards,\nAdmin Team, Namo Gange Trust",
    ),
  },
  {
    key: "admin.staff.enroll",
    channel: "email",
    name: "Staff Authenticator Enrollment",
    group: "Website",
    trigger: "Sent to a staff member when a super administrator issues an authenticator enrollment code.",
    live: true,
    editsLive: true,
    required: false,
    layout: "visitor",
    kind: null,
    audience: "team",
    servicePath: null,
    serviceLabel: "Admin Access",
    variables: [
      { name: "name", label: "Staff Name", sample: "Aarav Sharma" },
      { name: "code", label: "Enrollment Code", sample: "A1B2C3" },
    ],
    fields: visitorFields(
      "Your authenticator enrollment code",
      "Set up your",
      "Dear {{name}},\n\nA super administrator issued an enrollment code for your account: {{code}} (valid for 15 minutes). Enter it on the sign-in page together with your email and password to set up your authenticator app.",
      "If you did not expect this, tell your administrator.\nWarm regards,\nAdmin Team, Namo Gange Trust",
    ),
  },
  {
    key: "admin.staff.totp.reset",
    channel: "email",
    name: "Staff Authenticator Reset",
    group: "Website",
    trigger: "Sent to a staff member when a super administrator resets their authenticator.",
    live: true,
    editsLive: true,
    required: false,
    layout: "visitor",
    kind: null,
    audience: "team",
    servicePath: null,
    serviceLabel: "Admin Access",
    variables: [
      { name: "name", label: "Staff Name", sample: "Aarav Sharma" },
    ],
    fields: visitorFields(
      "Your authenticator was reset",
      "Your authenticator",
      "Dear {{name}},\n\nA super administrator reset your authenticator and signed out your sessions. On your next sign-in you will scan a new QR code to set up your authenticator app again.",
      "If you did not ask for this, tell your administrator at once.\nWarm regards,\nAdmin Team, Namo Gange Trust",
    ),
  },
  {
    key: "admin.staff.security.alert",
    channel: "email",
    name: "Staff Security Alert",
    group: "Website",
    trigger: "Sent to a staff member when two-step verification is enabled or a new device signs in to their admin account.",
    live: true,
    editsLive: true,
    required: false,
    layout: "visitor",
    kind: null,
    audience: "team",
    servicePath: null,
    serviceLabel: "Admin Access",
    variables: [
      { name: "name", label: "Staff Name", sample: "Aarav Sharma" },
      { name: "event", label: "Security Event", sample: "Authenticator enrolled" },
    ],
    fields: visitorFields(
      "Security notice",
      "A new device",
      "Dear {{name}},\n\n{{event}} on your Namo Gange Trust admin account. If this was you, no action is needed. If it was not, reset your password and tell your administrator at once.",
      "If this was not you, reset your password at once.\nWarm regards,\nAdmin Team, Namo Gange Trust",
    ),
  },
  {
    key: "website.donation.team",
    channel: "email",
    name: "Donation Received — Team Alert",
    group: "Website",
    trigger: "Sent to the NGT team when a Razorpay donation payment is captured.",
    live: true,
    editsLive: true,
    required: false,
    layout: "designed",
    kind: "service",
    audience: "team",
    servicePath: "/donate",
    serviceLabel: "Donations & 80G Receipts",
    variables: [
      { name: "name", label: "Donor Name", sample: "Rohan Mehta" },
      { name: "amount", label: "Donation Amount", sample: "₹2,100" },
      { name: "receiptNumber", label: "Receipt Number", sample: "NGT-80G-2026-0419" },
    ],
    fields: teamFields(
      "Donation received: {{amount}} from {{name}} | {{receiptNumber}}",
      "A new offering",
      "May Maa Ganga guide us in serving with care. {{name}} donated {{amount}} (Receipt {{receiptNumber}}).",
    ),
  },
  {
    key: "website.volunteer.team",
    channel: "email",
    name: "Volunteer Application — Team Alert",
    group: "Website",
    trigger: "Sent to the NGT team when a new volunteer application arrives.",
    live: true,
    editsLive: true,
    required: false,
    layout: "designed",
    kind: "service",
    audience: "team",
    servicePath: "/join/volunteer",
    serviceLabel: "Volunteer Registration",
    variables: [
      { name: "name", label: "Applicant Name", sample: "Priya Verma" },
      { name: "reference", label: "Reference ID", sample: "NGT-VOL-2026-0812" },
    ],
    fields: teamFields(
      "New volunteer application: {{name}} | {{reference}}",
      "A new volunteer",
      "May Maa Ganga guide us in serving with care. {{name}} applied to volunteer.",
    ),
  },
  {
    key: "website.csr.team",
    channel: "email",
    name: "CSR Partnership — Team Alert",
    group: "Website",
    trigger: "Sent to the NGT team when a new CSR partnership enquiry arrives.",
    live: true,
    editsLive: true,
    required: false,
    layout: "designed",
    kind: "service",
    audience: "team",
    servicePath: "/join/csr",
    serviceLabel: "CSR Partnerships",
    variables: [
      { name: "name", label: "Contact Name", sample: "Vikram Malhotra" },
      { name: "reference", label: "Reference ID", sample: "NGT-CSR-2026-0049" },
    ],
    fields: teamFields(
      "New partnership enquiry: {{name}} | {{reference}}",
      "A new opportunity",
      "May Maa Ganga guide us in serving with care. {{name}} sent a partnership enquiry.",
    ),
  },
  {
    key: "website.support.team",
    channel: "email",
    name: "Supporter Registration — Team Alert",
    group: "Website",
    trigger: "Sent to the NGT team when a new supporter registration arrives.",
    live: true,
    editsLive: true,
    required: false,
    layout: "designed",
    kind: "service",
    audience: "team",
    servicePath: "/support",
    serviceLabel: "Support Requests",
    variables: [
      { name: "name", label: "Supporter Name", sample: "Aarav Sharma" },
      { name: "reference", label: "Reference ID", sample: "NGT-SUP-2026-0314" },
    ],
    fields: teamFields(
      "New supporter registration: {{name}} | {{reference}}",
      "A new supporter",
      "May Maa Ganga guide us in serving with care. {{name}} registered as an individual supporter.",
    ),
  },
  {
    key: "website.member.team",
    channel: "email",
    name: "Member Application — Team Alert",
    group: "Website",
    trigger: "Sent to the NGT team when a new membership application arrives.",
    live: true,
    editsLive: true,
    required: false,
    layout: "designed",
    kind: "service",
    audience: "team",
    servicePath: "/join/memberForm",
    serviceLabel: "Member Registration",
    variables: [
      { name: "name", label: "Applicant Name", sample: "Neha Kapoor" },
      { name: "reference", label: "Reference ID", sample: "NGT-MEM-2026-0211" },
    ],
    fields: teamFields(
      "New membership application: {{name}} | {{reference}}",
      "A new member",
      "May Maa Ganga guide us in serving with care. {{name}} applied for membership.",
    ),
  },
  {
    key: "website.campus.team",
    channel: "email",
    name: "Campus Engagement — Team Alert",
    group: "Website",
    trigger: "Sent to the NGT team when a new campus engagement request arrives.",
    live: true,
    editsLive: true,
    required: false,
    layout: "designed",
    kind: "service",
    audience: "team",
    servicePath: "/join/campus",
    serviceLabel: "Student & Campus Engagement",
    variables: [
      { name: "name", label: "Requester Name", sample: "Aarav Sharma" },
      { name: "reference", label: "Reference ID", sample: "NGT-CMP-2026-0155" },
    ],
    fields: teamFields(
      "New campus engagement request: {{name}} | {{reference}}",
      "A campus ready",
      "May Maa Ganga guide us in serving with care. {{name}} sent a campus engagement request.",
    ),
  },
  {
    key: "website.tgmy.team",
    channel: "email",
    name: "The Grand Master of Yoga — Team Alert",
    group: "Website",
    trigger: "Sent to the NGT team when The Grand Master of Yoga gets an update request or a registration fee is paid.",
    live: true,
    editsLive: true,
    required: false,
    layout: "designed",
    kind: "service",
    audience: "team",
    servicePath: "/event/the-grand-master-of-yoga",
    serviceLabel: "The Grand Master of Yoga",
    variables: [
      { name: "event", label: "What Happened", sample: "Registration fee paid" },
      { name: "reference", label: "Reference ID", sample: "NGT-TGM-2026-0155" },
    ],
    fields: teamFields(
      "[Internal] TGMY | {{event}} | {{reference}}",
      "{{event}}",
      "Review the details in the authorised record. Do not forward personal information through group messages.",
    ),
  },
  {
    key: "website.career.team",
    channel: "email",
    name: "Job Application — Team Alert",
    group: "Website",
    trigger: "Sent to the NGT team when a new job application arrives.",
    live: true,
    editsLive: true,
    required: false,
    layout: "designed",
    kind: "service",
    audience: "team",
    servicePath: "/careers",
    serviceLabel: "Careers & Job Applications",
    variables: [
      { name: "name", label: "Candidate Name", sample: "Neha Kapoor" },
      { name: "reference", label: "Application ID", sample: "NGT-JOB-2026-0087" },
    ],
    fields: teamFields(
      "New job application: {{name}} | {{reference}}",
      "A new candidate",
      "May Maa Ganga guide us in serving with care. {{name}} applied for a role from the Careers page.",
    ),
  },
  {
    key: "website.ayush.team",
    channel: "email",
    name: "Ayush Mitra Service Request — Team Alert",
    group: "Website",
    trigger: "Sent to the NGT team when a new Ayush Mitra service request arrives.",
    live: true,
    editsLive: true,
    required: false,
    layout: "designed",
    kind: "service",
    audience: "team",
    servicePath: "/activities/missions/ayush-mitra",
    serviceLabel: "Ayush Mitra",
    variables: [
      { name: "name", label: "Requester Name", sample: "Dr. Kavita Joshi" },
      { name: "reference", label: "Reference ID", sample: "NGT-AYU-2026-0301" },
    ],
    fields: teamFields(
      "New Ayush Mitra service request: {{name}} | {{reference}}",
      "Someone is looking",
      "May Maa Ganga guide us in serving with care. A new Ayush Mitra service request has been received.",
    ),
  },
  {
    key: "website.ayushProvider.team",
    channel: "email",
    name: "Ayush Mitra Provider Application — Team Alert",
    group: "Website",
    trigger: "Sent to the NGT team when a new Ayush Mitra provider application arrives.",
    live: true,
    editsLive: true,
    required: false,
    layout: "designed",
    kind: "service",
    audience: "team",
    servicePath: "/activities/missions/ayush-mitra",
    serviceLabel: "Ayush Mitra",
    variables: [
      { name: "name", label: "Provider Name", sample: "Dr. Kavita Joshi" },
      { name: "reference", label: "Application ID", sample: "NGT-AYP-2026-0301" },
    ],
    fields: teamFields(
      "New provider application: {{name}} | {{reference}}",
      "A new provider",
      "May Maa Ganga guide us in serving with care. {{name}} has applied to join Ayush Mitra as a provider.",
    ),
  },
  makeVisitorEmail("website.member.visitor", "Member Registration — Confirmation", "/join/memberForm", "Member Registration", "NGT-MEM-2026-0211", true),
  makeVisitorEmail("website.support.visitor", "Support Request — Acknowledgement", "/support", "Support Requests", "NGT-SUP-2026-0314", true),
  makeVisitorEmail("website.csr.visitor", "CSR Partnership — Acknowledgement", "/join/csr", "CSR Partnerships", "NGT-CSR-2026-0049", true),
  makeVisitorEmail("website.campus.visitor", "Campus Engagement — Confirmation", "/join/campus", "Student & Campus Engagement", "NGT-CMP-2026-0155", true),
  makeVisitorEmail("website.katha.visitor", "Shrimad Bhagwat Katha — Acknowledgement", "/event/shrimad-bhagwat-katha", "Shrimad Bhagwat Katha", "SBK-2026-0102"),
  makeVisitorEmail("website.aff.visitor", "Arogya Film Festival 2027 — Entry Confirmation", "/event/arogya-film-festival", "Arogya Film Festival 2027", "AFF-2027-0077"),
  makeVisitorEmail("website.boe.visitor", "Bharat Organic Expo — Enquiry Receipt", "/event/bharat-organic-expo", "Bharat Organic Expo", "BOE-2027-0081"),
  makeVisitorEmail("website.bdwe.visitor", "Bharat Development & Welfare Expo — Receipt", "/event/bharat-development-welfare-expo", "Bharat Development & Welfare Expo", "BDWE-2027-0064"),
  makeVisitorEmail("website.ihex.visitor", "Indo Himalayan Expo — Enquiry Receipt", "/event/indo-himalayan-expo", "Indo Himalayan Expo", "IHEX-2027-0039"),
  makeVisitorEmail("website.phwe.visitor", "Punjab Health & Wellness Expo — Receipt", "/event/punjab-health-wellness-expo", "Punjab Health & Wellness Expo", "PHWE-2027-0028"),
  makeVisitorEmail("website.aviral-ganga.visitor", "Aviral Ganga — Mission Acknowledgement", "/activities/missions/aviral-ganga", "Aviral Ganga", "AG-2026-0140"),
  makeVisitorEmail("website.mbma.visitor", "Meri Beti Mera Abhiman — Acknowledgement", "/activities/missions/meri-beti-mera-abhiman", "Meri Beti Mera Abhiman", "MBMA-2026-0192"),
  makeVisitorEmail("website.ngt-farms.visitor", "NGT Farms — Request Acknowledgement", "/activities/missions/ngt-farms", "NGT Farms", "NTF-2026-0053"),
  makeVisitorEmail("website.ica.visitor", "Indian Folk & Tribal Art (ICA) — Receipt", "/activities/missions/indian-folk-tribal-art", "Indian Folk & Tribal Art (ICA)", "ICA-2026-0044"),
  makeVisitorEmail("website.ann-sewa.visitor", "Ann Sewa — Request Receipt", "/activities/missions/ann-sewa", "Ann Sewa", "NGT-AS-HLP-2026-0057"),
];

const makeEventWhatsApp = (
  key: string,
  name: string,
  campaignName: string,
  campaignEnv: string,
  eventLabel: string,
  sampleRef: string,
): WhatsAppTemplateDef => ({
  key,
  channel: "whatsapp",
  name,
  group: "Website",
  trigger: `Sent via WhatsApp after a ${eventLabel} submission.`,
  live: true,
  editsLive: true,
  required: false,
  campaignName,
  campaignEnv,
  recipient: "Visitor mobile",
  recipientEditable: false,
  params: ["{{name}}", "{{reference}}"],
  defaultParams: ["{{name}}", "{{reference}}"],
  bodyDefault: `Namaste {{name}}, we received your submission for ${eventLabel}. Reference: {{reference}}. Our team will contact you shortly.`,
  opusBodyDefault: `Namaste {{name}}, ${eventLabel} submission received (Ref: {{reference}}).`,
  variables: [
    { name: "name", label: "Applicant Name", sample: "Aarav Sharma" },
    { name: "reference", label: "Reference ID", sample: sampleRef },
  ],
});

const BUILTIN_WHATSAPP_TEMPLATES: WhatsAppTemplateDef[] = [
  {
    key: "wa.contact.visitor",
    channel: "whatsapp",
    name: "Contact Us — Visitor WhatsApp",
    group: "Website",
    trigger: "Sent via WhatsApp when a visitor opts in on the Contact Us form.",
    live: true,
    editsLive: true,
    required: false,
    campaignName: "ngt_contact_ack",
    campaignEnv: "AISENSY_CONTACT_CAMPAIGN",
    recipient: "Visitor mobile",
    recipientEditable: false,
    params: ["{{name}}", "{{reference}}"],
    defaultParams: ["{{name}}", "{{reference}}"],
    bodyDefault: "Namaste {{name}}, thank you for contacting Namo Gange Trust. Your reference ID is {{reference}}. Our team will respond shortly.",
    opusBodyDefault: "Namaste {{name}}, thank you for contacting Namo Gange Trust. Ref: {{reference}}.",
    variables: [
      { name: "name", label: "Visitor Name", sample: "Aarav Sharma" },
      { name: "reference", label: "Reference ID", sample: "NGT-CNT-2026-1042" },
    ],
  },
  {
    key: "wa.donation.receipt",
    channel: "whatsapp",
    name: "Donation Receipt — Donor WhatsApp",
    group: "Website",
    trigger: "Sent after a donation is captured when the donor opts into WhatsApp.",
    live: true,
    editsLive: true,
    required: true,
    campaignName: "ngt_donation_receipt",
    campaignEnv: "AISENSY_DONATION_CAMPAIGN",
    recipient: "Donor mobile",
    recipientEditable: false,
    params: ["{{name}}", "{{amount}}", "{{receiptNumber}}"],
    defaultParams: ["{{name}}", "{{amount}}", "{{receiptNumber}}"],
    bodyDefault: "Namaste {{name}}, thank you for your donation of {{amount}} to Namo Gange Trust. Receipt No: {{receiptNumber}}.",
    opusBodyDefault: "Thank you {{name}} for donating {{amount}} to Namo Gange Trust. Receipt: {{receiptNumber}}.",
    variables: [
      { name: "name", label: "Donor Name", sample: "Rohan Mehta" },
      { name: "amount", label: "Amount", sample: "₹2,100" },
      { name: "receiptNumber", label: "Receipt Number", sample: "NGT-80G-2026-0419" },
    ],
  },
  {
    key: "wa.volunteer.visitor",
    channel: "whatsapp",
    name: "Volunteer Registration — WhatsApp",
    group: "Website",
    trigger: "Sent to volunteer applicants after submitting the Volunteer form.",
    live: true,
    editsLive: true,
    required: false,
    campaignName: "ngt_volunteer_ack",
    campaignEnv: "AISENSY_VOLUNTEER_CAMPAIGN",
    recipient: "Applicant mobile",
    recipientEditable: false,
    params: ["{{name}}", "{{reference}}"],
    defaultParams: ["{{name}}", "{{reference}}"],
    bodyDefault: "Namaste {{name}}, thank you for registering as a volunteer with Namo Gange Trust. Reference: {{reference}}.",
    opusBodyDefault: null,
    variables: [
      { name: "name", label: "Applicant Name", sample: "Priya Verma" },
      { name: "reference", label: "Reference ID", sample: "NGT-VOL-2026-0812" },
    ],
  },
  {
    key: "wa.events.all",
    channel: "whatsapp",
    name: "IHWE — Enquiry Acknowledgement",
    group: "Website",
    trigger: "Sent after an IHWE enquiry.",
    live: true,
    editsLive: true,
    required: false,
    campaignName: "ngt_event_ack",
    campaignEnv: "AISENSY_EVENT_CAMPAIGN",
    recipient: "Visitor mobile",
    recipientEditable: false,
    params: ["{{name}}", "{{eventName}}", "{{reference}}"],
    defaultParams: ["{{name}}", "{{eventName}}", "{{reference}}"],
    bodyDefault: "Namaste {{name}}, we received your submission for {{eventName}}. Your reference is {{reference}}. Our team will reach out shortly.",
    opusBodyDefault: "Namaste {{name}}, submission received for {{eventName}} (Ref: {{reference}}).",
    variables: [
      { name: "name", label: "Participant Name", sample: "Vikram Malhotra" },
      { name: "eventName", label: "Event / Mission Name", sample: "IHWE 2027" },
      { name: "reference", label: "Reference ID", sample: "IHWE-2027-0512" },
    ],
  },
  {
    key: "wa.careers.otp",
    channel: "whatsapp",
    name: "Careers & Forms — OTP Verification",
    group: "Careers",
    trigger: "Sent when a user requests a mobile OTP on Careers, Support, or Intake forms.",
    live: true,
    editsLive: true,
    required: true,
    campaignName: "ngt_otp_verification",
    campaignEnv: "AISENSY_OTP_CAMPAIGN",
    category: "AUTHENTICATION",
    recipient: "User mobile",
    recipientEditable: false,
    params: ["{{otp}}"],
    defaultParams: ["{{otp}}"],
    bodyDefault: "Your Namo Gange Trust verification code is {{otp}}. Valid for 5 minutes. Do not share this code.",
    opusBodyDefault: null,
    variables: [{ name: "otp", label: "OTP Code", sample: "482910" }],
  },
  {
    key: "wa.admin.alert", channel: "whatsapp", name: "Admin Team Alert", group: "Website",
    trigger: "Sent to the form's own team WhatsApp number, or to the default team numbers when that box is empty (Settings → Keys & integrations).", live: true, editsLive: true, required: false,
    campaignName: "", campaignEnv: "", category: "UTILITY", recipient: "Team WhatsApp numbers", recipientEditable: false,
    params: ["{{message}}"], defaultParams: ["{{message}}"], bodyDefault: "{{message}}", opusBodyDefault: "{{message}}",
    variables: [{ name: "message", label: "Alert message", sample: "A new submission is ready for review." }],
  },
  {
    key: "wa.careers.status", channel: "whatsapp", name: "Careers Application Status", group: "Careers",
    trigger: "Sent when HR changes a candidate's application status and notifications are enabled.", live: true, editsLive: true, required: false,
    campaignName: "", campaignEnv: "", category: "UTILITY", recipient: "Candidate verified mobile", recipientEditable: false,
    params: ["{{name}}", "{{jobTitle}}", "{{applicationId}}", "{{status}}"], defaultParams: ["{{name}}", "{{jobTitle}}", "{{applicationId}}", "{{status}}"],
    bodyDefault: "Namaste {{name}}, your application for {{jobTitle}} ({{applicationId}}) has a status update: {{status}}.",
    opusBodyDefault: "Namaste {{name}}, your {{jobTitle}} application status is now {{status}}. Reference: {{applicationId}}.",
    variables: [
      { name: "name", label: "Candidate name", sample: "Aarav Sharma" },
      { name: "jobTitle", label: "Job title", sample: "Programme Coordinator" },
      { name: "applicationId", label: "Application reference", sample: "NGT-CAREER-2026-0123" },
      { name: "status", label: "Application status", sample: "Under review" },
    ],
  },
  makeEventWhatsApp("wa.ayush.visitor", "Ayush Mitra — WhatsApp Ack", "ngt_ayush_ack", "AISENSY_AYUSH_CAMPAIGN", "Ayush Mitra", "NGT-AYU-2026-0301"),
  makeEventWhatsApp("wa.tgmy.visitor", "TGMY 2027 — WhatsApp Ack", "ngt_tgmy_ack", "AISENSY_TGMY_CAMPAIGN", "TGMY 2027", "TGMY-2027-0194"),
  makeEventWhatsApp("wa.katha.visitor", "Shrimad Bhagwat Katha — WhatsApp Ack", "ngt_katha_ack", "AISENSY_KATHA_CAMPAIGN", "Shrimad Bhagwat Katha", "SBK-2026-0102"),
  makeEventWhatsApp("wa.aff.visitor", "Arogya Film Festival — WhatsApp Ack", "ngt_aff_ack", "AISENSY_AFF_CAMPAIGN", "Arogya Film Festival 2027", "AFF-2027-0077"),
  makeEventWhatsApp("wa.boe.visitor", "Bharat Organic Expo — WhatsApp Ack", "ngt_boe_ack", "AISENSY_BOE_CAMPAIGN", "Bharat Organic Expo", "BOE-2027-0081"),
  makeEventWhatsApp("wa.bdwe.visitor", "BDWE Expo — WhatsApp Ack", "ngt_bdwe_ack", "AISENSY_BDWE_CAMPAIGN", "Bharat Development & Welfare Expo", "BDWE-2027-0064"),
  makeEventWhatsApp("wa.ihex.visitor", "Indo Himalayan Expo — WhatsApp Ack", "ngt_ihex_ack", "AISENSY_IHEX_CAMPAIGN", "Indo Himalayan Expo", "IHEX-2027-0039"),
  makeEventWhatsApp("wa.phwe.visitor", "Punjab Expo — WhatsApp Ack", "ngt_phwe_ack", "AISENSY_PHWE_CAMPAIGN", "Punjab Health & Wellness Expo", "PHWE-2027-0028"),
  makeEventWhatsApp("wa.agritech.visitor", "Agritech Innovate India — WhatsApp Ack", "ngt_agritech_ack", "AISENSY_AGRITECH_CAMPAIGN", "Agritech Innovate India", "AGRI-2027-0118"),
  makeEventWhatsApp("wa.aviral-ganga.visitor", "Aviral Ganga — WhatsApp Ack", "ngt_ag_ack", "AISENSY_AG_CAMPAIGN", "Aviral Ganga", "AG-2026-0140"),
  makeEventWhatsApp("wa.mbma.visitor", "Meri Beti Mera Abhiman — WhatsApp Ack", "ngt_mbma_ack", "AISENSY_MBMA_CAMPAIGN", "Meri Beti Mera Abhiman", "MBMA-2026-0192"),
  makeEventWhatsApp("wa.ngt-farms.visitor", "NGT Farms — WhatsApp Ack", "ngt_ntf_ack", "AISENSY_NTF_CAMPAIGN", "NGT Farms", "NTF-2026-0053"),
  { ...makeEventWhatsApp("wa.ica.visitor", "Indian Folk & Tribal Art — WhatsApp Ack", "ngt_ica_ack", "AISENSY_ICA_CAMPAIGN", "Indian Folk & Tribal Art (ICA)", "ICA-2026-0044"),
    live:false, editsLive:false, trigger:"Preview only. ICA collects email consent only." },
];

const META_CAMPAIGN_SPECS = [
  ...AVIRAL_GANGA_MEDIA360_TEMPLATES,
  ...IHEX_MEDIA360_TEMPLATES,
  ...PHWE_MEDIA360_TEMPLATES,
  ...ICOA_MEDIA360_TEMPLATES,
];
const META_CAMPAIGN_CATALOG: WhatsAppTemplateDef[] = META_CAMPAIGN_SPECS.map((spec) => {
  const variables = spec.parameterKeys.map((name, index) => ({
    name,
    label: name.replace(/_/g, " "),
    sample: spec.variables[String(index + 1)] ?? "Sample value",
  }));
  const namedBody = spec.body.replace(/\{\{(\d+)\}\}/g, (_match, slot: string) => `{{${spec.parameterKeys[Number(slot) - 1] ?? "unknown"}}}`);
  const audience = spec.channel === "staffWhatsApp" ? "team" : "visitor";
  const category = spec.category === "Marketing" ? "MARKETING" : spec.category === "Authentication" ? "AUTHENTICATION" : "UTILITY";
  return {
    key: `wa.provider.${spec.name}`,
    channel: "whatsapp",
    name: `${spec.name} — ${audience === "team" ? "Team" : "Visitor"}`,
    group: "Website",
    trigger: `Provider template for ${spec.formId} ${audience} notifications.`,
    live: true,
    editsLive: true,
    required: false,
    campaignName: spec.name,
    campaignEnv: "MEDIA360",
    category,
    recipient: audience === "team" ? "Configured team number" : "Visitor WhatsApp number",
    recipientEditable: false,
    params: variables.map((variable) => `{{${variable.name}}}`),
    defaultParams: variables.map((variable) => `{{${variable.name}}}`),
    bodyDefault: namedBody,
    opusBodyDefault: namedBody,
    variables,
  };
});

type MessageCopyEntry = {
  label?: string;
  trigger?: string;
  visitorEmailSubject?: string;
  visitorEmail?: string;
  visitorWhatsApp?: string;
  staffEmailSubject?: string;
  staffEmail?: string;
  staffWhatsApp?: string;
  /** false: the visitor's WhatsApp copy is catalogued for review but never sent (the form collects no phone number) */
  visitorWhatsAppLive?: boolean;
};

const MESSAGE_COPY_SOURCES: Array<{ file: string; servicePath: string; serviceLabel: string; prefix: string }> = [
  { file: "arogyaMantraMessageCopy.json", servicePath: "/activities/missions/arogya-mantra", serviceLabel: "Arogya Mantra", prefix: "AM" },
  { file: "icaMessageCopy.json", servicePath: "/activities/missions/indian-folk-tribal-art", serviceLabel: "Indian Folk & Tribal Art", prefix: "ICA" },
  { file: "clinicMessageCopy.json", servicePath: "/activities/missions/vaidhyashala-clinic", serviceLabel: "Vaidhyashala Clinic", prefix: "VCL" },
  { file: "annSewaMessageCopy.json", servicePath: "/activities/missions/ann-sewa", serviceLabel: "Ann Sewa", prefix: "AS" },
  { file: "aviralGangaMessageCopy.json", servicePath: "/activities/missions/aviral-ganga", serviceLabel: "Aviral Ganga", prefix: "AG" },
  { file: "bdweMessageCopy.json", servicePath: "/event/bharat-development-welfare-expo", serviceLabel: "Bharat Development & Welfare Expo", prefix: "BDWE" },
  { file: "boeMessageCopy.json", servicePath: "/event/bharat-organic-expo", serviceLabel: "Bharat Organic Expo", prefix: "BOE" },
  { file: "ihexMessageCopy.json", servicePath: "/event/indo-himalayan-expo", serviceLabel: "Indo Himalayan Expo", prefix: "IHEX" },
  { file: "mbmaMessageCopy.json", servicePath: "/activities/missions/meri-beti-mera-abhiman", serviceLabel: "Meri Beti Mera Abhiman", prefix: "MBMA" },
  { file: "ngtFarmsMessageCopy.json", servicePath: "/activities/missions/ngt-farms", serviceLabel: "NGT Farms", prefix: "NTF" },
  // The SSBS worker reads the saved email templates (subject, body, heading, recipients) on every send: edits go live
  { file: "ssbsMessageCopy.json", servicePath: "/activities/missions/swachh-swasth-bharat-sankalp", serviceLabel: "Swachh & Swasth Bharat Sankalp", prefix: "SSBS" },
  { file: "phweMessageCopy.json", servicePath: "/event/punjab-health-wellness-expo", serviceLabel: "Punjab Health & Wellness Expo", prefix: "PHWE" },
  { file: "icoaMessageCopy.json", servicePath: "/activities/missions/icoa", serviceLabel: "International Council of AYUSH (ICOA)", prefix: "ICOA" },
  // AcharyaJiOnline.com: ajoNotifications.ts reads the saved templates on every send
  { file: "ajoMessageCopy.json", servicePath: "/activities/missions/acharyaji-online", serviceLabel: "AcharyaJiOnline.com", prefix: "AJO" },
  // The Yogshala Jobs: yogshalaJobsNotifications.ts reads the saved templates on every send
  { file: "yogshalaJobsMessageCopy.json", servicePath: "/activities/missions/yogshala-jobs", serviceLabel: "The Yogshala Jobs", prefix: "YJ" },
  { file: "yogshalaClinicMessageCopy.json", servicePath: "/activities/missions/the-yogshala-clinic", serviceLabel: "The Yogshala Clinic", prefix: "YSC" },
  { file: "bkrMessageCopy.json", servicePath: "/activities/missions/bachchon-ki-rangshala", serviceLabel: "Bachchon Ki Rangshala", prefix: "BKR" },
  // Blog (/blog): blogNotifications.ts reads the saved email templates on every send. Its forms collect no phone number,
  // so the visitor's WhatsApp copy is listed for review only (visitorWhatsAppLive: false); the team's is sent.
  { file: "blogMessageCopy.json", servicePath: "/blog", serviceLabel: "Blog", prefix: "BLOG" },
];

/** Copy files whose worker reads the saved email template on every send, so an admin edit changes the next message */
const LIVE_COPY_PREFIXES = new Set(discoverMessageCopySources().map(source => source.prefix));

/** What a stored document overrides; a reset archives these and a later edit starts again from the built-in copy */
const OVERRIDE_FIELDS = ["enabled", "name", "values", "campaignName", "category", "headerImage", "recipient", "params", "body", "opusBody", "components", "variableMapping", "internalDescription", "preheader", "attachments", "variableFallbacks"] as const;
/** Cleared too when an archived override is reused after a reset, so an old review (e.g. "pending") never comes back */
const REVIEW_FIELDS = ["approvalStatus", "enabledBeforeReview", "approvalRequestedAt", "approvalRequestedBy", "reviewedAt", "reviewedBy", "rejectionReason", "language", "purpose"] as const;

/** The on/off state to bring back when a review ends: kept from the start of the review, however many edits it has */
const stateBeforeReview = (doc: StoredTemplateDoc | null | undefined, enabledNow: boolean) =>
  (doc?.approvalStatus === "pending" || doc?.approvalStatus === "rejected") && doc.enabledBeforeReview !== undefined ? doc.enabledBeforeReview : enabledNow;

const SAMPLE_VAR_VALUES: Record<string, { label: string; sample: string }> = {
  first_name: { label: "First name", sample: "Sample" },
  visit_date: { label: "Confirmed visit date", sample: "15 March 2027" },
  visit_time: { label: "Confirmed visit time", sample: "11:30 AM" },
  clinic_address: { label: "Verified clinic address", sample: "Sample clinic address" },
  clinic_contact: { label: "Verified clinic contact", sample: "Clinic team" },
  approved_response: { label: "Approved enquiry response", sample: "The clinic team will share available timings." },
  full_name: { label: "Full Name", sample: "Aarav Sharma" },
  name: { label: "Name", sample: "Aarav Sharma" },
  recipient_name: { label: "Recipient Name", sample: "Aarav Sharma" },
  reference: { label: "Reference ID", sample: "NGT-2026-1042" },
  enquiry_id: { label: "Enquiry ID", sample: "AFF-2027-0101" },
  official_url: { label: "Official Page URL", sample: "https://namogange.org" },
  record_url: { label: "Admin Record URL", sample: "https://admin.namogange.org" },
  support_link: { label: "Support Link", sample: "https://namogange.org/support" },
  session_details: { label: "Session Details", sample: "Hall A · 10:30 AM" },
  updated_instructions_link: { label: "Instructions Link", sample: "https://namogange.org/event/arogya-film-festival" },
  fee_amount: { label: "Fee Amount", sample: "₹1,500" },
  payment_link: { label: "Payment Link", sample: "https://namogange.org/pay" },
  receipt_number: { label: "Receipt Number", sample: "NGT-REC-2026-019" },
  submission_link: { label: "Submission Link", sample: "https://namogange.org/submit" },
  // Swachh & Swasth Bharat Donation Interest above INR 2,100: emails show the masked PAN, WhatsApp only its status
  pan: { label: "PAN (masked)", sample: "ABCDE****F" },
  pan_status: { label: "PAN Status", sample: "Received" },
  category: { label: "Category", sample: "AYUSH Professional" },
  discipline: { label: "AYUSH Discipline", sample: "Ayurveda" },
  type: { label: "Type / Topic", sample: "Research collaboration" },
  organisation: { label: "Organisation", sample: "Sample AYUSH Institute" },
  membership_id: { label: "Membership ID", sample: "ICOA-M-000124" },
  payment_reference: { label: "Payment Reference", sample: "PAY-SAMPLE-124" },
  staff_link: { label: "Staff Record Link", sample: "https://admin.namogange.org/icoa-submissions?open=ICOA-MEM-2026-000124" },
  receipt_link: { label: "Receipt Link", sample: "https://namogange.org/icoa/receipt/ICOA-MEM-2026-000124" },
  status_link: { label: "Status Link", sample: "https://namogange.org/icoa/status/ICOA-MEM-2026-000124" },
  programme_title: { label: "Programme Title", sample: "AYUSH Training & Research Dialogue 2026" },
  service: { label: "Service / Category", sample: "Satyanarayan Puja" },
  city: { label: "City", sample: "Ghaziabad" },
  vendor_ref: { label: "Provider Application", sample: "AJO-VND-2026-000001" },
  amount: { label: "Amount", sample: "₹2,500" },
  milestone_status: { label: "Status", sample: "Approved" },
  milestone_note: { label: "Staff Note", sample: "Pandit confirmed for 12 January, 10:00 AM; quotation agreed directly." },
  date: { label: "Appointment Date", sample: "15 Jan 2027" },
  time: { label: "Appointment Time", sample: "10:30 AM" },
  practitioner_or_team: { label: "Practitioner / Team", sample: "Ayurveda Practitioner" },
  visit_details: { label: "Visit Details", sample: "In-clinic · Kalkaji, New Delhi" },
  alternative_date: { label: "Alternative Date", sample: "17 Jan 2027" },
  alternative_time: { label: "Alternative Time", sample: "11:00 AM" },
  adult_contact_name: { label: "Adult Contact Name", sample: "Aarav Sharma" },
  secure_record_url: { label: "Secure Record URL", sample: "https://admin.namogange.org/bachchon-ki-rangshala-submissions" },
  // The Yogshala Jobs (Yogshala_Jobs_Messages_EN.docx placeholders)
  reference_number: { label: "Reference Number", sample: "REF-2026-000124" },
  support_email: { label: "Support Email", sample: "info@namogange.org" },
  portal_url: { label: "Job Portal URL (careers page)", sample: "https://namogange.org/career" },
  submitted_at: { label: "Submitted At", sample: "23 Dec 2026, 10:15 am" },
  staff_record_url: { label: "Staff Record Link", sample: "https://admin.namogange.org/yogshala-jobs-submissions?open=000000000000000000000000" },
  status: { label: "Request Status", sample: "under review" },
  case_update: { label: "Case Update", sample: "Our team has reviewed your profile details." },
  next_step: { label: "Next Step", sample: "We will contact you when a suitable opportunity is available." },
  missing_items: { label: "Information Needed", sample: "a copy of your latest certification" },
  // Mission, event and blog copy files: without an entry here a test message shows the variable's own name
  reference_no: { label: "Reference Number", sample: "NGT-2026-000124" },
  received_at: { label: "Received At", sample: "23 Dec 2026, 10:15 am IST" },
  submitted_at_ist: { label: "Submitted At", sample: "23 Dec 2026, 10:15 am IST" },
  action_url: { label: "Website Link", sample: "https://namogange.org/blog" },
  crm_url: { label: "Admin Record URL", sample: "https://admin.namogange.org" },
  crm_record_url: { label: "Admin Record URL", sample: "https://admin.namogange.org" },
  registration_url: { label: "Registration Link", sample: "https://namogange.org/event/bharat-organic-expo-2027" },
  map_url: { label: "Venue Map Link", sample: "https://namogange.org/event/bharat-organic-expo-2027" },
  feedback_url: { label: "Feedback Link", sample: "https://namogange.org/event/bharat-organic-expo-2027" },
  source_screen: { label: "Website Section", sample: "Enquiry form" },
  reason: { label: "Reason", sample: "Please add the source of the figures you quote." },
  subject: { label: "Subject", sample: "Programme details" },
  mode: { label: "Mode", sample: "Online" },
  interest: { label: "Interest", sample: "Community programmes" },
  primary_interest: { label: "Primary Interest", sample: "Natural farming" },
  programme_interest: { label: "Programme Interest", sample: "Farm visit" },
  partnership_interest: { label: "Partnership Interest", sample: "Programme support" },
  market_interest: { label: "Market Interest", sample: "Organic produce" },
  support_interest: { label: "Support Interest", sample: "Farmer training" },
  product_category: { label: "Product Category", sample: "Organic food" },
  product_interest: { label: "Product Interest", sample: "Organic food" },
  visitor_count: { label: "Number of Visitors", sample: "25" },
  visitor_id: { label: "Visitor ID", sample: "BOE-VIS-2027-000124" },
  institution: { label: "Institution", sample: "Sample Public School" },
  org: { label: "Organisation", sample: "Sample Foundation" },
  kind: { label: "Request Type", sample: "Workshop" },
  art: { label: "Art Form", sample: "Madhubani painting" },
  support: { label: "Support Needed", sample: "Exhibition opportunity" },
  experience: { label: "Experience", sample: "5 years" },
  group: { label: "Group Name", sample: "Sample Folk Group" },
  members: { label: "Group Members", sample: "8" },
  district: { label: "District", sample: "Ghaziabad" },
  state: { label: "State", sample: "Uttar Pradesh" },
  location: { label: "Location", sample: "Ghaziabad, Uttar Pradesh" },
  availability: { label: "Availability", sample: "Weekends" },
  role: { label: "Role", sample: "Programme Coordinator" },
  commitment: { label: "Commitment", sample: "Keep my neighbourhood clean" },
};

/** What a visitor might have entered, so the preview and test email of a main form reads like a real one */
const SAMPLE_FORM_DATA: Record<string, Record<string, unknown>> = {
  contact: { enquiryType: "General", message: "Please share the details of your next programme." },
  csr: { organisationName: "Sample Foundation", organisationType: "Company", project: "Ann Sewa", supportType: "Programme support", location: "Ghaziabad", purpose: "CSR partnership", brief: "We would like to support a ration distribution drive." },
  support: { prefferedContribution: "Time", city: "Ghaziabad", state: "Uttar Pradesh" },
  volunteer: { city: "Ghaziabad", stateUt: "Uttar Pradesh", availability: ["Weekends"] },
  member: { membership: "1year", city: "Ghaziabad", state: "Uttar Pradesh" },
};

/** Names the copy files use for the reference shown in the email's reference box, first match wins */
const REFERENCE_VARIABLES = ["reference", "reference_no", "reference_number", "receiptNumber", "enquiry_id", "receipt_number", "vendor_ref", "membership_id", "visitor_id", "payment_reference"];

function extractVariablesFromTexts(texts: string[]): TemplateVariable[] {
  const names = new Set<string>();
  for (const text of texts) {
    for (const match of text.matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)) {
      names.add(match[1]);
    }
  }
  return [...names].map((name) => ({
    name,
    label: SAMPLE_VAR_VALUES[name]?.label ?? name.replace(/_/g, " "),
    sample: SAMPLE_VAR_VALUES[name]?.sample ?? name,
  }));
}

/** The usual fee, typed in the approved WhatsApp wording of these pages. Staff may put {{amount}} there: the fee charged. */
const WRITTEN_FEES: Record<string, string> = { ICOA: formatInr(icoaFeePaise), AJO: formatInr(ajoFeePaise) };
function copyVariables(prefix: string, texts: string[]): TemplateVariable[] {
  const fee = WRITTEN_FEES[prefix], amount = { name: "amount", label: "Registration fee", sample: fee };
  return extractVariablesFromTexts(texts).map((variable) => fee && variable.name === "amount" ? amount : variable);
}
function whatsappVariables(prefix: string, text: string): TemplateVariable[] {
  const vars = copyVariables(prefix, [text]), fee = WRITTEN_FEES[prefix];
  return fee && text.includes(fee) && !vars.some((variable) => variable.name === "amount") ? [...vars, { name: "amount", label: "Registration fee", sample: fee }] : vars;
}

type MessageCopySource = { file: string; servicePath: string; serviceLabel: string; prefix: string };

/**
 * Combines explicit MESSAGE_COPY_SOURCES with any newly added *MessageCopy.json file in this directory
 * so new mission/event message copy files automatically appear in /message-templates.
 */
function discoverMessageCopySources(): MessageCopySource[] {
  const known = new Set(MESSAGE_COPY_SOURCES.map((src) => src.file));
  const discovered: MessageCopySource[] = [...MESSAGE_COPY_SOURCES];
  let files: string[] = [];
  try {
    files = readdirSync(new URL(".", import.meta.url));
  } catch {
    return discovered;
  }
  for (const file of files.sort()) {
    if (!file.endsWith("MessageCopy.json") || known.has(file)) continue;
    const base = file.slice(0, -"MessageCopy.json".length);
    const words = base.replace(/([a-z0-9])([A-Z])/g, "$1 $2").trim();
    const slug = words.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const label = words
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(" ");
    const prefix = base.replace(/[^a-zA-Z0-9]/g, "").toUpperCase() || slug.toUpperCase();
    discovered.push({
      file,
      servicePath: `/activities/missions/${slug}`,
      serviceLabel: label || base,
      prefix,
    });
  }
  return discovered;
}

function loadJsonMessageTemplates(): { emails: EmailTemplateDef[]; whatsapps: WhatsAppTemplateDef[] } {
  const emails: EmailTemplateDef[] = [];
  const whatsapps: WhatsAppTemplateDef[] = [];

  for (const src of discoverMessageCopySources()) {
    let raw: Record<string, MessageCopyEntry> = {};
    try {
      raw = JSON.parse(readFileSync(new URL(`./${src.file}`, import.meta.url), "utf8")) as Record<string, MessageCopyEntry>;
    } catch {
      continue;
    }
    for (const [code, entry] of Object.entries(raw)) {
      const pfx = src.prefix.toLowerCase();
      const keyCode = code.toLowerCase();
      const label = entry.label
        ? entry.label.toLowerCase().includes(src.serviceLabel.toLowerCase())
          ? entry.label
          : `${src.serviceLabel} — ${entry.label}`
        : `${src.serviceLabel} (${code})`;
      const visitorTrigger = entry.trigger
        ? entry.trigger.toLowerCase().includes(src.serviceLabel.toLowerCase())
          ? entry.trigger
          : `${src.serviceLabel}: ${entry.trigger}`
        : `Sent to visitor for ${src.serviceLabel} (${code}).`;
      const clinic = src.prefix === "VCL";
      const clinicRequestEmail = !["donation-confirmed", "payment-pending"].includes(code);
      const clinicRequest = ["appointment", "free", "enquiry"].includes(code);
      if (entry.visitorEmail && entry.visitorEmailSubject) {
        const vars = copyVariables(src.prefix, [entry.visitorEmailSubject, entry.visitorEmail]);
        emails.push({
          key: `copy.${pfx}.${keyCode}.visitor.email`,
          channel: "email",
          name: `${label} — Visitor Email`,
          group: "Website",
          trigger: visitorTrigger,
          live: !clinic || clinicRequestEmail,
          editsLive: LIVE_COPY_PREFIXES.has(src.prefix),
          required: false,
          layout: "visitor",
          kind: "service",
          audience: "visitor",
          servicePath: src.servicePath,
          serviceLabel: src.serviceLabel,
          variables: vars,
          fields: visitorFields(entry.visitorEmailSubject, label, entry.visitorEmail,
            src.prefix === "AM" ? "Namo Gange Trust — Arogya Mantra" : `Warm regards,\nNamo Gange Trust — ${src.serviceLabel}`),
        });
      }
      if (entry.staffEmail && entry.staffEmailSubject) {
        const vars = copyVariables(src.prefix, [entry.staffEmailSubject, entry.staffEmail]);
        emails.push({
          key: `copy.${pfx}.${keyCode}.staff.email`,
          channel: "email",
          name: `${src.serviceLabel} (${code}) — Team Alert Email`,
          group: "Website",
          trigger: `Sent to team for ${src.serviceLabel} (${code}).`,
          live: true,
          editsLive: LIVE_COPY_PREFIXES.has(src.prefix),
          required: false,
          layout: "designed",
          kind: "service",
          audience: "team",
          servicePath: src.servicePath,
          serviceLabel: src.serviceLabel,
          variables: vars,
          fields: teamFields(entry.staffEmailSubject, `${src.serviceLabel} (${code})`, entry.staffEmail),
        });
      }
      if (entry.visitorWhatsApp) {
        const vars = copyVariables(src.prefix, [entry.visitorWhatsApp]);
        const campaignSlug = `${pfx}_${code.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`;
        whatsapps.push({
          key: `wa.${pfx}.${keyCode}.visitor`,
          channel: "whatsapp",
          name: `${label} — Visitor WhatsApp`,
          group: "Website",
          trigger: entry.trigger
            ? entry.trigger.toLowerCase().includes(src.serviceLabel.toLowerCase())
              ? entry.trigger
              : `${src.serviceLabel}: ${entry.trigger}`
            : `Sent via WhatsApp to visitor for ${src.serviceLabel} (${code}).`,
          live: (!clinic || clinicRequest) && entry.visitorWhatsAppLive !== false,
          editsLive: true,
          required: false,
          servicePath: src.servicePath,
          serviceLabel: src.serviceLabel,
          campaignName: `ngt_${campaignSlug}_visitor`,
          campaignEnv: `MEDIA360_${src.prefix}_VISITOR`,
          recipient: "Visitor mobile",
          recipientEditable: false,
          params: vars.map((v) => `{{${v.name}}}`),
          defaultParams: vars.map((v) => `{{${v.name}}}`),
          bodyDefault: entry.visitorWhatsApp,
          opusBodyDefault: entry.visitorWhatsApp,
          variables: whatsappVariables(src.prefix, entry.visitorWhatsApp),
        });
      }
      if (entry.staffWhatsApp) {
        const vars = copyVariables(src.prefix, [entry.staffWhatsApp]);
        const campaignSlug = `${pfx}_${code.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`;
        whatsapps.push({
          key: `wa.${pfx}.${keyCode}.staff`,
          channel: "whatsapp",
          name: `${src.serviceLabel} (${code}) — Team WhatsApp`,
          group: "Website",
          trigger: `Sent via WhatsApp to team for ${src.serviceLabel} (${code}).`,
          live: true,
          editsLive: true,
          required: false,
          servicePath: src.servicePath,
          serviceLabel: src.serviceLabel,
          campaignName: `ngt_${campaignSlug}_staff`,
          campaignEnv: `MEDIA360_${src.prefix}_STAFF`,
          recipient: "Team mobile",
          recipientEditable: false,
          params: vars.map((v) => `{{${v.name}}}`),
          defaultParams: vars.map((v) => `{{${v.name}}}`),
          bodyDefault: entry.staffWhatsApp,
          opusBodyDefault: entry.staffWhatsApp,
          variables: whatsappVariables(src.prefix, entry.staffWhatsApp),
        });
      }
    }
  }

  for (const evt of eventMessageList()) {
    const sample = sampleEventMessage(evt.id as Parameters<typeof sampleEventMessage>[0]);
    const raw = festivalMessages[evt.id as keyof typeof festivalMessages];
    const vars = extractVariablesFromTexts([raw.subject, ...raw.body, raw.whatsapp, raw.greeting])
      .map(v => ({ ...v, sample: sample.letter.templateVars?.[v.name] ?? v.sample }));
    emails.push({
      key: `event.${evt.id.toLowerCase()}.email`,
      channel: "email",
      name: `Arogya Film Festival (${evt.id}) — ${evt.name}`,
      group: "Website",
      trigger: evt.useWhen,
      live: true,
      editsLive: true,
      required: false,
      layout: "visitor",
      kind: "service",
      audience: "visitor",
      servicePath: "/event/arogya-film-festival",
      serviceLabel: "Arogya Film Festival 2027",
      variables: vars,
      fields: visitorFields(
        sample.letter.subject,
        sample.letter.spec.headline,
        raw.body.join("\n\n"),
        sample.letter.spec.signoff ?? "Namo Gange Trust, Arogya Film Festival Team",
      ),
    });
    whatsapps.push({
      key: `wa.${evt.id.toLowerCase()}.visitor`,
      channel: "whatsapp",
      name: `Arogya Film Festival (${evt.id}) — ${evt.name} (WhatsApp)`,
      group: "Website",
      trigger: evt.id==="AFF-05" ? "Preview only. The payment link is sent by email." : evt.useWhen,
      live: evt.id!=="AFF-05",
      editsLive: evt.id!=="AFF-05",
      required: false,
      campaignName: `ngt_${evt.id.toLowerCase().replace(/-/g, "_")}`,
      campaignEnv: `AISENSY_${evt.id.replace(/-/g, "_")}`,
      recipient: "Visitor mobile",
      recipientEditable: false,
      params: vars.map((v) => `{{${v.name}}}`),
      defaultParams: vars.map((v) => `{{${v.name}}}`),
      bodyDefault: raw.whatsapp,
      opusBodyDefault: raw.whatsapp,
      variables: vars,
    });
  }

  return { emails, whatsapps };
}

const LOADED_JSON_TEMPLATES = loadJsonMessageTemplates();
const ALL_BUILTIN_EMAIL_TEMPLATES: EmailTemplateDef[] = [...BUILTIN_EMAIL_TEMPLATES, ...LOADED_JSON_TEMPLATES.emails];
const ALL_BUILTIN_WHATSAPP_TEMPLATES: WhatsAppTemplateDef[] = [...BUILTIN_WHATSAPP_TEMPLATES, ...LOADED_JSON_TEMPLATES.whatsapps, ...META_CAMPAIGN_CATALOG];

export function campaignDefaults(key:string) {
  const def = ALL_BUILTIN_WHATSAPP_TEMPLATES.find(t=>t.key===key);
  return def && {campaignName:def.campaignName,params:def.params};
}

function buildEmailValues(def: EmailTemplateDef, doc?: StoredTemplateDoc): Record<string, string> {
  const values: Record<string, string> = {};
  for (const field of def.fields) {
    values[field.key] = doc?.values?.[field.key] ?? field.default;
  }
  return values;
}

function materializeEmail(def: EmailTemplateDef, doc?: StoredTemplateDoc, custom = false) {
  const values = buildEmailValues(def, doc);
  const edited = Boolean(
    doc &&
      (doc.enabled === false ||
        (doc.name && doc.name !== def.name) ||
        def.fields.some((f) => doc.values?.[f.key] !== undefined && doc.values[f.key] !== f.default)),
  );
  return {
    key: def.key,
    name: doc?.name ?? def.name,
    group: doc?.group ?? def.group,
    trigger: def.trigger,
    live: def.live,
    editsLive: def.editsLive,
    required: def.required,
    variables: def.variables,
    enabled: doc?.custom ? Boolean(doc.bound && doc.enabled) : def.required || (doc?.enabled ?? true),
    edited,
    updatedAt: doc?.updatedAt ? doc.updatedAt.toISOString() : null,
    updatedBy: doc?.updatedBy ?? null,
    channel: "email" as const,
    layout: def.layout,
    kind: def.kind ?? null,
    fields: def.fields,
    values,
    audience: doc?.audience ?? def.audience,
    custom,
    servicePath: doc?.servicePath ?? def.servicePath,
    serviceLabel: doc?.serviceLabel ?? def.serviceLabel,
    preheader: doc?.preheader ?? def.preheader,
    attachments: doc?.attachments ?? def.attachments,
    variableFallbacks: doc?.variableFallbacks ?? def.variableFallbacks,
    internalDescription: doc?.internalDescription ?? def.internalDescription,
    language: doc?.language ?? "en",
    sampleTable: null,
  };
}

function materializeWhatsApp(config: Config, def: WhatsAppTemplateDef, doc?: StoredTemplateDoc) {
  const sendsVia = def.key!=="wa.careers.otp" && media360Configured(config) && Boolean(doc?.campaignName ?? def.campaignName)
    ? ("media360" as const) : config.OPUS_API_KEY ? ("opus" as const) : ("none" as const);
  const edited = Boolean(
    doc &&
      (doc.enabled === false ||
        (doc.params && JSON.stringify(doc.params)!==JSON.stringify(def.params)) ||
        (doc.campaignName && doc.campaignName !== def.campaignName) ||
        (doc.category && doc.category !== (def.category ?? "UTILITY")) ||
        (doc.headerImage !== undefined && doc.headerImage !== (def.headerImage ?? "")) ||
        (doc.body !== undefined && doc.body !== def.bodyDefault) ||
        (doc.opusBody !== undefined && doc.opusBody !== def.opusBodyDefault)),
  );
  return {
    key: def.key,
    name: doc?.name ?? def.name,
    group: doc?.group ?? def.group,
    trigger: def.trigger,
    live: def.live,
    editsLive: def.editsLive,
    required: def.required,
    variables: def.variables,
    enabled: doc?.custom ? Boolean(doc.bound && doc.enabled) : def.required || (doc?.enabled ?? true),
    edited,
    updatedAt: doc?.updatedAt ? doc.updatedAt.toISOString() : null,
    updatedBy: doc?.updatedBy ?? null,
    channel: "whatsapp" as const,
    campaignName: doc?.campaignName ?? def.campaignName,
    campaignEnv: def.campaignEnv,
    category: doc?.category ?? def.category ?? "UTILITY",
    headerImage: doc?.headerImage ?? def.headerImage ?? "",
    recipient: doc?.recipient ?? def.recipient,
    recipientEditable: def.recipientEditable,
    params: doc?.params ?? def.params,
    defaultParams: def.defaultParams,
    body: doc?.body !== undefined ? doc.body : def.bodyDefault,
    bodyDefault: def.bodyDefault,
    opusBody: doc?.opusBody !== undefined ? doc.opusBody : def.opusBodyDefault,
    opusBodyDefault: def.opusBodyDefault,
    opusVariables: def.opusVariables ?? def.variables,
    sendsVia,
    appApprovalStatus: doc?.approvalStatus ?? (def.key.startsWith("wa.vcl.") || def.key.startsWith("wa.am.") ? "pending" : "approved"),
    /** pending: the on/off state approval brings back (as the approve route decides it); otherwise null */
    enabledAfterReview: doc?.approvalStatus === "pending" ? (doc.enabledBeforeReview ?? doc.enabled === true) : null,
    approvalRequestedAt: doc?.approvalRequestedAt?.toISOString() ?? null,
    approvalRequestedBy: doc?.approvalRequestedBy ?? null,
    reviewedAt: doc?.reviewedAt?.toISOString() ?? null,
    reviewedBy: doc?.reviewedBy ?? null,
    rejectionReason: doc?.rejectionReason ?? null,
    language: doc?.language ?? "en",
    purpose: doc?.purpose ?? (doc?.category === "MARKETING" || def.category === "MARKETING" ? "marketing" : "transactional"),
    components: doc?.components ?? def.components,
    variableMapping: doc?.variableMapping ?? def.variableMapping,
    internalDescription: doc?.internalDescription ?? def.internalDescription,
    servicePath: doc?.servicePath ?? def.servicePath ?? null,
    serviceLabel: doc?.serviceLabel ?? def.serviceLabel ?? null,
    providerApprovalStatus: "unknown" as "unknown" | "approved" | "pending" | "rejected",
    providerRejectionReason: null as string | null,
    history: (doc?.history ?? []).slice(-30).reverse().map((entry) => ({
      at: entry.at.toISOString(), by: entry.by, action: entry.action, snapshot: entry.snapshot,
    })),
  };
}

function customDefFromDoc(doc: StoredTemplateDoc): EmailTemplateDef {
  const serviceLabel = REGISTRATION_SERVICES.find((s) => s.path === doc.servicePath)?.label ?? doc.serviceLabel ?? "Custom";
  const audience = doc.audience === "team" ? "team" : "visitor";
  return {
    key: doc._id,
    channel: "email",
    name: doc.name ?? "Custom Template",
    group: doc.group ?? "Website",
    trigger: `Custom ${audience} template for ${serviceLabel}.`,
    live: Boolean(doc.bound && doc.enabled),
    editsLive: true,
    required: false,
    layout: audience === "team" ? "designed" : "visitor",
    kind: "service",
    audience,
    servicePath: doc.servicePath ?? "/contact",
    serviceLabel,
    variables: [
      { name: "name", label: "Recipient Name", sample: "Aarav Sharma" },
      { name: "reference", label: "Reference ID", sample: "NGT-2026-0001" },
    ],
    fields:
      audience === "team"
        ? teamFields(`${doc.name ?? "Notification"} — {{reference}}`, doc.name ?? "Team Notification", "New submission from {{name}} ({{reference}}).")
        : visitorFields(
            `${doc.name ?? "Acknowledgement"} — {{reference}}`,
            doc.name ?? "Namo Gange Trust",
            "Dear {{name}},\n\nThank you for your submission ({{reference}}).",
            "Warm regards,\nNamo Gange Trust",
          ),
  };
}

function customWhatsAppDefFromDoc(doc: StoredTemplateDoc): WhatsAppTemplateDef {
  const serviceLabel = REGISTRATION_SERVICES.find((s) => s.path === doc.servicePath)?.label ?? doc.serviceLabel ?? "Custom";
  const body = doc.body ?? `Namaste {{name}}, thank you for connecting with ${serviceLabel}. Reference: {{reference}}.`;
  const components: WhatsAppComponents = doc.components ?? {
    body: { text: body, variables: ["{{name}}", "{{reference}}"] },
  };
  return {
    key: doc._id,
    channel: "whatsapp",
    name: doc.name ?? "Custom WhatsApp Template",
    group: doc.group ?? "Website",
    trigger: `Custom WhatsApp template for ${serviceLabel}.`,
    live: Boolean(doc.bound && doc.enabled),
    editsLive: true,
    required: false,
    campaignName: doc.campaignName ?? "ngt_custom_campaign",
    campaignEnv: "CUSTOM_WHATSAPP",
    recipient: doc.audience === "team" ? "Admin team mobile" : "Visitor mobile",
    recipientEditable: false,
    params: doc.params ?? ["{{name}}", "{{reference}}"],
    defaultParams: ["{{name}}", "{{reference}}"],
    bodyDefault: body,
    opusBodyDefault: body,
    variables: [
      { name: "name", label: "Recipient Name", sample: "Aarav Sharma" },
      { name: "reference", label: "Reference ID", sample: "NGT-2026-0001" },
    ],
    components,
    variableMapping: doc.variableMapping ?? [
      { variable: "{{1}}", dynamicSource: "Recipient Name" },
      { variable: "{{2}}", dynamicSource: "Reference ID" },
    ],
    internalDescription: doc.internalDescription ?? null,
  };
}

async function listAllTemplates(config: Config) {
  // archived documents (deleted custom templates, reset overrides) are kept but never listed
  const docs = await collection().find({ deletedAt: null }).limit(5000).toArray();
  const byKey = new Map(docs.map((d) => [d._id, d]));
  const items = [
    ...ALL_BUILTIN_EMAIL_TEMPLATES.map((def) => materializeEmail(def, byKey.get(def.key), false)),
    ...ALL_BUILTIN_WHATSAPP_TEMPLATES.map((def) => materializeWhatsApp(config, def, byKey.get(def.key))),
    ...docs.filter((d) => d.custom && d.channel !== "whatsapp").map((d) => materializeEmail(customDefFromDoc(d), d, true)),
    ...docs.filter((d) => d.custom && d.channel === "whatsapp").map((d) => ({ ...materializeWhatsApp(config, customWhatsAppDefFromDoc(d), d), custom: true })),
  ];
  let providerTemplates: Awaited<ReturnType<typeof listMedia360Templates>> = [];
  if (media360Configured(config)) {
    try { providerTemplates = await listMedia360Templates(config, "admin:message-templates-status"); } catch { providerTemplates = []; }
  }
  return items.map((item) => {
    if (item.channel !== "whatsapp") return item;
    const provider = providerTemplates.find((entry) => entry.name?.toLowerCase() === item.campaignName.toLowerCase());
    return {
      ...item,
      providerApprovalStatus: provider?.status?.toLowerCase() === "approved" ? "approved" as const
        : provider?.status?.toLowerCase() === "rejected" ? "rejected" as const
          : provider ? "pending" as const : "unknown" as const,
      providerRejectionReason: provider?.rejectionReason ?? provider?.rejectedReason ?? null,
      language: provider?.language ?? item.language,
    };
  });
}

export async function findTemplate(config: Config, key: string) {
  const emailDef = ALL_BUILTIN_EMAIL_TEMPLATES.find((t) => t.key === key);
  if (emailDef) {
    const doc = await collection().findOne({ _id: key, deletedAt: null });
    return { kind: "email" as const, custom: false, def: emailDef, doc, item: materializeEmail(emailDef, doc ?? undefined, false) };
  }
  const waDef = ALL_BUILTIN_WHATSAPP_TEMPLATES.find((t) => t.key === key);
  if (waDef) {
    const doc = await collection().findOne({ _id: key, deletedAt: null });
    return { kind: "whatsapp" as const, custom: false, def: waDef, doc, item: materializeWhatsApp(config, waDef, doc ?? undefined) };
  }
  const doc = await collection().findOne({ _id: key, custom: true, deletedAt: null });
  if (doc) {
    if (doc.channel === "whatsapp") {
      const def = customWhatsAppDefFromDoc(doc);
      return { kind: "whatsapp" as const, custom: true, def, doc, item: { ...materializeWhatsApp(config, def, doc), custom: true } };
    }
    const def = customDefFromDoc(doc);
    return { kind: "email" as const, custom: true, def, doc, item: materializeEmail(def, doc, true) };
  }
  throw new HttpError(404, "Message template not found");
}

function validateFields(values:Record<string,string>,fields:TemplateField[],config:Config) {
  validateSafeText(values);
  for (const [key,value] of Object.entries(values)) {
    const field = fields.find(f=>f.key===key);
    if (!field || value.length > (field.max ?? 4000)) throw new HttpError(400,"Invalid or oversized field: "+key);
    if (field.type==="image") validateHeroImageUrl(value,config);
    if (field.type==="emails" && value.split(/[,;\s]+/).filter(Boolean).some(v=>!z.string().email().safeParse(v).success)) throw new HttpError(400,"Invalid team email address.");
    if (colourKeys.some(k=>k===key) && value && !hexColour.test(value)) throw new HttpError(400,"Use a six-digit hex colour.");
  }
}

function renderEmailPreview(item: ReturnType<typeof materializeEmail>, overrideValues?: Record<string, string>) {
  const vals = { ...item.values, ...(overrideValues ?? {}) };
  const subject = interpolate(vals.subject || item.name, item.variables);
  const heading = interpolate(vals.heading || item.name, item.variables);
  const intro = interpolate(vals.intro || "", item.variables);
  const outro = interpolate(vals.outro || "Namo Gange Trust", item.variables);
  const paragraphs = intro
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  const sampleRef = REFERENCE_VARIABLES.map((name) => item.variables.find((v) => v.name === name)?.sample).find(Boolean) ?? "NGT-2026-0001";
  const sampleName = item.variables.find((v) => v.name === "name")?.sample ?? "Supporter";
  const vars = Object.fromEntries(item.variables.map(v=>[v.name,v.sample]));
  const form = item.key.split(".")[1];
  const eventId = form?.toUpperCase() ?? "";
  const record = {kind:form as FormKind, name:sampleName, reference:sampleRef, email:"sample@example.test",
    createdAt:new Date("2026-01-01T10:00:00Z"), data:SAMPLE_FORM_DATA[form] ?? {}};
  const sample = item.key.startsWith("event.") && isEventMessageId(eventId) ? sampleEventMessage(eventId).letter :
    item.key.startsWith("website.") && ["contact","volunteer","member","campus","support","csr","ayush","ayushProvider"].includes(form)
      ? item.audience==="team" ? teamLetter(record,"https://admin.example.test") : visitorLetter(record)
      : undefined;
  const edits = Object.fromEntries(item.fields.filter(f=>vals[f.key] && vals[f.key]!==f.default).map(f=>[f.key,vals[f.key]]));
  const draft = sample ? applyEmail({...sample,templateVars:vars},edits) : applyEmail({subject,templateVars:vars,spec:{
    title:subject,preheader:subject,department:item.serviceLabel ?? item.group, eyebrow:item.serviceLabel ?? item.group,
    headline:heading,headlineAccent:"", greeting:item.key.startsWith("copy.am.") ? "" : `Namaste ${sampleName},`,intro:paragraphs,
    reference:{label:"Reference",value:sampleRef},note:item.key.startsWith("copy.am.") ? vals.outro : outro,signoff:"Namo Gange Trust",
  }},vals);
  const {html,text} = renderEmail(draft.spec);
  return { subject:draft.subject, html, text };
}

export function previewTemplate(config:Config, found:Awaited<ReturnType<typeof findTemplate>>, draft:z.infer<typeof previewSchema>) {
    if (found.kind === "email") {
      validateFields(draft.values ?? {},found.item.fields,config);
      validateTemplateVariables(Object.values(draft.values ?? {}),found.item.variables);
      return renderEmailPreview(found.item, draft.values);
    }
    validateTemplateVariables([draft.body ?? "",draft.opusBody ?? "",...(draft.params ?? [])],found.item.variables);
    const rawBody = draft.body ?? found.item.body ?? "";
    const rawOpus = draft.opusBody ?? found.item.opusBody ?? "";
    const params = (draft.params ?? found.item.params).map((p, idx) => ({
      slot: String(idx + 1),
      variable: p.replace(/[{}]/g, "").trim(),
      value: interpolate(p, found.item.variables),
    }));
    return {
      campaignName: draft.campaignName ?? found.item.campaignName,
      category: draft.category ?? found.item.category,
      headerImage: draft.headerImage ?? found.item.headerImage,
      appApprovalStatus: found.kind === "whatsapp" ? found.item.appApprovalStatus : undefined,
      params,
      text: rawBody ? interpolate(rawBody, found.item.variables) : undefined,
      opusText: rawOpus ? interpolate(rawOpus, found.item.variables) : undefined,
      sendsVia: found.item.sendsVia,
      warnings: [
        ...([rawBody, rawOpus].some((value) => value.length > 1024) ? ["Message exceeds the common 1,024 character guidance; confirm provider limits."] : []),
        ...(params.length > 10 ? ["More than 10 parameters may not be supported by the selected provider template."] : []),
        ...(params.some((param) => !param.value || param.value.includes("{{")) ? ["One or more sample values are missing or unresolved."] : []),
        ...(found.item.purpose === "marketing" && found.item.category !== "MARKETING" ? ["Marketing purpose and provider category do not match."] : []),
      ],
    };
}

export function createMessageTemplateRoutes(config: Config, auth: ReturnType<typeof createAuth>) {
  const router = Router();

  router.get("/admin/message-templates", ...auth.requirePermission("settings.read"), async (req, res) => {
    parse(empty, req.query);
    res.json(await listAllTemplates(config));
  });

  router.post("/admin/message-templates/:key/approve", ...auth.requirePermission("settings.manage"), async (req, res) => {
    parse(empty, req.query);
    const checklist = parse(z.strictObject({ previewReviewed: z.literal(true), variablesValidated: z.literal(true), triggerConfirmed: z.literal(true), providerStatusChecked: z.literal(true) }), req.body);
    if (res.locals.actor?.superAdmin !== true) throw new HttpError(403, "Superadmin approval required.");
    const { key } = parse(keyParams, req.params);
    const found = await findTemplate(config, key);
    if (found.kind !== "whatsapp") throw new HttpError(400, "Only WhatsApp templates require this approval.");
    const now = new Date();
    const actor = res.locals.actor?.name ?? "Superadmin";
    const provider = media360Configured(config) && found.item.campaignName
      ? (await listMedia360Templates(config, "admin:message-template-approval")).find((entry) => entry.name?.toLowerCase() === found.item.campaignName.toLowerCase())
      : undefined;
    if (media360Configured(config) && found.item.campaignName && provider?.status?.toLowerCase() !== "approved") {
      throw new HttpError(409, "The matching provider template must be approved before app approval.");
    }
    const snapshot = {
      name: found.item.name, campaignName: found.item.campaignName, category: found.item.category,
      body: found.item.body, opusBody: found.item.opusBody, params: found.item.params,
      language: found.doc?.language ?? "en", purpose: found.doc?.purpose ?? "transactional",
    };
    // A built-in AM template starts pending before its first edit creates an override.
    if (key.startsWith("wa.am.") && !found.doc && !found.custom) {
      const initial = await collection().updateOne(
        { _id: key },
        { $setOnInsert: { channel: "whatsapp", custom: false, enabled: true, deletedAt: null, approvalStatus: "pending" } },
        { upsert: true },
      );
      if (!initial.upsertedCount) throw new HttpError(409, "Save the template and review its latest version.");
      found.doc = await collection().findOne({ _id: key, deletedAt: null });
    }
    if (found.doc?.approvalStatus !== "pending") throw new HttpError(409, "Template is not awaiting approval.");
    // The template goes back to its on/off state from before the review (a live message keeps sending, now with the
    // approved wording). Reviews started before this field existed keep their current state. A custom template is not
    // switched back on when another custom template has taken its trigger in the meantime.
    let enabled = found.doc.enabledBeforeReview ?? found.doc.enabled === true;
    if (enabled && found.custom) {
      const { servicePath, audience } = found.doc;
      const taken = servicePath && audience
        ? await collection().findOne({ custom: true, servicePath, audience, channel: "whatsapp", bound: true, enabled: true, deletedAt: null, _id: { $ne: key } })
        : null;
      if (!servicePath || !audience || taken || !supportsCustom(servicePath, "whatsapp", audience)) enabled = false;
    }
    const result = await collection().updateOne(
      { _id: key, deletedAt: null, approvalStatus: "pending", ...(key.startsWith("wa.am.") && { updatedAt: found.doc.updatedAt ?? null }) },
      { $set: { approvalStatus: "approved", reviewedAt: now, reviewedBy: actor, rejectionReason: null, enabled, ...(found.custom ? { bound: enabled } : {}) },
        $unset: { enabledBeforeReview: "" },
        $push: { history: { $each: [{ at: now, by: actor, action: "approved", snapshot }], $slice: -30 } } },
    );
    if (!result.matchedCount && !result.upsertedCount) throw new HttpError(409, "Template is not awaiting approval.");
    clearMessageTemplateCache(key);
    await audit(req, "WHATSAPP_TEMPLATE_APPROVED", "message_template", key, { approvalStatus: found.doc?.approvalStatus ?? "approved", enabled: found.doc.enabled ?? null }, { approvalStatus: "approved", reviewedBy: actor, enabled, checklist });
    res.json((await findTemplate(config, key)).item);
  });

  router.post("/admin/message-templates/:key/reject", ...auth.requirePermission("settings.manage"), async (req, res) => {
    parse(empty, req.query);
    if (res.locals.actor?.superAdmin !== true) throw new HttpError(403, "Superadmin review required.");
    const { key } = parse(keyParams, req.params);
    const { reason } = parse(z.strictObject({ reason: z.string().trim().min(3).max(500) }), req.body);
    const found = await findTemplate(config, key);
    if (found.kind !== "whatsapp") throw new HttpError(400, "Only WhatsApp templates can be rejected.");
    const now = new Date();
    const actor = res.locals.actor?.name ?? "Superadmin";
    const result = await collection().updateOne({ _id: key, deletedAt: null }, {
      $set: { approvalStatus: "rejected", enabledBeforeReview: stateBeforeReview(found.doc, found.item.enabled), reviewedAt: now, reviewedBy: actor, rejectionReason: reason, enabled: false, bound: false },
      $push: { history: { $each: [{ at: now, by: actor, action: "rejected", snapshot: { name: found.item.name, campaignName: found.item.campaignName, category: found.item.category, body: found.item.body, params: found.item.params } }], $slice: -30 } },
      $setOnInsert: { custom: found.custom, channel: "whatsapp" },
    }, { upsert: true });
    if (!result.matchedCount && !result.upsertedCount) throw new HttpError(409, "Template could not be rejected.");
    clearMessageTemplateCache(key);
    await audit(req, "WHATSAPP_TEMPLATE_REJECTED", "message_template", key, { approvalStatus: found.doc?.approvalStatus ?? "approved" }, { approvalStatus: "rejected", reviewedBy: actor, rejectionReason: reason });
    res.json((await findTemplate(config, key)).item);
  });

  router.post("/admin/message-templates/:key/provider-submit", ...auth.requirePermission("settings.manage"), async (req, res) => {
    parse(empty, req.query);
    parse(z.strictObject({}), req.body);
    const { key } = parse(keyParams, req.params);
    const found = await findTemplate(config, key);
    if (found.kind !== "whatsapp") throw new HttpError(400, "Only WhatsApp templates can be submitted to the provider.");
    if (!media360Configured(config)) throw new HttpError(503, "Media360 is not configured.");
    const body = found.item.body?.trim();
    if (!body) throw new HttpError(400, "Add a message body before provider submission.");
    validateTemplateVariables([body], found.item.variables);
    const order = [...new Set([...body.matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)].map((match) => match[1]))];
    const variables = Object.fromEntries(order.map((name, index) => [String(index + 1), found.item.variables.find((value) => value.name === name)?.sample ?? "Sample"]));
    const submittedBody = body.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, name: string) => `{{${order.indexOf(name) + 1}}}`);
    const campaignRoot = (found.item.campaignName || `ngt_${key.split(".").slice(1).join("_")}`).slice(0, 96).replace(/_+$/, "");
    const campaignName = `${campaignRoot}_v${Date.now().toString(36)}`;
    const response = await createMedia360Template(config, {
      name: campaignName,
      category: found.item.category === "MARKETING" ? "Marketing" : found.item.category === "AUTHENTICATION" ? "Authentication" : "Utility",
      language: ({ en: "English", hi: "Hindi", es: "Spanish", fr: "French" } as Record<string, string>)[found.doc?.language ?? "en"] ?? found.doc?.language ?? "English",
      body: submittedBody,
      variables,
      submit: true,
    }, "admin:message-template-provider-submit");
    if (!response.ok || !response.data?.id) throw new HttpError(503, "Provider submission failed. Check the template and try again.");
    const now = new Date();
    const actor = res.locals.actor?.name ?? "Admin";
    const result = await collection().updateOne({ _id: key, deletedAt: null }, {
      $set: { campaignName, approvalStatus: "pending", enabledBeforeReview: stateBeforeReview(found.doc, found.item.enabled), approvalRequestedAt: now, approvalRequestedBy: actor, reviewedAt: null, reviewedBy: null, rejectionReason: null, enabled: false, bound: false },
      $push: { history: { $each: [{ at: now, by: actor, action: "provider_submitted", snapshot: { campaignName, body: found.item.body, category: found.item.category, language: found.doc?.language ?? "English" } }], $slice: -30 } },
    }, { upsert: !found.doc });
    if (!result.matchedCount && !result.upsertedCount) throw new HttpError(409, "Template changed during provider submission. Reload and try again.");
    clearMessageTemplateCache(key);
    await audit(req, "WHATSAPP_TEMPLATE_PROVIDER_SUBMITTED", "message_template", key, { campaignName: found.item.campaignName }, { campaignName, providerStatus: response.data.status ?? "pending" });
    res.json((await findTemplate(config, key)).item);
  });

  router.get("/admin/message-templates/services", ...auth.requirePermission("settings.read"), (req, res) => {
    parse(empty, req.query);
    res.json(REGISTRATION_SERVICES.map(service=>({...service,
      triggers:["email","whatsapp"].flatMap(channel=>["visitor","team"].filter(a=>supportsCustom(service.path,channel,a)).map(a=>channel+"."+a)),
    })));
  });

  // Whether each WhatsApp provider is working: configured, and its last answer (a refused key shows up here, not only in logs).
  // Media360 is asked with a read-only call; Opus has none, so its state is the last real send since the server started.
  router.get("/admin/message-templates/health", ...auth.requirePermission("settings.read"), async (req, res) => {
    parse(empty, req.query);
    if (media360Configured(config)) await listMedia360Templates(config, "admin:message-templates-health");
    const last = whatsappProviderHealth();
    res.json({
      opus: { configured: Boolean(config.OPUS_API_KEY), last: config.OPUS_API_KEY ? last.opus : null },
      media360: { configured: media360Configured(config), last: media360Configured(config) ? last.media360 : null },
    });
  });

  router.get("/admin/message-templates/media360", ...auth.requirePermission("settings.read"), async (req, res) => {
    parse(empty, req.query);
    if (!media360Configured(config)) {
      res.json({ configured: false, templates: [] });
      return;
    }
    const templates = await listMedia360Templates(config, "admin:message-templates");
    res.json({ configured: true, templates });
  });

  router.post("/admin/message-templates", ...auth.requirePermission("settings.manage"), async (req, res) => {
    parse(empty, req.query);
    const input = parse(createSchema, req.body);
    if (input.channel === "whatsapp" && input.headerImage) {
      validateHeroImageUrl(input.headerImage, config);
    }
    if (input.channel === "whatsapp" && input.components) {
      validateWhatsAppComponents(input.components, input.variableFallbacks ?? {}, config);
    }
    if (input.channel === "email" && input.attachments) {
      validateEmailAttachments(input.attachments, config);
    }
    const service = REGISTRATION_SERVICES.find((s) => s.path === input.servicePath);
    if (!service || !supportsCustom(service.path,input.channel,input.audience)) throw new HttpError(400,"No existing delivery trigger for this service and audience.");
    if (input.campaignName && !/^[a-z0-9_]{2,120}$/.test(input.campaignName)) throw new HttpError(400,"Invalid campaign name.");
    if (input.body) validateSafeText({body:input.body});
    if (input.body) validateTemplateVariables([input.body], ["name","reference"].map(name=>({name,label:name,sample:name})));
    const slug = input.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "template";
    const key = `custom.${input.channel === "whatsapp" ? "wa." : ""}${slug}.${Date.now().toString(36)}`;
    const now = new Date();
    const actor = res.locals.actor?.name ?? "Admin";
    const doc: StoredTemplateDoc = {
      _id: key,
      custom: true,
      channel: input.channel,
      name: input.name,
      group: "Website",
      audience: input.audience,
      servicePath: input.servicePath,
      serviceLabel: service?.label ?? input.servicePath,
      enabled: false,
      ...(input.channel === "whatsapp" ? { approvalStatus: "pending" as const, approvalRequestedAt: now, approvalRequestedBy: actor,
        language: input.language ?? "en", purpose: input.purpose ?? (input.category === "MARKETING" ? "marketing" : "transactional") } : {
        ...(input.language ? { language: input.language } : {}),
      }),
      bound: false,
      values: {},
      ...(input.internalDescription !== undefined ? { internalDescription: input.internalDescription } : {}),
      ...(input.channel === "whatsapp"
        ? {
            campaignName: input.campaignName || `ngt_${slug.replace(/-/g, "_")}`,
            category: input.category ?? "UTILITY",
            headerImage: input.headerImage ?? "",
            body: input.body || `Namaste {{name}}, thank you for connecting with ${service?.label ?? input.name}. Reference: {{reference}}.`,
            opusBody: input.body || `Namaste {{name}}, thank you for connecting with ${service?.label ?? input.name}. Ref: {{reference}}.`,
            params: ["{{name}}", "{{reference}}"],
            ...(input.components ? { components: input.components } : {}),
            ...(input.variableMapping?.length ? { variableMapping: input.variableMapping } : {}),
          }
        : {
            ...(input.preheader !== undefined ? { preheader: input.preheader } : {}),
            ...(input.attachments ? { attachments: input.attachments } : {}),
            ...(Object.keys(input.variableFallbacks ?? {}).length ? { variableFallbacks: input.variableFallbacks } : {}),
          }),
      updatedAt: now,
      updatedBy: actor,
    };
    if (doc.channel === "email") {
      const emailDef = customDefFromDoc(doc);
      doc.values = buildEmailValues(emailDef);
      if (input.values) {
        validateFields(input.values, emailDef.fields, config);
        for (const field of emailDef.fields) {
          const value = input.values[field.key];
          if (value === undefined) continue;
          if (value.trim()) doc.values[field.key] = field.rich ? sanitizeRichHtml(value) : value;
        }
      }
    }
    await collection().insertOne(doc);
    clearMessageTemplateCache(key);
    await audit(req, "MESSAGE_TEMPLATE_CREATED", "message_template", key, undefined, { name: input.name, channel: input.channel, servicePath: input.servicePath });
    if (input.channel === "whatsapp") {
      res.status(201).json({ ...materializeWhatsApp(config, customWhatsAppDefFromDoc(doc), doc), custom: true });
      return;
    }
    res.status(201).json(materializeEmail(customDefFromDoc(doc), doc, true));
  });

  router.put("/admin/message-templates/:key", ...auth.requirePermission("settings.manage"), async (req, res) => {
    parse(empty, req.query);
    const { key } = parse(keyParams, req.params);
    const body = parse(updateSchema, req.body);
    const found = await findTemplate(config, key);
    const campaignChanged = found.kind === "whatsapp" && body.campaignName !== undefined && body.campaignName !== found.item.campaignName;

    if (found.custom && !found.doc) throw new HttpError(404,"Unknown template.");
    if (found.kind==="whatsapp" && body.values) throw new HttpError(400,"Use WhatsApp fields.");
    if (found.kind==="email" && (body.body!==undefined || body.params || body.campaignName!==undefined || body.opusBody!==undefined)) throw new HttpError(400,"Use email fields.");
    if (body.enabled && !found.item.editsLive) throw new HttpError(400,"This template has no delivery trigger.");
    if (body.enabled === false && found.item.required) throw new HttpError(400,"Required templates cannot be disabled.");
    if (found.custom && body.enabled && found.doc) {
      const { servicePath, audience, channel } = found.doc;
      if (!servicePath || !audience || !channel || !supportsCustom(servicePath,channel,audience)) throw new HttpError(400,"No delivery trigger for this service.");
      const existing = await collection().findOne({custom:true, servicePath, audience, channel, bound:true, enabled:true, deletedAt:null, _id:{$ne:key}});
      if (existing) throw new HttpError(409,"Turn off the current custom template for this service first.");
    }
    // #1, #3, #6: Validate variables, heroImage URL, unsafe HTML, and WhatsApp params/campaign
    if (found.kind === "email" && body.values) {
      validateSafeText(body.values);
      if (body.values.heroImage !== undefined) {
        validateHeroImageUrl(body.values.heroImage, config);
      }
      const textFields = Object.entries(body.values)
        .filter(([k]) => k !== "heroImage" && k !== "notifyEmails")
        .map(([, v]) => v);
      validateTemplateVariables(textFields, found.item.variables);
    }
    if (found.kind === "whatsapp") {
      if (key==="wa.careers.otp" && (body.opusBody != null || (body.body !== undefined && (!body.body?.includes("{{otp}}") || /https?:|www\./i.test(body.body))))) throw new HttpError(400,"The verification code variable is required.");
      if (body.campaignName !== undefined && body.campaignName !== "" && !/^[a-z0-9_]{2,120}$/.test(body.campaignName)) {
        throw new HttpError(400, "WhatsApp campaignName must be lowercase letters, numbers, and underscores (2-120 chars).");
      }
      // The editor sends the campaign with every save: only a changed campaign (or switching on) is checked against Media360,
      // so wording can be saved while the campaign stays as it is
      const campaign = campaignChanged ? body.campaignName : found.item.campaignName;
      if (key!=="wa.careers.otp" && media360Configured(config) && (body.enabled || campaignChanged)) {
        if (!campaign && !config.OPUS_API_KEY) throw new HttpError(400,"Select an approved campaign.");
        if (campaign) {
          const available=await listMedia360Templates(config,"admin:message-templates");
          if (!available.some(t=>t.id && t.name?.toLowerCase()===campaign && t.status?.toLowerCase()==="approved"))
            throw new HttpError(400,"Select an approved Media360 campaign.");
        }
      }
      if (body.headerImage !== undefined && body.headerImage !== "") {
        validateHeroImageUrl(body.headerImage, config);
      }
      if (body.params !== undefined && found.def.defaultParams.length > 0 && body.params.length !== found.def.defaultParams.length) {
        throw new HttpError(400, `WhatsApp campaign requires exactly ${found.def.defaultParams.length} parameter(s) (received ${body.params.length}).`);
      }
      const waTexts = [body.body ?? "", body.opusBody ?? "", ...(body.params ?? [])].filter(Boolean);
      if (waTexts.length) {
        validateSafeText({ body: waTexts.join("\n") });
        validateTemplateVariables(waTexts, found.item.variables);
      }
    }
    if (found.kind === "whatsapp" && body.components) {
      validateWhatsAppComponents(body.components, body.variableFallbacks ?? {}, config);
    }
    if (found.kind === "email" && body.attachments) {
      validateEmailAttachments(body.attachments, config);
    }

    const before = {
      enabled: found.item.enabled,
      name: found.item.name,
      ...(found.kind === "email"
        ? { values: found.item.values }
        : {
            campaignName: found.item.campaignName,
            category: found.item.category,
            headerImage: found.item.headerImage,
            params: found.item.params,
            body: found.item.body,
            opusBody: found.item.opusBody,
          }),
    };

    const now = new Date();
    const actor = res.locals.actor?.name ?? "Admin";
    const $set: Partial<StoredTemplateDoc> = { deletedAt:null, updatedAt: now, updatedBy: actor };
    if (body.enabled !== undefined) $set.enabled = body.enabled;
    if (body.name !== undefined) $set.name = body.name;
    if (found.custom && body.enabled !== undefined) $set.bound = body.enabled;
    if (body.values && found.kind === "email") {
      const values = {...found.doc?.values};
      validateFields(body.values,found.item.fields,config);
      for (const field of found.item.fields) {
        const value = body.values[field.key];
        if (value === undefined) continue;
        if (!value.trim() || (!found.custom && value === field.default)) delete values[field.key];
        else values[field.key] = field.rich ? sanitizeRichHtml(value) : value;
      }
      $set.values = values;
    }
    // stored only when it changes: an unchanged default campaign stays unsaved, so delivery keeps its Opus fallback
    if (campaignChanged) $set.campaignName = body.campaignName;
    if (body.category !== undefined) $set.category = body.category;
    if (body.headerImage !== undefined) $set.headerImage = body.headerImage;
    if (body.recipient !== undefined) throw new HttpError(400,"The recipient is determined by the trigger.");
    if (body.params !== undefined) $set.params = body.params;
    if (body.body !== undefined) $set.body = body.body;
    if (body.opusBody !== undefined) $set.opusBody = body.opusBody;
      if (body.language !== undefined) $set.language = body.language;
      if (body.purpose !== undefined) $set.purpose = body.purpose;
      if (found.kind === "whatsapp") {
        if (body.components !== undefined) $set.components = body.components;
        if (body.variableMapping !== undefined) $set.variableMapping = body.variableMapping;
        if (body.internalDescription !== undefined) $set.internalDescription = body.internalDescription;
      }
      if (found.kind === "email") {
        if (body.preheader !== undefined) $set.preheader = body.preheader;
        if (body.attachments !== undefined) $set.attachments = body.attachments;
        if (body.variableFallbacks !== undefined) $set.variableFallbacks = body.variableFallbacks;
        if (body.internalDescription !== undefined) $set.internalDescription = body.internalDescription;
      }
      const inReview = found.doc?.approvalStatus === "pending" || found.doc?.approvalStatus === "rejected";
      const hasMaterialChange = body.name !== undefined || campaignChanged || body.category !== undefined ||
        body.headerImage !== undefined || body.params !== undefined || body.body !== undefined || body.opusBody !== undefined ||
        body.language !== undefined || body.purpose !== undefined;
      if (found.kind === "whatsapp" && (hasMaterialChange || (key.startsWith("wa.am.") && !found.doc?.approvalStatus))) {
        const now = new Date();
        const editor = res.locals.actor?.name ?? "Admin";
        const previousSnapshot = { name: found.item.name, campaignName: found.item.campaignName, category: found.item.category,
          body: found.item.body, opusBody: found.item.opusBody, params: found.item.params, language: found.doc?.language ?? "en",
          purpose: found.doc?.purpose ?? "transactional", approvalStatus: found.doc?.approvalStatus ?? "approved" };
        const snapshot = { name: body.name ?? found.item.name, campaignName: body.campaignName ?? found.item.campaignName,
          category: body.category ?? found.item.category, body: body.body ?? found.item.body, opusBody: body.opusBody ?? found.item.opusBody,
          params: body.params ?? found.item.params, language: body.language ?? found.doc?.language ?? "en", purpose: body.purpose ?? found.doc?.purpose ?? "transactional" };
        $set.approvalStatus = "pending";
        // off while in review; approval brings back this state (an explicit switch in the same save wins)
        $set.enabledBeforeReview = body.enabled ?? stateBeforeReview(found.doc, found.item.enabled);
        $set.approvalRequestedAt = now;
        $set.approvalRequestedBy = editor;
        $set.reviewedAt = null;
        $set.reviewedBy = null;
        $set.rejectionReason = null;
        $set.enabled = false;
        $set.bound = false;
        $set.history = [...(found.doc?.history ?? []), { at: now, by: editor, action: "superseded", snapshot: previousSnapshot }, { at: now, by: editor, action: "submitted", snapshot }].slice(-30);
      } else if (found.kind === "whatsapp" && inReview && body.enabled !== undefined) {
        // switched on or off during a review: that is the state approval brings back
        $set.enabledBeforeReview = body.enabled;
      }

    // After a reset the archived override is reused for this key: it is made live again and starts from the built-in
    // defaults, so nothing from before the reset comes back (the reset's audit entry keeps what it held)
    const $unset: Partial<Record<keyof StoredTemplateDoc, "">> = {};
    if (!found.doc) for (const field of [...OVERRIDE_FIELDS, ...REVIEW_FIELDS]) if (!(field in $set)) $unset[field] = "";
    try {
      const result = await collection().updateOne(
        { _id:key, ...(found.custom ? { deletedAt:null, custom:true } : {}) },
        {
          $set: { ...$set, deletedBy: null },
          ...(Object.keys($unset).length ? { $unset } : {}),
          $setOnInsert: { custom: found.custom, channel: found.kind },
        },
        { upsert:!found.custom },
      );
      if (!result.matchedCount && !result.upsertedCount) throw new HttpError(409,"Template changed. Reload before saving.");
    } catch (error) {
      if (error && typeof error==="object" && "code" in error && error.code===11000) throw new HttpError(409,"A template for this trigger is already active.");
      throw error;
    }
    clearMessageTemplateCache(key);
    const afterItem = (await findTemplate(config, key)).item;
    const after = {
      enabled: afterItem.enabled,
      name: afterItem.name,
      ...(afterItem.channel === "email"
        ? { values: afterItem.values }
        : {
            campaignName: afterItem.campaignName,
            category: afterItem.category,
            headerImage: afterItem.headerImage,
            params: afterItem.params,
            body: afterItem.body,
            opusBody: afterItem.opusBody,
          }),
    };
    await audit(req, "MESSAGE_TEMPLATE_UPDATED", "message_template", key, before, after);
    res.json(afterItem);
  });

  router.post("/admin/message-templates/:key/duplicate", ...auth.requirePermission("settings.manage"), async (req, res) => {
    parse(empty, req.query);
    const { key } = parse(keyParams, req.params);
    const found = await findTemplate(config, key);
    const sourceService = found.kind === "email" ? found.item.servicePath : found.doc?.servicePath;
    const servicePath = sourceService && supportsCustom(sourceService, found.kind, found.kind === "email" ? (found.item.audience ?? "visitor") : (found.doc?.audience ?? "visitor"))
      ? sourceService
      : REGISTRATION_SERVICES.find((s) => supportsCustom(s.path, found.kind, "visitor"))?.path;
    if (!servicePath) throw new HttpError(400, "No supported service found for duplicating this template.");
    const audience = found.kind === "email" ? (found.item.audience ?? "visitor") : (found.doc?.audience ?? "visitor");
    const serviceLabel = REGISTRATION_SERVICES.find((s) => s.path === servicePath)?.label ?? servicePath;
    const baseName = `${found.item.name} (Copy)`.slice(0, 120);
    const slug = baseName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "template";
    const newKey = `custom.${found.kind === "whatsapp" ? "wa." : ""}${slug}.${Date.now().toString(36)}`;
    const now = new Date();
    const actor = res.locals.actor?.name ?? "Admin";
    const doc: StoredTemplateDoc = {
      _id: newKey,
      custom: true,
      channel: found.kind,
      name: baseName,
      group: "Website",
      audience,
      servicePath,
      serviceLabel,
      enabled: false,
      bound: false,
      values: found.kind === "email" ? { ...found.item.values } : {},
      ...(found.item.internalDescription ? { internalDescription: found.item.internalDescription } : {}),
      ...(found.kind === "whatsapp"
        ? {
            approvalStatus: "pending" as const,
            approvalRequestedAt: now,
            approvalRequestedBy: actor,
            language: found.item.language ?? "en",
            purpose: found.item.purpose ?? "transactional",
            campaignName: `${found.item.campaignName || `ngt_${slug.replace(/-/g, "_")}`}_copy`.slice(0, 120),
            category: found.item.category ?? "UTILITY",
            headerImage: found.item.headerImage ?? "",
            body: found.item.body ?? "",
            opusBody: found.item.opusBody ?? "",
            params: [...found.item.params],
            ...(found.item.components ? { components: found.item.components } : {}),
            ...(found.item.variableMapping ? { variableMapping: found.item.variableMapping } : {}),
          }
        : {
            language: found.item.language ?? "en",
            ...(found.item.preheader ? { preheader: found.item.preheader } : {}),
            ...(found.item.attachments ? { attachments: found.item.attachments } : {}),
            ...(found.item.variableFallbacks ? { variableFallbacks: found.item.variableFallbacks } : {}),
          }),
      updatedAt: now,
      updatedBy: actor,
    };
    await collection().insertOne(doc);
    clearMessageTemplateCache(newKey);
    await audit(req, "MESSAGE_TEMPLATE_DUPLICATED", "message_template", newKey, { sourceKey: key }, { name: baseName, channel: found.kind });
    if (found.kind === "whatsapp") {
      res.status(201).json({ ...materializeWhatsApp(config, customWhatsAppDefFromDoc(doc), doc), custom: true });
      return;
    }
    res.status(201).json(materializeEmail(customDefFromDoc(doc), doc, true));
  });

  router.delete("/admin/message-templates/:key", ...auth.requirePermission("settings.manage"), async (req, res) => {
    parse(empty, req.query);
    const { key } = parse(keyParams, req.params);
    const found = await findTemplate(config, key);
    if (!found.custom) {
      throw new HttpError(400, "Built-in system templates cannot be deleted; disable or reset them instead.");
    }
    // Archived, never hard-deleted (AGENTS.md → Data rules): the record stays, and every reader skips it
    const now = new Date();
    const archived = await collection().updateOne(
      { _id: key, custom: true, deletedAt: null },
      { $set: { enabled: false, bound: false, deletedAt: now, deletedBy: res.locals.actor._id, updatedAt: now, updatedBy: res.locals.actor?.name ?? "Admin" } },
    );
    if (!archived.matchedCount) throw new HttpError(404, "Message template not found");
    clearMessageTemplateCache(key);
    await audit(req, "MESSAGE_TEMPLATE_DELETED", "message_template", key, { name: found.item.name, channel: found.kind });
    res.json(null);
  });

  router.post("/admin/message-templates/:key/reset", ...auth.requirePermission("settings.manage"), async (req, res) => {
    parse(empty, req.query);
    const { key } = parse(keyParams, req.params);
    const found = await findTemplate(config, key);
    if (found.custom) {
      throw new HttpError(400, "Custom templates cannot be reset to a built-in default.");
    }
    // The override is archived, not hard-deleted: readers then use the built-in copy. Its content goes into the audit entry.
    const before = found.doc ? Object.fromEntries(OVERRIDE_FIELDS.filter((field) => found.doc?.[field] !== undefined).map((field) => [field, found.doc?.[field]])) : undefined;
    if (found.doc) {
      await collection().updateOne({ _id: key, deletedAt: null }, { $set: { deletedAt: new Date(), deletedBy: res.locals.actor._id } });
    }
    clearMessageTemplateCache(key);
    await audit(req, "MESSAGE_TEMPLATE_RESET", "message_template", key, before);
    res.json((await findTemplate(config, key)).item);
  });

  router.post("/admin/message-templates/:key/preview", ...auth.requirePermission("settings.read"), async (req, res) => {
    parse(empty, req.query);
    const { key } = parse(keyParams, req.params);
    const draft = parse(previewSchema, req.body);
    const found = await findTemplate(config, key);
    res.json(previewTemplate(config,found,draft));
  });

  router.post("/admin/message-templates/:key/test", ...auth.requirePermission("settings.manage"), async (req, res) => {
    parse(empty, req.query);
    await limit(req, "admin-template-test", ip(req), 10, 10 * 60_000);
    const { key } = parse(keyParams, req.params);
    const body = parse(testSchema, req.body);
    const found = await findTemplate(config, key);
    if (found.kind === "email") {
      const to = parse(z.string().trim().email("Enter a valid recipient email address"), body.to);
      validateFields(body.values ?? {},found.item.fields,config);
      validateTemplateVariables(Object.values(body.values ?? {}),found.item.variables);
      const rendered = renderEmailPreview(found.item, body.values);
      await mail(config, to, `[TEST] ${rendered.subject}`, rendered.text, { html: rendered.html });
      res.json({ sent: true });
      return;
    }
    const item = found.item;
    if (item.appApprovalStatus !== "approved") throw new HttpError(409, "Approve this WhatsApp template before sending a test.");
    if (key.startsWith("wa.am.") && (
      (body.body !== undefined && body.body !== item.body) ||
      (body.opusBody !== undefined && body.opusBody !== item.opusBody) ||
      (body.campaignName !== undefined && body.campaignName !== item.campaignName) ||
      (body.params !== undefined && JSON.stringify(body.params) !== JSON.stringify(item.params))
    )) throw new HttpError(409, "Save and approve the changes before sending a test.");
    validateTemplateVariables([body.body ?? "",body.opusBody ?? "",...(body.params ?? [])],item.variables);
    const vars = Object.fromEntries(item.variables.map(v=>[v.name,v.sample]));
    const campaignName = body.campaignName ?? item.campaignName;
    if (item.purpose === "marketing" && body.optedIn !== true) throw new HttpError(400, "Confirm the test recipient opted in to marketing WhatsApp messages.");
    if (!media360Configured(config) && !config.OPUS_API_KEY) {
      throw new HttpError(503, "WhatsApp test delivery is not configured on the server. Configure Media360 or Opus first.");
    }
    if (item.key !== "wa.careers.otp" && media360Configured(config) && campaignName) {
      const providerTemplate = (await listMedia360Templates(config, "admin:message-template-test")).find((entry) => entry.name?.toLowerCase() === campaignName.toLowerCase());
      if (!providerTemplate) throw new HttpError(409, "This campaign was not found in Media360. Select the matching provider campaign before testing.");
      if (providerTemplate.status?.toLowerCase() !== "approved") {
        throw new HttpError(409, "This Media360 campaign is not approved yet. Provider approval is required before test delivery.");
      }
    }
    const test = {key,vars,optedIn:body.optedIn,override:{enabled:true,approvalStatus:item.appApprovalStatus,purpose:item.purpose,campaignName,params:body.params ?? item.params,
      body:body.body ?? item.body,opusBody:body.opusBody ?? (body.body === undefined ? item.opusBody : undefined)}};
    const sent = await sendConfigured(config,body.to,"",test,"template-test:"+key,"mt-test:"+crypto.randomUUID());
    if (!sent) throw new HttpError(503,"Provider did not accept this test. Check the recipient number, parameter mapping, and provider delivery logs.");
    res.json({ sent: true });
  });

  return router;
}
