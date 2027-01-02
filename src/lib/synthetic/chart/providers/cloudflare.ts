import "server-only";
import {
  SYNTHETIC_VISION_SYSTEM_PROMPT,
  SYNTHETIC_VISION_USER_PROMPT,
  parseSyntheticVisionText,
} from "../vision-schema";
import type { SyntheticVisionRead } from "../types";

/**
 * Cloudflare Workers AI multimodal vision provider for synthetic-index
 * charts. Deliberately a SEPARATE file from `src/lib/rex/vision-providers/
 * cloudflare.ts`, not a shared/parameterized call into it — see openai.ts's
 * header in this same directory for why (the Forex adapter imports Forex's
 * own prompt/parse function as fixed module-level constants, so reusing it
 * unmodified would inject the Forex prompt into a synthetic read). This file
 * mirrors the Forex Cloudflare adapter's HTTP mechanics (same endpoint, same
 * request shape — `image` as a base64 data-URI string, NOT an OpenAI-style
 * image_url content block — same env vars) while pointing at the synthetic
 * prompt/schema instead. Reuses the SAME env vars as the Forex adapter
 * (CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN, CLOUDFLARE_AI_MODEL) — one
 * configured Cloudflare account/model serves both markets.
 *
 * max_tokens matches the Forex Cloudflare adapter's reasoning: no documented
 * upper limit (only the 128k context window), raised for truncation safety
 * margin. Cloudflare's JSON Mode is not used (not supported for this/any
 * vision model — see the Forex adapter's header for how this was verified).
 */

export function isCloudflareConfigured(): boolean {
  return !!process.env.CLOUDFLARE_ACCOUNT_ID && !!process.env.CLOUDFLARE_API_TOKEN;
}

export async function readSyntheticChartWithCloudflare(
  base64: string,
  mediaType: string
): Promise<SyntheticVisionRead | null> {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const apiToken = process.env.CLOUDFLARE_API_TOKEN;
  if (!accountId || !apiToken) return null;
  const model = process.env.CLOUDFLARE_AI_MODEL || "@cf/meta/llama-3.2-11b-vision-instruct";
  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${model}`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60_000);

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiToken}`,
      },
      body: JSON.stringify({
        messages: [
          { role: "system", content: SYNTHETIC_VISION_SYSTEM_PROMPT },
          { role: "user", content: SYNTHETIC_VISION_USER_PROMPT },
        ],
        image: `data:${mediaType};base64,${base64}`,
        max_tokens: 8192,
        temperature: 0.2,
      }),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`Cloudflare synthetic vision HTTP ${res.status}: ${body.slice(0, 300)}`);
    }

    const json = (await res.json()) as {
      success?: boolean;
      errors?: { code?: number; message?: string }[];
      result?: { response?: string };
      response?: string;
    };

    if (json.success === false) {
      const detail = json.errors?.map((e) => e.message).filter(Boolean).join("; ");
      throw new Error(`Cloudflare synthetic vision API error${detail ? `: ${detail}` : ""}`);
    }

    const content = json.result?.response ?? json.response;
    if (!content) throw new Error("Cloudflare synthetic vision returned no content");

    return parseSyntheticVisionText(content);
  } finally {
    clearTimeout(timeout);
  }
}
