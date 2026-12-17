/**
 * Synthetic Chart Intelligence — deterministic validation (Sprint 2).
 *
 * Parallel in spirit to `src/lib/rex/pair-integrity.ts`'s STRICT VALIDATION /
 * RESPONSE GUARD pair, but NOT an import from it (see types.ts's header) —
 * written independently against the synthetic registry instead of currency
 * codes, and against this sprint's own hard-error/warning taxonomy (which
 * deliberately differs from pair-integrity.ts's in one important way: an
 * UNSUPPORTED instrument is a hard stop here, never a soft "recognized but
 * unsupported" pass-through, per the Sprint 2 product decision — see
 * `assessSyntheticInstrumentExtraction()` below).
 *
 * Two independent concerns, kept in two independent exported checks so each
 * is unit-testable on its own:
 *   1. Instrument extraction/identification (is there a confident, conflict-
 *      free, supported instrument identity to attach to this read at all?).
 *   2. General chart-read validation (readability, timeframe, price,
 *      structural sufficiency, numeric sanity) — produces WARNINGS that
 *      allow partial chart intelligence, never a hard stop on their own.
 *
 * Hard-error vs. warning taxonomy used throughout this module, decided and
 * documented here (not left implicit) because the product spec listed seven
 * conditions to validate without assigning each a severity:
 *   HARD ERRORS (prevent analysis — no SyntheticChartIntelligence produced):
 *     - Chart is unreadable / not a trading chart at all.
 *     - No instrument could be read at all.
 *     - What was read does not match any registered synthetic instrument
 *       (includes real Forex/other instruments, and real-but-out-of-scope
 *       Deriv products like "Volatility 150 Index").
 *     - Instrument confidence is below the trust floor.
 *     - Conflicting instrument identification (a DIFFERENT registered
 *       instrument is also apparently identified on the same chart).
 *   WARNINGS (partial chart intelligence still returned):
 *     - Missing/unclear timeframe.
 *     - Missing/unclear current price.
 *     - Insufficient visible price history for structural reading (EXCEPT
 *       for Step Index, where an empty structural read is the category's
 *       normal, expected signature — see instruments.ts's capability notes
 *       carried over from the Sprint 0 spec's applicability table).
 *     - Internally contradictory numeric levels (e.g. support >= resistance)
 *       — the specific offending values are dropped, not the whole read.
 *   NEVER a warning at all: zero visible indicators. That is the normal,
 *   expected case for most charts and must never reduce confidence or
 *   produce a warning entry — per the Sprint 2 spec's explicit instruction
 *   not to reject/penalize a chart for an absent optional indicator.
 */

import { normalizeSyntheticInstrument, unsupportedReason, type SyntheticInstrument } from "../instruments";
import type { SyntheticVisionRead } from "./types";

/** Minimum instrument-detection confidence to trust an extracted instrument —
 *  same threshold reasoning as Forex's PAIR_MIN_CONFIDENCE, chosen
 *  independently (not imported) for the same isolation reason as elsewhere
 *  in this directory. */
export const SYNTHETIC_INSTRUMENT_MIN_CONFIDENCE = 55;

/* ------------------------- Instrument extraction/identity ------------------------- */

export interface InstrumentExtractionInput {
  rawText: string | null;
  instrumentConfidence: number; // 0-100
  otherInstrumentMentions: string[];
}

export interface InstrumentExtractionResult {
  confident: boolean;
  /** The matched registry entry — present only when `confident` is true. */
  matched?: SyntheticInstrument;
  /** Reason extraction failed, for logging/error messages — never shown as
   *  a guess, and never used to silently substitute a different instrument. */
  reason?: "no-instrument" | "unsupported" | "low-confidence" | "conflicting";
  /** Human-readable detail for the failure reason, where one applies. */
  detail?: string;
}

/**
 * STRICT VALIDATION — decide whether a confident, conflict-free, supported
 * instrument identity can be attached to this read. Never guesses, never
 * substitutes, never defaults: a `confident: false` result means the caller
 * must stop and surface a clear "instrument not identified" error, exactly
 * as the Sprint 2 spec requires ("reject unknown or unsupported instruments"
 * / "return a clear error when the instrument cannot be identified reliably").
 */
