/*
 * Calling Settings as the chatbot reads them (the "Call me now" limits, its hours and the OTP limits). Kept for half a
 * minute. Saved by the reference admin's AI Calling → Calling Settings; with nothing saved, the defaults below apply.
 */
import { env } from "../../config/env.ts";
import { CallingSettings } from "../../models/calling/CallingSettings.model.ts";
import { CALL_LEVELS, type CallLevel } from "../../models/calling/CallTeam.model.ts";

export const DEFAULT_NOTICE = "यह कॉल गुणवत्ता के लिए रिकॉर्ड की जा सकती है।";
const CACHE_MS = 30000;

export type CallingSettingsView = {
  transferNumber: string;
  recordCalls: boolean;
  recordingConsent: boolean;
  announceRecording: boolean;
  recordingNotice: string;
  retentionDays: number;
  outboundHoursOnly: boolean;
  noiseCancellation: boolean;
  noiseLevel: number;
  stayOnTransfer: boolean;
  /* The team member presses 1 to take the call (Transfer Settings): their voicemail never joins it (5 Dec 2026: an
     iPhone that declines hands the call to Live Voicemail, which "answered" it — the caller heard "leave a message") */
  teamPressToJoin: boolean;
  /* Missed calls (AI Calling → Missed Calls, 10 Dec 2026): when the team couldn't take a caller (busy, didn't pick up, they
     hung up while waiting), a WhatsApp to these admin numbers (any number of them; none: Message Templates' number) and
     to the caller, with the officer's number to call directly (none: the helpline) */
  missedAlertTeam: boolean;
  missedAlertNumbers: string[];
  missedAlertCaller: boolean;
  missedOfficerNumber: string;
  /* The senior busy or not picking up: the caller stays on hold (music) up to holdMinutes while the senior is rung
     again, and Ganga asks them to wait every holdWaitSeconds; then a call back is noted. 0 minutes: noted at once */
  holdMinutes: number;
  holdWaitSeconds: number;
  /* "Call me now" in the website chat (chat.phonecall): offered at all, the gap between two calls from one chat, and
     the most calls to one number in a day */
  callFromChat: boolean;
  chatCallGapMinutes: number;
  chatCallsPerDay: number;
  /* …and in a day (28 Nov 2026): the calls from one chat, and the WhatsApp OTPs from one chat (call now and call back
     together) and to one number — past them no OTP is sent (each is a paid message; asking again sent more) */
  chatCallsPerChat: number;
  chatOtpsPerChat: number;
  chatOtpsPerDay: number;
  /* …and when it is offered: as outgoing calls (9 AM – 9 PM while "outgoing calls only…" is on), 24×7 (the customer
     asked for the call: not telemarketing), or between chatCallFrom and chatCallTo (hours, IST; 20 → 8 runs overnight) */
  chatCallHours: "outgoing" | "always" | "custom";
  chatCallFrom: number;
  chatCallTo: number;
  /* Transfer Team → Transfer Settings: how long each level's phone rings before the call goes to the next one
     (15–120 s, Plivo's range; 30 by default), and the pause before the next ring (3–60 s; 10) */
  ringSeconds: Record<CallLevel, number>;
  ringGapSeconds: number;
  updatedAt?: Date;
  updatedBy?: string;
};

let cache: { at: number; value: CallingSettingsView } | null = null;

// On hold for the senior: 0–15 minutes (5 by default); "please wait" every 10–60 seconds (20 by default)
const holdMinutesOf = (v: unknown) => (v === undefined || v === null || v === "" ? 5 : Math.min(15, Math.max(0, Math.round(Number(v) || 0))));
const holdWaitOf = (v: unknown) => Math.min(60, Math.max(10, Math.round(Number(v) || 20)));
// "Call me now": 1–60 minutes between two calls from one chat (3 by default); 1–20 calls a day to one number (4)
const callGapOf = (v: unknown) => Math.min(60, Math.max(1, Math.round(Number(v) || 3)));
const callsPerDayOf = (v: unknown) => Math.min(20, Math.max(1, Math.round(Number(v) || 4)));
// …in a day: 1–10 calls from one chat (3), 1–20 OTPs from one chat (5), 1–30 OTPs to one number (6)
const callsPerChatOf = (v: unknown) => Math.min(10, Math.max(1, Math.round(Number(v) || 3)));
const otpsPerChatOf = (v: unknown) => Math.min(20, Math.max(1, Math.round(Number(v) || 5)));
const otpsPerDayOf = (v: unknown) => Math.min(30, Math.max(1, Math.round(Number(v) || 6)));
// Each level's ring: 15–120 seconds (Plivo's range for a ring), 30 by default; the pause before the next: 3–60, 10
const ringOf = (v: any): Record<CallLevel, number> =>
  Object.fromEntries(CALL_LEVELS.map((level) => [level, Math.min(120, Math.max(15, Math.round(Number(v?.[level]) || 30)))])) as Record<CallLevel, number>;
