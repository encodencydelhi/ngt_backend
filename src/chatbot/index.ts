/*
 * The website chatbot (Ganga): mounted on /api/v1 by server.js.
 *
 *   Public (the website's chat window): /chat, /chat/start, /chat/resume, /chat/config, /chat/speak, /chat/transcribe,
 *     /chat/call… (a spoken call; its audio goes over the WebSocket /api/v1/chat/call/ws), /chat/updates (live chat).
 *     Only the website's origins (ALLOWED_ORIGINS, default CORS_ORIGINS) may call them; each has its own rate limit.
 *   Admin → AI Chatbot has no routes here yet; the team hears of callbacks in the admin's bell and by the team WhatsApp alert.
 *
 * Every AI and voice service is optional (.env): without OpenAI the chat answers with the
 * helpline, without a voice service replies are not read out.
 */
import type { Server } from "node:http";
import { Router, type RequestHandler } from "express";
import type { Config } from "../secure/env.ts";
import { env } from "./config/env.ts";
import { bindConfig } from "./services/whatsapp.service.ts";
import chatRouter from "./modules/chat/chat.routes.ts";
import chatbotRouter from "./modules/chatbot/chatbot.routes.ts";
import { startCallbackSweep } from "./modules/chat/chat.callback.ts";
import { startSiteSettingsRefresh } from "./modules/chatbot/chatbot.runtime.ts";
import { startWebsiteSchedule } from "./modules/chat/chat.website.ts";
import { warmPassages } from "./modules/chat/chat.training.ts";
import { startTeamRefresh } from "./modules/chat/chat.team.ts";
import { attachCallSocket } from "./modules/chat/chat.pipeline.ts";

/** The public chat routes (/api/v1/chat…): they keep their own limits, so the API's general limit skips them */
export const isPublicChatPath = (path: string) => /^\/api\/v1\/chat(?:\/|$)/.test(path);

// The chatbot spends OpenAI credits, so only the website's own origins may call it from a browser
const chatOrigins = env.ALLOWED_ORIGINS.split(",").map((o) => o.trim()).filter(Boolean);
const originGuard: RequestHandler = (req, res, next) => {
  const origin = req.headers.origin;
  if (/^\/chat(?:\/|$)/.test(req.path) && origin && chatOrigins.length > 0 && !chatOrigins.includes(origin)) {
    res.status(403).json({ success: false, message: "Origin not allowed" });
    return;
  }
  next();
};

/** The chatbot's public routes, to mount on /api/v1 */
export function createChatbot(config: Config) {
  bindConfig(config);
  const router = Router();
  router.use(originGuard);
  router.use(chatRouter);
  router.use(chatbotRouter);
  return router;
}

/** Background work, once the server listens: the spoken call's WebSocket, reminders and caches */
export function startChatbot(server: Server) {
  attachCallSocket(server);
  // Callbacks left halfway (no OTP / time / language yet): sent to the team with what is known
  startCallbackSweep();
  // Admin → Chatbot Settings (voice, call limits, OTP…): read now and every minute
  startSiteSettingsRefresh();
  // AI Training → Website: the website is read by itself, daily
  startWebsiteSchedule();
  // The AI Training passages, loaded now: the first question doesn't wait for them
  warmPassages();
  // The Trust's leadership the bot names when asked (Trust Bodies)
  startTeamRefresh();
}
