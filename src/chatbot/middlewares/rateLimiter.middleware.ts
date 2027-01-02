/*
 * The website chatbot's limits per visitor IP (every message costs OpenAI tokens), kept in MongoDB with the backend's
 * other limits (src/secure/rate.ts) so they hold across restarts and servers.
 */
import type { RequestHandler } from "express";
import { ip, limit } from "../../secure/rate.ts";

const minute = 60_000;
const limiter = (scope: string, maximum: number, windowMs: number, message: string): RequestHandler => async (req, _res, next) => {
  try {
    await limit(req, scope, ip(req), maximum, windowMs, message);
    next();
  } catch (error) {
    next(error);
  }
};

export const chatLimiter = limiter("chat-message", 15, minute, "Too many messages. Please wait a minute and try again.");
export const chatTrackLimiter = limiter("chat-track", 60, minute, "Too many requests. Please wait a minute and try again.");
export const chatVoiceLimiter = limiter("chat-voice", 80, 15 * minute, "Too many voice requests. Please wait a few minutes.");
export const chatCallLimiter = limiter("chat-call", 12, 15 * minute, "Too many calls. Please wait a few minutes or type your message.");
export const chatUpdatesLimiter = limiter("chat-updates", 60, minute, "Too many requests.");
export const chatDuringCallLimiter = limiter("chat-during-call", 120, minute, "Too many requests during the call.");
export const chatTranscribeLimiter = limiter("chat-transcribe", 40, 15 * minute, "Too many recordings. Please wait a few minutes or type your message.");
export const chatLeadLimiter = limiter("chat-lead", 10, 60 * minute, "Too many attempts. Please try again later.");
export const chatHistoryLimiter = limiter("chat-history", 10, 60 * minute, "Too many attempts. Please try again later.");
