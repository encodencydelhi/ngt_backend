// Public field rules mirrored in the backend and public site for independent deployments.
export const normalizeFormText = (value: string) =>
  value.normalize("NFC").replace(/[\u0000-\u001F\u007F-\u009F]/g, "").trim();

export const intakeName = (value: string) => {
  const clean = normalizeFormText(value);
  return /^\p{L}/u.test(clean) && /^[\p{L}\p{M} .'-]{2,80}$/u.test(clean);
};

export const intakeMobile = (value: string) => /^[6-9]\d{9}$/.test(normalizeFormText(value));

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
