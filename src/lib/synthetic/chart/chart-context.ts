import "server-only";

/**
 * Synthetic Chart Intelligence — entry point (Sprint 2).
 *
 * This is the "smallest appropriate server-side entry point" the Sprint 2
 * scope asks for: ONE exported, dependency-injectable async function,
 * `analyzeSyntheticChartIntelligence()`, that a future action/route layer
 * (Sprint 4's `analyzeSyntheticChart()`, per the Sprint 0 spec's dependency
 * chain) will call. Deliberately NOT a Next.js Server Action, NOT behind
 * auth/quota/rate-limiting, and NEVER touches Prisma — see the Sprint 2
 * completion report's persistence-discrepancy discussion for why none of
 * that belongs in this sprint. This module has zero "use server" directive
 * and zero DB import; it is a pure library entry point.
 *
 * Reuse decision, stated explicitly because it differs from the decision
 * made for the vision-provider layer (see providers/openai.ts's header):
 * this file DOES import directly from `src/lib/rex/image-analysis.ts` and
 * `src/lib/rex/vision.ts` — `analyzeImage`, `makeThumbnailDataUrl`,
 * `validateImage`, `classifyChart`, `computeImageQuality`. Unlike the
 * vision-provider adapters (where the Sprint 0 spec's "safe to reuse"
 * claim did not survive direct inspection — they hardcode the Forex
 * prompt), these specific functions WERE verified this sprint to be
 * genuinely instrument-agnostic, substantial pixel-math (not trivial
 * one-liners worth duplicating), and were EXPLICITLY whitelisted for
 * direct import by the Sprint 0 spec's §3 "reused, unmodified, by direct
 * import" list and §9's named-file isolation rule (which blocks
 * `trade-setup.ts` / `pair-integrity.ts` / `correlation.ts` / `economic.ts`
 * / `instruments.ts` specifically — NOT the whole `src/lib/rex/` tree).
 * Duplicating real, maintained pixel-processing math across two files would
 * itself be a correctness liability (two copies that can silently drift),
 * a worse outcome than a few import edges into genuinely generic code.
 */
import { analyzeImage, makeThumbnailDataUrl, type ImageMetrics } from "@/lib/rex/image-analysis";
import { validateImage, classifyChart, computeImageQuality, type ChartClassification } from "@/lib/rex/vision";
import type { UploadValidation, ImageQuality } from "@/lib/rex/types";

import { assessSyntheticInstrumentExtraction } from "./validation";
import { buildSyntheticChartIntelligence } from "./parser";
import {
  analyzeSyntheticChartImage,
  type AnalyzeSyntheticChartImageOptions,
  type SyntheticMediaType,
} from "./providers";
import type {
  SyntheticChartIntelligenceInput,
  SyntheticChartIntelligenceResult,
  SyntheticChartReadability,
} from "./types";

function mediaTypeFor(format: string): SyntheticMediaType {
  if (format === "jpeg" || format === "jpg") return "image/jpeg";
  if (format === "webp") return "image/webp";
  return "image/png";
}

function pixelReadability(imageQuality: ImageQuality): Pick<SyntheticChartReadability, "pixelScore" | "pixelLabel" | "pixelIssues"> {
  return { pixelScore: imageQuality.score, pixelLabel: imageQuality.label, pixelIssues: imageQuality.issues };
}

/** Collaborators `analyzeSyntheticChartIntelligence()` depends on, with the
 *  real implementations as defaults — tests inject fakes/stubs here so the
 *  full orchestration flow is exercised deterministically without sharp
 *  image processing or network calls. Production code should never pass
 *  this parameter at all. */
export interface SyntheticChartIntelligenceDeps {
  analyzeImage: typeof analyzeImage;
  validateImage: typeof validateImage;
  classifyChart: typeof classifyChart;
  computeImageQuality: typeof computeImageQuality;
  analyzeSyntheticChartImage: typeof analyzeSyntheticChartImage;
}

const REAL_DEPS: SyntheticChartIntelligenceDeps = {
  analyzeImage,
  validateImage,
  classifyChart,
  computeImageQuality,
  analyzeSyntheticChartImage,
};

/**
 * Process one chart screenshot end-to-end into structured Chart
 * Intelligence, or a clear, honest error. Never fabricates a result: every
 * non-"ok" status is returned before any AI call succeeds with usable data.
 */
