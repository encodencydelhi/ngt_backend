// IHWE 2027 applicant confirmations and staff alerts: the approved copy of "IHWE 2027-WhatsApp and Email" (one
// applicant email + WhatsApp and one staff email + WhatsApp per form). Values come from the stored record
// (src/secure/ihweIntake.ts, keyed by the handoff's Field Keys). Dates read "19 August 2027"; optional staff fields
// are left out when empty; {{submissionUrl}} is the record in the admin IHWE inbox (sign-in required).
import type { Letter } from "./emailTemplates.ts";
import type { EmailSection, Field } from "./emailLayout.ts";
import { visitorText } from "./messageTemplates/visitorText.ts";
import { ihweInbox, ihweTopic, IHWE_FORM_IDS, type IhweFormId } from "./ihweIntake.ts";

type IhweRow = { _id: { toHexString(): string }; kind: string; reference: string; name: string; data: Record<string, unknown> };
type Copy = {
  queue: string;
  applicant: { subject: string; headline: string; paragraphs: string[]; whatsapp: string; brand?: string };
  staff: { subject: string; fields: Field[]; action: string; whatsapp: string };
};

const str = (value: unknown) => typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
/** 2027-08-19 → 19 August 2027 */
export const ihweDate = (value: unknown) => {
  const iso = str(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  return new Date(iso + "T00:00:00+05:30").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" });
};

export function isIhweRow(row: { kind: string; data: Record<string, unknown> }): boolean {
  return row.kind === "contact" && row.data.enquiryType === ihweTopic && (IHWE_FORM_IDS as readonly string[]).includes(str(row.data.formId));
}

function expoName(data: Record<string, unknown>) {
  return /^\d{4}$/.test(str(data.expoYear)) ? "IHWE " + data.expoYear : "IHWE 2027";
}

function copyFor(formId: IhweFormId, name: string, d: Record<string, unknown>): Copy {
  const v = (key: string) => str(d[key]);
  const expo = expoName(d);
  const dates = v("expoDates") || "19–21 August 2027";
  const venue = v("expoVenue") || "Hall No. 12, Pragati Maidan, New Delhi";
  switch (formId) {
    case "stall": return {
      queue: "Exhibitor Sales",
      applicant: {
        subject: "Stall booking enquiry received", headline: "Stall booking enquiry received",
        paragraphs: [
          `Thank you for enquiring about exhibiting at ${expo}. We’ve received your stall requirements for ${v("organisation")} in the ${v("sector")} sector.`,
          "Our Exhibitor Sales team will review your requirements and contact you to discuss availability and next steps.",
        ],
        whatsapp: `Hello ${name}, we’ve received your stall booking enquiry for ${expo}. Our Exhibitor Sales team will review your sector and space requirements and contact you about available options.`,
      },
      staff: {
        subject: "New stall booking enquiry",
        fields: [["Applicant", name], ["Organisation / brand", v("organisation")], ["Exhibition sector", v("sector")], ["Preferred stall area", v("stallArea")], ["Stall type", v("stallType")]],
        action: "Check availability against the requested space and stall type. Contact the exhibitor with options and the next step.",
        whatsapp: `New stall booking enquiry for ${expo}.\n${v("organisation")} submitted a stall booking enquiry in the ${v("sector")} sector. Review the requested space and stall type.`,
      },
    };
    case "visitor": return {
      queue: "Visitor Services",
      applicant: {
        subject: "Visitor registration received", headline: "Visitor registration received",
        paragraphs: [
          `Thank you for registering to visit ${expo}. Your preferred visit date is ${ihweDate(d.visitDate)}. The Expo takes place on ${dates} at ${venue}.`,
          "The Visitor Services team will share any admission instructions separately. Keep your reference number handy if you contact us.",
        ],
        whatsapp: `Hello ${name}, we’ve received your ${expo} visitor registration for ${ihweDate(d.visitDate)}. The Visitor Services team will share admission details separately. Venue: ${venue}.`,
      },
      staff: {
        subject: "New visitor registration",
        fields: [["Visitor", name], ["Preferred visit date", ihweDate(d.visitDate)], ["Purpose of visit", v("visitPurpose")], ["City", v("city")]],
        action: "Review the visit date and share the applicable entry instructions or visitor pass process.",
        whatsapp: `New visitor registration for ${expo}.\n${name} submitted a visitor registration for ${ihweDate(d.visitDate)}. Review the record and send the applicable entry instructions.`,
      },
    };
    case "partner": return {
      queue: "Partnerships & Sponsorship",
      applicant: {
        subject: "Partnership and sponsorship enquiry received", headline: "Partnership and sponsorship enquiry received",
        paragraphs: [
          `Thank you for contacting ${expo} about ${v("partnerEnquiryType").toLowerCase()}. We’ve received the details for ${v("organisation")}.`,
          "Our team will review the opportunity and follow up to discuss whether it fits the Expo programme.",
        ],
        whatsapp: `Hello ${name}, we’ve received your ${expo} enquiry for ${v("organisation")}. The Partnerships & Sponsorship team will review your ${v("partnerEnquiryType").toLowerCase()} request and contact you about the next step.`,
      },
      staff: {
        subject: "New partnership or sponsorship enquiry",
        fields: [["Contact", name], ["Organisation", v("organisation")], ["Enquiry type", v("partnerEnquiryType")], ["Area of interest", v("interest")], ["Country", v("country")]],
        action: "Route the enquiry by type to the partnership, sponsorship or international participation team. Review the proposed collaboration and assign a follow-up.",
        whatsapp: `New partnership, sponsorship or international enquiry for ${expo}.\n${v("organisation")} sent a ${v("partnerEnquiryType").toLowerCase()} enquiry. Assign it to the team covering that request and review the proposal.`,
      },
    };
    case "buyer": return {
      queue: "Buyer–Seller Meet Desk",
      applicant: {
        subject: "Buyer–Seller Meet request received", headline: "Buyer–Seller Meet request received",
        paragraphs: [
          `Thank you for your interest in the ${expo} Buyer–Seller Meet. We’ve received your request for ${v("organisation")} and noted the ${v("sector")} sector.`,
          "The team will review your requirements and contact you about suitable matches. Meeting arrangements will be shared separately.",
        ],
        whatsapp: `Hello ${name}, we’ve received your Buyer–Seller Meet request for ${expo}. The team will review your ${v("participationType").toLowerCase()} request in the ${v("sector")} sector and contact you about matching and scheduling.`,
      },
      staff: {
        subject: "New Buyer–Seller Meet request",
        fields: [["Contact", name], ["Company / institution", v("organisation")], ["Participation type", v("participationType")], ["Sector of interest", v("sector")], ["Preferred meeting date", ihweDate(d.meetingDate)]],
        action: "Review sourcing or sales requirements, shortlist suitable matches and contact the applicant before scheduling a meeting.",
        whatsapp: `New Buyer–Seller Meet request for ${expo}.\n${v("organisation")} requested a Buyer–Seller Meet in the ${v("sector")} sector. Review the sourcing or sales requirements before matching.`,
      },
    };
    case "group": return {
      queue: "Group Visits",
      applicant: {
        subject: "Group visit enquiry received", headline: "Group visit enquiry received",
        paragraphs: [
          `Thank you for enquiring about a group visit to ${expo}. We’ve recorded ${v("groupSize")} visitors from ${v("organisation")}, with ${ihweDate(d.visitDate)} as your preferred visit date.`,
          `The Group Visits team will review the details and contact you about the visit arrangements. The venue is ${venue}.`,
        ],
        whatsapp: `Hello ${name}, we’ve received the group visit enquiry for ${v("organisation")} at ${expo}. You requested ${ihweDate(d.visitDate)} for ${v("groupSize")} visitors. Our Group Visits team will contact you about arrangements.`,
      },
      staff: {
        subject: "New group visit enquiry",
        fields: [["Coordinator", name], ["Institution / group", v("organisation")], ["Number of visitors", v("groupSize")], ["Preferred visit date", ihweDate(d.visitDate)], ["Group type", v("groupType")]],
        action: "Check group capacity and any access or coordination needs. Contact the coordinator before confirming arrangements.",
        whatsapp: `New group visit enquiry for ${expo}.\n${v("organisation")} requested a visit for ${v("groupSize")} people on ${ihweDate(d.visitDate)}. Check capacity and any access requirements with the coordinator.`,
      },
    };
    case "general": return {
      queue: "IHWE Help Desk",
      applicant: {
        subject: "Enquiry received", headline: "Enquiry received",
        paragraphs: [
          `Thank you for contacting ${expo}. We’ve received your enquiry about “${v("subject")}”.`,
          "The Help Desk will review your message and direct it to the team that can assist. Please quote your reference number when following up.",
        ],
        whatsapp: `Hello ${name}, we’ve received your ${expo} enquiry about “${v("subject")}”. The IHWE Help Desk will review your message and forward it to the relevant team when needed.`,
      },
      staff: {
        subject: "New general enquiry",
        fields: [["Contact", name], ["Subject", v("subject")], ["Enquiry topic", v("topic")], ["Existing reference", v("existingReference")]],
        action: "Check for an existing case when a reference is provided. Read the message, assign the topic owner and follow up.",
        whatsapp: `New general enquiry for ${expo}.\nA new enquiry from ${name} is ready for triage. Open the record to read the subject and message and assign the right team.`,
      },
    };
    case "delegate": return {
      queue: "Conference Registration",
      applicant: {
        subject: "Delegate registration received", headline: "Delegate registration received", brand: "Arogya Sangoshthi",
        paragraphs: [
          `Thank you for requesting delegate registration for Arogya Sangoshthi at ${expo}. We’ve recorded your application under ${v("delegateCategory")}.`,
          "The Conference Registration team will review your request and share further instructions about delegate participation.",
        ],
        whatsapp: `Hello ${name}, we’ve received your Arogya Sangoshthi delegate registration request. The conference team will review your request and share the next steps for delegate participation.`,
      },
      staff: {
        subject: "New Arogya Sangoshthi delegate registration",
        fields: [["Delegate", name], ["Institution / practice", v("organisation")], ["Delegate category", v("delegateCategory")], ["Discipline", v("discipline")], ["Session interest", v("sessionInterest")]],
        action: "Verify the delegate category and participation requirements. Share the delegate registration instructions after review.",
        whatsapp: `New Arogya Sangoshthi delegate registration for ${expo}.\n${name} submitted an Arogya Sangoshthi delegate registration in the ${v("delegateCategory")} category. Review the request and send the relevant delegate instructions.`,
      },
    };
    case "abstract": return {
      queue: "Scientific Secretariat",
      applicant: {
        subject: "Abstract received", headline: "Abstract received", brand: "Arogya Sangoshthi",
        paragraphs: [
          `Thank you for submitting “${v("abstractTitle")}” to Arogya Sangoshthi under ${v("track")}. Your submission and file have been received.`,
          "The Scientific Secretariat will review the abstract against the conference guidelines and communicate the outcome separately.",
        ],
        whatsapp: `Hello ${name}, we’ve received your abstract for Arogya Sangoshthi in the ${v("track")} track. The Scientific Secretariat will review the submission and communicate the outcome separately.`,
      },
      staff: {
        subject: "New abstract submission",
        fields: [["Presenting author", name], ["Affiliation", v("affiliation")], ["Conference track", v("track")], ["Abstract title", v("abstractTitle")], ["Presentation preference", v("presentation")]],
        action: "Open the abstract from the secure record, check it against the approved submission guidelines and assign it for scientific review.",
        whatsapp: `New Arogya Sangoshthi abstract submission for ${expo}.\nA new Arogya Sangoshthi abstract is ready for initial screening in the ${v("track")} track. Open the secure record to access the abstract file.`,
      },
    };
    case "award": return {
      queue: "Awards Secretariat",
      applicant: {
        subject: "Award nomination received", headline: "Award nomination received",
        paragraphs: [
          `Thank you for submitting a nomination for ${v("nominee")} in the ${v("awardCategory")} category of the Namo Gange Global Healthcare Excellence Awards.`,
          "The Awards Secretariat will review the nomination and any material submitted. Eligibility and selection updates will be communicated separately.",
        ],
        whatsapp: `Hello ${name}, we’ve received your nomination for ${v("nominee")} in the ${v("awardCategory")} category. The Awards Secretariat will review eligibility and share the next steps separately.`,
      },
      staff: {
        subject: "New Healthcare Excellence Awards nomination",
        fields: [["Nominator", name], ["Nominee", v("nominee")], ["Nominee organisation", v("nomineeOrganisation")], ["Award category", v("awardCategory")], ["Nomination type", v("nominationType")]],
        action: "Review eligibility, nomination type and supporting material. Assign eligible records for the next review stage.",
        whatsapp: `New Healthcare Excellence Awards nomination for ${expo}.\nA Healthcare Excellence Awards nomination is ready for eligibility review in the ${v("awardCategory")} category. Open the secure record for the nominee’s details.`,
      },
    };
  }
}

/** The four messages for one saved IHWE submission; the same reference goes in all of them */
export function buildIhweNotifications(row: IhweRow, adminOrigin: string):
  { applicantLetter: Letter; applicantWhatsapp: string; staffLetter: Letter; staffWhatsapp: string } {
  const ref = row.reference;
  const name = str(row.name) || "Applicant";
  const submissionUrl = adminOrigin.replace(/\/$/, "") + ihweInbox + "?open=" + row._id.toHexString();
  const formId = str(row.data.formId) as IhweFormId;
  const { applicant, staff, queue } = copyFor(formId, name, row.data);
  // The WhatsApp text repeats what the applicant typed (organisation, subject, nominee), so links in it are switched off
  const typed = Object.fromEntries(Object.entries(row.data).map(([key, value]) => [key, typeof value === "string" ? visitorText(value) : value]));
  const applicantWhatsapp = copyFor(formId, visitorText(name), typed).applicant.whatsapp;
  const expo = expoName(row.data);
  const brand = applicant.brand ?? expo;
  const rows = staff.fields.filter(([, value]) => str(value)).map((field): Field[] => [field]);
  const sections: EmailSection[] = rows.length ? [{ title: queue + " details", rows }] : [];
  return {
    applicantLetter: {
      subject: `${applicant.subject} | ${brand} | ${ref}`,
      spec: {
        title: applicant.subject, preheader: `${brand} · ${applicant.headline} · ${ref}`, department: expo, eyebrow: brand,
        headline: applicant.headline, headlineAccent: brand, greeting: `Dear ${name},`, intro: applicant.paragraphs,
        reference: { label: "Reference number", value: ref },
        signoff: `Regards,\n${expo} Team\ninfo@ihwe.in  |  +91 96549 00525`,
      },
    },
    applicantWhatsapp: [applicantWhatsapp, `Reference number ${ref}`, expo + " Team  |  +91 96549 00525"].join("\n\n"),
    staffLetter: {
      subject: `${staff.subject} | ${ref}`,
      spec: {
        title: staff.subject, preheader: `${expo} · ${queue} · ${ref}`, department: expo, eyebrow: queue,
        headline: staff.subject, headlineAccent: ref, greeting: `A new submission is ready for ${queue}.`, intro: [staff.action],
        reference: { label: "Reference number", value: ref }, sections,
        buttons: [{ label: "Open submission", href: submissionUrl }],
        signoff: `Namo Gange Trust website · ${expo}`,
      },
    },
    staffWhatsapp: [staff.whatsapp, `Reference number ${ref}`, `Open submission ${submissionUrl}`].join("\n"),
  };
}
