/*
 * The chatbot's settings, read from the same .env as the rest of the backend (src/secure/env.ts checks the core ones).
 * Every key here is optional: without OPENAI_API_KEY the chat answers with the helpline only, without a voice key
 * the reply is not read out, and so on. Names match the reference chatbot so its code reads them unchanged.
 */
import "dotenv/config";
import { z } from "zod";

const blank = (value: unknown) => (value === "" ? undefined : value);
const text = () => z.preprocess(blank, z.string().optional());

const schema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.string().default("8000"),
  // Optional: how much the chatbot logs ("info" shows each reply's timings). Unset: warn in production
  LOG_LEVEL: z.preprocess(blank, z.enum(["error", "warn", "info", "http", "debug"]).optional()),
  // Seals the voice-service keys saved from admin → Service Keys (AES-256-GCM); the backend's own encryption key
  ACCESS_TOKEN_SECRET: z.string().default(process.env.DATA_ENCRYPTION_KEY || ""),

  // OpenAI: the chat's answers, AI Training search, translations and (optionally) the spoken call
  // Off (the default): nothing is sent to OpenAI, even with a key set; the chat answers in the website's fixed words
  // (modules/chat/chat.siteAnswers.ts). "on" with OPENAI_API_KEY: the AI answers, and the spoken call is possible
  CHATBOT_AI: z.preprocess(blank, z.enum(["on", "off"]).default("off")),
  OPENAI_API_KEY: text(),
  OPENAI_MODEL: z.preprocess(blank, z.string().default("gpt-4o-mini")),
  OPENAI_TTS_MODEL: z.preprocess(blank, z.string().default("gpt-4o-mini-tts")),
  OPENAI_TTS_VOICE: z.preprocess(blank, z.string().default("marin")),
  OPENAI_REALTIME_MODEL: z.preprocess(blank, z.string().default("gpt-realtime-mini")),
  OPENAI_REALTIME_VOICE: z.preprocess(blank, z.string().default("marin")),
  OPENAI_TRANSCRIBE_MODEL: z.preprocess(blank, z.string().default("gpt-4o-mini-transcribe")),
  GEMINI_API_KEY: text(),

  // Sarvam AI: Bulbul (text-to-speech) and Saarika (speech-to-text) in Hindi and other Indian languages
  SARVAM_API_KEY: text(),
  SARVAM_TTS_MODEL: z.preprocess(blank, z.string().default("bulbul:v4-flash")),
  SARVAM_TTS_SPEAKER: z.preprocess(blank, z.string().default("sanchita_hi_ads_formal")),
  SARVAM_TTS_LANGUAGE: z.preprocess(blank, z.string().default("hi-IN")),
  SARVAM_TTS_PACE: z.preprocess(blank, z.coerce.number().default(1)),
  SARVAM_TTS_PITCH: z.preprocess(blank, z.coerce.number().optional()),
  SARVAM_TTS_LOUDNESS: z.preprocess(blank, z.coerce.number().optional()),
  SARVAM_TTS_TEMPERATURE: z.preprocess(blank, z.coerce.number().optional()),
  SARVAM_TTS_SAMPLE_RATE: z.preprocess(blank, z.coerce.number().default(24000)),
  SARVAM_STT_MODEL: z.preprocess(blank, z.string().default("saarika:v2.5")),

  // Which service speaks the bot's replies; the others take over when it is not set up or fails
  TTS_PROVIDER: z.preprocess(blank, z.enum(["sarvam", "elevenlabs", "cartesia"]).default("sarvam")),
  CARTESIA_API_KEY: text(),
  CARTESIA_ADMIN_KEY: text(),
  CARTESIA_VOICE_ID: z.preprocess(blank, z.string().default("")),
  CARTESIA_MODEL: z.preprocess(blank, z.string().default("sonic-3.6")),
  CARTESIA_BASE_URL: z.preprocess(blank, z.string().default("https://api.cartesia.ai")),
  CARTESIA_VERSION: z.preprocess(blank, z.string().default("2026-08-14")),
  CARTESIA_SAMPLE_RATE: z.preprocess(blank, z.coerce.number().int().default(24000)),
  CARTESIA_SPEED: z.preprocess(blank, z.coerce.number().default(1)),
  CARTESIA_CONCURRENCY: z.preprocess(blank, z.coerce.number().int().min(1).default(2)),
  CARTESIA_MONTHLY_CREDITS: z.preprocess(blank, z.coerce.number().int().min(1).default(20000)),
  ELEVENLABS_API_KEY: text(),
  ELEVENLABS_VOICE_ID: z.preprocess(blank, z.string().default("1Z7Y8o9cvUeWq8oLKgMY")),
  ELEVENLABS_MODEL: z.preprocess(blank, z.string().default("eleven_v4_turbo")),
  ELEVENLABS_STABILITY: z.preprocess(blank, z.coerce.number().default(0.5)),
  ELEVENLABS_SIMILARITY: z.preprocess(blank, z.coerce.number().default(0.75)),
  ELEVENLABS_STYLE: z.preprocess(blank, z.coerce.number().default(0)),
  ELEVENLABS_SPEED: z.preprocess(blank, z.coerce.number().default(1)),
  ELEVENLABS_LANGUAGE: z.preprocess(blank, z.string().default("hi")),
  ELEVENLABS_CONCURRENCY: z.preprocess(blank, z.coerce.number().int().min(1).default(3)),

  // Deepgram Nova-3: hears the visitor in a spoken call ("multi": Hindi, English and Hinglish mixed)
  DEEPGRAM_API_KEY: text(),
  DEEPGRAM_STT_MODEL: z.preprocess(blank, z.string().default("nova-3")),
  DEEPGRAM_STT_LANGUAGE: z.preprocess(blank, z.string().default("multi")),
  DEEPGRAM_ENDPOINTING_MS: z.preprocess(blank, z.coerce.number().default(600)),

  // The spoken call: "pipeline" = Deepgram hears, OpenAI thinks, Sarvam speaks; "realtime" = OpenAI Realtime alone
  CALL_ENGINE: z.preprocess(blank, z.enum(["pipeline", "realtime"]).default("pipeline")),
  CALLING_RECORD: z.preprocess(blank, z.enum(["true", "false"]).default("true")),
  CALLING_SECRET_KEY: text(),

  // Website origins allowed to use /api/v1/chat (empty = the backend's CORS_ORIGINS)
  ALLOWED_ORIGINS: z.preprocess(blank, z.string().default(process.env.CORS_ORIGINS || "")),

  // Mail (the backend's SMTP settings)
  SMTP_HOST: text(),
  SMTP_PORT: text(),
  SMTP_USER: text(),
  SMTP_PASS: text(),
  SMTP_SECURE: text(),
  FROM_EMAIL: z.preprocess(blank, z.string().optional()).transform((value) => value || process.env.SMTP_FROM || undefined),
  FROM_NAME: z.preprocess(blank, z.string().default("Namo Gange Trust")),

  // The website and the admin, for links in messages
  FRONTEND_URL: z.preprocess(blank, z.string().optional()).transform((value) => value || process.env.WEBSITE_URL || undefined),
  LIVE_SITE_URL: z.preprocess(blank, z.string().optional()).transform((value) => value || process.env.WEBSITE_URL || undefined),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  throw new Error("Invalid chatbot environment: " + parsed.error.issues.map((issue) => issue.path.join(".")).join(", "));
}

export const env = { ...parsed.data, OPENAI_API_KEY: parsed.data.CHATBOT_AI === "on" ? parsed.data.OPENAI_API_KEY : undefined };
