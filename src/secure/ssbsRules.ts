// Swachh & Swasth Bharat Sankalp form rules, shared by the website and the API. Byte-identical copies:
//   ngt_backend/src/secure/ssbsRules.ts (the authority: every request is checked here)
//   ngt_frontend/components/missions/swachh-swasth-bharat/ssbsRules.ts (checks first, so each field shows its own message)
// Change both together. No imports, so the same file builds in both projects.

/**
 * Mobile (Developer Handoff, "Forms & Validation"): 10 to 15 digits; +, spaces, brackets and hyphens are allowed.
 * Without + it is an Indian mobile (10 digits from 6–9, optionally written with a leading 0 or 91). With + it carries
 * a country code: +91 needs the same 10 digits, any other code 10 to 15 digits in all. One digit repeated is refused.
 * Returns the number as +<country code><number>, or "" when it is not valid.
 */
export function ssbsPhone(value: string) {
  const raw = value.trim();
  if (!/^\+?[\d\s()-]+$/.test(raw)) return "";
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 15 || /^(\d)\1+$/.test(digits)) return "";
  if (!raw.startsWith("+")) {
    const match = /^(?:0|91)?([6-9]\d{9})$/.exec(digits);
    return match ? "+91" + match[1] : "";
  }
  if (digits.startsWith("91")) return /^91[6-9]\d{9}$/.test(digits) ? "+" + digits : "";
  return /^[1-9]\d{9,14}$/.test(digits) ? "+" + digits : "";
}

/** Text kinds: a person's name, a short answer (city, organisation, designation) and a message box */
export type SsbsTextKind = "name" | "short" | "long";

export const SSBS_LIMITS: Record<SsbsTextKind, { min: number; max: number }> = {
  name: { min: 2, max: 80 },
  short: { min: 2, max: 160 },
  long: { min: 10, max: 1500 },
};

/** Characters each kind may contain; anything else is removed while typing and rejected by the API */
export const SSBS_NOT_ALLOWED: Record<SsbsTextKind, RegExp> = {
  name: /[^\p{L}\p{M} .'’-]/gu,
  short: /[^\p{L}\p{M}\p{N} .,'’&()/:;+#-]/gu,
  long: /[^\p{L}\p{M}\p{N}\s.,'’"“”&()/:;+#%₹?!@-]/gu,
};

const FIRST = /^[\p{L}\p{N}]/u;
const NAME_FIRST = /^\p{L}/u;
// The same letter four times in a row ("aaaa", "kkkkk") is not a real word
const RUN = /(\p{L})\1{3,}/iu;

/** The problem with a text answer, or "" when it is fine. The value is already trimmed. */
export function ssbsTextProblem(kind: SsbsTextKind, value: string) {
  const { min, max } = SSBS_LIMITS[kind];
  if (value.length < min) return kind === "long" ? "Please write at least 10 characters." : "Please enter at least 2 characters.";
  if (value.length > max) return `Please keep this within ${max} characters.`;
  const disallowed = new RegExp(SSBS_NOT_ALLOWED[kind].source, "u");
  if (disallowed.test(value) || !(kind === "name" ? NAME_FIRST : FIRST).test(value)) {
    if (kind === "name") return "Use letters only. Spaces, full stops, apostrophes and hyphens are allowed.";
    if (kind === "short") return "Use letters, numbers, spaces and , . - / & ( ) only.";
    return "Please remove special characters such as < > { } [ ] * = $.";
  }
  if ((value.match(/\p{L}/gu)?.length ?? 0) < (kind === "long" ? 3 : 2)) return "Please write words, not only numbers or symbols.";
  if (RUN.test(value)) return "This does not look right. Please check what you typed.";
  return "";
}

/** Whole-number answers: the intended contribution in rupees (1 to 10 crore) and the estimated participants */
export const SSBS_MAX: Record<"amount" | "participants", number> = { amount: 100_000_000, participants: 100_000 };

/**
 * Donation Interest: an intended contribution above this many rupees must carry the contributor's PAN. At or below it the
 * PAN is not asked and not accepted (only what is needed is collected).
 */
export const SSBS_PAN_LIMIT = 2100;

/** Whether this intended amount (a number or its digits) needs a PAN */
export const ssbsNeedsPan = (amount: unknown) => {
  const value = typeof amount === "number" ? amount : Number(String(amount ?? "").trim() || 0);
  return Number.isFinite(value) && value > SSBS_PAN_LIMIT;
};

/** PAN: five letters, four digits and a letter (ABCDE1234F). Returns it in capitals, or "" when it is not valid. */
export function ssbsPan(value: string) {
  const pan = value.replace(/\s/g, "").toUpperCase();
  return /^[A-Z]{5}\d{4}[A-Z]$/.test(pan) ? pan : "";
}

/** PAN as staff and the contributor see it in records and emails: the first five and the last character (ABCDE****F) */
export const ssbsPanMask = (pan: string) => pan.slice(0, 5) + "****" + pan.slice(-1);

/** Preferred activity date: from today up to two years ahead (YYYY-MM-DD, India time) */
export const ssbsLatestDate = (today: string) => String(Number(today.slice(0, 4)) + 2) + today.slice(4);

/** India date as YYYY-MM-DD (Asia/Kolkata) */
export function ssbsToday(at = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(at);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}
