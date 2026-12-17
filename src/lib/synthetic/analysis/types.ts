/**
 * Synthetic APA (Analysis/Price-Action) Engine — shared type system (Sprint 3).
 *
 * Pipeline position: Validated Synthetic Chart Intelligence (Sprint 2,
 * `src/lib/synthetic/chart/types.ts`'s `SyntheticChartIntelligence`)
 * → Synthetic APA Engine (this directory) → Validated Synthetic APA Report
 * (`SyntheticApaReport`, below). This module is strictly DOWNSTREAM of
 * Sprint 2 — it consumes `SyntheticChartIntelligence` as its only input and
 * never re-reads an image, calls a vision provider, or duplicates any of
 * Sprint 2's extraction/validation logic. See engine.ts's header for why no
 * second AI call is made this sprint.
 *
 * Scope discipline (Sprint 3 §4/§5/§8), enforced by this type system itself,
 * not just by convention:
 *   - This is an OBSERVATION/INTERPRETATION contract, not a trade-setup
 *     contract. Nothing here is, or resembles, an entry zone, stop-loss,
 *     take-profit, risk/reward calculation, or trade execution instruction.
 *     Trade setup generation is explicitly Sprint 4's job.
 *   - Nothing here performs Forex-specific reasoning (pips, lots, currency
 *     correlation, news/economic calendar) — see src/lib/synthetic/
 *     instruments.ts's header for why those concepts have no synthetic-index
 *     analog at all.
 *   - "Confidence" fields throughout this file are ANALYTICAL confidence —
 *     how well the available chart intelligence supports a given
 *     observation. They are NEVER a statistically validated win probability
 *     and must never be presented or consumed as one. See
 *     `SyntheticApaReport.overallConfidence`'s own doc comment.
 *
 * Observations vs. interpretations (Sprint 3 §4 "Keep observations separate
 * from interpretations"): every analytical section below separates
 * `evidence` (verbatim-quoted source material, see `SyntheticEvidenceRef`)
 * from the section's own derived conclusions (`summary`, `trendDirection`,
 * `breakoutState`, etc.). A conclusion is only ever as strong as the
 * evidence attached to it — see validation.ts's `capConfidence()`, which
 * mechanically enforces that no section can report higher confidence than
 * Sprint 2's own extraction confidence for the chart it is reasoning about.
 */

import type { SyntheticCategory } from "../instruments";
import type { SyntheticTimeframe, SyntheticVisionProviderName } from "../chart/types";

/* ------------------------------ Evidence model ------------------------------ */

/** Which field of `SyntheticChartIntelligence` an observation was derived
 *  from — the "traceable to available chart intelligence" requirement
 *  (Sprint 3 §5) made checkable rather than just asserted in prose. */
export type SyntheticEvidenceSourceField =
  | "instrument"
  | "timeframe"
  | "currentPrice.value"
  | "priceStructure.notes"
  | "priceStructure.supportLevels"
  | "priceStructure.resistanceLevels"
  | "candlesticks.observations"
  | "indicators.visible";

export interface SyntheticEvidenceRef {
  field: SyntheticEvidenceSourceField;
  /** The exact source string this observation was derived from, verbatim —
   *  never paraphrased, never invented. For numeric-only derivations (e.g. a
   *  distance calculation over two already-quoted levels) this still points
   *  at the original quoted level strings, not a synthesized sentence. */
  quote: string;
}

/** Whether an observation is a direct read of what the source text/number
 *  already said ("explicit" — e.g. the extracted note literally contains
 *  "higher high"), or a deterministic derivation one step removed from a
 *  literal quote (e.g. "current price sits above every extracted resistance
 *  level" is computed from numbers, not quoted from a sentence). Both are
 *  non-fabricated and evidence-backed; this flag exists so a consumer can
 *  tell which kind of claim they're looking at. */
export type SyntheticObservationBasis = "explicit" | "inferred";

