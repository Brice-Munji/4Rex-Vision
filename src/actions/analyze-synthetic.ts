"use server";

/**
 * Synthetic Indices analysis — server action entry point (Sprint 3 dashboard
 * integration).
 *
 * This is the "Sprint 4 action layer" the Synthetic engine's own doc comments
 * (src/lib/synthetic/chart/chart-context.ts, src/lib/synthetic/analysis/
 * engine.ts) anticipated: auth, Pro-plan gating, anti-spam rate limiting and
 * usage telemetry live HERE — never inside the pure library modules those
 * files deliberately kept auth/quota/DB-free.
 *
 * Mirrors `src/actions/analyze.ts`'s shape (session check → gate → rate
 * limit → run the pipeline → record telemetry) but is a parallel,
 * independent action: it never imports from `src/lib/rex/` and never writes
 * to the Forex `AnalysisUsage` table or touches `User.dailyAnalysisCount`
 * (that counter is Forex-specific — see src/lib/usage.ts). Synthetic Indices
 * analysis is gated purely by Rex Pro status (see the PRO GATE comment
 * below for why), so there is no separate daily-allowance counter to
 * maintain for it.
 */

import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { isProActive } from "@/lib/journal/access";
import { rateLimit, clientIp } from "@/lib/rate-limit";
import { analyzeSyntheticChartIntelligence } from "@/lib/synthetic/chart/chart-context";
import { runSyntheticApaAnalysis } from "@/lib/synthetic/analysis/engine";
import type { SyntheticApaReport } from "@/lib/synthetic/analysis/types";

export type AnalyzeSyntheticInput = {
  /** Raw base64 image data, no "data:" prefix. */
  base64: string;
  fileName: string;
  sizeBytes: number;
};

export type AnalyzeSyntheticResult =
  | { status: "unauthenticated" }
  /** Not an active Rex Pro subscriber — Synthetic Indices analysis is a Pro
   *  feature. No AI call is made. */
  | { status: "locked"; message: string }
  /** Anti-spam throttle. No credit/telemetry consumed. */
  | { status: "rate_limited"; message: string }
  | { status: "invalid_image"; reason: string }
  | { status: "unsupported_image"; reason: string }
  /** No vision provider configured in this environment at all. */
  | { status: "no_provider"; message: string }
  /** Providers configured but every one failed or returned an unusable read. */
  | { status: "unavailable"; message: string }
  | { status: "instrument_not_identified"; message: string }
  | { status: "malformed_input"; reason: string }
  | { status: "ok"; report: SyntheticApaReport };

/**
 * Public entrypoint. Wraps the implementation in a guard so ANY unexpected
 * failure fails gracefully — mirrors `analyzeChart()`'s own top-level guard
 * in src/actions/analyze.ts.
 */
export async function analyzeSyntheticChart(
  input: AnalyzeSyntheticInput
): Promise<AnalyzeSyntheticResult> {
  try {
    return await analyzeSyntheticChartImpl(input);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(
      "[synthetic.analyze] unexpected error:",
      err instanceof Error ? `${err.name}: ${err.message}` : err
    );
    return {
      status: "unavailable",
      message:
        "Something went wrong while analyzing your chart. Please try again in a moment.",
    };
  }
}

