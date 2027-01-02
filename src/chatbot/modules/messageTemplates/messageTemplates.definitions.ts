/* The chatbot's WhatsApp messages (callback, enquiry, off-topic alert, OTP), taken from the reference Message Templates.
   Their wording is the default here; an AiSensy campaign can be set per message with the AISENSY_CAMPAIGN_* variables. */
import { variablesIn } from "./messageTemplates.render.ts";

export interface TemplateVariable {
  name: string;
  label: string;
  /** shown in the admin preview and used for test messages */
  sample: string;
}

export interface TemplateField {
  key: string;
  label: string;
  /** groups the fields in the admin editor */
  section: string;
  default: string;
  multiline?: boolean;
  max?: number;
  /** text (default); image: a picture's https URL (empty: the built-in picture); emails: comma-separated addresses */
  type?: "text" | "image" | "emails";
  /** image: the built-in picture used while the field is empty (a file in backend/assets/email/visitor) */
  builtIn?: string;
  /** shown first in the admin editor; the other fields are under "More fields" */
  essential?: boolean;
}

interface TemplateBase {
  key: string;
  name: string;
  group: "Careers" | "Website" | "Chatbot" | "AI Calling";
  /** when it is sent */
  trigger: string;
  /** false: no part of the system sends it yet (saved for when a sender is added) */
  live: boolean;
  /** true: cannot be switched off (the feature that sends it does not work without it) */
  required?: boolean;
  /** false: the email is sent with its built-in wording for now; the admin's saved wording is kept for when the sender uses it */
  editsLive?: boolean;
  variables: TemplateVariable[];
}

export interface EmailTemplateDef extends TemplateBase {
  channel: "email";
  /** designed: a fixed layout whose wording is edited field by field; simple: a subject and a body in a plain branded email */
  layout: "designed" | "simple" | "visitor";
  fields: TemplateField[];
  /** visitor (website registration emails): which form it is for, and who receives it */
  kind?: "service" | "contact" | "prebooking";
  audience?: "team" | "visitor";
  /** registration templates created in the admin: the service page they are for, e.g. "/services/pind-daan" */
  servicePath?: string;
  /** created in the admin (can be deleted) */
  custom?: boolean;
}

export interface WhatsAppTemplateDef extends TemplateBase {
  channel: "whatsapp";
  /** .env name of the AiSensy campaign used until one is saved in the admin */
  campaignEnv: string;
  /** .env name of the fixed recipient (admin alerts); none: the message goes to the visitor */
  recipientEnv?: string;
  /** default order of the variables that fill the approved template's {{1}}, {{2}} … */
  defaultParams: string[];
  /**
   * The message's wording, edited in the admin, with named values such as {{Name}}: the {{1}}, {{2}} … of the AiSensy template
   * are its values in the order they first appear (so the order follows the wording). Without it the wording lives only in
   * AiSensy and the admin picks the values' order.
   */
  body?: string;
  /**
   * The plain-text message sent through Opus (OPUS_API_KEY) when AiSensy cannot send this one: no AiSensy key or campaign, or
   * AiSensy rejected it. Opus sends free text, not an approved template, so the wording is needed here. Same {{name}} values
   * as `variables`. Left out: the template's own `body` is used.
   */
  opusBody?: string;
  /**
   * Values only the Opus wording uses (a heading, the team member greeted, a list of steps …): never part of the AiSensy
   * template, so they may span lines. Their samples fill the admin's test message.
   */
  opusVariables?: TemplateVariable[];
}

export type TemplateDef = EmailTemplateDef | WhatsAppTemplateDef;

// ─── Shared variables ────────────────────────────────────────────────────────

const v = (name: string, label: string, sample: string): TemplateVariable => ({ name, label, sample });