/** Per-section status. Every section of `SyntheticApaReport` ALWAYS has a
 *  well-formed value of its own type (never null/undefined) — status
 *  communicates the section's applicability/sufficiency instead of the
 *  section's mere presence:
 *   - "ok": a real assessment was made (which may still be "no clear
 *     structure/pattern/spike was found" — that is a legitimate, informative
 *     negative result, not a failure).
 *   - "insufficient_evidence": the relevant chart-intelligence fields were
 *     empty/absent, so no conclusion — positive or negative — can honestly
 *     be drawn. Never silently treated the same as "ok" with an empty result.
 *   - "not_applicable": this analytical dimension does not meaningfully
 *     apply to this instrument's category (e.g. breakout/retest analysis
 *     for Step Index), independent of whether any data happened to be
 *     present. See `SYNTHETIC_CATEGORY_ROLES` below for the category table
 *     this is seeded from. Per Sprint 3 §3, this is a VALID terminal state,
 *     never itself a warning.
 */
export type SyntheticAnalysisStatus = "ok" | "insufficient_evidence" | "not_applicable";

/** How much weight a given analytical dimension carries for a given
 *  instrument category (Sprint 3 §3 "Do not force identical analytical
 *  assumptions across all categories"). This governs EMPHASIS in the
 *  overall summary/confidence blend — it never suppresses a module from
 *  running. Every module always runs its own deterministic detection over
 *  whatever text/numbers are present, regardless of category; the category
 *  only changes how the result is framed and weighted. This means a
 *  category marked "not_applicable" for a dimension that unexpectedly DOES
 *  show matching language in the extracted text still surfaces that
 *  observation (with a caution note), rather than silently discarding real
 *  extracted evidence. See each module's header for the specific reasoning. */
export type SyntheticAnalyticalRole = "primary" | "secondary" | "not_applicable";

export interface SyntheticCategoryRoles {
  marketStructure: SyntheticAnalyticalRole;
  supportResistance: SyntheticAnalyticalRole;
  priceAction: SyntheticAnalyticalRole;
  breakout: SyntheticAnalyticalRole;
  volatility: SyntheticAnalyticalRole;
  spikeAnalysis: SyntheticAnalyticalRole;
}

/**
 * THE single place category-aware weighting is decided (mirrors
 * chart/validation.ts's own "one visible decision point" convention for its
 * hard-error/warning taxonomy). Sourced from the Sprint 0 architecture
 * spec's per-category applicability table and Sprint 3 §3's explicit
 * instructions:
 *   - Volatility indices: classic trending-chart analysis applies fully —
 *     structure, S/R, price action and volatility are all primary; spikes
 *     are conceptually foreign to this category (constant-volatility
 *     indices don't have Boom/Crash-style discrete events) so not_applicable.
 *   - Boom/Crash: Sprint 3 §3 explicitly calls for distinguishing spike
 *     observations from ordinary candle movement — spikes are primary.
 *     Classic directional structure/S-R are secondary (the spec: "the
 *     breakout IS the spike, not a chart pattern" — formal breakout/retest
 *     analysis is not_applicable here, it would force a Volatility/Range
 *     Break vocabulary onto a fundamentally different price process).
 *   - Step Index: Sprint 3 §3 explicitly says not to require conventional
 *     directional structure — market structure and support/resistance are
 *     not_applicable by design (a fixed-size random walk has neither).
 *     Price action (individual candle texture, e.g. "small-bodied
 *     indecisive candles") and volatility (Step's displacement is a
 *     constant, fixed tick size BY DESIGN, which is itself a well-defined,
 *     reportable fact) remain meaningfully secondary. Breakout and spike
 *     concepts are not_applicable — there is no range to break and no
 *     discrete-event process.
 *   - Jump: like Boom/Crash, a discrete-event process — spikes (jumps) are
 *     primary. Unlike Boom/Crash, jumps have no fixed direction bias (see
 *     spike-analysis.ts). Classic structure/S-R/price action are secondary
 *     (the spec: "the jump IS the breakout" — formal breakout/retest is
 *     not_applicable for the same reason as Boom/Crash).
 *   - Range Break: literally named for this behaviour — support/resistance
 *     (the range boundaries) and breakout/retest are primary. Structure and
 *     price action are secondary corroborating context. Spikes are a
 *     foreign concept here (not_applicable).
 */
