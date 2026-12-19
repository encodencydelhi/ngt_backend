// Staff account emails (invitation, password reset, authenticator notices) in the same designed layout as
// every other NGT email. Codes travel in the URL fragment (#code=...), which browsers never send to a server
// or put in a Referer header, so the setup link does not leak the code into access logs.
import type { Letter } from "./emailTemplates.ts";

const admin = (origin: string) => origin.replace(/\/$/, "");
// The email address rides along so the page can show whose account it is and password managers save the new password under it.
const fragment = (code: string, email?: string) => "#code=" + encodeURIComponent(code) + (email ? "&email=" + encodeURIComponent(email) : "");
const resetLink = (origin: string, code: string, email?: string) => admin(origin) + "/reset-password" + fragment(code, email);
const activateLink = (origin: string, code: string, email?: string) => admin(origin) + "/activate" + fragment(code, email);
const greet = (name: string) => "Namo Gange Namaskar, " + (name.trim() || "Team member") + " ji.";
const validity = (hours: number) => hours >= 24 && hours % 24 === 0 ? (hours / 24 === 1 ? "24 hours" : hours / 24 + " days") : hours + " hours";

/** How long a new staff member's one-time setup code stays valid. */
export const INVITE_HOURS = 48;

export interface StaffInvite { name: string; email: string; employeeId: string; roleName: string; code: string; hours: number }

export function staffInviteLetter(data: StaffInvite, adminOrigin: string): Letter {
  return {
    templateKey: "admin.staff.invite",
    templateVars: { name: data.name, email: data.email, employeeId: data.employeeId, roleName: data.roleName, code: data.code, validity: validity(data.hours) },
    subject: "Your Namo Gange Trust admin account is ready",
    spec: {
      title: "Admin account invitation | Namo Gange Trust",
      preheader: "Set your password to start using the Namo Gange Trust admin panel.",
      department: "Admin Access", eyebrow: "Staff invitation", headline: "Welcome to", headlineAccent: "the sewa team.",
      greeting: greet(data.name),
      intro: [
        "An administrator has created your Namo Gange Trust admin account. Follow the steps below once to set it up.",
        "Important: the setup code below is not your password. It only lets you choose your own password, one time.",
      ],
      reference: { label: "One-time setup code (not your password)", value: data.code, copyable: true, note: "Valid for " + validity(data.hours), fields: [
        [["Sign-in email", data.email], ["Staff ID", data.employeeId]],
        [["Role", data.roleName], ["Admin panel", admin(adminOrigin)]],
      ] },
      buttons: [
        { label: "Set Up Your Account", href: activateLink(adminOrigin, data.code, data.email) },
        { label: "Open Admin Sign-in", href: admin(adminOrigin) + "/login", tone: "outline" },
      ],
      sections: [{
        title: "How to set up your account",
        rows: [],
        long: [
          ["Step 1: Open the account setup page", "Press the Set Up Your Account button below. The setup code is filled in for you.\nOr open this address and paste the setup code yourself:\n" + admin(adminOrigin) + "/activate"],
          ["Step 2: Choose your password", "Type a new password of at least 12 characters, type it again to confirm, and press Set Up Account. Do not use your name or email in it."],
          ["Step 3: Sign in", "Open the sign-in page:\n" + admin(adminOrigin) + "/login\nEnter " + data.email + " (or staff ID " + data.employeeId + ") and the password you just chose."],
          ["Step 4: Link an authenticator app (first sign-in only)", "Install Microsoft Authenticator or Google Authenticator on your phone. Scan the QR code shown on screen, then type the 6-digit code from the app."],
          ["Step 5: Save your backup codes", "You will see a list of backup codes. Keep them somewhere safe. Each one signs you in once if you lose your phone."],
          ["Every sign-in after that", "Email or staff ID, your password, then the 6-digit code from your authenticator app."],
        ],
      }],
      next: { title: "Setup code expired?", text: "Open " + admin(adminOrigin) + "/login, press Forgot password?, enter " + data.email + " and we will email you a fresh setup code. If you did not expect this email, ignore it and nothing will change." },
      signoff: "Admin Team",
    },
  };
}