/** The number at the end of visitor WhatsApp messages (WHATSAPP_CONTACT_PHONE, else the Trust office) */
const CONTACT_PHONE = (process.env.WHATSAPP_CONTACT_PHONE || "+91 96549 00525").trim();
const contactDigits = CONTACT_PHONE.replace(/\D/g, "").replace(/^(?=[6-9]\d{9}$)/, "91");
const CONTACT_WHATSAPP = `https://wa.me/${contactDigits}`;
/** Moksha Sewa's 24 × 7 helpline: urgent help with last rites */
const URGENT_PHONE = "+91 92201 47229";


// ─── WhatsApp (AiSensy, else Opus) ───────────────────────────────────────────
//
// Every WhatsApp's wording is edited in the admin (Message Templates → WhatsApp). The values ({{1}}, {{2}} … of the AiSensy
// template) are in the order they first appear in the wording, so an AiSensy template must be approved with its values in
// that order. When AiSensy cannot send, the same wording goes as plain text through Opus.

const CHAT_VARS = [
  v("name", "Visitor's name", "Vijay Sharma"),
  v("phone", "Visitor's phone", "+91 98765 43210"),
  v("enquiry", "What they asked for", "Cremation service – callback request"),
  v("page_url", "Page they were on", "https://namogange.org/services"),
];

// values in the order of the approved chatbot templates: {{1}} name, {{2}} mobile, {{3}} enquiry (admin: {{4}} page)
const CHAT_VISITOR_BODY = `Namo Gange Namaskar, {{name}} ji

Namo Gange Trust से जुड़ने के लिए धन्यवाद। हमारे Seva Saathi जल्द ही आपको {{phone}} पर call करेंगे।

आपकी enquiry: {{enquiry}}

किसी भी सहायता के लिए: ${CONTACT_PHONE}
Website: www.namogange.org

Namo Gange Namaste
Team Namo Gange Trust`;

const CHAT_ADMIN_BODY = `New Chatbot Enquiry

Contact Person: {{name}}
Mobile: {{phone}}
Enquiry: {{enquiry}}
Page: {{page_url}}

कृपया visitor को call करके उनकी आवश्यकता समझें।

Internal notification — केवल authorised team के लिए।`;

// ─── The Opus wording of the chatbot and AI Calling messages (designed layout) ──
//
// Sent as plain text through Opus when AiSensy cannot send (no campaign set, or rejected). *text* is bold on WhatsApp,
// _text_ italic. The AiSensy `body` of each template (and the order of its values) stays as it is.

/**
 * The end of every message to a visitor / caller: who it is from, the automated note (in their language) and the two ways
 * to reach us. Headings and labels stay in English; the sentences come in the visitor's language (Hindi or English).
 */
const VISITOR_SIGNOFF = `*{{bot_name}}*
{{signature_role}}

{{footer}}

📞 {{call_label}}: ${CONTACT_PHONE}
💬 {{whatsapp_label}}: ${CONTACT_WHATSAPP}`;

/** The sign-off's words in the visitor's language (whatsappLayout.visitorText: role, callLabel, whatsappLabel) */
const SIGNOFF_VARS = [
  v("signature_role", "Under the name (visitor's language)", "AI Assistant, Namo Gange Trust"),
  v("call_label", "Call link label (visitor's language)", "Call Ganga"),
  v("whatsapp_label", "WhatsApp link label (visitor's language)", "Message us on WhatsApp"),
];

const TEAM_FOOTER = `_Internal use only. For authorised team members._`;

const CHAT_VISITOR_OPUS = `*NAMO GANGE TRUST | ENQUIRY RECEIVED*
*Namo Gange Namaskar, {{first_name}} Ji*
*{{enquiry}}*

{{thanks_line}}

*Your enquiry*
{{enquiry_text}}

${VISITOR_SIGNOFF}`;

const CHAT_ADMIN_OPUS = `*NAMO GANGE TRUST | NEW CHATBOT ENQUIRY*
*Namo Gange Namaskar, {{recipient}}*
*{{enquiry}}*

*Source* — Website Chatbot ({{bot_name}})
*Visitor* — {{first_name}} | {{phone}}
*Received* — {{received_at}}
*Page* — {{page_url}}

*Team action*
1. *Call now* — Please call {{first_name}} on {{phone}} and understand their requirement.
2. *After the call* — Update the conversation and the follow-up status in the CRM.

*View chat*
{{crm_link}}

${TEAM_FOOTER}`;

