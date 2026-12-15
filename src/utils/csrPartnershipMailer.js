import nodemailer from "nodemailer";
import { EMAIL_LOGO_URL } from "../secure/emailLayout.ts";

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

const getProjectDisplay = (enquiry) => {
  if (enquiry.project === "Other mission" && enquiry.missionName) {
    return `${enquiry.missionName} (Other mission)`;
  }
  return enquiry.project;
};

const buildEmailHeader = () => `
  <tr>
    <td style="border-top: 3px solid #A83E24; padding: 18px 28px; background-color: #FFFFFF;">
      <table width="100%" cellpadding="0" cellspacing="0" border="0">
        <tr>
          <td align="left" valign="middle">
            <img src="${EMAIL_LOGO_URL}" alt="Namo Gange Trust" height="38" style="display:block; border:0; max-height:38px;" />
          </td>
          <td align="right" valign="middle" style="font-family: 'Segoe UI', Arial, sans-serif;">
            <div style="font-size: 10px; font-weight: 700; letter-spacing: 0.14em; color: #A83E24; text-transform: uppercase;">NAMO GANGE TRUST</div>
            <div style="font-size: 12px; font-weight: 700; color: #111A29; margin-top: 2px;">CSR &amp; PARTNERSHIPS</div>
            <div style="font-size: 10px; color: #6B7280; letter-spacing: 0.08em; margin-top: 2px;">NAMOGANGE.ORG</div>
          </td>
        </tr>
      </table>
    </td>
  </tr>
`;

const buildEmailHero = (eyebrow, titleLine1, titleAccent) => `
  <tr>
    <td style="background: linear-gradient(115deg, #111A29 0%, #162436 60%, #4A2B1D 100%); background-color: #111A29; padding: 30px 28px; border-bottom: 2px solid #A83E24;">
      <div style="font-family: 'Segoe UI', Arial, sans-serif; font-size: 10px; font-weight: 700; letter-spacing: 0.16em; color: #D99B78; text-transform: uppercase; margin-bottom: 12px;">
        &#8212;&nbsp;&nbsp;${eyebrow}
      </div>
      <div style="font-family: Georgia, 'Times New Roman', serif; font-size: 32px; line-height: 1.15; font-weight: 700; color: #FFFFFF;">
        ${titleLine1}<br />
        <span style="color: #D99B78; font-style: italic; font-weight: 400;">${titleAccent}</span>
      </div>
      <div style="margin-top: 16px; font-family: 'Segoe UI', Arial, sans-serif; font-size: 12px; color: #D99B78;">
        &#8212; &#10022; &#8212;<br />
        <span style="display:inline-block; margin-top: 6px; color: #CBD5E1;">सेवा ही साधना है</span>
      </div>
    </td>
  </tr>
`;

const buildEmailFooter = () => `
  <tr>
    <td style="background-color: #111A29; padding: 18px 28px;">
      <table width="100%" cellpadding="0" cellspacing="0" border="0">
        <tr>
          <td align="left" valign="middle" style="font-family: 'Segoe UI', Arial, sans-serif;">
            <div style="font-size: 13px; font-weight: 700; color: #FFFFFF;">Namo Gange Trust</div>
            <div style="font-size: 11px; color: #94A3B8; margin-top: 3px;">Serving Humanity &middot; Preserving Nature &middot; Awakening Divinity</div>
          </td>
          <td align="right" valign="middle" style="font-family: 'Segoe UI', Arial, sans-serif;">
            <a href="mailto:info@namogange.org" style="font-size: 11px; color: #D99B78; text-decoration: none; font-weight: 600;">info@namogange.org</a>
            <div style="font-size: 11px; color: #D99B78; margin-top: 3px;">नमो गंगे</div>
          </td>
        </tr>
      </table>
    </td>
  </tr>
`;

