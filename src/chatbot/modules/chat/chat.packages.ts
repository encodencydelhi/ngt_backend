import { archive } from "../../models/softDelete.ts";
import Chat from "../../models/chat/Chat.model.ts";
import Otp from "../../models/contact/otp.model.ts";
import { logger } from "../../utils/logger.ts";
import { getBotNames } from "../chatbot/chatbot.service.ts";
import { callbackSettings } from "../chatbot/chatbot.runtime.ts";
import { sendPhoneOtpService, verifyPhoneOtpService } from "../contact/verify.service.ts";
import { sendWhatsAppTemplate, VISITOR_WHATSAPP } from "../../services/whatsapp.service.ts";
import { firstName, HELPLINE, HELPLINE_WHATSAPP, langOfChat, tidyMessage, type MessageLang } from "../messageTemplates/whatsappLayout.ts";
import { otpIn } from "./chat.callback.ts";
import { sendWithinLimits } from "./chat.otpLimits.ts";
import { YES } from "./chat.phonecall.ts";
import { PACKAGE_OFFER_MARKER, SITE, type PackageStep } from "./chat.prompt.ts";

export { PACKAGE_OFFER_MARKER };

/*
 * The Sewa packages' details on WhatsApp (2 Dec 2026, the team's design): when a visitor asks about the packages, Ganga
 * offers to send them on WhatsApp, and sends them on their yes — in the typed chat, the website's voice call and phone
 * calls alike. Only to a number confirmed as theirs: a phone call's own number, a number already verified with the
 * WhatsApp OTP in this chat, or else after a new OTP (so the details never go to someone else's WhatsApp).
 *   typed chat: her offer ends with [[PACKAGE_OFFER]] ("offered"); their yes, a number they type ("number"), the code
 *               they type ("otp") move it on (typedPackageTurn), and her next reply says what happened (contactBlock);
 *   calls:      the send_package_details tool (chat.controller runCallTool), with its "next" for her to say.
 */

export const PACKAGES_OTP_PROFILE = "CHAT_PACKAGES";
export type PackageChannel = "chat" | "call" | "phone";

export type PackageState = {
  status?: "offered" | "number" | "detail_number" | "otp" | "sent";
  channel?: PackageChannel;
  phone?: string;
  pendingDetail?: string;
  offeredAt?: Date;
  otpSentAt?: Date;
  otpSends?: number;
  otpAttempts?: number;
  sentAt?: Date;
  sentTo?: string;
};

const MAX_OTP_SENDS = 3;
const MAX_OTP_ATTEMPTS = 3;
/** The same details aren't sent to the same number again within this time */
const RESEND_GAP_MS = 30 * 60 * 1000;
/** An offer, a number asked for or an OTP waiting is answered within this time (later messages are a new topic) */
export const PACKAGE_WINDOW_MS = 20 * 60 * 1000;

const isMobile = (phone: string) => /^[6-9]\d{9}$/.test(phone);
const masked = (phone: string) => `XXXXXX${phone.slice(-4)}`;
const save = (sessionId: string, $set: Record<string, unknown>) => Chat.updateOne({ sessionId }, { $set }, { timestamps: false });
const activity = (sessionId: string, text: string) =>
  Chat.updateOne({ sessionId }, { $push: { "workflow.activity": { $each: [{ kind: "event", text, by: "Ganga", at: new Date() }], $slice: -200 } } }, { timestamps: false });

/** "haan", "ji bhej do", "yes please", "भेज दीजिए": a yes to her offer (not "nahi", "baad mein") */
const SAYS_YES = (message: string) => {
  const text = message.trim();
  if (text.length > 80 || /नहीं|नही|\bnahi\b|\bnahin\b|\bno\b|\bmat\b|मत|baad\s*mein|बाद\s*में|later|zaroorat\s*nahi/iu.test(text)) return false;
  return YES.test(text) || /\bbhej|भेज|\bsend\b|please|zaroor|ज़रूर|जरूर|\bsure\b/iu.test(text);
};
const ASKS_RESEND = /nahi\s*aaya|nahin\s*aaya|नहीं\s*आया|not\s*(?:come|received|got)|resend|dobara|दोबारा|phir\s*se\s*bhej|again/iu;

const HAS_WHATSAPP_WORD = /\b(?:whatsapp|watsapp|whats\s*app|wp)\b|व्हाट्सएप|वॉट्सऐप|वाट्सएप/iu;
const WANTS_SEND_INTENT =
  /\b(?:send|share|forward|bhej|bhejo|bhejiye|krdo|kr\s*do|kardo|kar\s*do|dedo|de\s*do|chahiye|details?|jaankari|jankari|brochure|packages?|plans?|info)\b|भेज|कर\s*दो|करदीजिए|कर\s*दीजिए|शेयर|दे\s*दो|चाहिए|पैकेज|डिटेल|जानकारी/iu;
