import "server-only";
import {
  SYNTHETIC_VISION_SYSTEM_PROMPT,
  SYNTHETIC_VISION_USER_PROMPT,
  parseSyntheticVisionText,
} from "../vision-schema";
import type { SyntheticVisionRead } from "../types";

/**
 * Mistral multimodal vision provider (fallback) for synthetic-index charts.
 * See openai.ts's header in this same directory for why this is an
 * independent file rather than a shared call into
 * `src/lib/rex/vision-providers/mistral.ts`. Reuses the same env vars as
 * the Forex adapter (MISTRAL_API_KEY, MISTRAL_VISION_MODEL).
 */

const ENDPOINT = "https://api.mistral.ai/v1/chat/completions";

export function isMistralConfigured(): boolean {
  return !!process.env.MISTRAL_API_KEY;
}

export async function readSyntheticChartWithMistral(
  base64: string,
  mediaType: string
): Promise<SyntheticVisionRead | null> {
  const apiKey = process.env.MISTRAL_API_KEY;
  if (!apiKey) return null;
  const model = process.env.MISTRAL_VISION_MODEL || "mistral-small-latest";

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60_000);

  try {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        max_tokens: 4000,
        temperature: 0.2,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: SYNTHETIC_VISION_SYSTEM_PROMPT },
          {
            role: "user",
            content: [
              { type: "text", text: SYNTHETIC_VISION_USER_PROMPT },
              // Mistral accepts image_url as a data-URL string.
              { type: "image_url", image_url: `data:${mediaType};base64,${base64}` },
            ],
          },
        ],
      }),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`Mistral synthetic vision HTTP ${res.status}: ${body.slice(0, 300)}`);
    }

    const json = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const content = json.choices?.[0]?.message?.content;
    if (!content) throw new Error("Mistral synthetic vision returned no content");

    return parseSyntheticVisionText(content);
  } finally {
    clearTimeout(timeout);
  }
}