export const SYNTHETIC_CATEGORY_ROLES: Record<SyntheticCategory, SyntheticCategoryRoles> = {
  VOLATILITY: {
    marketStructure: "primary",
    supportResistance: "primary",
    priceAction: "primary",
    breakout: "secondary",
    volatility: "primary",
    spikeAnalysis: "not_applicable",
  },
  BOOM_CRASH: {
    marketStructure: "secondary",
    supportResistance: "secondary",
    priceAction: "primary",
    breakout: "not_applicable",
    volatility: "secondary",
    spikeAnalysis: "primary",
  },
  STEP: {
    marketStructure: "not_applicable",
    supportResistance: "not_applicable",
    priceAction: "secondary",
    breakout: "not_applicable",
    volatility: "secondary",
    spikeAnalysis: "not_applicable",
  },
  JUMP: {
    marketStructure: "secondary",
    supportResistance: "secondary",
    priceAction: "secondary",
    breakout: "not_applicable",
    volatility: "secondary",
    spikeAnalysis: "primary",
  },
  RANGE_BREAK: {
    marketStructure: "secondary",
    supportResistance: "primary",
    priceAction: "secondary",
    breakout: "primary",
    volatility: "secondary",
    spikeAnalysis: "not_applicable",
  },
};

/* ----------------------------- Market structure ----------------------------- */

export type SyntheticTrendDirection = "Uptrend" | "Downtrend" | "Sideways" | "Undetermined";

export type SyntheticStructureSignalType = "HH" | "HL" | "LH" | "LL" | "BOS" | "CHOCH";

export interface SyntheticStructureSignal {
  type: SyntheticStructureSignalType;
  description: string;
  basis: SyntheticObservationBasis;
  evidence: SyntheticEvidenceRef[];
}

export interface SyntheticMarketStructureAnalysis {
  status: SyntheticAnalysisStatus;
  role: SyntheticAnalyticalRole;
  trendDirection: SyntheticTrendDirection;
  /** True only when the extracted text contained unambiguous, directly
   *  quotable structural language (vs. a broad trend word alone). Distinct
   *  from `status` — this is about the STRENGTH of what was found, not
   *  whether anything was found at all. */
  confirmed: boolean;
  signals: SyntheticStructureSignal[];
  confidence: number; // 0-100, analytical — see this file's header
  summary: string;
  evidence: SyntheticEvidenceRef[];
  notes: string[];
}

/* -------------------------- Support and resistance -------------------------- */

export type SyntheticLevelProximity = "near" | "distant" | "unknown";
export type SyntheticPricePosition = "above_resistance" | "below_support" | "inside_range" | "unknown";

export interface SyntheticLevelZone {
  kind: "support" | "resistance";
  /** Verbatim as extracted by Sprint 2 — never reformatted. */
  raw: string;
  /** Best-effort parse of `raw` via chart/validation.ts's shared parser.
   *  Null when the string carried no parseable number. */
  value: number | null;
  /** Relative to the chart's OWN visible support/resistance spread (never a
   *  hardcoded universal percentage — see support-resistance.ts's header
   *  for why). "unknown" when there isn't enough numeric data to compute a
   *  spread at all. */
  proximity: SyntheticLevelProximity;
  distanceFromCurrentPrice: number | null;
  distanceFromCurrentPricePct: number | null;
  /** False when this specific zone is involved in a support>=resistance
   *  contradiction (see support-resistance.ts). The zone is still reported
   *  — never silently dropped — just flagged as unreliable. */
  reliable: boolean;
  evidence: SyntheticEvidenceRef[];
}

export interface SyntheticSupportResistanceAnalysis {
  status: SyntheticAnalysisStatus;
  role: SyntheticAnalyticalRole;
  zones: SyntheticLevelZone[];
  nearestSupport: SyntheticLevelZone | null;
  nearestResistance: SyntheticLevelZone | null;
  currentPricePosition: SyntheticPricePosition;
  confidence: number;
  summary: string;
  evidence: SyntheticEvidenceRef[];
  notes: string[];
}

/* -------------------------------- Price action ------------------------------- */

export type SyntheticPriceActionPatternType =
  | "engulfing"
  | "pin_bar"
  | "doji"
  | "hammer"
  | "rejection"
  | "reversal"
  | "continuation"
  | "indecision"
  | "unclassified";

