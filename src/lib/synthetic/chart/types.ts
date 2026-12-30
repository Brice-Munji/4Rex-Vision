/**
 * Synthetic Chart Intelligence — shared type system (Sprint 2).
 *
 * This is NOT a trade-setup/APA contract. Per the Sprint 2 product scope,
 * this module's whole job is: take a synthetic-index chart screenshot and
 * produce validated, structured FACTS about what's visible — instrument,
 * timeframe, price, readability, structure/candle/S-R OBSERVATIONS,
 * confidence, and what's missing/uncertain. It deliberately contains no
 * BUY/SELL verdict, no entry/invalidation/target levels, no trade-setup
 * confidence score, and nothing resembling news/economic/correlation
 * analysis — those are either a future synthetic-specific engine's job
 * (Sprint 3+, `buildSyntheticTradeSetup()` per the Sprint 0 spec) or are
 * conceptually inapplicable to Deriv's synthetic indices at all (see
 * src/lib/synthetic/instruments.ts's module header and the Sprint 0
 * architecture spec §6.6/§9 on why news/correlation have no synthetic
 * analog).
 *
 * Isolation: this directory imports nothing from `src/lib/rex/` — not
 * even the genuinely generic helpers Sprint 0 §3 flagged as safe to reuse
 * (`image-analysis.ts`, `vision.ts`). See `chart-context.ts`'s header for
 * the full reasoning on why this sprint duplicates rather than imports
 * even those, and `providers/index.ts`'s header for why the vision-provider
 * adapters specifically could NOT be reused unmodified despite the Sprint 0
 * spec's expectation that they could.
 */

import type { SyntheticCategory } from "../instruments";

/* ------------------------------- Timeframe -------------------------------- */

/** Canonical timeframe buckets — the same coarse set Forex's own vision
 *  pipeline uses (a generic charting concept, not Forex-specific), plus
 *  "Unknown" for "no legible label." */
export type SyntheticTimeframe =
  | "M1" | "M5" | "M15" | "M30" | "H1" | "H4" | "Daily" | "Weekly" | "Monthly" | "Unknown";

/* -------------------------------- Platform -------------------------------- */

/**
 * Charting platform a synthetic-index screenshot plausibly comes from.
 * "DTrader" (Deriv's own native web/app trading platform) is the primary
 * expected case — Deriv's synthetic indices are a proprietary product, not
 * a symbol generally listed on third-party platforms. "MetaTrader 5" and
 * "cTrader" are included because Deriv offers white-labeled access to its
 * synthetic indices through both. "TradingView" is kept as an option for
 * any embedded/mirrored feed rather than asserted as common. Deliberately
 * excludes "MetaTrader 4" (no evidence Deriv's synthetics run there).
 */
export type SyntheticChartPlatform = "DTrader" | "TradingView" | "MetaTrader 5" | "cTrader" | "Unknown";

export type SyntheticImageQualityLabel = "Excellent" | "Good" | "Fair" | "Poor";

/* ------------------------------ Vision read -------------------------------- */

/**
 * The raw, defensively-coerced shape a vision provider's JSON output is
 * normalized into — BEFORE registry matching. Mirrors `VisionChartRead`'s
 * spirit (rex/vision-providers/schema.ts) but trimmed to only what Sprint 2
 * actually asks for: no bias/trend-verdict fields, no price-level ladder,
 * no evidence-for-a-trade-setup shape. `instrumentRaw` is deliberately
 * free text — the model transcribes whatever it sees; this module's own
 * `normalizeSyntheticInstrument()`-backed matching (not the model) is the
 * authoritative accept/reject decision (see validation.ts).
 */
export interface SyntheticVisionRead {
  isTradingChart: boolean;
  platform: SyntheticChartPlatform;
  platformConfidence: number; // 0-100

  /** Verbatim instrument/branding text as transcribed from the chart —
   *  NOT validated against the registry here. */
  instrumentRaw: string | null;
  instrumentConfidence: number; // 0-100
  /** Any OTHER instrument-like text visible on the chart besides the
   *  primary read (e.g. a watchlist panel, a second symbol in a title) —
   *  feeds the instrument-conflict check in validation.ts. */
  otherInstrumentMentions: string[];

  timeframeRaw: string | null; // literal on-chart label, e.g. "1m", "H1", "240"
  timeframe: SyntheticTimeframe;
  timeframeConfidence: number; // 0-100
  timeframeUnclear: boolean;

