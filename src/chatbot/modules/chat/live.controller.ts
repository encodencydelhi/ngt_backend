import { type Request, type Response } from "express";
import { wasRemoved } from "./chat.removed.ts";
import Chat from "../../models/chat/Chat.model.ts";
import ChatBlock from "../../models/chat/ChatBlock.model.ts";
import { blockFor } from "./chat.abuse.ts";
import { clientIp } from "../../utils/clientIp.ts";
import asyncHandler from "../../utils/asyncHandler.ts";
import { ApiResponse } from "../../utils/ApiResponse.ts";

/* Live chat: what the team wrote in a chat they took over, for the visitor's chat window */

/** The team has taken the chat over: Ganga doesn't reply and no call with Ganga starts */
export const teamHasChat = (chat?: { agent?: { active?: boolean }; closed?: boolean } | null) => Boolean(chat?.agent?.active && !chat?.closed);

// GET /api/chat/updates?session=<id>&since=<ms> → { agent, messages, serverTime }: what the team wrote since then,
// and whether they still have the chat. The website asks every few seconds while the chat is open.
export const getLiveUpdates = asyncHandler(async (req: Request, res: Response) => {
  const sessionId = String(req.query.session || "").trim().slice(0, 64);
  const after = Number(req.query.since) || 0;
  const chat = /^[\w-]{8,64}$/.test(sessionId)
    ? await Chat.findOne({ sessionId }).select({ agent: 1, closed: 1, messages: { $slice: -60 } }).lean<any>()
    : null;
  const messages = (chat?.messages || [])
    .filter((m: any) => m.role === "agent" && (m.content || m.files?.length) && new Date(m.createdAt).getTime() > after)
    .map((m: any) => ({ text: m.content || "", by: m.by, event: m.event, files: m.files?.length ? m.files : undefined, at: new Date(m.createdAt).getTime() }));
  // Whether this browser is blocked now: a block the team lifted (admin → Chat Visitors → Unblock) ends in the chat at once
  const blocked = Boolean(blockFor(await ChatBlock.findOne({ ip: clientIp(req) }).lean<any>(), sessionId));
  res.set("Cache-Control", "no-store");
  // The team deleted or emptied this chat: the website starts a fresh one instead of showing what is gone
  res.status(200).json(ApiResponse.ok("Updates", { agent: teamHasChat(chat), messages, blocked, gone: wasRemoved(sessionId), serverTime: Date.now() }));
});
