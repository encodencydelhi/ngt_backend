import { Router } from "express";
import { getPublicChatConfig } from "./chatbot.controller.ts";

const router = Router();

// The chat window's name, welcome and quick buttons
router.get("/chat/config", getPublicChatConfig);

export default router;
