import "server-only";
import { createHash } from "crypto";
import { isOpenAIConfigured, readSyntheticChartWithOpenAI } from "./openai";
import { isGeminiConfigured, readSyntheticChartWithGemini } from "./gemini";
import { isCloudflareConfigured, readSyntheticChartWithCloudflare } from "./cloudflare";
import { isMistralConfigured, readSyntheticChartWithMistral } from "./mistral";
import { isNvidiaConfigured, readSyntheticChartWithNvidia } from "./nvidia";
import { isAnthropicConfigured, readSyntheticChartWithAnthropic } from "./anthropic";
import type { SyntheticVisionProviderName, SyntheticVisionRead } from "../types";

/**
 * Provider orchestration for synthetic-index chart reads. Parallel to
 * `src/lib/rex/vision-providers/index.ts` in SHAPE (priority-ordered
 * sequential fallback, per-provider cooldown on 429/5xx, "usable read"
 * skip-and-continue) but an independent implementation, not an import —
 * see providers/openai.ts's header for why the Forex orchestration/adapter
 * layer could not be reused unmodified despite the Sprint 0 architecture
 * spec's expectation that it could (the adapters hardcode the Forex
 * prompt/parse function as fixed imports, not parameters).
 *
 * This module intentionally exposes TWO layers:
 *   - `runSyntheticProviderChain()` — the pure fallback/cooldown ORCHESTRATION
 *     LOGIC, parameterized over an explicit provider list and an optional
 *     cooldown map. This is what's unit-tested (see __tests__/providers.
 *     test.ts) with small fake providers — no network, no fetch stubbing
 *     needed for cooldown/fallback/all-fail behavior.
 *   - `analyzeSyntheticChartImage()` — the real, production entry point:
 *     calls `runSyntheticProviderChain()` with the 5 REAL adapters above
 *     and the shared, module-level cooldown map, mirroring Forex's
 *     `analyzeChartImage()` exactly for production behavior/parity.
 */

export type SyntheticMediaType = "image/png" | "image/jpeg" | "image/webp";

export interface SyntheticVisionProvider {
  name: SyntheticVisionProviderName;
  configured: () => boolean;
  read: (base64: string, mediaType: SyntheticMediaType) => Promise<SyntheticVisionRead | null>;
}

/** Same priority order as the Forex pipeline, for the same reasons: Gemini
 *  is the primary and Cloudflare Workers AI is the secondary/fallback (both
 *  have a free tier with no paid key required), OpenAI/Mistral/NVIDIA are
 *  OpenAI-compatible fallbacks for installs with those (paid) keys already
 *  configured, and Anthropic is the final fallback. Only providers with a
 *  configured API key/credential participate. */
const REAL_PROVIDERS: SyntheticVisionProvider[] = [
  { name: "gemini", configured: isGeminiConfigured, read: readSyntheticChartWithGemini },
  { name: "cloudflare", configured: isCloudflareConfigured, read: readSyntheticChartWithCloudflare },
  { name: "openai", configured: isOpenAIConfigured, read: readSyntheticChartWithOpenAI },
  { name: "mistral", configured: isMistralConfigured, read: readSyntheticChartWithMistral },
  { name: "nvidia", configured: isNvidiaConfigured, read: readSyntheticChartWithNvidia },
  { name: "anthropic", configured: isAnthropicConfigured, read: readSyntheticChartWithAnthropic },
];

export function configuredSyntheticProviders(): SyntheticVisionProviderName[] {
  return REAL_PROVIDERS.filter((p) => p.configured()).map((p) => p.name);
}

export function isSyntheticVisionConfigured(): boolean {
  return REAL_PROVIDERS.some((p) => p.configured());
}

const RATE_LIMIT_COOLDOWN_MS = 60_000; // 429 → back off 60s
const SERVER_ERROR_COOLDOWN_MS = 20_000; // 5xx → back off 20s

/** Shared, module-level cooldown map for the REAL provider chain only —
 *  mirrors the Forex pipeline's process-local, best-effort cooldown
 *  tracking. Tests use their OWN fresh map via runSyntheticProviderChain's
 *  parameter instead of this one, so test runs never pollute each other or
 *  get polluted by it. */
const sharedCooldownUntil = new Map<SyntheticVisionProviderName, number>();

function cooldownFor(message: string): number {
  if (/\b429\b|rate.?limit|too many requests/i.test(message)) return RATE_LIMIT_COOLDOWN_MS;
  if (/\b5\d\d\b|overloaded|unavailable/i.test(message)) return SERVER_ERROR_COOLDOWN_MS;
  return 0;
}

/**
 * Whether a read actually RECOGNIZED the chart. A provider can return a
 * structurally-valid object that recognized nothing (no instrument, no
 * timeframe, no structure) — effectively giving up. Such empty reads are
 * skipped so the next provider gets a chance, exactly mirroring Forex's
 * `isUsableRead()`. A confident "this is not a trading chart" verdict IS
 * usable (definitive), so a genuine non-chart doesn't burn every provider.
 */
