import "server-only";
import {
  VISION_SYSTEM_PROMPT,
  VISION_USER_PROMPT,
  parseVisionText,
  type VisionChartRead,
} from "./schema";

/**
 * Cloudflare Workers AI multimodal vision provider (secondary/free-tier
 * fallback alongside Gemini). Uses the REST "Run Model" API directly (no SDK
 * dependency) against `@cf/meta/llama-3.2-11b-vision-instruct` by default —
 * confirmed current (non-deprecated) and confirmed included in Workers AI's
 * free daily Neuron allocation (10,000 neurons/day, no paid plan required) as
 * of this integration. The image is sent as a base64 data-URI string in a
 * top-level `image` field — Cloudflare's vision models do NOT use the
 * OpenAI-style `image_url` content block. Credentials are read from the
 * server environment only and are never logged.
 *
 * max_tokens is set well above this model's 256-token default: Cloudflare
 * documents no upper limit (only the 128k-token context window), and the
 * full VisionChartRead payload is large. NOTE: Cloudflare's JSON Mode
 * (`response_format`) is NOT used here — verified against Cloudflare's own
 * supported-models list, which does not include this (or any vision) model,
 * so the shared VISION_SYSTEM_PROMPT's own "respond with ONLY a single JSON
 * object" instruction plus this file's tolerant `extractJson()` brace-
 * finding is the only enforcement available for this provider.
 */

export function isCloudflareConfigured(): boolean {
  return !!process.env.CLOUDFLARE_ACCOUNT_ID && !!process.env.CLOUDFLARE_API_TOKEN;
}

export async function readChartWithCloudflare(
  base64: string,
  mediaType: string
): Promise<VisionChartRead | null> {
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
          { role: "system", content: VISION_SYSTEM_PROMPT },
          { role: "user", content: VISION_USER_PROMPT },
        ],
        image: `data:${mediaType};base64,${base64}`,
        max_tokens: 8192,
        temperature: 0.2,
      }),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`Cloudflare vision HTTP ${res.status}: ${body.slice(0, 300)}`);
    }

    const json = (await res.json()) as {
      success?: boolean;
      errors?: { code?: number; message?: string }[];
      result?: { response?: string };
      response?: string;
    };

    if (json.success === false) {
      const detail = json.errors?.map((e) => e.message).filter(Boolean).join("; ");
      throw new Error(`Cloudflare vision API error${detail ? `: ${detail}` : ""}`);
    }

    const content = json.result?.response ?? json.response;
    if (!content) throw new Error("Cloudflare vision returned no content");

    return parseVisionText(content);
  } finally {
    clearTimeout(timeout);
  }
}