const DECLINES_WHATSAPP = /\b(?:mat\s*(?:bhej\w*|kar\w*|kr\w*|send)|don'?t\s*send|nahi\s*(?:bhej\w*|chahiye)|no\s*need|not\s*on\s*whatsapp)\b|मत\s*(?:भेज\S*|कर\S*)|नहीं\s*(?:चाहिए|भेज\S*)/iu;
const PACKAGE_TOPIC =
  /\b(?:package|packages?|samman|shraddha|sankalp|sewa|plans?|pre[- ]?booking|emi|brochure|rates?|prices?|cost|charges|tariff)\b|पैकेज|सम्मान|श्रद्धा|संकल्प|सेवा|योजना|रेट|कीमत|शुल्क|प्रि-?बुकिंग|किस्त/iu;

/** True when visitor asks directly to send the Sewa package details on WhatsApp */
// (Namo Gange Trust has no paid packages: a request for "the details on WhatsApp" is always the details path below)
export const asksForPackagesOnWhatsApp = (_message: string, _contextText = ""): boolean => false;
void PACKAGE_TOPIC;

/** True when visitor asks to send non-package details (address, ritual, helpline, service info) on WhatsApp */
export const asksForDetailsWhatsApp = (message: string, herLastSaid = ""): boolean => {
  if (!HAS_WHATSAPP_WORD.test(message) || !WANTS_SEND_INTENT.test(message) || DECLINES_WHATSAPP.test(message)) return false;
  return Boolean(herLastSaid.trim());
};

/** Converts markdown chat links `[Label](url)` and bullets into clean plain-text WhatsApp lines for Opus */
const cleanDetailForWhatsApp = (raw: string, visitorName: string, botName: string) => {
  const first = firstName(visitorName && visitorName !== "Visitor" ? visitorName : "");
  const cleaned = raw
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, "$1: $2")
    .replace(/\*\*([^*]+)\*\*/g, "*$1*")
    .replace(/\[\[[A-Z0-9_]+(?::[^\]]*)?\]\]/g, "")
    .trim();
  return tidyMessage(
    [
      `*${first ? `Namo Gange Namaskar, ${first} Ji` : "Namo Gange Namaskar"}*`,
      "",
      "*NAMO GANGE TRUST | REQUESTED DETAILS*",
      "",
      cleaned,
      "",
      `*${botName}*`,
      "AI Assistant, Namo Gange Trust",
      "",
      `📞 Call ${botName}: ${HELPLINE}`,
      `💬 Message us on WhatsApp: ${HELPLINE_WHATSAPP}`,
    ].join("\n"),
  );
};

/** One OTP to confirm the number, within the day's OTP limits (Calling Settings), as the callback's */
const sendOtp = async (sessionId: string, phone: string, name: string) => {
  const sent = await sendWithinLimits(sessionId, phone, "packages", async () => {
    try {
      const result = await sendPhoneOtpService(phone, PACKAGES_OTP_PROFILE, name, "Namo Gange Trust", { keepEarlier: true });
      if (!result.success) logger.warn(`Ganga: package OTP not sent to ${masked(phone)}: ${result.message}`);
      return result.success;
    } catch (error: any) {
      logger.warn(`Ganga: package OTP not sent to ${masked(phone)}: ${error?.message}`);
      return false;
    }
  }).catch(() => false);
  return sent === true;
};

/**
 * The WhatsApp itself (AiSensy when a campaign is set, else the designed layout through Opus): headings in English, the
 * text in the visitor's language — Hindi (Devanagari) or English, as they talked (2 Dec 2026)
 */
/** The Trust's work in short, for "send me the details on WhatsApp" with nothing more specific (visitor's language) */
const trustSummary = (lang: MessageLang) =>
  lang === "hi"
    ? `नमो गंगे ट्रस्ट (स्थापना 2015) एक सार्वजनिक धर्मार्थ ट्रस्ट है।
- अन्न सेवा: ज़रूरतमंद संस्थाओं और आपदा प्रभावित समुदायों के लिए सूखे राशन किट
- मोक्ष सेवा: पात्र परिवारों के लिए निःशुल्क अंतिम संस्कार सहायता (दिल्ली NCR) — 24×7 हेल्पलाइन +91 92201 47229
- बेटियों की शिक्षा और महिला सशक्तिकरण, योग और स्वास्थ्य जागरूकता, गंगा और पर्यावरण की देखभाल, बच्चों के लिए कला और संस्कृति
मिशन: ${SITE}/activities/missions
दान: ${SITE}/donate
स्वयंसेवक बनें: ${SITE}/join/volunteer
संपर्क: +91 96549 00525 · info@namogange.org`
    : `Namo Gange Trust (est. 2015) is a public charitable trust.
- Ann Sewa: dry ration kits for care institutions and disaster-hit communities
- Moksha Sewa: free last-rites assistance for eligible families (Delhi NCR) — 24×7 helpline +91 92201 47229
- Girls' education and women's empowerment, yoga and health awareness, Ganga and environmental care, children's art and culture
Missions: ${SITE}/activities/missions
Donate: ${SITE}/donate
Volunteer: ${SITE}/join/volunteer
Contact: +91 96549 00525 · info@namogange.org`;

