/**
 * Synthetic APA Engine — breakout & retest analysis (Sprint 3).
 *
 * Combines two independent kinds of evidence, and is explicit in its notes
 * about which kind(s) supported a given conclusion:
 *   1. NUMERIC — whether current price sits outside the extracted
 *      support/resistance range at all (from support-resistance.ts's
 *      already-computed `currentPricePosition`/proximity). This module
 *      takes that result as an input rather than re-parsing levels itself.
 *   2. TEXTUAL — explicit breakout/retest language in the extracted chart
 *      text (`priceStructure.notes` and `candlesticks.observations`).
 * A conclusion backed by both is stronger (and says so) than one backed by
 * only one kind — see `confidence` below. Per Sprint 3 §3's explicit
 * requirements: breakout CONFIRMATION requires more than just "price is
 * outside the range" (that alone is only ever `potential_breakout`, never
 * `confirmed_breakout`, unless the text itself corroborates it), and a
 * retest is never reported as complete/held without explicit textual
 * evidence of the outcome — an in-progress retest with no resolution
 * language stays `retest_in_progress`, never upgraded to `retest_holding`.
 *
 * Category role note: Range Break is this module's primary use case
 * (literally the product's name); Volatility is secondary (classic
 * support/resistance breaks still apply there). Boom/Crash/Jump/Step are
 * `not_applicable` by default — "the breakout IS the spike/jump, not a
 * chart pattern" for Boom/Crash/Jump, and Step has no range to break at
 * all — but, per this directory's uniform policy (see types.ts's header),
 * this module still runs its detection regardless of category, so any
 * unexpected breakout-shaped language in those categories' extracted text
 * is still surfaced rather than silently suppressed.
 */

import type { SyntheticChartIntelligence } from "../chart/types";
import type {
  SyntheticAnalyticalRole,
  SyntheticBreakoutAnalysis,
  SyntheticBreakoutState,
  SyntheticEvidenceRef,
  SyntheticRetestState,
  SyntheticSupportResistanceAnalysis,
} from "./types";
import { buildEvidence, capConfidence, clampConfidence, dedupeEvidence, findMatches } from "./validation";

const BREAKOUT_PHRASES = ["breakout", "broke out", "broken out", "broke through", "pushed through", "broke above", "broke below"];
const FALSE_BREAKOUT_PHRASES = ["false breakout", "failed breakout", "fakeout", "fake breakout", "broke back"];
const APPROACHING_PHRASES = ["approaching", "testing resistance", "testing support", "nearing", "pressing against"];
const RETEST_PHRASES = ["retest", "re-test", "returning to", "pulled back to", "pulling back to"];
const RETEST_HOLDING_PHRASES = ["holding above", "holding below", "retest held", "held the level", "confirmed support", "confirmed resistance"];
const RETEST_FAILED_PHRASES = ["retest failed", "rejected at the level", "rejected back", "broke back below", "broke back above"];
const UP_WORDS = ["above", "resistance", "up", "higher"];
const DOWN_WORDS = ["below", "support", "down", "lower"];

type TaggedText = { value: string; field: "priceStructure.notes" | "candlesticks.observations" };

function matchesWithEvidence(texts: TaggedText[], phrases: readonly string[]): SyntheticEvidenceRef[] {
  const matches = findMatches(texts.map((t) => t.value), phrases);
  return matches.map((m) => {
    const source = texts.find((t) => t.value === m.text)!;
    return buildEvidence(source.field, m.text);
  });
}

function textDirection(refs: SyntheticEvidenceRef[]): "up" | "down" | "unknown" {
  const joined = refs.map((r) => r.quote).join(" ").toLowerCase();
  const up = UP_WORDS.some((w) => joined.includes(w));
  const down = DOWN_WORDS.some((w) => joined.includes(w));
  if (up && !down) return "up";
  if (down && !up) return "down";
  return "unknown";
}