  currentPrice: string | null;
  priceConfidence: number; // 0-100
  /** True only when the price axis is clearly legible/traceable — mirrors
   *  the Forex vision contract's numeric-extraction discipline exactly. */
  priceAxisLegible: boolean;
  /** Explicit note when a reported numeric level is approximate/unconfirmed. */
  numericConfidenceNote: string | null;

  /** The model's OWN subjective legibility read — kept separate from, and
   *  never a substitute for, the real pixel-measured readability computed
   *  in chart-context.ts (see SyntheticChartReadability). */
  imageQualityAi: SyntheticImageQualityLabel | null;
  /** Overall self-reported confidence, 0-1. */
  visionConfidence: number;

  visibleIndicators: string[];
  supportLevels: string[];
  resistanceLevels: string[];

  /** Free-text, descriptive candlestick-pattern observations (e.g. "bullish
   *  engulfing candle near the lower band") — never a trade-setup verdict. */
  candlestickObservations: string[];
  /** Free-text, descriptive price-structure observations. For Volatility/
   *  Range Break this covers classic structure/boundary language; for
   *  Boom/Crash/Jump this covers spike direction and approximate time
   *  since the last spike, per the category-aware prompt guidance; for
   *  Step Index this is typically empty (a fixed-size random walk has no
   *  structure to observe) — an empty array here is NORMAL, not a defect. */
  priceStructureNotes: string[];

  /** Field names the model could not confidently read (mirrors Forex's
   *  `notDetected`). */
  notDetected: string[];
}

/* ---------------------------- Chart Intelligence ---------------------------- */

export interface SyntheticInstrumentIdentity {
  /** Registry's own canonical key, e.g. "VOLATILITY_75". Always present
   *  when chart intelligence is produced — an unidentified/unsupported
   *  instrument is a HARD error (see validation.ts) and never reaches this
   *  type with a null/placeholder identity. */
  symbol: string;
  displayName: string;
  category: SyntheticCategory;
  /** Carried straight from the registry — see instruments.ts's module
   *  header. Always `false` in this sprint (no entry has been confirmed
   *  against Deriv's live platform/API); surfaced here, NOT silently
   *  dropped, so no downstream caller can mistake "chart intelligence was
   *  produced" for "this instrument's identity is independently verified." */
  verified: boolean;
  /** Verbatim on-chart text the match was made from, for auditability. */
  rawDetectedText: string;
  /** 0-100 confidence in the instrument identification specifically. */
  confidence: number;
}

export interface SyntheticTimeframeInfo {
  value: SyntheticTimeframe | null;
  /** Literal on-chart label, when legible. */
  raw: string | null;
  confidence: number; // 0-100
  /** True when no timeframe could be confidently read — a WARNING
   *  condition (partial chart intelligence still allowed), never a hard
   *  error on its own. */
  unclear: boolean;
}

export interface SyntheticPriceInfo {
  value: string | null;
  confidence: number; // 0-100
  /** True only when the price axis was clearly legible/traceable. */
  axisLegible: boolean;
}

/** Chart readability — TWO independent signals, kept separate rather than
 *  blended into one number, so a caller can tell "the pixels are measurably
 *  poor quality" apart from "the model itself found this hard to read":
 *   - `pixel` is computed from real pixel statistics (sharp-based; the same
 *     kind of measurement Forex's computeImageQuality() makes — see
 *     chart-context.ts), independent of any AI call.
 *   - `aiAssessment` is the vision model's own subjective read, informative
 *     but inherently less trustworthy (a model can sound confident about a
 *     chart it actually read poorly).
 */
export interface SyntheticChartReadability {
  pixelScore: number; // 0-100
  pixelLabel: SyntheticImageQualityLabel;
  pixelIssues: string[];
  aiAssessment: SyntheticImageQualityLabel | null;
}

export interface SyntheticPriceStructureInfo {
  /** Free-text, descriptive structural observations — never invented, and
   *  commonly empty for Step Index (see SyntheticVisionRead.priceStructureNotes). */
  notes: string[];
  supportLevels: string[];
  resistanceLevels: string[];
}

export interface SyntheticCandlestickInfo {
  observations: string[];
}

export interface SyntheticIndicatorInfo {
  /** Only explicitly identifiable indicators. An empty array is the normal,
   *  expected case and must never by itself be treated as a warning or a
   *  reason to reduce confidence — see validation.ts. */
  visible: string[];
}

