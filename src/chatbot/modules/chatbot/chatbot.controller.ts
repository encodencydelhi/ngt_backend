import { type Request, type Response } from "express";
import asyncHandler from "../../utils/asyncHandler.ts";
import { env } from "../../config/env.ts";
import { ApiResponse } from "../../utils/ApiResponse.ts";
import { getSettings as getTrainingSettings } from "../chat/chat.training.ts";
import { withBotName } from "../chat/chat.prompt.ts";
import type { WarningLines } from "../chat/chat.warnings.ts";
import { getPublicSettings } from "./chatbot.service.ts";

// GET /api/chat/config — published name, greetings and on/off for the website chat
export const getPublicChatConfig = asyncHandler(async (_req: Request, res: Response) => {
  res.setHeader("Cache-Control", "public, max-age=60");
  // The greeting saved in AI Training (only once the team has saved one)
  const [publicSettings, training] = await Promise.all([getPublicSettings(), getTrainingSettings().catch(() => null)]);
  const names = { en: publicSettings.name, hi: publicSettings.nameHi };
  const own = (text: string) => withBotName(text, names);
  const greeting = training?.saved.greeting
    ? {
        en: { title: own(training.greeting.en.title), chat: own(training.greeting.en.chat), again: own(training.greeting.en.again) },
        hi: { title: own(training.greeting.hi.title), chat: own(training.greeting.hi.chat), again: own(training.greeting.hi.again) },
      }
    : null;
  // The number the chat itself gives out ("call our helpline …"): the first phone in AI Training → Contact details
  const helpline = String(training?.contact?.phones?.[0] || "").replace(/\s*\(.*\)\s*$/, "").trim() || undefined;
  // The warning lines the website's own filter says (AI Training → Warning messages, else the built-in ones; {name} = the
  // visitor's name). Only the words: the website and the server still count the warnings and block the chat.
  const site = (lines: WarningLines) => ({ first: lines.first, second: lines.second, third: lines.third, blocked: lines.blocked, blockedForever: lines.blockedForever });
  const warnings = training?.warnings ? { en: site(training.warnings.en), hi: site(training.warnings.hi) } : undefined;
  // What the microphone can be used for now: a spoken call needs the AI, a voice message a speech-to-text service
  const voice = { call: Boolean(env.OPENAI_API_KEY), message: Boolean(env.OPENAI_API_KEY || env.SARVAM_API_KEY) };
  res.status(200).json(ApiResponse.ok("Chat config", { ...publicSettings, greeting, helpline, warnings, voice }));
});
