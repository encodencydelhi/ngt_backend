import type { Letter } from "./emailTemplates.ts";
import type { EmailSection, Field } from "./emailLayout.ts";

export const IHWE_FORM_IDS = [
  "stall",
  "visitor",
  "partnership",
  "buyer",
  "group",
  "general",
  "delegate",
  "abstract",
  "award",
] as const;

export type IhweFormId = (typeof IHWE_FORM_IDS)[number];

type IhweRow = {
  _id: { toHexString(): string };
  reference: string;
  name: string;
  data: Record<string, unknown>;
};

const str = (v: unknown, fallback = "") =>
  typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : fallback;

function applicantLetter(
  subject: string,
  headline: string,
  name: string,
  reference: string,
  paragraphs: string[],
): Letter {
  return {
    subject,
    spec: {
      title: subject,
      preheader: "IHWE 2027 · " + headline + " · " + reference,
      department: "IHWE 2027",
      eyebrow: "IHWE 2027",
      headline,
      headlineAccent: "IHWE 2027",
      greeting: `Dear ${name},`,
      intro: paragraphs,
      reference: { label: "Reference number", value: reference },
      signoff: "Regards,\nIHWE 2027 Team\ninfo@ihwe.in  |  +91 96549 00525",
    },
  };
}

function staffLetter(
  subject: string,
  queue: string,
  reference: string,
  fields: Field[],
  actionNote: string,
  submissionUrl: string,
): Letter {
  const cleanRows = fields.filter(([, value]) => str(value)).map((field): Field[] => [field]);
  const sections: EmailSection[] = cleanRows.length ? [{ title: `${queue} details`, rows: cleanRows }] : [];
  return {
    subject,
    spec: {
      title: subject,
      preheader: `IHWE 2027 · ${queue} · ${reference}`,
      department: "IHWE 2027",
      eyebrow: queue,
      headline: `New ${queue} submission`,
      headlineAccent: reference,
      greeting: `A new submission is ready for ${queue}.`,
      intro: [actionNote],
      reference: { label: "Reference number", value: reference },
      sections,
      buttons: [{ label: "Open submission", href: submissionUrl }],
      signoff: "Namo Gange Trust website · IHWE 2027",
    },
  };
}

export function isIhweRow(row: { kind: string; data: Record<string, unknown> }): boolean {
  return (
    row.kind === "contact" &&
    typeof row.data.ihweFormId === "string" &&
    (IHWE_FORM_IDS as readonly string[]).includes(row.data.ihweFormId)
  );
}

