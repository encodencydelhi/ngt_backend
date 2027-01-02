import mongoose, { Schema } from "mongoose";

/**
 * AI Calling — one phone call with Ganga through Plivo (admin → AI Calling → Call Logs / Recordings).
 * What was said is kept on the call's chat (OrganicChat, `sessionId`), like a website call; this is the call itself:
 * who, when, how long, how it ended, its recording and its cost.
 */
const phoneCallSchema = new Schema(
  {
    // Plivo's CallUUID (outbound: known once the call is answered or ends; until then `requestUuid`)
    callUuid: { type: String, trim: true, index: true, sparse: true, unique: true },
    requestUuid: { type: String, trim: true, index: true },
    direction: { type: String, enum: ["inbound", "outbound"], required: true, index: true },
    // E.164 digits as Plivo gives them ("919876543210")
    from: { type: String, trim: true },
    to: { type: String, trim: true },
    // The other side of the call: the caller (inbound) or the person called (outbound), as a 10-digit mobile when Indian
    customer: { type: String, trim: true, index: true },
    // The conversation (OrganicChat.sessionId): transcript, name, callback, lead
    sessionId: { type: String, trim: true, index: true },
    status: {
      type: String,
      enum: ["queued", "ringing", "in-progress", "completed", "no-answer", "busy", "failed", "cancelled"],
      default: "queued",
      index: true,
    },
    // Outbound: why Ganga is calling (shapes her opening), and who placed the call
    purpose: { type: String, trim: true },
    // Asked for in the website chat ("call me now"): that chat's session, and what it was about (handed to the team)
    fromChat: { type: String, trim: true, index: true },
    connectTopic: { type: String, trim: true },
    placedBy: { type: String, trim: true },
    // Outbound: the person's name and what the agent should know about them (e.g. the website form they filled)
    contactName: { type: String, trim: true },
    context: { type: String, trim: true },
    // A test call from an agent's page: "inbound" = she talks as on an incoming call
    testAs: { type: String, trim: true },
    // The agent that took / made the call, the telephony account and number, and the bulk-calling list it came from
    agentId: { type: Schema.Types.ObjectId, ref: "OrganicVoiceAgent", index: true },
    configId: { type: Schema.Types.ObjectId, ref: "OrganicTelephonyConfig" },
    numberId: { type: Schema.Types.ObjectId, ref: "OrganicCallNumber" },
    campaignId: { type: Schema.Types.ObjectId, ref: "OrganicCallCampaign", index: true },
    contactId: { type: Schema.Types.ObjectId, ref: "OrganicCampaignContact" },
    answeredAt: { type: Date },
    endedAt: { type: Date },
    durationSec: { type: Number, default: 0 },
    billedSec: { type: Number, default: 0 },
    hangupCause: { type: String, trim: true },
    hangupSource: { type: String, trim: true },
    // Plivo's charge (`amount` in `currency`, USD), and in rupees at that day's rate (`inr`, `rate` = ₹ per USD)
    cost: {
      amount: { type: Number },
      currency: { type: String, trim: true },
      inr: { type: Number },
      rate: { type: Number },
      // Of `amount`: Plivo's noise filter (Calling Settings), billed apart from the call — and whether it was read from
      // Plivo's own record of the call (its final bill)
      noise: { type: Number },
      billed: { type: Boolean },
    },
    recording: {
      id: { type: String, trim: true },
      url: { type: String, trim: true },
      durationSec: { type: Number },
      format: { type: String, trim: true },
      at: { type: Date },
      // Its file's size on Plivo (Call Recordings → Recording Storage), once measured; 0: no longer on Plivo
      bytes: { type: Number },
    },
    // The recording was deleted (by hand, or after the retention period in Calling Settings)
    recordingDeletedAt: { type: Date },
    // Asked before recording (Calling Settings): "granted" / "declined"; when the recording started
    recordingConsent: { type: String, trim: true },
    recordingStartedAt: { type: Date },
    // Handed to a person in the team during the call (the agent's transfer_to_team): to whom, and how it went
    transfer: {
      to: { type: String, trim: true },
      at: { type: Date },
      // "connecting" → "answered" / "no-answer" / "busy" / "failed" / "declined" (on hold, the caller asked not to connect)
      status: { type: String, trim: true },
      // The team member's phone being rung now (Plivo's request_uuid): let go of if the caller stops the transfer
      ringRequest: { type: String, trim: true },
      seconds: { type: Number },
      // What they wanted to talk to the senior about (the agent asks first)
      topic: { type: String, trim: true },
      // The agent stayed on the call with them (a 3-way call); when the team member joined it
      stay: { type: Boolean },
      joinedAt: { type: Date },
      // The senior didn't pick up: rung again while the caller waits on hold (Calling Settings); which ring this is
      attempt: { type: Number },
      /* Why the team didn't take it (AI Calling → Missed Calls, 10 Dec 2026): "hung-up-waiting" (the caller hung up on hold),
         "hold-over" (the hold time ran out), "chose-callback" (asked for a call back on hold), "declined" (asked not to
         connect), "not-picked-up"; and when */
      missedWhy: { type: String, trim: true },
      missedAt: { type: Date },
      // A team member's phone answered and asked to press 1 (Transfer Settings): which ring, since when
      screening: { type: Number },
      screeningAt: { type: Date },
      // Who it is handed to, level by level (Transfer Team): rung in turn, the next when one doesn't pick up
      chain: [{ _id: false, name: String, designation: String, phone: String, level: String, team: String }],
      /* Each team phone rung, in turn (12 Dec 2026, the team: the call's conversation shows the music, who was rung and
         whether they picked up): which ring, who, when, and "ringing" → "answered" / "no-answer" / "cut" / "failed" */
      // (picked up: endedAt is when they joined; leftAt when they left, and the seconds they talked)
      rings: [{ _id: false, attempt: Number, name: String, phone: String, at: Date, result: String, endedAt: Date, leftAt: Date, seconds: Number }],
      /* Passed on by a team member with the keypad (*<code>#, 12 Dec 2026): to whom, its ring, "ringing" → "answered" /
         "no-answer"; who passed it on (their place in the 3-way call, muted meanwhile); how many times so far */
      forward: {
        code: String,
        name: String,
        phone: String,
        attempt: Number,
        status: String,
        at: Date,
        joinedAt: Date,
        endedAt: Date,
        fromMember: String,
        fromName: String,
      },
      forwards: Number,
      // A team member put the caller on hold (*9#): on hold now, and each time — from, to, by whom
      holdOn: Boolean,
      holds: [{ _id: false, at: Date, endedAt: Date, by: String }],
    },
    // Ganga couldn't take the call (Missed Calls → Ganga unavailable): when, and why — "pipeline" (her voice system off),
    // "minutes" (today's call minutes used up), "budget" (the month's AI budget used up); the caller heard the helpline
    unavailable: {
      at: { type: Date },
      why: { type: String, trim: true },
    },
    // Ganga's AI on this call itself, US dollars by service, added as it is used (calling.costs, 10 Dec 2026; before,
    // only the caller's whole chat was known — shared by all their calls)
    ai: {
      usd: { type: Number },
      openai: { type: Number },
      deepgram: { type: Number },
      sarvam: { type: Number },
      elevenlabs: { type: Number },
      cartesia: { type: Number },
      since: { type: Date },
    },
    // The team's phones in a transfer that picked up (each is its own Plivo call and charge): its uuid, cost, seconds
    teamLegs: [
      {
        _id: false,
        uuid: { type: String, trim: true },
        usd: { type: Number },
        inr: { type: Number },
        seconds: { type: Number },
        at: { type: Date },
      },
    ],
    // Missed Calls: the team marked it done (called back, or nothing to do), by whom, when and a note
    followUp: {
      status: { type: String, trim: true },
      at: { type: Date },
      by: { type: String, trim: true },
      note: { type: String, trim: true },
    },
    // Taken off the Missed Calls list by the team (the call itself stays in Calls, with its recording and cost)
    missedHidden: {
      at: { type: Date },
      by: { type: String, trim: true },
    },
    // The missed-call WhatsApp (to the admins, to the caller), sent once
    missedAlert: {
      at: { type: Date },
      team: { sent: Boolean, to: String, note: String },
      caller: { sent: Boolean, to: String, note: String },
    },
    /* Call Center (15 Dec 2026): how the call is handled — "saumya" (an agent talks, as before; unset on older calls),
       "desk" (a person in the team talks from the admin panel, on the laptop), "demo" (Ganga's timed demo call) */
    mode: { type: String, trim: true, index: true },
    // Who placed it: the admin's id, and their name as it was then (Telecaller Report)
    placedById: { type: String, trim: true, index: true },
    placedByName: { type: String, trim: true },
    /* Where it was placed from (15 Dec 2026, the team: "pata lage ki call center se dialpad se call kari is admin ne"):
       "call-center" (Phone Dialer, Demo Call, a desk call); unset elsewhere (Outgoing Calls, a lead's call button…) */
    via: { type: String, trim: true },
    // A demo call: how long it may last (seconds), her opening line and the script she follows
    demo: {
      seconds: { type: Number },
      greeting: { type: String, trim: true },
      script: { type: String, trim: true },
    },
    // Plivo's hangup cause code (e.g. "3000"), with hangupCause: tells busy / rejected / switched off apart
    hangupCode: { type: String, trim: true },
    // When the person's phone started ringing (Plivo's ring callback)
    ringingAt: { type: Date },
    /* The admin panel on the call: who talks from the laptop (a desk call, or Ganga's call taken over) and since when;
       Ganga's call taken over and handed back to her; how long each side spoke, measured from the sound itself (the
       telecaller really talked), and who listened in */
    desk: {
      by: { type: String, trim: true },
      byName: { type: String, trim: true },
      at: { type: Date },
      takeoverAt: { type: Date },
      takeoverBy: { type: String, trim: true },
      handBackAt: { type: Date },
      agentTalkSec: { type: Number },
      customerTalkSec: { type: Number },
      saumyaTalkSec: { type: Number },
      listeners: { type: [String], default: undefined },
      // Transferred from the admin panel: to whom, by whom
      transferBy: { type: String, trim: true },
    },
    // IVR (incoming calls): the key pressed, what it led to, and when
    ivr: {
      digit: { type: String, trim: true },
      choice: { type: String, trim: true },
      label: { type: String, trim: true },
      at: { type: Date },
    },
    // After the call (calling.aftercall.ts), written by the model from what was said in this call: for the team (summary,
    // conclusion, need, next step) and for the caller in their language (`customerNote`, sent on WhatsApp)
    report: {
      summary: { type: String, trim: true },
      conclusion: { type: String, trim: true },
      need: { type: String, trim: true },
      nextStep: { type: String, trim: true },
      customerNote: { type: String, trim: true },
      language: { type: String, trim: true },
      // For the designed WhatsApp: the team's headline, status and steps (English), and the caller's sections (their language)
      title: { type: String, trim: true },
      outcome: { type: String, trim: true },
      // What the call came to, from a fixed list (Bulk Calling's outcomes: booked, interested, callback, follow-up,
      // not-interested, wrong-number, informed)
      disposition: { type: String, trim: true },
      status: { type: String, trim: true },
      actions: [{ _id: false, label: { type: String, trim: true }, text: { type: String, trim: true } }],
      customer: {
        condolence: { type: String, trim: true },
        enquiry: { type: String, trim: true },
        status: { type: String, trim: true },
        nextHeading: { type: String, trim: true },
        next: { type: String, trim: true },
      },
      at: { type: Date },
    },
    // The WhatsApp sent after the call: to the caller and to the team (whether it went, when, to which number)
    whatsapp: {
      customer: { sent: { type: Boolean }, to: { type: String, trim: true }, at: { type: Date }, note: { type: String, trim: true } },
      team: { sent: { type: Boolean }, to: { type: String, trim: true }, at: { type: Date }, note: { type: String, trim: true } },
    },
    // The after-call work (report and WhatsApp) has been started: it runs once per call
    afterCallAt: { type: Date },
  },
  { timestamps: true }
);

phoneCallSchema.index({ createdAt: -1 });

const PhoneCall = mongoose.model("OrganicPhoneCall", phoneCallSchema);
export default PhoneCall;