export function analyzeBreakout(
  intelligence: SyntheticChartIntelligence,
  supportResistance: SyntheticSupportResistanceAnalysis,
  role: SyntheticAnalyticalRole
): SyntheticBreakoutAnalysis {
  const texts: TaggedText[] = [
    ...intelligence.priceStructure.notes.map((value) => ({ value, field: "priceStructure.notes" as const })),
    ...intelligence.candlesticks.observations.map((value) => ({ value, field: "candlesticks.observations" as const })),
  ];

  const breakoutEv = matchesWithEvidence(texts, BREAKOUT_PHRASES);
  const falseBreakoutEv = matchesWithEvidence(texts, FALSE_BREAKOUT_PHRASES);
  const approachingEv = matchesWithEvidence(texts, APPROACHING_PHRASES);
  const retestEv = matchesWithEvidence(texts, RETEST_PHRASES);
  const retestHoldingEv = matchesWithEvidence(texts, RETEST_HOLDING_PHRASES);
  const retestFailedEv = matchesWithEvidence(texts, RETEST_FAILED_PHRASES);

  const anyLanguage =
    breakoutEv.length + falseBreakoutEv.length + approachingEv.length + retestEv.length + retestHoldingEv.length + retestFailedEv.length > 0;
  const hasNumericBasis = supportResistance.status === "ok" && supportResistance.currentPricePosition !== "unknown";
  const numericOutsideRange = supportResistance.currentPricePosition === "above_resistance" || supportResistance.currentPricePosition === "below_support";
  const numericNear =
    supportResistance.nearestResistance?.proximity === "near" || supportResistance.nearestSupport?.proximity === "near";

  if (!anyLanguage && !hasNumericBasis) {
    const notApplicable = role === "not_applicable";
    return {
      status: notApplicable ? "not_applicable" : "insufficient_evidence",
      role,
      breakoutState: "none",
      retestState: "not_applicable",
      direction: "unknown",
      confidence: 0,
      summary: notApplicable
        ? "Breakout/retest analysis does not meaningfully apply to this instrument category, and no breakout-shaped language was found."
        : "No breakout/retest language or usable support-resistance position was available to assess this dimension.",
      evidence: [],
      notes: notApplicable ? [] : ["Insufficient chart intelligence to assess breakout/retest conditions."],
    };
  }

  const notes: string[] = [];
  let breakoutState: SyntheticBreakoutState;

  if (falseBreakoutEv.length > 0) {
    breakoutState = "false_breakout_risk";
  } else if (breakoutEv.length > 0 && numericOutsideRange) {
    breakoutState = "confirmed_breakout";
  } else if (numericOutsideRange) {
    breakoutState = "potential_breakout";
    notes.push("Breakout condition is inferred from price position relative to extracted levels only; no explicit breakout language was found in the chart text.");
  } else if (breakoutEv.length > 0) {
    breakoutState = "potential_breakout";
    notes.push("Breakout language was found in the chart text, but current price position relative to extracted levels could not numerically confirm it.");
  } else if (approachingEv.length > 0 || numericNear) {
    breakoutState = "approaching";
  } else {
    breakoutState = "none";
  }

  let direction: "up" | "down" | "unknown" = "unknown";
  if (breakoutState === "confirmed_breakout" || breakoutState === "potential_breakout" || breakoutState === "false_breakout_risk") {
    if (supportResistance.currentPricePosition === "above_resistance") direction = "up";
    else if (supportResistance.currentPricePosition === "below_support") direction = "down";
    else direction = textDirection(breakoutEv.length ? breakoutEv : falseBreakoutEv);
  }

  let retestState: SyntheticRetestState;
  if (breakoutState === "none") {
    retestState = "not_applicable";
  } else if (breakoutState === "approaching") {
    retestState = "not_applicable";
    notes.push("Price has not been assessed as having broken out yet, so retest analysis does not apply.");
  } else if (retestFailedEv.length > 0) {
    retestState = "retest_failed";
  } else if (retestHoldingEv.length > 0) {
    retestState = "retest_holding";
  } else if (retestEv.length > 0) {
    retestState = "retest_in_progress";
    notes.push("A retest is described in the chart text, but its outcome (held vs. failed) is not yet confirmed — not declared complete without sufficient evidence.");
  } else {
    retestState = "awaiting_retest";
  }

  if (role === "not_applicable" && breakoutState !== "none") {
    notes.push("Breakout-shaped language was found for a category where this dimension is not typically applicable — treat this observation with extra caution.");
  }

  let base = 35;
  if (hasNumericBasis && anyLanguage) base = 75;
  else if (hasNumericBasis || anyLanguage) base = 55;
  if (breakoutState === "false_breakout_risk" || retestState === "retest_in_progress") base -= 10;
  const confidence = capConfidence(clampConfidence(base), intelligence);

  const evidence = dedupeEvidence([...breakoutEv, ...falseBreakoutEv, ...approachingEv, ...retestEv, ...retestHoldingEv, ...retestFailedEv]);

  const summary = `Breakout state: ${breakoutState.replace(/_/g, " ")}; retest state: ${retestState.replace(/_/g, " ")}.${
    hasNumericBasis ? ` Current price is ${supportResistance.currentPricePosition.replace(/_/g, " ")} relative to extracted levels.` : ""
  }`;

  return { status: "ok", role, breakoutState, retestState, direction, confidence, summary, evidence, notes };
}
