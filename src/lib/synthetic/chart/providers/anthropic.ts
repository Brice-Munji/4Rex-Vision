import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { SYNTHETIC_VISION_SYSTEM_PROMPT, SYNTHETIC_VISION_USER_PROMPT, parseSyntheticVisionText } from "../vision-schema";
import type { SyntheticVisionRead } from "../types";

/**
 * Anthropic Claude multimodal vision provider (tertiary fallback) for
 * synthetic-index charts. See openai.ts's header in this same directory for
 * why this is an independent file rather than a shared call into
 * `src/lib/rex/vision-providers/anthropic.ts`. Reuses the same env var as
 * the Forex adapter (ANTHROPIC_API_KEY) for the API key — a shared account
 * credential, not Forex-specific. The model override env var is
 * deliberately NOT shared (Forex's is named `REX_VISION_MODEL`, a
 * Rex-specific name baked into that adapter) — this adapter reads its own
 * `SYNTHETIC_VISION_MODEL`, falling back to the same default model.
 */

export function isAnthropicConfigured(): boolean {
  return !!process.env.ANTHROPIC_API_KEY;
}

export async function readSyntheticChartWithAnthropic(
  base64: string,
  mediaType: "image/png" | "image/jpeg" | "image/webp"
): Promise<SyntheticVisionRead | null> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return null;
  const model = process.env.SYNTHETIC_VISION_MODEL || "claude-opus-4-8";

  const client = new Anthropic({ apiKey });
  const response = await client.messages.create({
    model,
    max_tokens: 4000,
    system: SYNTHETIC_VISION_SYSTEM_PROMPT,
    messages: [
      {
        role: "user",
        content: [
          {
            type: "image",
            source: { type: "base64", media_type: mediaType, data: base64 },
          },
          { type: "text", text: SYNTHETIC_VISION_USER_PROMPT },
        ],
      },
    ],
  });

  if (response.stop_reason === "refusal") return null;
  const textBlock = response.content.find((b) => b.type === "text");
  if (!textBlock || textBlock.type !== "text") return null;

  return parseSyntheticVisionText(textBlock.text);
}