export interface SyntheticPriceActionObservation {
  pattern: SyntheticPriceActionPatternType;
  description: string;
  basis: SyntheticObservationBasis;
  evidence: SyntheticEvidenceRef[];
}

export interface SyntheticPriceActionAnalysis {
  status: SyntheticAnalysisStatus;
  role: SyntheticAnalyticalRole;
  observations: SyntheticPriceActionObservation[];
  /** Null when fewer than two classified (non-"unclassified") observations
   *  exist — there isn't enough to judge mutual consistency either way.
   *  Scope is deliberately narrow: see price-action.ts's header. */
  consistent: boolean | null;
  confidence: number;
  summary: string;
  evidence: SyntheticEvidenceRef[];
  notes: string[];
}

/* ------------------------------ Breakout / retest ----------------------------- */

export type SyntheticBreakoutState =
  | "none"
  | "approaching"
  | "potential_breakout"
  | "confirmed_breakout"
  | "false_breakout_risk";

export type SyntheticRetestState =
  | "not_applicable"
  | "awaiting_retest"
  | "retest_in_progress"
  | "retest_holding"
  | "retest_failed";

export interface SyntheticBreakoutAnalysis {
  status: SyntheticAnalysisStatus;
  role: SyntheticAnalyticalRole;
  breakoutState: SyntheticBreakoutState;
  retestState: SyntheticRetestState;
  direction: "up" | "down" | "unknown";
  confidence: number;
  summary: string;
  evidence: SyntheticEvidenceRef[];
  notes: string[];
}

/* --------------------------------- Volatility --------------------------------- */

export type SyntheticVolatilityCharacter = "low" | "moderate" | "elevated" | "unknown";

export interface SyntheticVolatilityAnalysis {
  status: SyntheticAnalysisStatus;
  role: SyntheticAnalyticalRole;
  observedCharacter: SyntheticVolatilityCharacter;
  /** (max resistance − min support) / current price × 100 — a purely
   *  geometric readout of levels already on the chart, NOT a statistical
   *  volatility measure (no stdev/ATR/time-series is derivable from Sprint
   *  2's fields) and NEVER a pip-based calculation. Null when the required
   *  numbers aren't all parseable. See volatility.ts's header. */
  visibleRangePct: number | null;
  /** General, category-level product context (e.g. "Volatility indices are
   *  named for an approximate constant-volatility tier"). Explicitly NOT
   *  verified against Deriv this session (see instruments.ts's module
   *  header) and NEVER used as an input to any calculation above — context
   *  only. Null when no category-specific context note applies. */
  instrumentContextNote: string | null;
  confidence: number;
  summary: string;
  evidence: SyntheticEvidenceRef[];
  notes: string[];
}

/* ----------------------------- Spike analysis ----------------------------- */

export type SyntheticSpikeDirection = "up" | "down" | "unknown";

export interface SyntheticSpikeObservation {
  direction: SyntheticSpikeDirection;
  description: string;
  /** Verbatim surrounding phrase when the text names a time/tick distance
   *  since the last spike (e.g. "about 15 candles since the last spike") —
   *  never a number invented by this engine. Null when no such phrase is
   *  present. */
  approxTimeSinceLastSpike: string | null;
  evidence: SyntheticEvidenceRef[];
}

export interface SyntheticSpikeAnalysis {
  status: SyntheticAnalysisStatus;
  role: SyntheticAnalyticalRole;
  spikesObserved: SyntheticSpikeObservation[];
  /** DEFINITIONAL product context carried from the instrument's own
   *  category/name (Boom => "up", Crash => "down", Jump => "none" —
   *  deliberately bidirectional by design), never something derived from
   *  the chart pixels themselves. See spike-analysis.ts's header. */
  expectedDirectionBias: "up" | "down" | "none";
  confidence: number;
  summary: string;
  evidence: SyntheticEvidenceRef[];
  notes: string[];
}

/* -------------------------------- Top-level report ---------------------------- */

export interface SyntheticApaInstrumentInfo {
  symbol: string;
  displayName: string;
  category: SyntheticCategory;
  verified: boolean;
}

