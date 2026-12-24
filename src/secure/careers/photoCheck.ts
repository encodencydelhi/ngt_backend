import { log } from "../log.ts";
import sharp from "sharp";
import { recordOpenAIUsage, checkOpenAIBudget } from "../openaiBudget.ts";
import { isReasoningModel } from "../openaiModels.ts";
import { runtimeEnv } from "../runtimeSettings.ts";
import { careersModels } from "./openai.ts";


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

  const apiKey = runtimeEnv("OPENAI_API_KEY");
  if (!apiKey) return { allowed: true, checked: false, jpeg };
  try {
    // A yes/no look at one small image: the fast model with little reasoning is enough
    const model = careersModels.fast();
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        response_format: { type: "json_object" },
        ...(isReasoningModel(model) ? { reasoning_effort: "low" } : {}),
        max_completion_tokens: 1500,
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
    const body = (await res.json()) as { choices?: { message?: { content?: string } }[]; usage?: { prompt_tokens: number; completion_tokens: number; prompt_tokens_details?: { cached_tokens?: number } } };
    // Every answer costs tokens, a refusal too, so it is counted before the verdict is read
    const usage = body.usage ?? { prompt_tokens: 200, completion_tokens: 50 };
    await recordOpenAIUsage(model, usage.prompt_tokens, usage.completion_tokens, "careers-photo", usage.prompt_tokens_details?.cached_tokens ?? 0);
    // An empty or cut-off answer is not a verdict: the photo is kept, marked unchecked, never refused for it
    const content = body.choices?.[0]?.message?.content;
    if (!content) throw new Error("Empty response from OpenAI");
    const verdict = JSON.parse(content) as Record<string, unknown>;
    if (verdict.isSafe !== true) return { allowed: false, checked: true, error: "This photo cannot be used. Please upload a respectful, professional portrait photo." };
    if (verdict.isPerson !== true) return { allowed: false, checked: true, error: "Please upload a photo of yourself. Only a clear photo of a person is allowed." };
    if (verdict.isBlurry === true) return { allowed: false, checked: true, error: "That photo looks blurry or unclear. Please upload a clear, sharp photo of your face." };
    return { allowed: true, checked: true, jpeg };
  } catch (error) {
    log.warn(`[careers] Photo check unavailable: ${error instanceof Error ? error.message : String(error)}`);
    return { allowed: true, checked: false, jpeg };
  }
}
