import "server-only";
import {
  VISION_SYSTEM_PROMPT,
  VISION_USER_PROMPT,
  parseVisionText,
  type VisionChartRead,
} from "./schema";

/**
 * Google Gemini 2.5 Flash multimodal vision provider.
 * Uses the Generative Language REST API directly (no SDK dependency). The image
 * is sent inline (base64); JSON output is requested via responseMimeType. The
 * API key is read from the server environment only.
 *
 * thinkingConfig.thinkingBudget is explicitly disabled: Gemini 2.5 Flash has
 * "thinking" enabled by default and, for a non-trivial task like this one,
 * commonly spends 90-98% of maxOutputTokens on invisible reasoning before it
 * ever emits the JSON answer — at the previous 4000-token ceiling with no
 * thinking budget set, that could leave as few as ~80-400 tokens for the
 * actual (large) VisionChartRead payload, truncating it before the JSON
 * object even closes. Mirrors the fix already applied to the Synthetic
 * pipeline's Gemini adapter (src/lib/synthetic/chart/providers/gemini.ts).
 */

export function isGeminiConfigured(): boolean {
  return !!process.env.GEMINI_API_KEY;
}

export async function readChartWithGemini(
  base64: string,
  mediaType: string
): Promise<VisionChartRead | null> {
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
        systemInstruction: { parts: [{ text: VISION_SYSTEM_PROMPT }] },
        contents: [
          {
            role: "user",
            parts: [
              { text: VISION_USER_PROMPT },
              { inline_data: { mime_type: mediaType, data: base64 } },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.2,
          // Disable thinking so the full output budget goes to the structured
          // JSON answer, never truncating it mid-object — see header above.
          thinkingConfig: { thinkingBudget: 0 },
          maxOutputTokens: 8192,
          responseMimeType: "application/json",
        },
      }),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`Gemini vision HTTP ${res.status}: ${body.slice(0, 300)}`);
    }

    const json = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
    };
    const candidate = json.candidates?.[0];
    const text = candidate?.content?.parts?.map((p) => p.text ?? "").join("");
    if (!text) {
      throw new Error(
        `Gemini vision returned no content (finishReason=${candidate?.finishReason ?? "unknown"})`
      );
    }

    return parseVisionText(text);
  } finally {
    clearTimeout(timeout);
  }
}
