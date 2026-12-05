import "server-only";
import {
  SYNTHETIC_VISION_SYSTEM_PROMPT,
  SYNTHETIC_VISION_USER_PROMPT,
  parseSyntheticVisionText,
} from "../vision-schema";
import type { SyntheticVisionRead } from "../types";

/**
 * NVIDIA NIM multimodal vision provider (fallback) for synthetic-index
 * charts. See openai.ts's header in this same directory for why this is an
 * independent file rather than a shared call into
 * `src/lib/rex/vision-providers/nvidia.ts`. Reuses the same env vars as the
 * Forex adapter (NVIDIA_API_KEY, NVIDIA_VISION_MODEL).
 */

const ENDPOINT = "https://integrate.api.nvidia.com/v1/chat/completions";

export function isNvidiaConfigured(): boolean {
  return !!process.env.NVIDIA_API_KEY;
}

export async function readSyntheticChartWithNvidia(
  base64: string,
  mediaType: string
): Promise<SyntheticVisionRead | null> {
  const apiKey = process.env.NVIDIA_API_KEY;
  if (!apiKey) return null;
  const model = process.env.NVIDIA_VISION_MODEL || "meta/llama-3.2-11b-vision-instruct";

  // Last-resort fallback: bound the wait so a slow NIM generation can't hang
  // the request (Gemini + Mistral are tried first).
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 75_000);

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
        max_tokens: 2500,
        temperature: 0.2,
        messages: [
          { role: "system", content: SYNTHETIC_VISION_SYSTEM_PROMPT },
          {
            role: "user",
            content: [
              { type: "text", text: SYNTHETIC_VISION_USER_PROMPT },
              { type: "image_url", image_url: { url: `data:${mediaType};base64,${base64}` } },
            ],
          },
        ],
      }),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`NVIDIA synthetic vision HTTP ${res.status}: ${body.slice(0, 300)}`);
    }

    const json = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const content = json.choices?.[0]?.message?.content;
    if (!content) throw new Error("NVIDIA synthetic vision returned no content");

    return parseSyntheticVisionText(content);
  } finally {
    clearTimeout(timeout);
  }
}