async function analyzeSyntheticChartImpl(
  input: AnalyzeSyntheticInput
): Promise<AnalyzeSyntheticResult> {
  const session = await auth();
  if (!session?.user?.id) return { status: "unauthenticated" };

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: {
      id: true,
      plan: true,
      subscriptionStatus: true,
      currentPeriodEnd: true,
    },
  });
  if (!user) return { status: "unauthenticated" };

  // ── PRO GATE ─────────────────────────────────────────────────────────────
  // Synthetic Indices analysis is gated behind an active Rex Pro subscription
  // — the same `isProActive()` check src/lib/journal/access.ts and
  // src/lib/market/access.ts already use for Journal/Market Intelligence.
  // Unlike Forex (src/lib/usage.ts's 3/day Explorer allowance), there is no
  // separate Free-tier daily counter for Synthetic: SyntheticAnalysisUsage is
  // explicitly additive telemetry that "never gates analysis" (see its doc
  // comment in prisma/schema.prisma) — Pro-gating here IS the access control.
  if (!isProActive(user)) {
    return {
      status: "locked",
      message:
        "Synthetic Indices analysis is a Rex Pro feature. Upgrade to analyze Deriv synthetic index charts.",
    };
  }

  // ── ANTI-SPAM RATE LIMIT ─────────────────────────────────────────────────
  // Separate keys from Forex's (`analyze:user:`/`analyze:ip:` in
  // src/actions/analyze.ts) so a burst of Synthetic requests can never
  // starve the Forex pipeline's budget, or vice versa.
  const ip = await clientIp();
  const rlUser = rateLimit(`analyze-synthetic:user:${user.id}`, 20, 60_000);
  const rlIp = rateLimit(`analyze-synthetic:ip:${ip}`, 40, 60_000);
  if (!rlUser.ok || !rlIp.ok) {
    // eslint-disable-next-line no-console
    console.warn(
      `[synthetic.analyze] rate-limited user=${user.id} plan=${user.plan} ip=${ip}`
    );
    return {
      status: "rate_limited",
      message:
        "You're sending analyses too quickly. Please wait a few seconds and try again.",
    };
  }

  const requestId = `syn_${user.id}_${Date.now().toString(36)}`;

  // STEPS 1-4 — real image analysis, classification and multimodal vision
  // (see src/lib/synthetic/chart/chart-context.ts). Never a fabricated
  // fallback: every non-"ok" status below is returned before any usable
  // report is produced.
  const intelligenceResult = await analyzeSyntheticChartIntelligence({
    base64: input.base64,
    fileName: input.fileName,
    sizeBytes: input.sizeBytes,
    requestId,
  });

  if (intelligenceResult.status === "invalid_image") {
    return { status: "invalid_image", reason: intelligenceResult.reason };
  }
  if (intelligenceResult.status === "unsupported_image") {
    return { status: "unsupported_image", reason: intelligenceResult.reason };
  }
  if (intelligenceResult.status === "no_provider") {
    return {
      status: "no_provider",
      message:
        "No vision provider is configured for Synthetic chart analysis in this environment. Set GEMINI_API_KEY or CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN (both free-tier) — or OPENAI_API_KEY, MISTRAL_API_KEY, NVIDIA_API_KEY, ANTHROPIC_API_KEY — to enable it.",
    };
  }
  if (intelligenceResult.status === "unavailable") {
    return { status: "unavailable", message: intelligenceResult.message };
  }
  if (intelligenceResult.status === "instrument_not_identified") {
    return {
      status: "instrument_not_identified",
      message: intelligenceResult.message,
    };
  }

  // STEP 5 — deterministic Synthetic APA analysis over the validated chart
  // intelligence (see src/lib/synthetic/analysis/engine.ts). No second AI
  // call is made here — by design, see that file's header.
  const apaResult = runSyntheticApaAnalysis(intelligenceResult.intelligence);
  if (apaResult.status === "malformed_input") {
    return { status: "malformed_input", reason: apaResult.reason };
  }

  const report = apaResult.report;

  await recordSyntheticAnalysisEvent({
    userId: user.id,
    instrument: report.instrument.symbol,
    category: report.instrument.category,
    timeframe: report.timeframe,
    confidence: report.overallConfidence,
    provider: report.provider,
    requestId,
    imageHash: report.generatedFromImageHash,
    headline: report.overallSummary,
  });

  return { status: "ok", report };
}

/**
 * Best-effort Synthetic usage telemetry. Mirrors
 * `src/lib/admin/telemetry.ts`'s `recordAnalysisEvent()` in INTENT (additive,
 * never throws into the analysis path) but is a deliberately SEPARATE,
 * parallel function — not a shared helper — for two concrete reasons:
 *
 *   1. It writes to `SyntheticAnalysisUsage`, never `AnalysisUsage`
 *      (requirement: keep Synthetic usage tracking separate from Forex).
 *   2. It never calls `recomputePairSentiment()`. That aggregate reads
 *      every `AnalysisUsage.pair` row as a Forex currency pair — feeding it
 *      a synthetic-instrument symbol would be exactly the kind of silent
 *      cross-market contamination `prisma/schema.prisma`'s own
 *      `SyntheticAnalysisUsage` doc comment calls out as a past incident on
 *      the Forex side. Presence is still stamped (`lastActiveAt`), since
 *      that field is asset-class-agnostic.
 */
async function recordSyntheticAnalysisEvent(params: {
  userId: string;
  instrument: string;
  category: string;
  timeframe: string | null;
  confidence: number;
  provider: string;
  requestId: string;
  imageHash: string;
  headline: string;
}): Promise<void> {
  try {
    await prisma.$transaction([
      prisma.syntheticAnalysisUsage.create({
        data: {
          userId: params.userId,
          instrument: params.instrument,
          category: params.category,
          timeframe: params.timeframe,
          confidence: Math.round(params.confidence),
          provider: params.provider,
          requestId: params.requestId,
          imageHash: params.imageHash,
          headline: params.headline.slice(0, 500),
        },
      }),
      prisma.user.update({
        where: { id: params.userId },
        data: { lastActiveAt: new Date() },
      }),
    ]);
  } catch {
    // Telemetry must never break an analysis.
  }
}
