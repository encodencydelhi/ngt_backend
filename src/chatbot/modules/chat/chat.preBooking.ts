/*
 * The reference chatbot added its company's Pre-Booking Master to every answer about planning last rites ahead. Namo
 * Gange Trust has no pre-booking plan, so what goes with a message is only what the team taught in admin → AI Training
 * (chat.training). The names stay so the chat and the calls use one entry point.
 */
import { contextFor, search } from "./chat.training.ts";

type Passage = { title: string; text: string; url?: string };

/** Nothing to load (no pre-booking master here) */
export const warmPreBooking = () => undefined;

/** No message is treated as one about a pre-booking plan */
export const aboutPreBooking = (_text: string) => false;

/** What goes with a visitor's message: the team's rules and the AI Training passages related to it */
export const knowledgeFor = async (question: string, _recent = ""): Promise<{ rules: string; passages: Passage[] }> => contextFor(question);

/** A call's search_knowledge: the team's AI Training passages */
export const searchWithPreBooking = async (query: string): Promise<{ title: string; text: string; source?: "pre-booking" }[]> => search(query).catch(() => []);
