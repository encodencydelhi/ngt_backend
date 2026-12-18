import { log } from "../log.ts";
import sharp from "sharp";
import { recordOpenAIUsage, checkOpenAIBudget } from "../openaiBudget.ts";

/*
 * Candidate profile photos. Every photo is decoded and re-encoded with sharp, so only real image pixels are stored
 * (no metadata, location data or hidden payloads). OpenAI then checks it is a safe, clear photo of a person.
 * Changes from Moksha Voyage: no Gemini; nothing is inferred about the person (no gender guess from a face);
 * when OpenAI cannot be reached the photo is kept but marked unchecked for staff, never silently passed as checked.
 */

export interface PhotoCheck {
  allowed: boolean;
  checked: boolean;
  error?: string;
  jpeg?: Buffer;
}

const SYSTEM = `You check candidate profile photos for a charitable trust's job applications. Decide:
1. isSafe: false if there is any nudity, partial nudity, underwear, sexual or obscene content, violence or gore.
2. isPerson: true only if it is a real photo of a human face or portrait (not an animal, object, landscape, cartoon, document, meme or graphic).
3. isBlurry: true only if the face is too blurry, dark or pixelated to recognise (a slightly soft phone photo is fine).
Return JSON: {"isSafe": boolean, "isPerson": boolean, "isBlurry": boolean}`;

export async function checkCandidatePhoto(buffer: Buffer): Promise<PhotoCheck> {
  let jpeg: Buffer;
  try {
    const image = sharp(buffer, { limitInputPixels: 40_000_000, failOn: "error" });
    const meta = await image.metadata();
    if (!meta.width || !meta.height || meta.width < 120 || meta.height < 120) {
      return { allowed: false, checked: true, error: "Please upload a clearer photo (at least 120 × 120 pixels)." };
    }
    jpeg = await image.rotate().resize(800, 800, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
  } catch {
    return { allowed: false, checked: true, error: "That file is not a readable photo. Please upload a JPG, PNG or WEBP photo." };
  }

  const budgetCheck = await checkOpenAIBudget("careers-photo", { dailyCostUsd: 5, monthlyCostUsd: 100 });
  if (!budgetCheck.allowed) {
    log.warn(`[careers] OpenAI budget exceeded: ${budgetCheck.reason}`);
    return { allowed: true, checked: false, jpeg };
  }

  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) return { allowed: true, checked: false, jpeg };
  try {
    const model = process.env.OPENAI_MODEL?.trim() || "gpt-6.2-sol";
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: SYSTEM },
          { role: "user", content: [
            { type: "text", text: "Check this candidate profile photo." },
            { type: "image_url", image_url: { url: "data:image/jpeg;base64," + jpeg.toString("base64"), detail: "low" } },
          ] },
        ],
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`OpenAI answered ${res.status}`);
    const body = (await res.json()) as { choices?: { message?: { content?: string } }[]; usage?: { prompt_tokens: number; completion_tokens: number } };
    const verdict = JSON.parse(body.choices?.[0]?.message?.content || "{}") as Record<string, unknown>;
    if (verdict.isSafe !== true) return { allowed: false, checked: true, error: "This photo cannot be used. Please upload a respectful, professional portrait photo." };
    if (verdict.isPerson !== true) return { allowed: false, checked: true, error: "Please upload a photo of yourself. Only a clear photo of a person is allowed." };
    if (verdict.isBlurry === true) return { allowed: false, checked: true, error: "That photo looks blurry or unclear. Please upload a clear, sharp photo of your face." };

    const usage = body.usage ?? { prompt_tokens: 200, completion_tokens: 50 };
    await recordOpenAIUsage(model, usage.prompt_tokens, usage.completion_tokens, "careers-photo");

    return { allowed: true, checked: true, jpeg };
  } catch (error) {
    log.warn(`[careers] Photo check unavailable: ${error instanceof Error ? error.message : String(error)}`);
    return { allowed: true, checked: false, jpeg };
  }
}
