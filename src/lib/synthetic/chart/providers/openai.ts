import "server-only";
import {
  SYNTHETIC_VISION_SYSTEM_PROMPT,
  SYNTHETIC_VISION_USER_PROMPT,
  parseSyntheticVisionText,
} from "../vision-schema";
import type { SyntheticVisionRead } from "../types";

/**
 * OpenAI GPT-4o / GPT-4.1 multimodal vision provider for synthetic-index
 * charts. Deliberately a SEPARATE file from `src/lib/rex/vision-providers/
 * openai.ts`, not a shared/parameterized call into it — the Sprint 0
 * architecture spec expected the Forex adapter files to be reusable
 * unmodified ("the provider HTTP adapters themselves have no Forex-specific
 * content"), but direct inspection this sprint found that claim inaccurate:
 * `readChartWithOpenAI()` imports Forex's VISION_SYSTEM_PROMPT/
 * parseVisionText as fixed module-level constants, not as parameters, so
 * calling it unmodified would inject the FOREX prompt into a synthetic
 * read. Reusing it would have silently violated "keep synthetic prompts
 * separate from Forex prompts." This file mirrors the Forex adapter's HTTP
 * mechanics (same endpoint, same request shape, same env vars — there is no
 * reason to require separate API keys/model overrides for the same
 * provider account) while pointing at the synthetic prompt/schema instead.
 * Reuses the SAME env vars as the Forex adapter (OPENAI_API_KEY,
 * OPENAI_VISION_MODEL) — one configured OpenAI account/model serves both
 * markets; there is no indication a different model is wanted for
 * synthetic reads, and introducing a second set of env vars for no
 * behavioral difference would be unnecessary configuration surface.
 */

const ENDPOINT = "https://api.openai.com/v1/chat/completions";

export function isOpenAIConfigured(): boolean {
  return !!process.env.OPENAI_API_KEY;
}

export async function readSyntheticChartWithOpenAI(
  base64: string,
  mediaType: string
): Promise<SyntheticVisionRead | null> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return null;
  const model = process.env.OPENAI_VISION_MODEL || "gpt-4o";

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
              {
                type: "image_url",
                image_url: {
                  url: `data:${mediaType};base64,${base64}`,
                  detail: "high",
                },
              },
            ],
          },
        ],
      }),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`OpenAI synthetic vision HTTP ${res.status}: ${body.slice(0, 300)}`);
    }

    const json = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const content = json.choices?.[0]?.message?.content;
    if (!content) throw new Error("OpenAI synthetic vision returned no content");

    return parseSyntheticVisionText(content);
  } finally {
    clearTimeout(timeout);
  }
}