const deliver = async (sessionId: string, phone: string, _channel: PackageChannel, name: string, lang: MessageLang): Promise<PackageStep> => {
  const step = await deliverCustomDetail(sessionId, phone, name, trustSummary(lang));
  return step.event === "detail_sent" ? { ...step, event: "sent" } : step;
};

const deliverCustomDetail = async (sessionId: string, phone: string, name: string, detailText: string): Promise<PackageStep> => {
  const last4 = phone.slice(-4);
  const bot = (await getBotNames()).en || "Ganga";
  const opusText = cleanDetailForWhatsApp(detailText, name, bot);
  const ok = await sendWhatsAppTemplate({
    campaignName: "",
    phone,
    userName: firstName(name && name !== "Visitor" ? name : "") || "Visitor",
    templateParams: [],
    source: "website-chatbot-details",
    opusText,
  });
  if (ok) {
    await save(sessionId, { "packageDetails.status": "sent", "packageDetails.sentAt": new Date(), "packageDetails.sentTo": phone, "packageDetails.pendingDetail": "" });
    await activity(sessionId, `Requested details sent via Opus WhatsApp to ${masked(phone)}`);
    return { event: "detail_sent", last4 };
  }
  await activity(sessionId, `Requested details could not be sent on WhatsApp to ${masked(phone)}`);
  return { event: "send_failed", last4 };
};

/**
 * Moves the sending on: `phone` a number they gave now (else the one waiting for its OTP, else the saved one), `code` the
 * OTP they gave, `resend` a new OTP. Sends directly via Opus/AiSensy when verified, OTP is off, or visitor explicitly requested it.
 */