export interface SyntheticExtractionConfidence {
  /** 0-100 blended confidence across every field this read actually
   *  detected (mirrors Forex's buildMetadata() overallConfidence pattern:
   *  averaged only across DETECTED fields, never diluted by fields that
   *  were legitimately absent). */
  overall: number;
  /** The vision model's own raw self-reported confidence, 0-1, kept
   *  alongside `overall` rather than folded into it, for diagnostics. */
  visionModelConfidence: number;
}

export type SyntheticVisionProviderName =
  | "gemini"
  | "cloudflare"
  | "openai"
  | "mistral"
  | "nvidia"
  | "anthropic";

/**
 * The full structured output contract for a successfully processed chart.
 * Every field here is either read directly off the chart or deterministically
 * derived from the registry — nothing is invented. See this file's header
 * for the explicit list of concepts this type will NEVER carry.
 */
export interface SyntheticChartIntelligence {
  instrument: SyntheticInstrumentIdentity;
  timeframe: SyntheticTimeframeInfo;
  currentPrice: SyntheticPriceInfo;
  readability: SyntheticChartReadability;
  priceStructure: SyntheticPriceStructureInfo;
  candlesticks: SyntheticCandlestickInfo;
  indicators: SyntheticIndicatorInfo;
  extractionConfidence: SyntheticExtractionConfidence;

  /** Field-level gaps — things the model flagged (or validation inferred)
   *  it could NOT confidently read. Distinct from `validationWarnings`:
   *  this is about ABSENCE of information, warnings are about SUSPECT
   *  information that was still included. */
  missingInformation: string[];
  /** Soft issues that did not block analysis but should be surfaced to
   *  whatever consumes this (e.g. Sprint 3's future APA engine, or a
   *  diagnostics view) — see validation.ts for the full hard-error vs.
   *  warning taxonomy. */
  validationWarnings: string[];

  /** Which vision provider produced this read — diagnostic only, never
   *  affects the content of the read itself. */
  provider: SyntheticVisionProviderName;
  /** SHA-256 of the exact decoded image bytes sent to the provider —
   *  diagnostic/audit-trail only, mirrors Forex's imageHash convention
   *  (src/actions/analyze.ts). Never used for caching or dedup. */
  imageHash: string;
}

/* ------------------------------ Entry point I/O ------------------------------ */

export interface SyntheticChartIntelligenceInput {
  /** Raw base64 image data, no "data:" prefix — same convention as Forex's
   *  AnalyzeInput (src/actions/analyze.ts). */
  base64: string;
  fileName: string;
  sizeBytes: number;
  /** Diagnostic-only correlation id, threaded through to logs. Never
   *  affects provider selection or the result. */
  requestId?: string;
}

/**
 * Discriminated result union for the chart-intelligence entry point
 * (chart-context.ts). Deliberately narrower than Forex's `AnalyzeResult`:
 * no `rate_limited` / `limit_reached` variants, because auth/quota/rate-
 * limiting are explicitly NOT this sprint's concern (they belong to a
 * future action/route layer that calls this pipeline — see the Sprint 2
 * completion report's persistence-discrepancy discussion).
 */
export type SyntheticChartIntelligenceResult =
  /** The image itself couldn't be processed at all (unreadable bytes,
   *  unsupported file format). Hard error. */
  | { status: "invalid_image"; reason: string }
  /** Real pixel heuristics (or the vision model's own isTradingChart
   *  verdict) say this isn't a trading chart at all. Hard error. */
  | { status: "unsupported_image"; reason: string; readability: SyntheticChartReadability }
  /** No vision provider is configured in this environment. Never a
   *  fabricated/sample report — see providers/index.ts's header. */
  | { status: "no_provider" }
  /** Providers are configured but every one of them failed or returned an
   *  unusable read. Never a fabricated report. */
  | { status: "unavailable"; message: string }
  /** The chart is readable and IS a trading chart, but the instrument
   *  could not be identified, or what was identified isn't a supported
   *  synthetic instrument, or identification was internally conflicting.
   *  Hard error per the Sprint 2 spec's explicit instruction ("reject
   *  unknown or unsupported instruments" / "return a clear error when the
   *  instrument cannot be identified reliably"). */
  | { status: "instrument_not_identified"; message: string; readability: SyntheticChartReadability }
  /** Success — possibly with non-blocking validationWarnings inside the
   *  payload itself (see SyntheticChartIntelligence.validationWarnings). */
  | { status: "ok"; intelligence: SyntheticChartIntelligence };