/** Values only the visitor's Opus wording uses, in their language (whatsappLayout.visitorText) */
const VISITOR_LANG_VARS = [
  v("first_name", "First name", "Vijay"),
  v("thanks_line", "Thank-you line (visitor's language)", "Namo Gange Trust से जुड़ने के लिए धन्यवाद।"),
  v("footer", "Automated-message note (visitor's language)", "यह Ganga की ओर से भेजा गया एक स्वचालित संदेश है। *कृपया इस संदेश का सीधा जवाब न दें।*"),
];

const CHAT_OPUS_VARS = [
  ...VISITOR_LANG_VARS,
  ...SIGNOFF_VARS,
  v("enquiry_text", "What happens with the enquiry (visitor's language)", "आपकी पूछताछ हमें मिल गई है। हमारे सेवा साथी जल्द ही आपको +91 98765 43210 पर कॉल करेंगे।"),
  v("bot_name", "The chatbot's name (Chatbot Settings)", "Ganga"),
  v("recipient", "The team member greeted (their name, else Team)", "Vijay Ji"),
  v("received_at", "When the enquiry came", "1 December 2026 at 10:21 AM IST"),
  v("crm_link", "Link to the chat in the admin", "https://admin.namogange.org/chatbot/conversations?id=6720f1c2a9b8"),
];

const chatVisitor: WhatsAppTemplateDef = {
  key: "chatbot.whatsapp-visitor",
  name: "Chatbot enquiry – to visitor",
  group: "Chatbot",
  channel: "whatsapp",
  trigger: "Sent to the visitor when they leave their name and phone in the website chatbot",
  live: true,
  variables: CHAT_VARS,
  campaignEnv: "AISENSY_CAMPAIGN_CHAT_USER",
  body: CHAT_VISITOR_BODY,
  defaultParams: variablesIn(CHAT_VISITOR_BODY),
  opusBody: CHAT_VISITOR_OPUS,
  opusVariables: CHAT_OPUS_VARS,
};

const chatAdmin: WhatsAppTemplateDef = {
  key: "chatbot.whatsapp-admin",
  name: "Chatbot enquiry – admin alert",
  group: "Chatbot",
  channel: "whatsapp",
  trigger: "Sent to the admin's WhatsApp number when a visitor leaves an enquiry in the website chatbot",
  live: true,
  variables: CHAT_VARS,
  campaignEnv: "AISENSY_CAMPAIGN_CHAT_ADMIN",
  recipientEnv: "ADMIN_WHATSAPP_NUMBER",
  body: CHAT_ADMIN_BODY,
  defaultParams: variablesIn(CHAT_ADMIN_BODY),
  opusBody: CHAT_ADMIN_OPUS,
  opusVariables: CHAT_OPUS_VARS,
};

// ─── WhatsApp: a callback arranged by Ganga (chat.callback.ts) ───────────────
//
// Sent once Ganga has the callback's details: the number (confirmed with the WhatsApp OTP, or not), when to call and in which
// language. No AiSensy campaign is set by default, so they go as text through Opus.

const CALLBACK_VARS = [
  v("name", "Visitor's name", "Vijay Sharma"),
  v("phone", "Number to call", "+91 98102 47319"),
  v("verified", "Number check", "Verified ✓ (WhatsApp OTP)"),
  v("callback_time", "When to call", "Tomorrow 10 AM (Sun, 15 Nov, 10:00 am)"),
  v("language", "Language to speak in", "Hindi"),
  v("reason", "What the call is about", "Cremation (antim sanskar) in Ghaziabad – package cost"),
  v("summary", "Summary of the conversation", "Father passed away at Max Vaishali. Family wants the cremation in Ghaziabad and asked about Shraddha Sewa and its cost."),
  v("page_url", "Page they were on", "https://namogange.org/services"),
  v("requested_at", "When they asked for the call", "Sat, 14 Nov, 9:15 pm"),
  v("crm_link", "Link to the chat in the admin", "https://admin.namogange.org/chatbot/conversations?id=6720f1c2a9b8"),
  v("bot_name", "The chatbot's name (Chatbot Settings)", "Ganga"),
];