export const buildVisitorAcknowledgementHtml = (enquiry) => {
  const contactName = escapeHtml(enquiry.contactName);
  const organisationName = escapeHtml(enquiry.organisationName);
  const referenceNumber = escapeHtml(enquiry.referenceNumber);
  const projectDisplay = escapeHtml(getProjectDisplay(enquiry));
  const purpose = escapeHtml(enquiry.purpose);

  return `
<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8" /><title>Partnership Enquiry Received</title></head>
<body style="margin:0; padding:24px 12px; background-color:#F3F2ED; font-family: 'Segoe UI', Arial, sans-serif;">
  <table align="center" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px; background-color:#FFFFFF; border:1px solid #E5E0D6; border-radius:8px; overflow:hidden;">
    ${buildEmailHeader()}
    ${buildEmailHero("PARTNERSHIP ENQUIRY RECEIVED", "Together in", "the spirit of sewa.")}
    <tr>
      <td style="padding: 28px;">
        <div style="font-family: Georgia, 'Times New Roman', serif; font-size: 18px; font-weight: 700; color: #111A29; margin-bottom: 10px;">
          Namo Gange Namaskar, ${contactName} ji.
        </div>
        <p style="margin: 0 0 20px 0; font-size: 14px; line-height: 1.6; color: #3D4854;">
          May Maa Ganga's grace guide our efforts to serve with compassion and dignity. Thank you for reaching out on behalf of ${organisationName}. We've received your partnership enquiry.
        </p>

        <table width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#FDF8F2; border:1px solid #EFE4D4; border-left:3px solid #A83E24; border-radius:6px; margin-bottom:22px;">
          <tr>
            <td style="padding: 16px 18px;">
              <table width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td align="left" valign="top">
                    <div style="font-size:10px; font-weight:700; letter-spacing:0.12em; color:#A83E24; text-transform:uppercase;">ENQUIRY REFERENCE</div>
                    <div style="font-size:20px; font-weight:700; color:#111A29; margin-top:4px;">${referenceNumber}</div>
                  </td>
                  <td align="right" valign="bottom" style="font-size:12px; color:#5E6873;">
                    Keep for follow-up
                  </td>
                </tr>
              </table>
              <hr style="border:none; border-top:1px solid #E8DCCB; margin:14px 0;" />
              <table width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td width="50%" valign="top" style="padding-right:10px;">
                    <div style="font-size:10px; font-weight:700; letter-spacing:0.1em; color:#A83E24; text-transform:uppercase;">PROJECT OR AREA OF INTEREST</div>
                    <div style="font-size:14px; font-weight:700; color:#111A29; margin-top:4px;">${projectDisplay}</div>
                  </td>
                  <td width="50%" valign="top" style="border-left:1px solid #E8DCCB; padding-left:14px;">
                    <div style="font-size:10px; font-weight:700; letter-spacing:0.1em; color:#A83E24; text-transform:uppercase;">ENQUIRY PURPOSE</div>
                    <div style="font-size:14px; font-weight:700; color:#111A29; margin-top:4px;">${purpose}</div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>

        <div style="font-family: Georgia, 'Times New Roman', serif; font-size: 16px; font-weight: 700; color: #111A29; margin-bottom: 8px;">
          <span style="display:inline-block; color:#A83E24; margin-right:6px;">&#8594;</span> What happens next
        </div>
        <p style="margin: 0 0 20px 0; font-size: 13px; line-height: 1.6; color: #3D4854;">
          Our team will review your enquiry and contact you by email about the next steps. If you write to us in the meantime, please mention your reference number.
        </p>

        <div style="font-size: 13px; line-height: 1.6; color: #5E6873;">
          With gratitude and sewa bhaav,<br />
          <strong style="color:#111A29;">CSR &amp; Partnerships</strong><br />
          Namo Gange Trust
        </div>
      </td>
    </tr>
    ${buildEmailFooter()}
  </table>
</body>
</html>
`;
};