export function assessSyntheticInstrumentExtraction(
  input: InstrumentExtractionInput
): InstrumentExtractionResult {
  if (!input.rawText) {
    return { confident: false, reason: "no-instrument" };
  }

  const normalized = normalizeSyntheticInstrument(input.rawText);
  if (!normalized) {
    return { confident: false, reason: "unsupported", detail: unsupportedReason(input.rawText) };
  }

  if (input.instrumentConfidence < SYNTHETIC_INSTRUMENT_MIN_CONFIDENCE) {
    return { confident: false, reason: "low-confidence" };
  }

  // CONFLICT CHECK: if any OTHER instrument-like text on the chart resolves
  // to a DIFFERENT registered instrument than the primary match, the read is
  // internally ambiguous — e.g. a chart that appears to show both a
  // "Volatility 75 Index" title and a "Boom 1000" watermark. Text that
  // doesn't resolve to any known instrument is NOT a conflict (it's just
  // unrelated text — a watchlist panel, etc.) and is ignored here.
  const conflicting = input.otherInstrumentMentions
    .map((mention) => normalizeSyntheticInstrument(mention)?.instrument)
    .filter((other): other is SyntheticInstrument => !!other)
    .find((other) => other.symbol !== normalized.instrument.symbol);

  if (conflicting) {
    return {
      confident: false,
      reason: "conflicting",
      detail: `Both "${normalized.instrument.displayName}" and "${conflicting.displayName}" appear to be identified on the same chart.`,
    };
  }

  return { confident: true, matched: normalized.instrument };
}

/* ------------------------------ Chart-level validation ----------------------------- */

export type SyntheticValidationSeverity = "error" | "warning";

export interface SyntheticValidationIssue {
  severity: SyntheticValidationSeverity;
  code: string;
  message: string;
}

/** Best-effort leading-number extraction from a free-text price/level
 *  string (e.g. "905.32", "~900-905", "900 (approx)") — tolerant, never
 *  throws, returns null when nothing parseable is found. Used only for a
 *  sanity check (is support below resistance), never for display. */
export function parseLeadingNumber(raw: string): number | null {
  const m = raw.replace(/,/g, "").match(/-?\d+(\.\d+)?/);
  if (!m) return null;
  const n = parseFloat(m[0]);
  return Number.isFinite(n) ? n : null;
}

export interface ChartReadValidationInput {
  read: SyntheticVisionRead;
  /** Whether the matched instrument's category is one where an empty
   *  structural read is normal (Step Index) rather than a gap worth
   *  flagging. Passed in rather than re-derived here, so this module
   *  doesn't need its own copy of the category-applicability table. */
  emptyStructureIsExpected: boolean;
}

/**
 * General chart-read validation — produces WARNINGS only (this function
 * never returns a hard-error signal; readability/instrument hard stops are
 * decided earlier in the pipeline, by `assessSyntheticInstrumentExtraction`
 * and the chart-context readability gate). Partial chart intelligence is
 * always still produced alongside these warnings.
 */
export function validateSyntheticChartRead(input: ChartReadValidationInput): SyntheticValidationIssue[] {
  const { read } = input;
  const issues: SyntheticValidationIssue[] = [];

  if (read.timeframeUnclear || read.timeframe === "Unknown") {
    issues.push({
      severity: "warning",
      code: "timeframe_unclear",
      message: "The chart's timeframe could not be confidently read.",
    });
  }

  if (!read.currentPrice) {
    issues.push({
      severity: "warning",
      code: "price_not_detected",
      message: "The current price could not be confidently read from the chart.",
    });
  } else if (!read.priceAxisLegible) {
    issues.push({
      severity: "warning",
      code: "price_axis_not_legible",
      message: "The price axis was not clearly legible, so the reported price is approximate.",
    });
  }

  const hasStructuralSignal =
    read.priceStructureNotes.length > 0 ||
    read.candlestickObservations.length > 0 ||
    read.supportLevels.length > 0 ||
    read.resistanceLevels.length > 0;
  if (!hasStructuralSignal && !input.emptyStructureIsExpected) {
    issues.push({
      severity: "warning",
      code: "insufficient_price_history",
      message: "Not enough visible price structure was found to support a structural reading.",
    });
  }

  // Numeric sanity: every parseable support level should sit below every
  // parseable resistance level. A violation doesn't invalidate the whole
  // read — it's surfaced as a warning so a caller knows to treat those
  // specific levels with caution (this function never mutates/drops them;
  // the caller decides whether to keep or filter).
  const supports = read.supportLevels.map(parseLeadingNumber).filter((n): n is number => n !== null);
  const resistances = read.resistanceLevels.map(parseLeadingNumber).filter((n): n is number => n !== null);
  if (supports.length && resistances.length && Math.max(...supports) >= Math.min(...resistances)) {
    issues.push({
      severity: "warning",
      code: "contradictory_levels",
      message: "A reported support level is at or above a reported resistance level — treat these levels with caution.",
    });
  }

  if (read.numericConfidenceNote) {
    issues.push({ severity: "warning", code: "numeric_approximate", message: read.numericConfidenceNote });
  }

  // Deliberately NOT a warning: read.visibleIndicators.length === 0. An
  // absent optional indicator is the normal case — see this file's header.

  return issues;
}
