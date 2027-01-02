import { Router } from "express";
import multer from "multer";
import {
  chatLimiter,
  chatLeadLimiter,
  chatHistoryLimiter,
  chatTrackLimiter,
  chatVoiceLimiter,
  chatTranscribeLimiter,
  chatCallLimiter,
  chatDuringCallLimiter,
  chatUpdatesLimiter,
} from "../../middlewares/rateLimiter.middleware.ts";
import { validateRequest } from "../../middlewares/validate.middleware.ts";
import { chatAbuseSchema, chatHistorySchema, chatLeadSchema, chatMessageSchema, chatResumeSchema, chatSpeakSchema, chatStartSchema, chatTrackSchema } from "./chat.schema.ts";
import { startChat, startByName, resumeChat, trackChat, sendChatMessage, getChatHistory, reportAbuse, startCall, callTurn, callTool, stopCall } from "./chat.controller.ts";
import { speakText, transcribeAudio } from "./chat.voice.ts";
import { getLiveUpdates } from "./live.controller.ts";

import * as phonecall from "./chat.phonecall.ts";

const router = Router();

// The visitor's voice recording (Ganga's mic button): at most about a minute of speech
const uploadAudio = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 4 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => cb(null, /^audio\//.test(file.mimetype) || file.mimetype === "video/webm"),
});

// ---- Public: website chatbot (Ganga) ----
router.post("/chat/lead", chatLeadLimiter, validateRequest(chatLeadSchema), startChat);
// The visitor's name (asked first in the chat); resumes their earlier chat from the same IP + name
router.post("/chat/start", chatLeadLimiter, validateRequest(chatStartSchema), startByName);
// This browser's conversation as it was left, when the page loads (read only)
router.post("/chat/resume", chatUpdatesLimiter, validateRequest(chatResumeSchema), resumeChat);
router.post("/chat/history", chatHistoryLimiter, validateRequest(chatHistorySchema), getChatHistory);
router.post("/chat/track", chatTrackLimiter, validateRequest(chatTrackSchema), trackChat);
router.post("/chat", chatLimiter, validateRequest(chatMessageSchema), sendChatMessage);
// Ganga's voice: a reply read out (MP3), and what the visitor said turned into text
router.post("/chat/speak", chatVoiceLimiter, validateRequest(chatSpeakSchema), speakText);
router.post("/chat/transcribe", chatTranscribeLimiter, uploadAudio.single("audio"), transcribeAudio);
// The website's filter caught an abusive message: the fourth in one chat blocks the IP for a day
router.post("/chat/abuse", chatTrackLimiter, validateRequest(chatAbuseSchema), reportAbuse);
// A spoken call with Ganga (OpenAI Realtime over WebRTC): open, save each turn, run its tools, end
router.post("/chat/call", chatCallLimiter, startCall);
router.post("/chat/call/turn", chatDuringCallLimiter, callTurn);
router.post("/chat/call/tool", chatDuringCallLimiter, callTool);
router.post("/chat/call/end", chatDuringCallLimiter, stopCall);
// Live chat: what the team wrote since then, and whether they still have the chat (asked every few seconds)
router.get("/chat/updates", chatUpdatesLimiter, getLiveUpdates);
// "Call me now": the visitor's verified mobile is called and handed to the team; the chat follows the call
router.post("/chat/call-me", chatCallLimiter, phonecall.callMeNow);
router.get("/chat/call-me/:id", chatUpdatesLimiter, phonecall.callMeStatus);

export default router;