export const buildTeamNotificationHtml = (enquiry) => {
  const contactName = escapeHtml(enquiry.contactName);
  const workEmail = escapeHtml(enquiry.workEmail);
  const organisationName = escapeHtml(enquiry.organisationName);
  const organisationType = escapeHtml(enquiry.organisationType);
  const referenceNumber = escapeHtml(enquiry.referenceNumber);
  const purpose = escapeHtml(enquiry.purpose);
  const projectDisplay = escapeHtml(getProjectDisplay(enquiry));
  const supportType = escapeHtml(enquiry.supportType || "Not specified");
  const location = escapeHtml(enquiry.location || "Not specified");
  const detailsText = escapeHtml(
    enquiry.documentsNeeded || enquiry.brief || "No additional brief provided."
  );

  return `
<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8" /><title>New CSR Partnership Enquiry</title></head>
<body style="margin:0; padding:24px 12px; background-color:#F3F2ED; font-family: 'Segoe UI', Arial, sans-serif;">
  <table align="center" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px; background-color:#FFFFFF; border:1px solid #E5E0D6; border-radius:8px; overflow:hidden;">
    ${buildEmailHeader()}
    ${buildEmailHero("NEW PARTNERSHIP ENQUIRY", "A new opportunity", "for sewa.")}
    <tr>
      <td style="padding: 28px;">
        <div style="font-family: Georgia, 'Times New Roman', serif; font-size: 18px; font-weight: 700; color: #111A29; margin-bottom: 10px;">
          Namo Gange Namaskar, Team.
        </div>
        <p style="margin: 0 0 18px 0; font-size: 14px; line-height: 1.6; color: #3D4854;">
          May Maa Ganga guide us in serving with care. ${contactName} sent a partnership enquiry on behalf of ${organisationName}.
        </p>

        <table width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#FDF8F2; border:1px solid #EFE4D4; border-left:3px solid #A83E24; border-radius:6px; margin-bottom:16px;">
          <tr>
            <td style="padding: 14px 18px;">
              <table width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td align="left" valign="middle">
                    <div style="font-size:10px; font-weight:700; letter-spacing:0.12em; color:#A83E24; text-transform:uppercase;">REFERENCE NUMBER</div>
                    <div style="font-size:18px; font-weight:700; color:#111A29; margin-top:3px;">${referenceNumber}</div>
                  </td>
                  <td align="right" valign="middle" style="font-size:13px; font-weight:700; color:#111A29;">
                    ${purpose}
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>

        <table width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid #E5E0D6; border-radius:6px; margin-bottom:16px;">
          <tr>
            <td style="padding: 16px 18px;">
              <div style="font-size:14px; font-weight:700; color:#111A29; margin-bottom:12px;">
                <span style="color:#A83E24; font-size:11px; margin-right:6px;">01</span> Organisation &amp; contact
              </div>
              <table width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td width="50%" valign="top" style="padding-right:10px;">
                    <div style="font-size:10px; font-weight:700; letter-spacing:0.1em; color:#A83E24; text-transform:uppercase;">ORGANISATION</div>
                    <div style="font-size:14px; font-weight:700; color:#111A29; margin-top:3px;">${organisationName}</div>
                    <div style="font-size:12px; color:#5E6873; margin-top:2px;">${organisationType}</div>
                  </td>
                  <td width="50%" valign="top" style="padding-left:10px;">
                    <div style="font-size:10px; font-weight:700; letter-spacing:0.1em; color:#A83E24; text-transform:uppercase;">CONTACT</div>
                    <div style="font-size:14px; font-weight:700; color:#111A29; margin-top:3px;">${contactName}</div>
                    <div style="font-size:12px; color:#5E6873; margin-top:2px;">${workEmail}</div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>

        <table width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid #E5E0D6; border-radius:6px; margin-bottom:20px;">
          <tr>
            <td style="padding: 16px 18px;">
              <div style="font-size:14px; font-weight:700; color:#111A29; margin-bottom:12px;">
                <span style="color:#A83E24; font-size:11px; margin-right:6px;">02</span> Proposal details
              </div>
              <table width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td width="33%" valign="top" style="padding-right:8px;">
                    <div style="font-size:10px; font-weight:700; letter-spacing:0.1em; color:#A83E24; text-transform:uppercase;">PROJECT</div>
                    <div style="font-size:13px; font-weight:700; color:#111A29; margin-top:3px;">${projectDisplay}</div>
                  </td>
                  <td width="33%" valign="top" style="padding-right:8px;">
                    <div style="font-size:10px; font-weight:700; letter-spacing:0.1em; color:#A83E24; text-transform:uppercase;">SUPPORT TYPE</div>
                    <div style="font-size:13px; font-weight:700; color:#111A29; margin-top:3px;">${supportType}</div>
                  </td>
                  <td width="34%" valign="top">
                    <div style="font-size:10px; font-weight:700; letter-spacing:0.1em; color:#A83E24; text-transform:uppercase;">PROPOSED LOCATION</div>
                    <div style="font-size:13px; font-weight:700; color:#111A29; margin-top:3px;">${location}</div>
                  </td>
                </tr>
              </table>
              <hr style="border:none; border-top:1px solid #EFECE6; margin:14px 0 12px 0;" />
              <div style="font-size:13px; line-height:1.55; color:#3D4854;">
                ${detailsText}
              </div>
            </td>
          </tr>
        </table>

        <table width="100%" cellpadding="0" cellspacing="0" border="0">
          <tr>
            <td valign="middle" width="185">
              <a href="mailto:${workEmail}?subject=Re:%20${referenceNumber}%20-%20CSR%20Partnership%20Enquiry" style="display:inline-block; background-color:#A83E24; color:#FFFFFF; text-decoration:none; font-size:13px; font-weight:700; padding:11px 18px; border-radius:6px;">
                Reply to Enquirer &nbsp;&#8594;
              </a>
            </td>
            <td valign="middle" style="font-size:12px; line-height:1.5; color:#5E6873; padding-left:14px;">
              Please review the proposal and follow up with the enquirer with care.
            </td>
          </tr>
        </table>
      </td>
    </tr>
    ${buildEmailFooter()}
  </table>
</body>
</html>
`;
};