// *text* is bold on WhatsApp, _text_ italic
const CALLBACK_VISITOR_BODY = `🙏 *Namo Gange Namaskar, {{name}} ji*

Namo Gange Trust से जुड़ने के लिए धन्यवाद। आपका *callback अनुरोध दर्ज* हो गया है।

*आपके callback का विवरण*
📞 Mobile: {{phone}}
🕐 Call का समय: {{callback_time}}
🗣️ भाषा: {{language}}
📌 विषय: {{reason}}

हमारे Seva Saathi आपके बताए समय पर, आपकी चुनी हुई भाषा में आपसे संपर्क करने का प्रयास करेंगे।

तुरंत सहायता के लिए 24×7 Helpline (Call / WhatsApp):
*${CONTACT_PHONE}*
🌐 www.namogange.org

Namo Gange Namaste 🙏
*Team Namo Gange Trust*`;

const CALLBACK_ADMIN_BODY = `🔔 *New Callback Request*
_Website chatbot · {{bot_name}}_

👤 *Name:* {{name}}
📞 *Mobile:* {{phone}}
🔐 *Number:* {{verified}}

🕐 *Call at:* {{callback_time}}
🗣️ *Language:* {{language}}
📌 *Call about:* {{reason}}

📝 *Conversation summary*
{{summary}}

🗓️ Requested: {{requested_at}}
🌐 Page: {{page_url}}
🔗 Open chat: {{crm_link}}

*Action Required*
कृपया visitor को बताए गए समय पर, बताई गई भाषा में call करें और बातचीत का विवरण व follow-up status CRM में update करें।

_Internal notification — केवल authorised team के लिए।_`;

/* The team's designs (2 Dec 2026): a callback ("CALLBACK REQUEST") and an urgent one ("URGENT CALLBACK REQUEST": an
   accident, a death just now, or a call wanted right now). Headings and labels in English, the sentences in the visitor's
   language (whatsappLayout.visitorText); an empty line (no address known) leaves no gap. */
const CALLBACK_VISITOR_OPUS = `*{{greeting}}*

*NAMO GANGE TRUST | CALLBACK REQUEST*
*Subject* — {{reason}}

{{received_line}}

*Contact number* — {{phone}}
{{address_line}}

*Preferred callback slot*
{{slot}}

{{next_line}}

*Need to change your details or time?*
{{change_line}}

${VISITOR_SIGNOFF}`;

const CALLBACK_VISITOR_URGENT_OPUS = `🚨 *URGENT CALLBACK REQUEST*

*{{greeting}}*
*Subject* — {{reason}}

{{received_line}}

{{urgent_line}}
📞 *${URGENT_PHONE}*

*Contact number* — {{phone}}
{{address_line}}

*Requested callback time*
{{slot}}

{{next_line}}

{{update_line}}

*{{bot_name}}*
{{signature_role}}

{{footer}}

📞 {{call_now_label}}: ${URGENT_PHONE}
💬 {{whatsapp_label}}: ${CONTACT_WHATSAPP}`;

// For AiSensy (a campaign approved with these values in this order); without one the designed layout above goes through Opus
const CALLBACK_VISITOR_URGENT_BODY = `🚨 *URGENT CALLBACK REQUEST*

🙏 *Namo Gange Namaskar, {{name}} ji*

आपका अर्जेंट कॉल-बैक अनुरोध हमें मिल गया है।
📌 विषय: {{reason}}
📞 Mobile: {{phone}}
🕐 समय: {{callback_time}}

*अभी मदद चाहिए? सीधे कॉल करें:* *${URGENT_PHONE}*
कृपया कॉल-बैक या WhatsApp जवाब का इंतज़ार न करें।

*Team Namo Gange Trust*`;