export const packageStep = async (o: {
  sessionId: string;
  channel: PackageChannel;
  phone?: string;
  code?: string;
  resend?: boolean;
  direct?: boolean;
  customText?: string;
}): Promise<PackageStep> => {
  // Can't be sent at all: she says so and gives the links, with no OTP asked for nothing
  if (!VISITOR_WHATSAPP) return { event: "send_failed" };
  const { sessionId } = o;
  const chat = await Chat.findOne({ sessionId }).select({ lead: 1, phoneVerifiedAt: 1, callback: 1, packageDetails: 1, language: 1, replyIn: 1 }).lean<any>();
  const lang = langOfChat(chat);
  const state: PackageState = chat?.packageDetails || {};
  const saved = String(chat?.lead?.phone || "");
  const waitingFor = state.status === "otp" && state.phone ? state.phone : "";
  const phone = o.phone && isMobile(o.phone) ? o.phone : waitingFor || saved;
  const name = String(chat?.lead?.name || "");
  if (!isMobile(phone)) {
    await save(sessionId, {
      "packageDetails.status": o.customText ? "detail_number" : "number",
      "packageDetails.channel": o.channel,
      "packageDetails.offeredAt": new Date(),
      ...(o.customText ? { "packageDetails.pendingDetail": o.customText } : {}),
    });
    return { event: "need_number" };
  }
  const last4 = phone.slice(-4);
  if (o.customText) return deliverCustomDetail(sessionId, phone, name, o.customText);

  const recentSameSend = state.sentTo === phone && state.sentAt && Date.now() - new Date(state.sentAt).getTime() < RESEND_GAP_MS;
  if (recentSameSend && !o.direct) return { event: "already_sent", last4 };
  if (recentSameSend && o.direct && !o.resend) return { event: "already_sent", last4 };

  // Confirmed when from phone call, OTP-verified, OTP setting is disabled, or visitor explicitly requested WhatsApp send
  const confirmed =
    Boolean(o.direct) ||
    !callbackSettings().otp ||
    (sessionId.startsWith("phone-") && phone === saved) ||
    (phone === saved && Boolean(chat?.phoneVerifiedAt)) ||
    (chat?.callback?.phone === phone && Boolean(chat?.callback?.verifiedAt));
  if (confirmed) return deliver(sessionId, phone, o.channel, name, lang);

  const sends = waitingFor === phone ? state.otpSends || 0 : 0;
  const code = o.code ? String(o.code).replace(/\D/g, "") : "";
  if (code && waitingFor === phone) {
    const result = await verifyPhoneOtpService(phone, code);
    if (result.success) {
      const now = new Date();
      // (the number on the enquiry is verified now, as with the callback's OTP; the code is used up)
      await Chat.updateOne({ sessionId, "lead.phone": phone }, { $set: { phoneVerifiedAt: now } }, { timestamps: false });
      await archive(Otp, { phone, profile: PACKAGES_OTP_PROFILE, isVerified: true });
      await activity(sessionId, `Number ${masked(phone)} verified with the WhatsApp OTP (for the package details)`);
      return deliver(sessionId, phone, o.channel, name, lang);
    }
    if (result.expired && sends < MAX_OTP_SENDS && (await sendOtp(sessionId, phone, name))) {
      await save(sessionId, { "packageDetails.otpSends": sends + 1, "packageDetails.otpSentAt": new Date(), "packageDetails.otpAttempts": 0 });
      return { event: "otp_expired", last4 };
    }
    const attempts = (state.otpAttempts || 0) + 1;
    await save(sessionId, { "packageDetails.otpAttempts": attempts });
    if (attempts >= MAX_OTP_ATTEMPTS) return { event: sends < MAX_OTP_SENDS ? "otp_failed" : "otp_not_sent", last4 };
    return { event: "otp_wrong", last4, attemptsLeft: MAX_OTP_ATTEMPTS - attempts };
  }
  // Still waiting for the code they were sent a moment ago (unless they want a new one)
  const fresh = state.otpSentAt && Date.now() - new Date(state.otpSentAt).getTime() < 10 * 60 * 1000;
  if (waitingFor === phone && fresh && !o.resend) return { event: "otp_waiting", last4 };
  if (sends >= MAX_OTP_SENDS || !(await sendOtp(sessionId, phone, name))) {
    await save(sessionId, { "packageDetails.status": "offered" });
    return { event: "otp_not_sent", last4 };
  }
  // (field by field: what was sent before, and to which number, stays known)
  await save(sessionId, {
    "packageDetails.status": "otp",
    "packageDetails.channel": o.channel,
    "packageDetails.phone": phone,
    "packageDetails.offeredAt": state.offeredAt || new Date(),
    "packageDetails.otpSentAt": new Date(),
    "packageDetails.otpSends": sends + 1,
    "packageDetails.otpAttempts": 0,
  });
  await activity(sessionId, `WhatsApp OTP sent to ${masked(phone)} to confirm the number for the package details`);
  return { event: sends ? "otp_resent" : "otp_sent", last4 };
};

/** Her offer in the typed chat ([[PACKAGE_OFFER]] in her reply): their next message can answer it */
export const notePackageOffer = (sessionId: string) =>
  save(sessionId, { "packageDetails.status": "offered", "packageDetails.channel": "chat", "packageDetails.offeredAt": new Date() }).catch((error: any) =>
    logger.warn(`Ganga: could not note the package offer (${sessionId}): ${error?.message}`)
  );

/**
 * The visitor's typed message, while the package details are offered or under way: their yes, a number (`phone`, typed
 * in this message), the OTP, or "OTP nahi aaya". Undefined when it isn't about them (the offer then lapses).
 */
export const typedPackageTurn = async (sessionId: string, state: PackageState | undefined, message: string, phone?: string): Promise<PackageStep | undefined> => {
  if (!state?.status || state.status === "sent") return undefined;
  const since = new Date(state.otpSentAt || state.offeredAt || 0).getTime();
  if (Date.now() - since > PACKAGE_WINDOW_MS) return undefined;
  if (state.status === "otp") {
    const code = otpIn(message);
    if (code) return packageStep({ sessionId, channel: "chat", code });
    if (phone) return packageStep({ sessionId, channel: "chat", phone, direct: true });
    if (ASKS_RESEND.test(message)) return packageStep({ sessionId, channel: "chat", resend: true });
    return undefined;
  }
  if (state.status === "detail_number" && phone) {
    return packageStep({ sessionId, channel: "chat", phone, direct: true, customText: state.pendingDetail || "" });
  }
  if (phone) return packageStep({ sessionId, channel: "chat", phone, direct: true });
  if (state.status === "offered" && (SAYS_YES(message) || asksForPackagesOnWhatsApp(message))) {
    return packageStep({ sessionId, channel: "chat", direct: true, resend: ASKS_RESEND.test(message) });
  }
  // Anything else: the offer is over (it isn't taken up later out of the blue)
  if (state.status === "offered" || state.status === "detail_number") {
    await Chat.updateOne({ sessionId }, { $unset: { "packageDetails.status": 1, "packageDetails.pendingDetail": 1 } }, { timestamps: false }).catch(() => undefined);
  }
  return undefined;
};