export function staffResetLetter(name: string, code: string, minutes: number, adminOrigin: string, email?: string): Letter {
  return {
    templateKey: "admin.staff.reset",
    templateVars: { name, code, minutes: String(minutes), email: email ?? "" },
    subject: "Reset your Namo Gange Trust admin password",
    spec: {
      title: "Password reset | Namo Gange Trust",
      preheader: "Use this one-time code to choose a new admin password.",
      department: "Admin Access", eyebrow: "Password reset", headline: "Reset your", headlineAccent: "admin password.",
      greeting: greet(name),
      intro: ["We received a request to reset the password for your admin account. Press Reset Password below, or enter this code on the sign-in page."],
      reference: { label: "One-time reset code", value: code, copyable: true, note: "Valid for " + minutes + " minutes" },
      sections: [{ title: "How to reset", rows: [], long: [
        ["Step 1", "Press Reset Password below. The code is filled in for you.\nOr open this address and paste the code:\n" + admin(adminOrigin) + "/reset-password"],
        ["Step 2", "Choose a new password of at least 12 characters and confirm it."],
        ["Step 3", "Sign in at " + admin(adminOrigin) + "/login with your new password and your authenticator code."],
      ] }],
      buttons: [{ label: "Reset Password", href: resetLink(adminOrigin, code, email) }],
      note: "If you did not ask for this, ignore this email. Your password will not change.",
      signoff: "Admin Team",
    },
  };
}

export function staffEnrollmentLetter(name: string, code: string, adminOrigin: string): Letter {
  return {
    templateKey: "admin.staff.enroll",
    templateVars: { name, code },
    subject: "Your authenticator enrollment code",
    spec: {
      title: "Authenticator enrollment | Namo Gange Trust",
      preheader: "Enter this code with your password to set up your authenticator app.",
      department: "Admin Access", eyebrow: "Two-step verification", headline: "Set up your", headlineAccent: "authenticator.",
      greeting: greet(name),
      intro: ["A super administrator issued an enrollment code for your account. Enter it on the sign-in page together with your email and password."],
      reference: { label: "Enrollment code", value: code, copyable: true, note: "Valid for 15 minutes" },
      buttons: [{ label: "Open Admin Sign-in", href: admin(adminOrigin) + "/login" }],
      note: "If you did not expect this, tell your administrator.",
      signoff: "Admin Team",
    },
  };
}

export function staffTotpResetLetter(name: string, adminOrigin: string): Letter {
  return {
    templateKey: "admin.staff.totp.reset",
    templateVars: { name },
    subject: "Your authenticator was reset",
    spec: {
      title: "Authenticator reset | Namo Gange Trust",
      preheader: "A super administrator reset your two-step verification.",
      department: "Admin Access", eyebrow: "Security notice", headline: "Your authenticator", headlineAccent: "was reset.",
      greeting: greet(name),
      intro: ["A super administrator reset your authenticator and signed out your sessions. On your next sign-in you will scan a new QR code."],
      reference: { label: "Action", value: "Authenticator reset", note: new Date().toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" }) },
      buttons: [{ label: "Open Admin Sign-in", href: admin(adminOrigin) + "/login" }],
      note: "If you did not ask for this, tell your administrator at once.",
      signoff: "Admin Team",
    },
  };
}

export function staffSecurityAlertLetter(name: string, kind: "enrolled" | "new-device", adminOrigin: string): Letter {
  const enrolled = kind === "enrolled";
  return {
    templateKey: "admin.staff.security.alert",
    templateVars: { name, event: enrolled ? "Authenticator enrolled" : "New device sign-in" },
    subject: enrolled ? "Authenticator set up on your admin account" : "New device signed in to your admin account",
    spec: {
      title: "Security notice | Namo Gange Trust",
      preheader: enrolled ? "Two-step verification is now on for your account." : "Your admin account was used on a new device.",
      department: "Admin Access", eyebrow: "Security notice", headline: enrolled ? "Two-step verification" : "A new device", headlineAccent: enrolled ? "is now on." : "signed in.",
      greeting: greet(name),
      intro: [enrolled ? "An authenticator app was linked to your admin account. Each sign-in now asks for its 6-digit code."
        : "Your admin account was just signed in from a device or browser we have not seen before."],
      reference: { label: "Event", value: enrolled ? "Authenticator enrolled" : "New device sign-in",
        note: new Date().toLocaleString("en-IN", { day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }) },
      buttons: [{ label: "Open Admin Sign-in", href: admin(adminOrigin) + "/login" }],
      note: "If this was you, no action is needed. If it was not, reset your password and tell your administrator at once.",
      signoff: "Admin Team",
    },
  };
}