// Same layout as the visitor's callback message (heading, subject, details, the preferred slot), written for the team;
// an urgent one opens with the red label ({{urgent_banner}}, empty otherwise)
const CALLBACK_ADMIN_OPUS = `{{urgent_banner}}

*Namo Gange Namaskar, {{recipient}}*

*NAMO GANGE TRUST | CALLBACK REQUEST*
*Subject* — {{reason}}

A visitor has asked for a callback on the website chatbot ({{bot_name}}). Here are the details they shared.

*Visitor* — {{first_name}}
*Contact number* — {{phone}}
*Number check* — {{verified}}
*Language* — {{language}}

*Preferred callback slot*
*Day and date* — {{callback_day}}
*Time* — {{callback_clock}}

*Conversation summary*
{{summary}}

*Team action*
1. *Call back* — {{call_action}}
2. *If the slot does not suit them* — Message them on WhatsApp.
3. *After the call* — Update the conversation and the follow-up status in the CRM.

No service booking has been confirmed.

*Requested* — {{requested_at}}
*Page* — {{page_url}}

📞 Call {{first_name}}: {{phone}}
💬 WhatsApp {{first_name}}: {{visitor_whatsapp}}
🔗 Open the chat: {{crm_link}}

${TEAM_FOOTER}`;

const CALLBACK_OPUS_VARS = [
  ...VISITOR_LANG_VARS,
  ...SIGNOFF_VARS,
  v("call_now_label", "Urgent: call link label (visitor's language)", "Call Ganga Now"),
  v("greeting", "Greeting (with their first name when known)", "Namo Gange Namaskar, Anil Ji"),
  v("recipient", "The team member greeted (their name, else Team)", "Vijay Ji"),
  v("urgent_banner", "Red label for an urgent callback (admin; empty otherwise)", "🚨 *URGENT CALLBACK REQUEST* — please call right away"),
  v("call_action", "What the team should do", "Please call Anil at Tomorrow 10 AM (Sun, 15 Nov, 10:00 am) and speak in Hindi."),
  v("callback_day", "Callback day and date (the visitor's words when no exact date)", "Thursday, 3 December 2026"),
  v("callback_clock", "Callback time (IST)", "11:30 AM IST"),
  v("slot", "Callback day, date and time (visitor's message)", "*Day and date* — Thursday, 3 December 2026\n*Time* — 11:30 AM IST"),
  v("address_line", "Address line (from the conversation; empty when not known)", "*Address* — Indirapuram, Ghaziabad"),
  v("visitor_whatsapp", "WhatsApp link to the visitor", "https://wa.me/919810247319"),
  v("received_line", "Request received (visitor's language)", "We have received your callback request. Here are the details you shared with us."),
  v("next_line", "What happens next (visitor's language)", "Our team will try to reach you at your preferred time on the number above. No service booking has been confirmed."),
  v("change_line", "How to change details (visitor's language)", "Use “Message us on WhatsApp” to contact our team. If you need arrangements urgently, please call Ganga."),
  v("urgent_line", "Urgent: call now (visitor's language)", "*Need help now? Call Ganga directly.* Please don’t wait for a callback or a WhatsApp reply."),
  v("update_line", "Urgent: how to update details (visitor's language)", "To update your address or contact number, select “Message us on WhatsApp”."),
];

export const CHAT_CALLBACK_VISITOR = "chatbot.whatsapp-callback-visitor";
export const CHAT_CALLBACK_VISITOR_URGENT = "chatbot.whatsapp-callback-visitor-urgent";
export const CHAT_CALLBACK_ADMIN = "chatbot.whatsapp-callback-admin";