/**
 * The full, strict output contract for a completed Synthetic APA analysis.
 * Every field is either copied straight from `SyntheticChartIntelligence` or
 * deterministically derived from it by this directory's own analytical
 * modules — see each module's header for exactly how. This type will NEVER
 * carry (Sprint 3 §4's explicit exclusion list): entry zones, stop-loss
 * levels, take-profit levels, risk/reward calculations, trade execution
 * instructions, Forex news/economic-calendar analysis, currency
 * correlation, or pip/lot-size calculations. Trade setup generation is
 * Sprint 4's job (`buildSyntheticTradeSetup()`-equivalent, per the Sprint 0
 * dependency chain) — this type is its own, separate, APA-only contract.
 */
export interface SyntheticApaReport {
  instrument: SyntheticApaInstrumentInfo;
  timeframe: SyntheticTimeframe | null;

  marketStructure: SyntheticMarketStructureAnalysis;
  supportResistance: SyntheticSupportResistanceAnalysis;
  priceAction: SyntheticPriceActionAnalysis;
  breakout: SyntheticBreakoutAnalysis;
  volatility: SyntheticVolatilityAnalysis;
  spikeAnalysis: SyntheticSpikeAnalysis;

  /** Plain-language synthesis across every section above, weighted by each
   *  section's category role (primary sections lead). Deliberately
   *  DESCRIPTIVE, never PRESCRIPTIVE — see engine.ts's header. Must never
   *  read as a buy/sell verdict; Sprint 3 §5 requires uncertainty to be
   *  preserved rather than forced into a bullish/bearish conclusion. */
  overallSummary: string;
  /** 0-100 ANALYTICAL confidence — how well the available chart
   *  intelligence supports the observations in this report overall. This is
   *  explicitly NOT a statistically validated win probability and NEVER
   *  measures trading profitability (Sprint 3 §5's explicit requirement).
   *  It is a blend of each applicable section's own confidence, capped by
   *  Sprint 2's own `extractionConfidence.overall` for this chart — this
   *  report can never claim to be MORE certain than the chart intelligence
   *  it was derived from. */
  overallConfidence: number;

  /** Flattened, de-duplicated union of every evidence reference used
   *  anywhere in this report — a derived index/view over the per-section
   *  evidence above (computed once at assembly time), not an independently
   *  hand-maintained list, so it cannot drift out of sync with the sections
   *  it summarizes. */
  evidence: SyntheticEvidenceRef[];
  /** Every open ambiguity/uncertainty worth surfacing — collected from each
   *  section's own `notes` plus `SyntheticChartIntelligence.missingInformation`
   *  carried through verbatim (never dropped). */
  uncertainty: string[];
  /** Carried through from `SyntheticChartIntelligence.validationWarnings`
   *  (Sprint 2) plus any new warnings this engine itself raised (e.g. a
   *  malformed-but-recoverable field it had to treat cautiously). */
  validationWarnings: string[];

  /** Traceability back to the exact chart intelligence this report was
   *  derived from — diagnostic/audit-trail only, mirrors
   *  `SyntheticChartIntelligence.imageHash`/`provider`. */
  generatedFromImageHash: string;
  provider: SyntheticVisionProviderName;
}

/* ------------------------------ Entry point I/O ------------------------------ */

/**
 * Discriminated result union for the APA engine's entry point (engine.ts).
 * Deliberately narrower than Sprint 2's `SyntheticChartIntelligenceResult`:
 * there is no vision call in this sprint (see engine.ts's header), so the
 * only two realistic outcomes are "the input wasn't usable at all" and
 * "here is the report" — insufficient evidence for a PARTICULAR analytical
 * dimension is represented inside a successful report (each section's own
 * `status`), never as a whole-call failure, because a report can always be
 * produced as long as the input itself is well-formed.
 */
export type SyntheticApaResult =
  /** `intelligence` was not a usable `SyntheticChartIntelligence` at all
   *  (null/undefined, missing required identity fields, or an unrecognized
   *  category) — a defensive runtime guard, since nothing enforces the
   *  TypeScript shape at runtime for every possible caller. Never silently
   *  coerced into a fabricated report. */
  | { status: "malformed_input"; reason: string }
  | { status: "ok"; report: SyntheticApaReport };
