/**
 * Text a visitor typed, before it goes into a WhatsApp message. Every message leaves from the Trust's official number,
 * and WhatsApp turns any web address in it into a link, so a "name" such as "Claim at bad.example" could be used to send
 * strangers a phishing link. The words stay readable; addresses stop being links, and markup and WhatsApp's own
 * formatting marks are dropped.
 */
export function visitorText(value: string) {
  return value
    .replace(/[\u0000-\u001f\u007f<>*~`]/g, " ")
    .replace(/[a-z][a-z\d+.-]*:\/\//gi, "")
    .replace(/(?<=[\p{L}\p{N}\p{M}])\.(?=\p{L}{2})/gu, ". ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Values written by this server or by staff. Their links are meant to work, so they are sent as they are. */
const trusted = new Set([
  "message", "support_email",
  // Clinic, Yogshala, AcharyaJi and TGMY replies typed by staff in the admin panel
  "approved_response", "clinic_contact", "clinic_address", "visit_details", "practitioner_or_team",
  "case_update", "missing_items", "next_step", "milestone_note", "milestone_status", "reason",
]);
const trustedKey = (key: string) => trusted.has(key) || /(?:_url|_link|Link|Url)$/.test(key);

/** Messages to the Trust's own team keep the visitor's words exactly as sent */
const teamKey = (key: string) => key === "wa.admin.alert" || /\.(?:staff|team)$/.test(key);

/** Makes the visitor's own words safe in one message: in its variables and in the ready-made fallback text */
export function safeVisitorMessage(key: string, vars: Record<string, string>, text: string) {
  if (!key.startsWith("wa.") || teamKey(key)) return { vars, text };
  const safe = { ...vars };
  let message = text;
  for (const [name, value] of Object.entries(vars)) {
    if (trustedKey(name) || typeof value !== "string") continue;
    safe[name] = visitorText(value);
    // Ready-made text may use only part of the value (a first name) or have its formatting marks removed already
    for (const word of new Set([...value.split(/\s+/), ...value.replace(/[*~`]/g, "").split(/\s+/)])) {
      const clean = visitorText(word);
      if (clean && clean !== word) message = message.replaceAll(word, clean);
    }
  }
  return { vars: safe, text: message };
}