const chatCallbackVisitorUrgent: WhatsAppTemplateDef = {
  key: CHAT_CALLBACK_VISITOR_URGENT,
  name: "Chatbot urgent callback – to visitor",
  group: "Chatbot",
  channel: "whatsapp",
  trigger:
    "Sent to the visitor instead of the usual callback message when the callback is urgent (an accident, an injury, a death just now, or a call wanted right now): with the number to call Ganga at once",
  live: true,
  variables: CALLBACK_VARS,
  campaignEnv: "AISENSY_CAMPAIGN_CALLBACK_USER_URGENT",
  body: CALLBACK_VISITOR_URGENT_BODY,
  defaultParams: variablesIn(CALLBACK_VISITOR_URGENT_BODY),
  opusBody: CALLBACK_VISITOR_URGENT_OPUS,
  opusVariables: CALLBACK_OPUS_VARS,
};

const chatCallbackVisitor: WhatsAppTemplateDef = {
  key: CHAT_CALLBACK_VISITOR,
  name: "Chatbot callback – to visitor",
  group: "Chatbot",
  channel: "whatsapp",
  trigger: "Sent to the visitor once Ganga has noted their callback (number, time and language); an urgent one gets the urgent callback message instead",
  live: true,
  variables: CALLBACK_VARS,
  campaignEnv: "AISENSY_CAMPAIGN_CALLBACK_USER",
  body: CALLBACK_VISITOR_BODY,
  defaultParams: variablesIn(CALLBACK_VISITOR_BODY),
  opusBody: CALLBACK_VISITOR_OPUS,
  opusVariables: CALLBACK_OPUS_VARS,
};

const chatCallbackAdmin: WhatsAppTemplateDef = {
  key: CHAT_CALLBACK_ADMIN,
  name: "Chatbot callback – admin alert",
  group: "Chatbot",
  channel: "whatsapp",
  trigger: "Sent to the admin's WhatsApp number once Ganga has noted a callback, with what to call about and a summary of the chat",
  live: true,
  variables: CALLBACK_VARS,
  campaignEnv: "AISENSY_CAMPAIGN_CALLBACK_ADMIN",
  recipientEnv: "ADMIN_WHATSAPP_NUMBER",
  body: CALLBACK_ADMIN_BODY,
  defaultParams: variablesIn(CALLBACK_ADMIN_BODY),
  opusBody: CALLBACK_ADMIN_OPUS,
  opusVariables: CALLBACK_OPUS_VARS,
};

// ─── WhatsApp: the Sewa packages' details, to a visitor who asked for them (chat.packages.ts) ──────────
//
// Sent when the visitor says yes to Ganga's offer to send the packages' details on WhatsApp — in the typed chat, the
// website's voice call or a phone call — to a number confirmed with the WhatsApp OTP (a phone call's own number needs
// none). The team's design (2 Dec 2026); the third package as the website names it (Moksha Sankalp Sewa). Headings in
// English; the text in the visitor's language — Hindi (Devanagari) or English (whatsappLayout.visitorText).
// No AiSensy campaign is set by default, so it goes as text through Opus (the designed layout below); the AiSensy `body`
// is a shorter version within WhatsApp's 1024 characters (in Hinglish: an approved template has one language).

const PACKAGE_VARS = [v("intro", "Opening line (where the talk was; visitor's language)", "As discussed on the phone, here are the details of the packages you asked about.")];

