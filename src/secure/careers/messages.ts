import type { EmailSpec, Field } from "../emailLayout.ts";
import type { Letter } from "../emailTemplates.ts";

/*
 * Careers emails and WhatsApp texts, in the same house style as the website forms (emailTemplates.ts, whatsappMessages.ts):
 * candidate copies use fixed wording (nothing they typed is echoed back except their own name and the role), team copies
 * carry the details. WhatsApp: *bold* headings, • bullets, no emoji; a line is left out when its value is empty.
 */

const SITE = "www.namogange.org";
const MAIL = "info@namogange.org";
const blessingVisitor = "May Maa Ganga’s grace guide our efforts to serve with compassion and dignity.";
const blessingTeam = "May Maa Ganga guide us in serving with care.";

type Line = string | false | null | undefined;
const join = (lines: Line[]) => lines.filter((line): line is string => typeof line === "string").join("\n").replace(/\n{3,}/g, "\n\n").trim();
const plain = (value: string) => value.replace(/[*~`]/g, "").replace(/(^|\s)_+|_+(?=\s|$)/g, "$1").replace(/\s+/g, " ").trim();
const short = (value: string, max: number) => value.length > max ? value.slice(0, max - 1).trimEnd() + "…" : value;
const row = (label: string, value: string | undefined, bold = false) => value ? "• " + (bold ? "*" + label + ":*" : label + ":") + " " + plain(value) : undefined;
const first = (name: string) => plain(name).split(" ")[0] || "Candidate";
const date = (at: Date) => at.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" });
const dateTime = (at: Date) => at.toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" })
  .replace(/\b(am|pm)\b/, match => match.toUpperCase());
export const phoneText = (value?: string) => {
  const digits = (value ?? "").replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "");
  return digits.length === 10 ? "+91 " + digits.slice(0, 5) + " " + digits.slice(5) : value ?? "";
};

function closing(contactPhone?: string) {
  return ["For any help, write to us:", contactPhone ? "*" + phoneText(contactPhone) + "*" : undefined, "Email: " + MAIL, "Website: " + SITE, "",
    "Namo Gange Namaste", "*Careers Team, Namo Gange Trust*"];
}

export interface SubmittedApplication {
  applicationId: string;
  submittedAt: Date;
  candidate: { name: string; email: string; phone?: string; location?: string; totalExperience?: string; currentCompany?: string;
    currentDesignation?: string; noticePeriod?: string; expectedCTC?: string; skills?: string[]; photoChecked?: boolean };
  job: { title: string; department?: string; location?: string; employmentType?: string };
  score?: { matchScore: number; result: string; strengths: string[]; gaps: string[]; explanation?: string };
  whyInterested?: string;
}

/* ---------------- candidate ---------------- */

export function candidateSubmittedLetter(a: SubmittedApplication): Letter {
  return {
    templateKey: "careers.application.received",
    templateVars: { name: first(a.candidate.name), reference: a.applicationId, role: a.job.title },
    subject: "We’ve received your application for " + a.job.title + " | " + a.applicationId,
    spec: {
      title: "Application received | Namo Gange Trust",
      preheader: "Thank you for applying. Your application ID is " + a.applicationId + ".",
      department: "Careers", eyebrow: "Application received", headline: "Thank you for", headlineAccent: "applying to serve.",
      greeting: "Namo Gange Namaskar, " + first(a.candidate.name) + " ji.",
      intro: [blessingVisitor + " Thank you for your interest in working with Namo Gange Trust. We’ve received your application."],
      reference: { label: "Your application ID", value: a.applicationId, note: "Keep for follow-up", fields: [
        [["Role", a.job.title], ["Submitted on", date(a.submittedAt)]],
        [["Location", a.job.location], ["Employment type", a.job.employmentType]],
      ] },
      next: { title: "What happens next", text: "Our team will review your profile against the role. If it is a good match, we will contact you by email or phone about the next step. Receiving an application does not by itself confirm an interview." },
      signoff: "Careers Team",
    },
  };
}

export function candidateSubmittedWhatsApp(a: SubmittedApplication, contactPhone?: string) {
  return join([
    "*Namo Gange Namaskar, " + first(a.candidate.name) + " ji*", "",
    "Thank you for your interest in working with Namo Gange Trust. Your *job application has been received*.", "",
    "*Your Application*", row("Application ID", a.applicationId), row("Role", a.job.title), row("Location", a.job.location), row("Date", date(a.submittedAt)), "",
    "Our team will review your profile and contact you if it matches the role. Please mention your application ID whenever you write to us.", "",
    ...closing(contactPhone),
  ]);
}

/** HR status changes the candidate is told about, when Career Settings → HR & Workflow allows it. */
export const candidateStatusCopy: Partial<Record<string, { subject: string; eyebrow: string; headline: string; accent: string; text: string; whatsapp: string }>> = {
  Shortlisted: {
    subject: "You have been shortlisted", eyebrow: "Application shortlisted", headline: "Good news,", accent: "you are shortlisted.",
    text: "Your application has been shortlisted for the next stage. Our team will contact you shortly with the details.",
    whatsapp: "Your application has been *shortlisted* for the next stage. Our team will contact you shortly with the details.",
  },
  Interview: {
    subject: "Interview for your application", eyebrow: "Interview stage", headline: "We would like", accent: "to meet you.",
    text: "Your application has moved to the interview stage. Our team will contact you to fix a date and time that suits you.",
    whatsapp: "Your application has moved to the *interview stage*. Our team will contact you to fix a date and time.",
  },
  Selected: {
    subject: "You have been selected", eyebrow: "Selected", headline: "Welcome to", accent: "the path of sewa.",
    text: "We are happy to tell you that you have been selected. Our team will contact you about the offer and joining formalities.",
    whatsapp: "We are happy to tell you that you have been *selected*. Our team will contact you about the offer and joining formalities.",
  },
  "On Hold": {
    subject: "Your application is on hold", eyebrow: "Application on hold", headline: "Thank you", accent: "for your patience.",
    text: "Your application is on hold for now. We will contact you if the role opens up again or a similar role becomes available.",
    whatsapp: "Your application is *on hold* for now. We will contact you if the role opens up again or a similar role becomes available.",
  },
  Rejected: {
    subject: "An update on your application", eyebrow: "Application update", headline: "Thank you", accent: "for your interest.",
    text: "After careful review, we will not be taking your application forward for this role. We value the time you gave us and encourage you to apply for future openings that match your profile.",
    whatsapp: "After careful review, we will not be taking your application forward for this role. We encourage you to apply for future openings that match your profile.",
  },
};

export function candidateStatusLetter(status: string, name: string, jobTitle: string, applicationId: string): Letter | null {
  const c = candidateStatusCopy[status];
  if (!c) return null;
  return {
    subject: c.subject + ": " + jobTitle + " | " + applicationId,
    spec: {
      title: c.eyebrow + " | Namo Gange Trust", preheader: c.text, department: "Careers", eyebrow: c.eyebrow, headline: c.headline, headlineAccent: c.accent,
      greeting: "Namo Gange Namaskar, " + first(name) + " ji.", intro: [blessingVisitor + " " + c.text],
      reference: { label: "Application ID", value: applicationId, fields: [[["Role", jobTitle], ["Status", status === "Rejected" ? "Not taken forward" : status]]] },
      signoff: "Careers Team",
    },
  };
}

export function candidateStatusWhatsApp(status: string, name: string, jobTitle: string, applicationId: string, contactPhone?: string) {
  const c = candidateStatusCopy[status];
  if (!c) return null;
  return join(["*Namo Gange Namaskar, " + first(name) + " ji*", "", c.whatsapp, "", row("Application ID", applicationId), row("Role", jobTitle), "", ...closing(contactPhone)]);
}

/* ---------------- team ---------------- */

const candidateRows = (a: SubmittedApplication): Field[][] => [
  [["Name", a.candidate.name], ["Email", a.candidate.email]],
  [["Mobile", phoneText(a.candidate.phone)], ["Location", a.candidate.location]],
  [["Experience", a.candidate.totalExperience], ["Notice period", a.candidate.noticePeriod]],
  [["Current company", a.candidate.currentCompany], ["Current designation", a.candidate.currentDesignation]],
  [["Expected CTC", a.candidate.expectedCTC], ["Skills", (a.candidate.skills ?? []).slice(0, 12).join(", ")]],
];

export function teamSubmittedLetter(a: SubmittedApplication, adminOrigin: string): Letter {
  return {
    templateKey: "website.career.team",
    templateVars: { name: first(a.candidate.name), reference: a.applicationId, role: a.job.title },
    subject: "New job application: " + a.job.title + " | " + a.candidate.name + " | " + a.applicationId,
    replyTo: a.candidate.email,
    spec: {
      title: "New job application | Namo Gange Trust",
      preheader: a.candidate.name + " applied for " + a.job.title + (a.score ? " (AI match " + a.score.matchScore + "%)" : "") + ".",
      department: "Careers", eyebrow: "New job application", headline: "A new candidate", headlineAccent: "wants to serve.",
      greeting: "Namo Gange Namaskar, Team.",
      intro: [blessingTeam + " " + a.candidate.name + " applied for " + a.job.title + " from the Careers page."],
      reference: { label: "Application ID", value: a.applicationId, note: date(a.submittedAt) },
      sections: [
        { title: "Candidate", rows: candidateRows(a) },
        { title: "Role", rows: [[["Position", a.job.title], ["Department", a.job.department]], [["Location", a.job.location], ["Employment type", a.job.employmentType]]] },
        ...(a.score ? [{ title: "AI screening", rows: [[["Match score", a.score.matchScore + "%"], ["Result", a.score.result]]] as Field[][],
          long: [["Summary", a.score.explanation], ["Strengths", a.score.strengths.join("; ")], ["Gaps", a.score.gaps.join("; ")]] as Field[] }] : []),
        ...(a.whyInterested ? [{ title: "Why this role", rows: [], long: [["In the candidate’s words", a.whyInterested]] as Field[] }] : []),
      ],
      buttons: [{ label: "Open in Admin", href: adminOrigin.replace(/\/$/, "") + "/applications-ai-response" }],
      note: "The CV and photo are kept privately in the admin panel and are not attached to this email."
        + (a.candidate.photoChecked === false ? " The photo could not be checked automatically; please look at it before shortlisting." : "")
        + " AI screening is a guide only; please review every profile yourself.",
    },
  };
}

export function teamSubmittedWhatsApp(a: SubmittedApplication, adminOrigin: string) {
  return join([
    "*NEW JOB APPLICATION*", "_Careers page | Namo Gange Trust_", "",
    "*Candidate*", row("Name", a.candidate.name, true), row("Mobile", phoneText(a.candidate.phone), true), row("Email", a.candidate.email, true),
    row("Location", a.candidate.location, true), row("Experience", a.candidate.totalExperience, true), "",
    "*Application*", row("Application ID", a.applicationId, true), row("Role", a.job.title, true), row("Department", a.job.department, true),
    a.score && row("AI match", a.score.matchScore + "% (" + a.score.result + ")", true),
    a.whyInterested && "", a.whyInterested && "*Why this role*", a.whyInterested && short(plain(a.whyInterested), 400), "",
    "Submitted on: " + dateTime(a.submittedAt),
    "Open in admin panel: " + adminOrigin.replace(/\/$/, "") + "/applications-ai-response", "",
    "*Action Required*", "Review the profile and update its HR status within five working days.", "",
    "_Internal notification for the authorised team only._",
  ]);
}

export interface ForwardContent {
  applicationId: string;
  forwardedBy: string;
  forwardedAt: Date;
  note: string;
  share: string[];
  candidate: SubmittedApplication["candidate"] & { linkedin?: string; currentCTC?: string; willingToRelocate?: boolean };
  job: { title: string; department?: string; screeningQuestions: string[] };
  analysis: { score: number; result: string; summary: string; strengths: string[]; gaps: string[] };
  whyInterested: string;
  applicationDetails?: { noticePeriod?: string; availability?: string; joiningPreference?: string; preferredLocations?: string[] };
  cvFileName: string;
}

/** "Forward to HR": only the parts staff ticked are included; the CV goes as an attachment when ticked. */
export function hrForwardLetter(f: ForwardContent, adminOrigin: string): Letter {
  const has = (item: string) => f.share.includes(item);
  const sections: NonNullable<EmailSpec["sections"]> = [];
  if (has("Application Form Details")) {
    sections.push({ title: "Candidate details", rows: [
      [["Name", f.candidate.name], ["Email", f.candidate.email]],
      [["Mobile", phoneText(f.candidate.phone)], ["Location", f.candidate.location]],
      [["Total experience", f.candidate.totalExperience], ["Notice period", f.applicationDetails?.noticePeriod || f.candidate.noticePeriod]],
      [["Current company", f.candidate.currentCompany], ["Current designation", f.candidate.currentDesignation]],
      [["Current CTC", f.candidate.currentCTC], ["Expected CTC", f.candidate.expectedCTC]],
      [["Willing to relocate", f.candidate.willingToRelocate ? "Yes" : "No"], ["LinkedIn", f.candidate.linkedin]],
      [["Skills", (f.candidate.skills ?? []).join(", ")], ["Preferred locations", (f.applicationDetails?.preferredLocations ?? []).join(", ")]],
    ], long: [["Why this role", f.whyInterested]] });
  }
  if (has("AI Analysis Result")) {
    sections.push({ title: "AI screening", rows: [[["Match score", f.analysis.score + "%"], ["Result", f.analysis.result]]],
      long: [["Summary", f.analysis.summary], ["Strengths", f.analysis.strengths.join("; ")], ["Gaps", f.analysis.gaps.join("; ")]] });
  }
  if (has("Screening Questions & Answers") && f.job.screeningQuestions.length) {
    sections.push({ title: "Screening questions for the interview", rows: [], long: f.job.screeningQuestions.slice(0, 10).map((q, i) => ["Q" + (i + 1), q] as Field) });
  }
  return {
    subject: "Candidate forwarded: " + f.candidate.name + " for " + f.job.title + " | " + f.applicationId,
    spec: {
      title: "Candidate forwarded | Namo Gange Trust",
      preheader: f.forwardedBy + " forwarded " + f.candidate.name + " (" + f.job.title + ") for your review.",
      department: "Careers", eyebrow: "Candidate for review", headline: "A candidate", headlineAccent: "for your review.",
      greeting: "Namo Gange Namaskar.",
      intro: [blessingTeam + " " + f.forwardedBy + " has forwarded this application for " + f.job.title + (f.job.department ? " (" + f.job.department + ")" : "") + " for your review."],
      reference: { label: "Application ID", value: f.applicationId, note: dateTime(f.forwardedAt), fields: [[["Forwarded by", f.forwardedBy], ["Shared", f.share.join(", ")]]] },
      sections: [
        ...(f.note ? [{ title: "Note from the team", rows: [], long: [["Note", f.note]] as Field[] }] : []),
        ...sections,
      ],
      buttons: [{ label: "Open in Admin", href: adminOrigin.replace(/\/$/, "") + "/applications-ai-response" }],
      note: (has("Uploaded CV (Resume)") ? (f.cvFileName ? "The CV is attached (" + f.cvFileName + "). " : "The CV could not be attached; open it in the admin panel. ") : "")
        + "This email has a candidate’s personal details: please do not forward it outside the hiring team.",
    },
  };
}