function isUsableRead(d: SyntheticVisionRead): boolean {
  if (!d.isTradingChart) return true;
  const hasInstrument = !!d.instrumentRaw;
  const hasTimeframe = d.timeframe !== "Unknown";
  const hasStructure =
    !!d.currentPrice ||
    d.supportLevels.length > 0 ||
    d.resistanceLevels.length > 0 ||
    d.priceStructureNotes.length > 0 ||
    d.candlestickObservations.length > 0;
  return hasInstrument || hasTimeframe || hasStructure;
}

export type SyntheticVisionResult =
  | { status: "ok"; data: SyntheticVisionRead; provider: SyntheticVisionProviderName; imageHash: string }
  | { status: "no-provider" }
  | { status: "unavailable"; error: string };

export interface AnalyzeSyntheticChartImageOptions {
  /** Diagnostic-only correlation id, never affects provider selection. */
  requestId?: string;
  /** Overrides the provider list used (tests only; production code should
   *  never pass this — omit it to get the real 5-provider chain). */
  providers?: SyntheticVisionProvider[];
  /** Overrides the cooldown map used (tests only, for the same reason). */
  cooldownMap?: Map<SyntheticVisionProviderName, number>;
}

/**
 * Pure fallback/cooldown orchestration core. Tries each provider in order,
 * skipping ones in cooldown, stopping at the first usable success, and
 * falling through to the next on failure/empty-read. Never throws.
 */
export async function runSyntheticProviderChain(
  providers: SyntheticVisionProvider[],
  base64: string,
  mediaType: SyntheticMediaType,
  opts: { requestId?: string; cooldownMap?: Map<SyntheticVisionProviderName, number> } = {}
): Promise<SyntheticVisionResult> {
  const active = providers.filter((p) => p.configured());
  if (active.length === 0) return { status: "no-provider" };

  const cooldownMap = opts.cooldownMap ?? new Map<SyntheticVisionProviderName, number>();
  const imageHash = createHash("sha256").update(Buffer.from(base64, "base64")).digest("hex");
  const now = Date.now();
  let lastError = "Synthetic vision providers did not return a valid result.";
  let attempts = 0;

  for (let i = 0; i < active.length; i++) {
    const provider = active[i];

    const until = cooldownMap.get(provider.name) ?? 0;
    if (until > now) {
      // eslint-disable-next-line no-console
      console.warn(`[synthetic.vision] skip ${provider.name} — cooling down for ${Math.ceil((until - now) / 1000)}s`);
      lastError = `${provider.name} is temporarily rate-limited.`;
      continue;
    }

    attempts++;
    const started = Date.now();
    try {
      const data = await provider.read(base64, mediaType);
      if (data && isUsableRead(data)) {
        if (i > 0) {
          // eslint-disable-next-line no-console
          console.warn(`[synthetic.vision] fallback succeeded via ${provider.name} (attempt ${attempts})`);
        }
        // eslint-disable-next-line no-console
        console.info(`[synthetic.vision] analysis ok`, {
          timestamp: new Date().toISOString(),
          requestId: opts.requestId ?? null,
          provider: provider.name,
          imageHash,
        });
        return { status: "ok", data, provider: provider.name, imageHash };
      }
      lastError = data
        ? `${provider.name} recognized nothing usable in the chart.`
        : `${provider.name} returned no usable result.`;
      // eslint-disable-next-line no-console
      console.warn(
        `[synthetic.vision] ${provider.name} ${data ? "recognized nothing usable" : "returned no usable result"} (${Date.now() - started}ms)`
      );
    } catch (err) {
      const aborted = err instanceof Error && err.name === "AbortError";
      const message = aborted ? `${provider.name} timed out` : err instanceof Error ? err.message : `${provider.name} request failed`;
      lastError = message;

      const cd = aborted ? SERVER_ERROR_COOLDOWN_MS : cooldownFor(message);
      if (cd > 0) cooldownMap.set(provider.name, Date.now() + cd);

      // eslint-disable-next-line no-console
      console.error(
        `[synthetic.vision] ${provider.name} failed (${Date.now() - started}ms)${aborted ? " [timeout]" : ""}${cd ? " [cooldown]" : ""}: ${message}`
      );
    }
  }

  // eslint-disable-next-line no-console
  console.error(`[synthetic.vision] all ${active.length} provider(s) unavailable: ${lastError}`);
  return { status: "unavailable", error: lastError };
}

/**
 * Production entry point — the real 5-provider chain with the shared
 * module-level cooldown map. Mirrors Forex's `analyzeChartImage()` exactly.
 */
export async function analyzeSyntheticChartImage(
  base64: string,
  mediaType: SyntheticMediaType,
  opts: AnalyzeSyntheticChartImageOptions = {}
): Promise<SyntheticVisionResult> {
  return runSyntheticProviderChain(opts.providers ?? REAL_PROVIDERS, base64, mediaType, {
    requestId: opts.requestId,
    cooldownMap: opts.cooldownMap ?? sharedCooldownUntil,
  });
}