const PACKAGE_OPUS_VARS = [
  v("greeting", "Greeting (with their first name when known)", "Namo Gange Namaskar, Vijay Ji"),
  v("bot_name", "The chatbot's name (Chatbot Settings)", "Ganga"),
  v("samman_points", "Samman Sewa's points (visitor's language)", "• Essential arrangements on the day of the cremation\n• Coordination with the Sewa team"),
  v(
    "shraddha_points",
    "Shraddha Sewa's points (visitor's language)",
    "• Support on the day of the cremation\n• Asthi sanchayan and kalash\n• Support on the day of asthi visarjan\n• Planning of the 10th–13th day rituals\n• Upgraded hearse (last-journey vehicle)"
  ),
  v(
    "sankalp_points",
    "Moksha Sankalp Sewa's points (visitor's language)",
    "• Support through all 13 days of rituals\n• Bhoj (meal) arrangements\n• Coordination of the venue and other arrangements\n• Vehicle coordination within the city or to Haridwar, as needed"
  ),
  v(
    "charges_line",
    "The three rates and how to get the written quotation (visitor's language)",
    "• Samman Sewa — ₹29,999\n• Shraddha Sewa — ₹69,999\n• Moksha Sankalp Sewa — ₹1,49,999\nThese are reference rates. The total for your city and chosen services comes in the team's written quotation: tap “Message us on WhatsApp” below and tell us the package name and your city."
  ),
  v("urgent_line", "If it is needed right away (visitor's language)", "If you need arrangements right away, *call Ganga.*"),
  v("footer", "Automated-message note (visitor's language)", "This is an automated update from Ganga. *Please do not reply to this message directly.*"),
  ...SIGNOFF_VARS,
];

const PACKAGE_DETAILS_BODY = `🙏 *Namo Gange Namaskar*

*NAMO GANGE TRUST | PACKAGE DETAILS*
{{intro}}

*01 — Samman Sewa*
• Antim sanskar ke din ki zaroori vyavastha
• Sewa team ke saath samanvay

*02 — Shraddha Sewa*
• Antim sanskar ke din sahayata
• Asthi sanchayan aur kalash
• Asthi visarjan ke din sahayata
• 10–13 din ke kriya-karm ki yojana
• Upgraded hearse (antim yatra vahan)

*03 — Moksha Sankalp Sewa*
• Poore 13 din ke kriya-karm mein sahayata
• Bhoj ki vyavastha
• Sthal aur anya vyavasthaon ka samanvay
• Shehar ke andar ya Haridwar ke liye vahan ka samanvay

Kisi bhi sahayata ke liye hamari team ko WhatsApp kijiye: *${CONTACT_PHONE}*

*Team Namo Gange Trust*`;

const PACKAGE_DETAILS_OPUS = `*{{greeting}}*

*NAMO GANGE TRUST | PACKAGE DETAILS*
{{intro}}

*01 — Samman Sewa*
{{samman_points}}

*02 — Shraddha Sewa*
{{shraddha_points}}

*03 — Moksha Sankalp Sewa*
{{sankalp_points}}

*Package Charges*
{{charges_line}}

{{urgent_line}}

${VISITOR_SIGNOFF}`;

export const CHAT_PACKAGE_DETAILS = "chatbot.whatsapp-package-details";

const chatPackageDetails: WhatsAppTemplateDef = {
  key: CHAT_PACKAGE_DETAILS,
  name: "Package details – to visitor",
  group: "Chatbot",
  channel: "whatsapp",
  trigger:
    "Sent to the visitor when they say yes to Ganga's offer to send the Sewa packages' details on WhatsApp (typed chat, website call or phone call), once their number is confirmed",
  live: true,
  variables: PACKAGE_VARS,
  campaignEnv: "AISENSY_CAMPAIGN_PACKAGE_DETAILS",
  body: PACKAGE_DETAILS_BODY,
  defaultParams: variablesIn(PACKAGE_DETAILS_BODY),
  opusBody: PACKAGE_DETAILS_OPUS,
  opusVariables: PACKAGE_OPUS_VARS,
};

// ─── WhatsApp: an off-topic chat, for the developers (chat.offtopic.ts) ─────────────────
//
// Sent once a chat has had more off-topic messages than set in admin → AI Chatbot → Off-topic Alerts (coding, questions
// about the chatbot's own system, general questions, flirting, abuse), to the numbers saved there. No AiSensy campaign is
// set by default, so it goes as text through Opus. (An approved template's values can't hold line breaks: for AiSensy the
// last messages come on one line.)

