import { env } from "../../config/env.ts";
import { logger } from "../../utils/logger.ts";
import dotenv from "dotenv";
dotenv.config();

export interface ContentSafetyResult {
  safe: boolean;
  reason?: string;
  category?: "nudity" | "nsfw" | "violence" | "hate" | "spam" | "blur" | "other";
}

/**
 * Moderate text comments, titles, notes, and messages:
 * Prevents vulgarity, offensive/abusive language, insults, hate speech, or inappropriate text.
 */
export async function moderateTextContent(text: string): Promise<ContentSafetyResult> {
  const trimmed = text?.trim();
  if (!trimmed) return { safe: true };

  // Fast-path keyword guard (Hindi, Hinglish, English abusive words)
  const abusivePatterns = [
    /\b(nude|sex|porn|xxx|boobs|penis|vagina|bitch|bastard|asshole|motherfucker)\b/i,
    /\b(chutiya|bhenchod|madarchod|gandu|harami|bhosdike|lund|choot|randi|saale|kamina)\b/i,
  ];

  for (const regex of abusivePatterns) {
    if (regex.test(trimmed)) {
      return {
        safe: false,
        reason: "Vulgar or abusive language detected. Please maintain sanctity and respect.",
        category: "hate",
      };
    }
  }

  // OpenAI Moderation API for deeper text analysis
  const apiKey = env.OPENAI_API_KEY;
  if (!apiKey) return { safe: true };

  try {
    const res = await fetch("https://api.openai.com/v1/moderations", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ input: trimmed }),
      signal: AbortSignal.timeout(6000),
    });

    if (res.ok) {
      const data = (await res.json()) as any;
      const result = data.results?.[0];
      if (result?.flagged) {
        return {
          safe: false,
          reason: "Inappropriate or offensive text content detected.",
          category: "hate",
        };
      }
    }
  } catch (err: any) {
    logger.warn("Text moderation API warning:", err.message);
  }

  return { safe: true };
}

const imagePolicy = [
  "Moderate uploads for Namo Gange Trust, a funeral, repatriation and sacred-rituals services company.",
  "Allow respectful, non-graphic funeral processions, cremation and memorial ceremonies, flowers, coffins, and covered or shrouded bodies.",
  "Death, grief, somber imagery, the presence of fire during a ritual, and cultural sensitivity alone are not reasons to reject an image.",
  "Reject visible nudity or sexual material, graphic injury or gore, hate imagery, and clearly obscene gestures or material.",
  "Ordinary logos, transparent graphics, documents, monochrome icons and line art are valid.",
  "Base the classification on visible content. For a rejection, name the visible harm.",
  'Return JSON with keys "safe" (boolean), "category" ("clean", "nudity", "nsfw", "violence", "hate", "obscene" or "blur"), and "rejectReason" (string).',
].join("\n");

function readImageDecision(content: string): ContentSafetyResult | undefined {
  const decision = JSON.parse(content.replace(/^```(?:json)?\s*|\s*```$/gi, "").trim());
  if (decision?.safe === true || decision?.category === "blur") return { safe: true };
  if (decision?.safe !== false) return undefined;

  const category = decision.category === "obscene" ? "nsfw" : decision.category;
  if (!["nudity", "nsfw", "violence", "hate"].includes(category)) return undefined;

  return {
    safe: false,
    reason:
      (typeof decision.rejectReason === "string" && decision.rejectReason.trim()) ||
      "Inappropriate image detected. Upload rejected.",
    category,
  };
}

/** Moderate image content before storage, with a backup when the first provider gives no decision. */
export async function moderateUploadedImage(
  buffer: Buffer,
  mimetype: string
): Promise<ContentSafetyResult> {
  if (!mimetype.startsWith("image/")) {
    return { safe: true }; // non-image files handled by magic byte signatures
  }

  const apiKey = env.OPENAI_API_KEY;
  if (apiKey) {
    try {
      const base64 = buffer.toString("base64");
      const dataUri = `data:${mimetype};base64,${base64}`;

      const response = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: "gpt-4o-mini",
          temperature: 0.1,
          messages: [
            {
              role: "system",
              content: imagePolicy,
            },
            {
              role: "user",
              content: [
                {
                  type: "text",
                  text: "Classify this image using the upload policy.",
                },
                {
                  type: "image_url",
                  image_url: { url: dataUri, detail: "low" },
                },
              ],
            },
          ],
          response_format: { type: "json_object" },
        }),
        signal: AbortSignal.timeout(10000),
      });

      if (response.ok) {
        const data = (await response.json()) as any;
        const content = data.choices?.[0]?.message?.content;
        if (typeof content === "string") {
          const decision = readImageDecision(content);
          if (decision) return decision;
        }
      }
    } catch (err: any) {
      logger.warn("Image moderation warning (OpenAI):", err.message);
    }
  }

  // Backup: Gemini, when OpenAI is unavailable or gave no answer
  const geminiKey = process.env.GEMINI_API_KEY;
  if (geminiKey) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${geminiKey}`;
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: imagePolicy },
                { inline_data: { mime_type: mimetype, data: buffer.toString("base64") } },
              ],
            },
          ],
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (response.ok) {
        const resData = (await response.json()) as any;
        const text = resData.candidates?.[0]?.content?.parts?.[0]?.text;
        if (typeof text === "string") {
          const decision = readImageDecision(text);
          if (decision) return decision;
        }
      }
    } catch (err: any) {
      logger.warn("Image moderation warning (Gemini):", err.message);
    }
  }

  return { safe: true };
}