export async function analyzeSyntheticChartIntelligence(
  input: SyntheticChartIntelligenceInput,
  deps: SyntheticChartIntelligenceDeps = REAL_DEPS,
  providerOpts: Pick<AnalyzeSyntheticChartImageOptions, "providers" | "cooldownMap"> = {}
): Promise<SyntheticChartIntelligenceResult> {
  let buffer: Buffer;
  try {
    buffer = Buffer.from(input.base64, "base64");
  } catch {
    return { status: "invalid_image", reason: "That file could not be read. Please upload a PNG, JPG or WEBP screenshot." };
  }

  // STEP 1 — real image analysis + validation (reused, unmodified; see this
  // file's header). Instrument-agnostic by construction, so no change is
  // needed for synthetic charts.
  const metrics: ImageMetrics | null = await deps.analyzeImage(buffer, input.sizeBytes);
  if (!metrics) {
    return {
      status: "invalid_image",
      reason: "Couldn't read that image. Please upload a clear PNG, JPG or WEBP screenshot of your chart.",
    };
  }

  const validation: UploadValidation = deps.validateImage(metrics);
  const formatOk = validation.checks.find((c) => c.key === "format")?.ok;
  if (!formatOk) {
    return { status: "invalid_image", reason: "That file type isn't supported. Please upload a PNG, JPG or WEBP chart screenshot." };
  }

  const imageQuality: ImageQuality = deps.computeImageQuality(metrics);

  // STEP 2 — cheap local classification (reject obvious non-charts/photos)
  // BEFORE spending a vision-provider call on them.
  const classification: ChartClassification = deps.classifyChart(metrics);
  if (!classification.isChart) {
    return {
      status: "unsupported_image",
      reason: classification.reasons[0] ?? "Could not detect a trading chart in this image.",
      readability: { ...pixelReadability(imageQuality), aiAssessment: null },
    };
  }

  // STEPS 3+ — real multimodal vision (OpenAI → Gemini → Mistral → NVIDIA →
  // Anthropic), synthetic-specific prompt/schema. Never a fabricated
  // fallback when no provider is configured or all fail.
  const mediaType = mediaTypeFor(metrics.format);
  const vision = await deps.analyzeSyntheticChartImage(input.base64, mediaType, {
    requestId: input.requestId,
    ...providerOpts,
  });

  if (vision.status === "no-provider") return { status: "no_provider" };
  if (vision.status === "unavailable") {
    return { status: "unavailable", message: "Synthetic chart intelligence is temporarily unavailable." };
  }

  const ai = vision.data;

  // The vision model is authoritative on whether this is a trading chart —
  // mirrors Forex's own precedent (src/actions/analyze.ts).
  if (!ai.isTradingChart) {
    return {
      status: "unsupported_image",
      reason: "The vision model did not recognize a supported trading chart in this image.",
      readability: { ...pixelReadability(imageQuality), aiAssessment: ai.imageQualityAi },
    };
  }

  // STEP 4 — STRICT instrument validation. Reject unknown/unsupported/
  // low-confidence/conflicting identifications outright — chart
  // intelligence is never produced for an instrument that isn't
  // confidently, unambiguously a registered synthetic index (see
  // validation.ts's header for the full hard-error taxonomy).
  const extraction = assessSyntheticInstrumentExtraction({
    rawText: ai.instrumentRaw,
    instrumentConfidence: ai.instrumentConfidence,
    otherInstrumentMentions: ai.otherInstrumentMentions,
  });

  if (!extraction.confident || !extraction.matched) {
    const message =
      extraction.reason === "no-instrument"
        ? "The synthetic instrument could not be identified from the uploaded chart."
        : extraction.reason === "unsupported"
          ? (extraction.detail ?? "This does not appear to be a supported synthetic index.")
          : extraction.reason === "conflicting"
            ? (extraction.detail ?? "Conflicting instrument identification on this chart.")
            : "The synthetic instrument was not identified with enough confidence to proceed.";
    return {
      status: "instrument_not_identified",
      message,
      readability: { ...pixelReadability(imageQuality), aiAssessment: ai.imageQualityAi },
    };
  }

  const intelligence = buildSyntheticChartIntelligence({
    read: ai,
    matched: extraction.matched,
    rawDetectedText: ai.instrumentRaw as string, // non-null: assessSyntheticInstrumentExtraction only confirms when rawText was truthy
    readability: { ...pixelReadability(imageQuality), aiAssessment: ai.imageQualityAi },
    provider: vision.provider,
    imageHash: vision.imageHash,
  });

  return { status: "ok", intelligence };
}

/** Re-exported for any future caller that wants the same 640px webp
 *  thumbnail convention Forex's AnalysisUsage.imageUrl uses (reused,
 *  unmodified, instrument-agnostic — see this file's header). Not called
 *  by this sprint's own code (no persistence happens here), exported only
 *  so a future Sprint 4 action doesn't need to reach into src/lib/rex/
 *  itself to get it. */
export { makeThumbnailDataUrl };