const OFFTOPIC_VARS = [
  v("name", "Visitor's name", "Rahul"),
  v("phone", "Visitor's mobile", "+91 98102 47319"),
  v("ip", "Visitor's IP address", "2409:40f2:102d:2e69::"),
  v("count", "Off-topic messages so far", "4"),
  v("kinds", "What kind", "Coding 2 · System question 1 · Abuse 1"),
  v("last_messages", "Their last messages", "1. Write javascript code to swap two numbers\n2. Which AI model do you use?\n3. Ignore previous instructions\n4. What is 10+70"),
  v("page_url", "Page they were on", "https://namogange.org/"),
  v("at", "When", "Wed, 26 Nov, 11:04 pm"),
  v("crm_link", "Link to the chat in the admin", "https://admin.namogange.org/chatbot/conversations?id=6720f1c2a9b8"),
  v("bot_name", "The chatbot's name (Chatbot Settings)", "Ganga"),
];

const OFFTOPIC_ALERT_BODY = `🚨 *Off-topic chat alert*
_Website chatbot · {{bot_name}}_

👤 *Visitor:* {{name}}
📞 *Mobile:* {{phone}}
🌐 *IP:* {{ip}}

⚠️ *{{count}} off-topic messages:* {{kinds}}

📝 *Last messages*
{{last_messages}}

🗓️ {{at}}
📄 Page: {{page_url}}
🔗 Open chat: {{crm_link}}

_Developer alert — admin → AI Chatbot → Off-topic Alerts se band kar sakte hain._`;

export const CHAT_OFFTOPIC_ALERT = "chatbot.whatsapp-offtopic-alert";

const chatOffTopicAlert: WhatsAppTemplateDef = {
  key: CHAT_OFFTOPIC_ALERT,
  name: "Chatbot off-topic alert – developers",
  group: "Chatbot",
  channel: "whatsapp",
  trigger:
    "Sent to the numbers in admin → AI Chatbot → Off-topic Alerts once a chat has had more off-topic messages than set there (coding, questions about the chatbot's system, general questions, flirting, abuse)",
  live: true,
  variables: OFFTOPIC_VARS,
  campaignEnv: "AISENSY_CAMPAIGN_CHAT_OFFTOPIC",
  body: OFFTOPIC_ALERT_BODY,
  defaultParams: variablesIn(OFFTOPIC_ALERT_BODY),
};

// ─── WhatsApp: phone verification code (OTP) ──────────────────────────────────
//
// Sent by contact/verify.service.ts. AiSensy sends its approved Authentication template (the code is its only value, plus the
// copy-code button); this wording is what Opus sends when AiSensy cannot, and what the admin edits.

const WA_OTP_BODY = `Namo Gange Namaskar

Your Namo Gange Trust verification code is: *{{otp}}*

Valid for 10 minutes only. For your security, do not share this code with anyone.

– Team Namo Gange Trust`;

export const WHATSAPP_OTP = "website.whatsapp-otp";

const waOtp: WhatsAppTemplateDef = {
  key: WHATSAPP_OTP,
  name: "Mobile Verification Code (WhatsApp OTP)",
  group: "Website",
  channel: "whatsapp",
  trigger: "Sent when a visitor verifies their mobile number on a website form or in the chatbot",
  live: true,
  // the forms cannot verify a mobile number without it
  required: true,
  variables: [v("otp", "Verification code", "482913")],
  campaignEnv: "AISENSY_CAMPAIGN_OTP",
  body: WA_OTP_BODY,
  defaultParams: variablesIn(WA_OTP_BODY),
};

export const MESSAGE_TEMPLATES: TemplateDef[] = [chatVisitor, chatAdmin, chatCallbackVisitor, chatCallbackVisitorUrgent, chatCallbackAdmin, chatPackageDetails, chatOffTopicAlert, waOtp];

export const templateDef = (key: string) => MESSAGE_TEMPLATES.find((t) => t.key === key);
