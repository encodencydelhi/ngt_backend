// NGT Farms form rules, shared by the website and the API. Byte-identical copies:
//   ngt_backend/src/secure/ngtFarmsRules.ts (the authority: every request is checked here)
//   ngt_frontend/components/missions/ngt-farms/ngtFarmsRules.ts (checks first, so each field shows its own message)
// Change both together. No imports, so the same file builds in both projects.

/** Mobile: exactly 10 digits, an Indian mobile (starts 6–9), not one digit repeated (9999999999). Stored as +91… */
export const ngtfMobile = (value: string) => /^[6-9]\d{9}$/.test(value) && !/^(\d)\1+$/.test(value);

/** Text kinds: a person's name, a short answer (place, crops, organisation, designation) and a message box */
export type NgtfTextKind = "name" | "short" | "long";

export const NGTF_LIMITS: Record<NgtfTextKind, { min: number; max: number }> = {
  name: { min: 2, max: 80 },
  short: { min: 2, max: 200 },
  long: { min: 10, max: 1500 },
};

/** Characters each kind may contain; anything else is removed while typing and rejected by the API */
export const NGTF_NOT_ALLOWED: Record<NgtfTextKind, RegExp> = {
  name: /[^\p{L}\p{M} .'’-]/gu,
  short: /[^\p{L}\p{M}\p{N} .,'’&()/:;+#-]/gu,
  long: /[^\p{L}\p{M}\p{N}\s.,'’"“”&()/:;+#%₹?!@-]/gu,
};

const FIRST = /^[\p{L}\p{N}]/u;
const NAME_FIRST = /^\p{L}/u;
// The same letter four times in a row ("aaaa", "kkkkk") is not a real word
const RUN = /(\p{L})\1{3,}/iu;

/** The problem with a text answer, or "" when it is fine. The value is already trimmed. */
export function ngtfTextProblem(kind: NgtfTextKind, value: string) {
  const { min, max } = NGTF_LIMITS[kind];
  if (value.length < min) return kind === "long" ? "Please write at least 10 characters." : "Please enter at least 2 characters.";
  if (value.length > max) return `Please keep this within ${max} characters.`;
  const disallowed = new RegExp(NGTF_NOT_ALLOWED[kind].source, "u");
  if (disallowed.test(value) || !(kind === "name" ? NAME_FIRST : FIRST).test(value)) {
    if (kind === "name") return "Use letters only. Spaces, full stops, apostrophes and hyphens are allowed.";
    if (kind === "short") return "Use letters, numbers, spaces and , . - / & ( ) only.";
    return "Please remove special characters such as < > { } [ ] * = $.";
  }
  if ((value.match(/\p{L}/gu)?.length ?? 0) < (kind === "long" ? 3 : 2)) return "Please write words, not only numbers or symbols.";
  if (RUN.test(value)) return "This does not look right. Please check what you typed.";
  return "";
}

/** Indicative amount in rupees: a whole number from 1 to 10 crore */
export const NGTF_MAX_AMOUNT = 100_000_000;

/** Latest proposed training date: two years from today (YYYY-MM-DD) */
export const ngtfLatestDate = (today: string) => String(Number(today.slice(0, 4)) + 2) + today.slice(4);
