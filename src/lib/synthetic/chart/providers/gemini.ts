import "server-only";
import {
  SYNTHETIC_VISION_SYSTEM_PROMPT,
  SYNTHETIC_VISION_USER_PROMPT,
  parseSyntheticVisionText,
} from "../vision-schema";
import type { SyntheticVisionRead } from "../types";

/**
 * Google Gemini 2.5 Flash multimodal vision provider for synthetic-index
 * charts. See openai.ts's header in this same directory for why this is an
 * independent file rather than a shared call into
 * `src/lib/rex/vision-providers/gemini.ts` — same reasoning applies here.
 * Reuses the same env vars as the Forex adapter (GEMINI_API_KEY,
 * GEMINI_VISION_MODEL).
 */

export function isGeminiConfigured(): boolean {
  return !!process.env.GEMINI_API_KEY;
}

export async function readSyntheticChartWithGemini(
  base64: string,
  mediaType: string
): Promise<SyntheticVisionRead | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  const model = process.env.GEMINI_VISION_MODEL || "gemini-2.5-flash";
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60_000);

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYNTHETIC_VISION_SYSTEM_PROMPT }] },
        contents: [
          {
            role: "user",
            parts: [
              { text: SYNTHETIC_VISION_USER_PROMPT },
              { inline_data: { mime_type: mediaType, data: base64 } },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.2,
          // Same reasoning as the Forex adapter: disable thinking so the
          // full output budget goes to the structured JSON answer, never
          // truncating it mid-array.
          thinkingConfig: { thinkingBudget: 0 },
          maxOutputTokens: 8192,
          responseMimeType: "application/json",
        },
      }),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`Gemini synthetic vision HTTP ${res.status}: ${body.slice(0, 300)}`);
    }

    const json = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
    };
    const candidate = json.candidates?.[0];
    const text = candidate?.content?.parts?.map((p) => p.text ?? "").join("");
    if (!text) {
      throw new Error(
        `Gemini synthetic vision returned no content (finishReason=${candidate?.finishReason ?? "unknown"})`
      );
    }
    return parseSyntheticVisionText(text);
  } finally {
    clearTimeout(timeout);
  }
}
