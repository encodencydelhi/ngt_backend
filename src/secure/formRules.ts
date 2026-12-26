// Public field rules mirrored in the backend and public site for independent deployments.
export const normalizeFormText = (value: string) =>
  value.normalize("NFC").replace(/[\u0000-\u001F\u007F-\u009F]/g, "").trim();

/** A person's name in any script: starts with a letter, then letters, spaces, periods, apostrophes (' or ’) and hyphens */
export const isPersonName = (value: string) => /^\p{L}[\p{L}\p{M} .'’-]+$/u.test(normalizeFormText(value));

export const intakeName = (value: string) => isPersonName(value) && normalizeFormText(value).length <= 80;

export const intakeMobile = (value: string) => /^[6-9]\d{9}$/.test(normalizeFormText(value));

export const indianPin = /^[1-9]\d{5}$/;

export const intakeCityState = (value: string, allowLandmark = false) => {
  const clean = normalizeFormText(value);
  if (clean.length > 200) return false;
  if (indianPin.test(clean)) return true;
  const place = clean.replace(/\s[1-9]\d{5}$/, "");
  if (!/\p{L}.*\p{L}/u.test(place)) return false;
  // A proposed activity can be at a numbered ghat, school or campus.
  return allowLandmark
    ? /^[\p{L}\p{M}\d .’'&/(),#-]+$/u.test(place) && !/\d{4}/.test(place)
    : /^\p{L}[\p{L}\p{M} .’'&/(),-]*$/u.test(place);
};

export const activityDateRange = (now = Date.now()) => {
  const india = now + 330 * 60_000;
  return {
    min: new Date(india).toISOString().slice(0, 10),
    max: new Date(india + 365 * 86_400_000).toISOString().slice(0, 10),
  };
};

function budgetAmount(value: string) {
  const match = /^(?:₹|inr|rs\.?)?\s*((?:\d+|\d{1,2}(?:,\d{2})+,\d{3}|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?)\s*(k|thousand|lakhs?|lacs?|cr|crores?)?$/i.exec(value);
  if (!match) return null;
  const amount = Number(match[1].replace(/,/g, ""));
  const unit = match[2]?.toLowerCase();
  const scale = !unit ? 1 : unit.startsWith("c") ? 10_000_000 : unit.startsWith("l") ? 100_000 : 1000;
  return amount > 0 ? { amount, scale } : null;
}

export const intakeBudget = (value: string) => {
  const parts = normalizeFormText(value).split(/\s*(?:[-–]|\bto\b)\s*/i);
  const low = budgetAmount(parts[0]);
  if (!low || parts.length > 2) return false;
  if (parts.length === 1) return true;
  const high = budgetAmount(parts[1]);
  if (!high) return false;
  // In "2–5 lakh" the unit applies to both numbers. A grouped rupee amount has its own scale.
  const sharedUnit = low.scale === 1 && !/[₹,]|inr|rs/i.test(parts[0]);
  return low.amount * (sharedUnit ? high.scale : low.scale) <= high.amount * high.scale;
};

export const intakeEmail = (value: string) => {
  if (value.length > 254 || /[\r\n]/.test(value)) return false;
  const parts = normalizeFormText(value).split("@");
  if (parts.length !== 2) return false;
  const [local, domain] = parts;
  return local.length <= 64 &&
    local.split(".").every(segment => /^[A-Za-z0-9!#$%&'*+/=?^_{}|~-]+$/.test(segment)) &&
    /^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+(?:[A-Za-z]{2,63}|xn--[A-Za-z0-9-]+)$/.test(domain);
};

export const intakeGmail = (value: string) =>
  intakeEmail(value) && /^[a-z0-9]+(?:\.[a-z0-9]+)*(?:\+[^@]+)?@gmail\.com$/i.test(value);

export const intakeLettersOnlyName = (value: string) =>
  intakeName(value) && /^\p{L}[\p{L}\p{M}]*(?: +\p{L}[\p{L}\p{M}]*)*$/u.test(normalizeFormText(value));

export const capitalizeIntakeName = (value: string) =>
  value.toLowerCase().replace(/(^| )(\p{Ll})/gu, (_, space: string, letter: string) => space + letter.toUpperCase());

export const formatContactName = (value: string) =>
  capitalizeIntakeName(value.replace(/’/g, "'")).replace(/[.'-]\p{Ll}/gu, initial => initial.toUpperCase());
