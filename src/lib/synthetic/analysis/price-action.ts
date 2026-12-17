/**
 * Synthetic APA Engine — price action analysis (Sprint 3).
 *
 * Source data note: Sprint 2 extracts `candlesticks.observations` as a
 * flat array of short, independent descriptive strings (e.g. "long lower
 * wick near the recent low, suggesting a rejection") — not a structured,
 * indexed candle-by-candle series. "Analyze candle relationships only when
 * the required candle data is available" (Sprint 3 §3) is honoured here by
 * scoping relationship analysis to exactly what's possible from this shape:
 * checking whether MULTIPLE classified observations from the same read
 * agree or conflict with each other (see `consistent` below). This module
 * does not and cannot do true multi-candle sequence analysis (e.g. "the
 * third candle in a five-candle run") — that would require a numeric OHLC
 * series this pipeline never produces.
 *
 * "Do not claim a pattern exists based solely on vague image descriptions"
 * (Sprint 3 §3): an observation is only classified into a NAMED pattern
 * (engulfing, pin bar, doji, hammer, rejection, reversal, continuation,
 * indecision) when its text contains unambiguous matching language. Any
 * observation that doesn't match is carried through as `"unclassified"` —
 * the description is preserved, but no specific pattern name is asserted.
 */

import type { SyntheticChartIntelligence } from "../chart/types";
import type {
  SyntheticAnalyticalRole,
  SyntheticPriceActionAnalysis,
  SyntheticPriceActionObservation,
  SyntheticPriceActionPatternType,
} from "./types";
import { buildEvidence, capConfidence, clampConfidence, dedupeEvidence, firstMatch } from "./validation";

interface PatternRule {
  pattern: SyntheticPriceActionPatternType;
  phrases: readonly string[];
}

// Checked in this order — more specific named-candle patterns before the
// broader behavioural categories, so e.g. "bullish engulfing rejection at
// support" is classified as "engulfing" (the more specific, nameable
// pattern) rather than the vaguer "rejection".
const PATTERN_RULES: readonly PatternRule[] = [
  { pattern: "engulfing", phrases: ["engulfing"] },
  { pattern: "pin_bar", phrases: ["pin bar", "pinbar"] },
  { pattern: "doji", phrases: ["doji"] },
  { pattern: "hammer", phrases: ["hammer", "shooting star", "inverted hammer"] },
  { pattern: "rejection", phrases: ["rejection", "rejected", "long wick", "long lower wick", "long upper wick", "wick"] },
  { pattern: "reversal", phrases: ["reversal", "reversing"] },
  { pattern: "continuation", phrases: ["continuation", "momentum", "displacement", "breakaway"] },
  { pattern: "indecision", phrases: ["indecision", "indecisive", "small-bodied", "small bodied", "choppy candles"] },
];

// The one pair of pattern classifications treated as a direct logical
// opposition worth flagging — see this file's header on scope. Every other
// combination is left unevaluated for mutual consistency rather than
// guessing at a speculative compatibility matrix.
const OPPOSED_PAIR: readonly [SyntheticPriceActionPatternType, SyntheticPriceActionPatternType] = ["reversal", "continuation"];

function classify(text: string): { pattern: SyntheticPriceActionPatternType; matched: string | null } {
  for (const rule of PATTERN_RULES) {
    const matched = firstMatch(text, rule.phrases);
    if (matched) return { pattern: rule.pattern, matched };
  }
  return { pattern: "unclassified", matched: null };
}

export function analyzePriceAction(
  intelligence: SyntheticChartIntelligence,
  role: SyntheticAnalyticalRole
): SyntheticPriceActionAnalysis {
  const texts = intelligence.candlesticks.observations;

  if (texts.length === 0) {
    return {
      status: "insufficient_evidence",
      role,
      observations: [],
      consistent: null,
      confidence: 0,
      summary: "No candlestick observations were extracted, so price action cannot be assessed.",
      evidence: [],
      notes: ["Insufficient chart intelligence to assess price action."],
    };
  }

  const observations: SyntheticPriceActionObservation[] = texts.map((text) => {
    const { pattern, matched } = classify(text);
    return {
      pattern,
      description: text,
      basis: "explicit",
      evidence: [buildEvidence("candlesticks.observations", text)],
    };
  });

  const classified = observations.filter((o) => o.pattern !== "unclassified");
  const notes: string[] = [];
  let consistent: boolean | null = null;

  if (classified.length >= 2) {
    const hasOpposed =
      classified.some((o) => o.pattern === OPPOSED_PAIR[0]) && classified.some((o) => o.pattern === OPPOSED_PAIR[1]);
    consistent = !hasOpposed;
    if (hasOpposed) {
      notes.push(
        `Both "${OPPOSED_PAIR[0]}" and "${OPPOSED_PAIR[1]}" language were found among the extracted candlestick observations — these are directly opposed readings, preserved as a flagged inconsistency rather than resolved in either direction.`
      );
    } else {
      notes.push("Checked only for a direct reversal-vs-continuation conflict; other pattern combinations are not evaluated for mutual consistency.");
    }
  }

  const unclassifiedCount = observations.length - classified.length;
  if (unclassifiedCount > 0) {
    notes.push(
      `${unclassifiedCount} of ${observations.length} candlestick observation(s) did not contain clear enough pattern language to classify into a named pattern — carried through as unclassified rather than guessed.`
    );
  }

  const base = classified.length === 0 ? 40 : consistent === false ? 45 : Math.min(55 + classified.length * 10, 85);
  const confidence = capConfidence(clampConfidence(base), intelligence);
  const evidence = dedupeEvidence(observations.flatMap((o) => o.evidence));

  const summary =
    classified.length === 0
      ? `${observations.length} candlestick observation(s) were extracted but none contained clear enough language to classify into a named pattern.`
      : `${classified.length} of ${observations.length} candlestick observation(s) classify into a named pattern (${Array.from(new Set(classified.map((o) => o.pattern))).join(", ")})${consistent === false ? ", with a flagged internal inconsistency" : ""}.`;

  return {
    status: "ok",
    role,
    observations,
    consistent,
    confidence,
    summary,
    evidence,
    notes,
  };
}