export const sendCsrPartnershipEmails = async (enquiry) => {
  const transporter = createTransporter();
  const fromAddress = process.env.SMTP_FROM || process.env.SMTP_USER || "info@namogange.org";
  const teamEmail = process.env.CSR_TEAM_EMAIL || process.env.SMTP_USER || "info@namogange.org";

  const visitorMail = transporter.sendMail({
    from: fromAddress,
    to: enquiry.workEmail,
    subject: `Partnership Enquiry Received (${enquiry.referenceNumber}) - Namo Gange Trust`,
    html: buildVisitorAcknowledgementHtml(enquiry),
  });

  const teamMail = transporter.sendMail({
    from: fromAddress,
    to: teamEmail,
    replyTo: enquiry.workEmail,
    subject: `New CSR Partnership Enquiry: ${enquiry.referenceNumber} - ${enquiry.organisationName}`,
    html: buildTeamNotificationHtml(enquiry),
  });

  const [visitorResult, teamResult] = await Promise.allSettled([
    visitorMail,
    teamMail,
  ]);

  if (visitorResult.status === "rejected") {
    console.error("Visitor CSR email failed:", visitorResult.reason?.message || visitorResult.reason);
  }
  if (teamResult.status === "rejected") {
    console.error("Team CSR email failed:", teamResult.reason?.message || teamResult.reason);
  }

  return {
    visitorEmailSent: visitorResult.status === "fulfilled",
    teamEmailSent: teamResult.status === "fulfilled",
  };
};