export function buildIhweNotifications(
  row: IhweRow,
  adminOrigin: string,
): { applicantLetter: Letter; applicantWhatsapp: string; staffLetter: Letter; staffWhatsapp: string } {
  const formId = row.data.ihweFormId as IhweFormId;
  const d = (row.data.ihweDetails && typeof row.data.ihweDetails === "object"
    ? row.data.ihweDetails
    : {}) as Record<string, unknown>;
  const ref = row.reference;
  const name = str(row.name, "Applicant");
  const submissionUrl = adminOrigin.replace(/\/$/, "") + "/forms/contact?open=" + row._id.toHexString();
  const sig = "IHWE 2027 Team  |  +91 96549 00525";

  switch (formId) {
    case "stall": {
      const org = str(d.organisation, "your organisation");
      const sector = str(d.sector, "your selected");
      const stallArea = str(d.stallArea);
      const stallType = str(d.stallType);
      return {
        applicantLetter: applicantLetter(
          `Stall booking enquiry received | IHWE 2027 | ${ref}`,
          "Stall booking enquiry received",
          name,
          ref,
          [
            `Thank you for enquiring about exhibiting at IHWE 2027. We’ve received your stall requirements for ${org} in the ${sector} sector.`,
            "Our Exhibitor Sales team will review your requirements and contact you to discuss availability and next steps.",
          ],
        ),
        applicantWhatsapp: [
          `Hello ${name}, we’ve received your stall booking enquiry for IHWE 2027. Our Exhibitor Sales team will review your sector and space requirements and contact you about available options.`,
          `Reference number ${ref}`,
          sig,
        ].join("\n\n"),
        staffLetter: staffLetter(
          `New stall booking enquiry | ${ref}`,
          "Exhibitor Sales",
          ref,
          [
            ["Applicant", name],
            ["Organisation / brand", str(d.organisation)],
            ["Exhibition sector", str(d.sector)],
            ["Preferred stall area", stallArea],
            ["Stall type", stallType],
          ],
          "Check availability against the requested space and stall type. Contact the exhibitor with options and the next step.",
          submissionUrl,
        ),
        staffWhatsapp: [
          "New stall booking enquiry for IHWE 2027.",
          `${org} submitted a stall booking enquiry in the ${sector} sector. Review the requested space and stall type.`,
          `Reference number ${ref}`,
          `Open submission ${submissionUrl}`,
        ].join("\n"),
      };
    }

    case "visitor": {
      const visitDate = str(d.visitDate, "19–21 August 2027");
      const visitPurpose = str(d.purpose);
      const city = str(d.city);
      return {
        applicantLetter: applicantLetter(
          `Visitor registration received | IHWE 2027 | ${ref}`,
          "Visitor registration received",
          name,
          ref,
          [
            `Thank you for registering to visit IHWE 2027. Your preferred visit date is ${visitDate}. The Expo takes place from 19 to 21 August 2027 at Hall No. 12, Pragati Maidan, New Delhi.`,
            "The Visitor Services team will share any admission instructions separately. Keep your reference number handy if you contact us.",
          ],
        ),
        applicantWhatsapp: [
          `Hello ${name}, we’ve received your IHWE 2027 visitor registration for ${visitDate}. The Visitor Services team will share admission details separately. Venue: Hall No. 12, Pragati Maidan, New Delhi.`,
          `Reference number ${ref}`,
          sig,
        ].join("\n\n"),
        staffLetter: staffLetter(
          `New visitor registration | ${ref}`,
          "Visitor Services",
          ref,
          [
            ["Visitor", name],
            ["Preferred visit date", visitDate],
            ["Purpose of visit", visitPurpose],
            ["City", city],
          ],
          "Review the visit date and share the applicable entry instructions or visitor pass process.",
          submissionUrl,
        ),
        staffWhatsapp: [
          "New visitor registration for IHWE 2027.",
          `${name} submitted a visitor registration for ${visitDate}. Review the record and send the applicable entry instructions.`,
          `Reference number ${ref}`,
          `Open submission ${submissionUrl}`,
        ].join("\n"),
      };
    }

    case "partnership": {
      const org = str(d.organisation, "your organisation");
      const enquiryType = str(d.enquiryType, "partnership or sponsorship");
      return {
        applicantLetter: applicantLetter(
          `Partnership and sponsorship enquiry received | IHWE 2027 | ${ref}`,
          "Partnership and sponsorship enquiry received",
          name,
          ref,
          [
            `Thank you for contacting IHWE 2027 about ${enquiryType}. We’ve received the details for ${org}.`,
            "Our team will review the opportunity and follow up to discuss whether it fits the Expo programme.",
          ],
        ),
        applicantWhatsapp: [
          `Hello ${name}, we’ve received your IHWE 2027 enquiry for ${org}. The Partnerships & Sponsorship team will review your ${enquiryType} request and contact you about the next step.`,
          `Reference number ${ref}`,
          sig,
        ].join("\n\n"),
        staffLetter: staffLetter(
          `New partnership or sponsorship enquiry | ${ref}`,
          "Partnerships & Sponsorship",
          ref,
          [
            ["Contact", name],
            ["Organisation", str(d.organisation)],
            ["Enquiry type", enquiryType],
            ["Area of interest", str(d.interestArea)],
            ["Country", str(d.country)],
          ],
          "Route the enquiry by type to the partnership, sponsorship or international participation team. Review the proposed collaboration and assign a follow-up.",
          submissionUrl,
        ),
        staffWhatsapp: [
          "New partnership, sponsorship or international enquiry for IHWE 2027.",
          `${org} sent a ${enquiryType} enquiry. Assign it to the team covering that request and review the proposal.`,
          `Reference number ${ref}`,
          `Open submission ${submissionUrl}`,
        ].join("\n"),
      };
    }

    case "buyer": {
      const org = str(d.company, "your company");
      const sector = str(d.sector, "your selected");
      const participationType = str(d.participationType, "Buyer–Seller Meet");
      return {
        applicantLetter: applicantLetter(
          `Buyer–Seller Meet request received | IHWE 2027 | ${ref}`,
          "Buyer–Seller Meet request received",
          name,
          ref,
          [
            `Thank you for your interest in the IHWE 2027 Buyer–Seller Meet. We’ve received your request for ${org} and noted the ${sector} sector.`,
            "The team will review your requirements and contact you about suitable matches. Meeting arrangements will be shared separately.",
          ],
        ),
        applicantWhatsapp: [
          `Hello ${name}, we’ve received your Buyer–Seller Meet request for IHWE 2027. The team will review your ${participationType} request in the ${sector} sector and contact you about matching and scheduling.`,
          `Reference number ${ref}`,
          sig,
        ].join("\n\n"),
        staffLetter: staffLetter(
          `New Buyer–Seller Meet request | ${ref}`,
          "Buyer–Seller Meet Desk",
          ref,
          [
            ["Contact", name],
            ["Company / institution", str(d.company)],
            ["Participation type", participationType],
            ["Sector of interest", sector],
            ["Preferred meeting date", str(d.meetingDate)],
          ],
          "Review sourcing or sales requirements, shortlist suitable matches and contact the applicant before scheduling a meeting.",
          submissionUrl,
        ),
        staffWhatsapp: [
          "New Buyer–Seller Meet request for IHWE 2027.",
          `${org} requested a Buyer–Seller Meet in the ${sector} sector. Review the sourcing or sales requirements before matching.`,
          `Reference number ${ref}`,
          `Open submission ${submissionUrl}`,
        ].join("\n"),
      };
    }

    case "group": {
      const org = str(d.organisation, "your group");
      const groupSize = str(d.groupSize, "your");
      const visitDate = str(d.visitDate, "19–21 August 2027");
      return {
        applicantLetter: applicantLetter(
          `Group visit enquiry received | IHWE 2027 | ${ref}`,
          "Group visit enquiry received",
          name,
          ref,
          [
            `Thank you for enquiring about a group visit to IHWE 2027. We’ve recorded ${groupSize} visitors from ${org}, with ${visitDate} as your preferred visit date.`,
            "The Group Visits team will review the details and contact you about the visit arrangements. The venue is Hall No. 12, Pragati Maidan, New Delhi.",
          ],
        ),
        applicantWhatsapp: [
          `Hello ${name}, we’ve received the group visit enquiry for ${org} at IHWE 2027. You requested ${visitDate} for ${groupSize} visitors. Our Group Visits team will contact you about arrangements.`,
          `Reference number ${ref}`,
          sig,
        ].join("\n\n"),
        staffLetter: staffLetter(
          `New group visit enquiry | ${ref}`,
          "Group Visits",
          ref,
          [
            ["Coordinator", name],
            ["Institution / group", str(d.organisation)],
            ["Number of visitors", groupSize],
            ["Preferred visit date", visitDate],
            ["Group type", str(d.groupType)],
          ],
          "Check group capacity and any access or coordination needs. Contact the coordinator before confirming arrangements.",
          submissionUrl,
        ),
        staffWhatsapp: [
          "New group visit enquiry for IHWE 2027.",
          `${org} requested a visit for ${groupSize} people on ${visitDate}. Check capacity and any access requirements with the coordinator.`,
          `Reference number ${ref}`,
          `Open submission ${submissionUrl}`,
        ].join("\n"),
      };
    }

    case "general": {
      const subjectLine = str(d.subject, "General enquiry");
      return {
        applicantLetter: applicantLetter(
          `Enquiry received | IHWE 2027 | ${ref}`,
          "Enquiry received",
          name,
          ref,
          [
            `Thank you for contacting IHWE 2027. We’ve received your enquiry about “${subjectLine}”.`,
            "The Help Desk will review your message and direct it to the team that can assist. Please quote your reference number when following up.",
          ],
        ),
        applicantWhatsapp: [
          `Hello ${name}, we’ve received your IHWE 2027 enquiry about “${subjectLine}”. The IHWE Help Desk will review your message and forward it to the relevant team when needed.`,
          `Reference number ${ref}`,
          sig,
        ].join("\n\n"),
        staffLetter: staffLetter(
          `New general enquiry | ${ref}`,
          "IHWE Help Desk",
          ref,
          [
            ["Contact", name],
            ["Subject", subjectLine],
            ["Enquiry topic", str(d.topic)],
            ["Existing reference", str(d.reference)],
          ],
          "Check for an existing case when a reference is provided. Read the message, assign the topic owner and follow up.",
          submissionUrl,
        ),
        staffWhatsapp: [
          "New general enquiry for IHWE 2027.",
          `A new enquiry from ${name} is ready for triage. Open the record to read the subject and message and assign the right team.`,
          `Reference number ${ref}`,
          `Open submission ${submissionUrl}`,
        ].join("\n"),
      };
    }

    case "delegate": {
      const delegateCategory = str(d.delegateCategory, "selected");
      return {
        applicantLetter: applicantLetter(
          `Delegate registration received | Arogya Sangoshthi | ${ref}`,
          "Delegate registration received",
          name,
          ref,
          [
            `Thank you for requesting delegate registration for Arogya Sangoshthi at IHWE 2027. We’ve recorded your application under ${delegateCategory}.`,
            "The Conference Registration team will review your request and share further instructions about delegate participation.",
          ],
        ),
        applicantWhatsapp: [
          `Hello ${name}, we’ve received your Arogya Sangoshthi delegate registration request. The conference team will review your request and share the next steps for delegate participation.`,
          `Reference number ${ref}`,
          sig,
        ].join("\n\n"),
        staffLetter: staffLetter(
          `New Arogya Sangoshthi delegate registration | ${ref}`,
          "Conference Registration",
          ref,
          [
            ["Delegate", name],
            ["Institution / practice", str(d.institution)],
            ["Delegate category", delegateCategory],
            ["Discipline", str(d.discipline)],
            ["Session interest", str(d.sessionInterest)],
          ],
          "Verify the delegate category and participation requirements. Share the delegate registration instructions after review.",
          submissionUrl,
        ),
        staffWhatsapp: [
          "New Arogya Sangoshthi delegate registration for IHWE 2027.",
          `${name} submitted an Arogya Sangoshthi delegate registration in the ${delegateCategory} category. Review the request and send the relevant delegate instructions.`,
          `Reference number ${ref}`,
          `Open submission ${submissionUrl}`,
        ].join("\n"),
      };
    }

    case "abstract": {
      const track = str(d.track, "selected");
      const abstractTitle = str(d.abstractTitle, "your abstract");
      return {
        applicantLetter: applicantLetter(
          `Abstract received | Arogya Sangoshthi | ${ref}`,
          "Abstract received",
          name,
          ref,
          [
            `Thank you for submitting “${abstractTitle}” to Arogya Sangoshthi under ${track}. Your submission and file have been received.`,
            "The Scientific Secretariat will review the abstract against the conference guidelines and communicate the outcome separately.",
          ],
        ),
        applicantWhatsapp: [
          `Hello ${name}, we’ve received your abstract for Arogya Sangoshthi in the ${track} track. The Scientific Secretariat will review the submission and communicate the outcome separately.`,
          `Reference number ${ref}`,
          sig,
        ].join("\n\n"),
        staffLetter: staffLetter(
          `New abstract submission | ${ref}`,
          "Scientific Secretariat",
          ref,
          [
            ["Presenting author", name],
            ["Affiliation", str(d.affiliation)],
            ["Conference track", track],
            ["Abstract title", abstractTitle],
            ["Presentation preference", str(d.presentationPreference)],
          ],
          "Open the abstract from the secure record, check it against the approved submission guidelines and assign it for scientific review.",
          submissionUrl,
        ),
        staffWhatsapp: [
          "New Arogya Sangoshthi abstract submission for IHWE 2027.",
          `A new Arogya Sangoshthi abstract is ready for initial screening in the ${track} track. Open the secure record to access the abstract file.`,
          `Reference number ${ref}`,
          `Open submission ${submissionUrl}`,
        ].join("\n"),
      };
    }

    case "award": {
      const nominee = str(d.nomineeName, "the nominee");
      const awardCategory = str(d.awardCategory, "selected");
      return {
        applicantLetter: applicantLetter(
          `Award nomination received | IHWE 2027 | ${ref}`,
          "Award nomination received",
          name,
          ref,
          [
            `Thank you for submitting a nomination for ${nominee} in the ${awardCategory} category of the Namo Gange Global Healthcare Excellence Awards.`,
            "The Awards Secretariat will review the nomination and any material submitted. Eligibility and selection updates will be communicated separately.",
          ],
        ),
        applicantWhatsapp: [
          `Hello ${name}, we’ve received your nomination for ${nominee} in the ${awardCategory} category. The Awards Secretariat will review eligibility and share the next steps separately.`,
          `Reference number ${ref}`,
          sig,
        ].join("\n\n"),
        staffLetter: staffLetter(
          `New Healthcare Excellence Awards nomination | ${ref}`,
          "Awards Secretariat",
          ref,
          [
            ["Nominator", name],
            ["Nominee", nominee],
            ["Nominee organisation", str(d.nomineeOrg)],
            ["Award category", awardCategory],
            ["Nomination type", str(d.nominationType)],
          ],
          "Review eligibility, nomination type and supporting material. Assign eligible records for the next review stage.",
          submissionUrl,
        ),
        staffWhatsapp: [
          "New Healthcare Excellence Awards nomination for IHWE 2027.",
          `A Healthcare Excellence Awards nomination is ready for eligibility review in the ${awardCategory} category. Open the secure record for the nominee’s details.`,
          `Reference number ${ref}`,
          `Open submission ${submissionUrl}`,
        ].join("\n"),
      };
    }
  }
}