const gapOf = (v: unknown) => Math.min(60, Math.max(3, Math.round(Number(v) || 10)));
const hoursModeOf = (v: unknown): "outgoing" | "always" | "custom" => (v === "always" || v === "custom" ? v : "outgoing");
const hourOf = (v: unknown, fallback: number) => (v === undefined || v === null || v === "" || isNaN(Number(v)) ? fallback : Math.min(24, Math.max(0, Math.round(Number(v)))));

export const callingSettings = async (): Promise<CallingSettingsView> => {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.value;
  const doc = await CallingSettings.findOne({ key: "calling" }).lean<any>();
  const value: CallingSettingsView = {
    transferNumber: doc?.transferNumber || "",
    recordCalls: doc?.recordCalls ?? env.CALLING_RECORD === "true",
    recordingConsent: doc?.recordingConsent === true,
    announceRecording: Boolean(doc?.announceRecording),
    recordingNotice: doc?.recordingNotice || DEFAULT_NOTICE,
    retentionDays: Number(doc?.retentionDays) || 0,
    outboundHoursOnly: doc?.outboundHoursOnly !== false,
    noiseCancellation: doc?.noiseCancellation !== false,
    // (75 by default: 85 cut parts of soft voices, and words were misheard — 24 Nov 2026)
    noiseLevel: Math.min(100, Math.max(60, Number(doc?.noiseLevel) || 75)),
    stayOnTransfer: doc?.stayOnTransfer !== false,
    teamPressToJoin: doc?.teamPressToJoin !== false,
    missedAlertTeam: doc?.missedAlertTeam !== false,
    missedAlertNumbers: Array.isArray(doc?.missedAlertNumbers) ? doc.missedAlertNumbers.map(String) : [],
    missedAlertCaller: doc?.missedAlertCaller !== false,
    missedOfficerNumber: doc?.missedOfficerNumber || "",
    holdMinutes: holdMinutesOf(doc?.holdMinutes),
    holdWaitSeconds: holdWaitOf(doc?.holdWaitSeconds),
    callFromChat: doc?.callFromChat !== false,
    chatCallGapMinutes: callGapOf(doc?.chatCallGapMinutes),
    chatCallsPerDay: callsPerDayOf(doc?.chatCallsPerDay),
    chatCallsPerChat: callsPerChatOf(doc?.chatCallsPerChat),
    chatOtpsPerChat: otpsPerChatOf(doc?.chatOtpsPerChat),
    chatOtpsPerDay: otpsPerDayOf(doc?.chatOtpsPerDay),
    chatCallHours: hoursModeOf(doc?.chatCallHours),
    chatCallFrom: hourOf(doc?.chatCallFrom, 9),
    chatCallTo: hourOf(doc?.chatCallTo, 21),
    ringSeconds: ringOf(doc?.ringSeconds),
    ringGapSeconds: gapOf(doc?.ringGapSeconds),
    updatedAt: doc?.updatedAt,
    updatedBy: doc?.updatedBy,
  };
  cache = { at: Date.now(), value };
  return value;
};

/** Now is between these hours in India (IST, 0–24); from > to runs overnight (20 → 8: 8 PM to 8 AM) */
export const inHoursIST = (from: number, to: number) => {
  if (from === to) return true;
  const ist = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
  const minutes = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return from < to ? minutes >= from * 60 && minutes < to * 60 : minutes >= from * 60 || minutes < to * 60;
};

/** "Call me now" in the website chat may be offered now (its own hours: Calling Settings) */
export const chatCallHoursNow = (s: CallingSettingsView) =>
  s.chatCallHours === "always" ? true : s.chatCallHours === "custom" ? inHoursIST(s.chatCallFrom, s.chatCallTo) : !s.outboundHoursOnly || inCallingHours();

/** Now is within 9 AM – 9 PM in India (TRAI's hours for calling customers) */
export const inCallingHours = () => {
  const ist = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
  const minutes = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return minutes >= 9 * 60 && minutes < 21 * 60;
};

