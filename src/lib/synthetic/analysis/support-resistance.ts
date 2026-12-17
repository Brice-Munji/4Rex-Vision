/**
 * Synthetic APA Engine — support & resistance analysis (Sprint 3).
 *
 * Works ONLY with the level strings Sprint 2 already extracted
 * (`priceStructure.supportLevels`/`resistanceLevels`) plus the current
 * price — it never invents a level that wasn't already on the chart
 * ("Avoid inventing exact levels unsupported by chart data", Sprint 3 §3).
 * What this module adds on top of Sprint 2's own coarse sanity check
 * (chart/validation.ts's `contradictory_levels` warning, which flags the
 * WHOLE read when any support >= any resistance) is a finer-grained,
 * PER-ZONE reliability flag: a specific support zone is only marked
 * unreliable if IT SPECIFICALLY sits at or above some resistance zone, so
 * one contradictory pair doesn't taint every other, non-contradictory
 * level extracted from the same chart. Nothing is ever dropped — a
 * zone flagged unreliable is still returned, just annotated.
 *
 * "Near"/"distant" is deliberately computed RELATIVE TO THIS CHART'S OWN
 * visible support-resistance spread (within 15% of the resistance−support
 * range counts as "near"), not against a fixed universal price-percentage
 * threshold — a fixed global percentage would itself be an invented,
 * unverified assumption (what counts as "near" is wildly different for a
 * Volatility 10 Index chart vs a Boom 1000 Index chart). The 15% figure is
 * a stated, simple heuristic, not a scientific claim — see
 * `NEAR_PROXIMITY_FRACTION` below.
 */

import type { SyntheticChartIntelligence } from "../chart/types";
import type {
  SyntheticAnalyticalRole,
  SyntheticLevelZone,
  SyntheticPricePosition,
  SyntheticSupportResistanceAnalysis,
} from "./types";
import { buildEvidence, capConfidence, clampConfidence, dedupeEvidence, hasAnyText, parseLeadingNumber } from "./validation";

/** A zone within 15% of the chart's own visible resistance-support spread
 *  (from the current price) counts as "near". Stated heuristic, not a
 *  scientific derivation — see this file's header. */
const NEAR_PROXIMITY_FRACTION = 0.15;

function buildZones(
  raws: readonly string[],
  kind: "support" | "resistance",
  field: "priceStructure.supportLevels" | "priceStructure.resistanceLevels",
  currentPriceValue: number | null
): SyntheticLevelZone[] {
  return raws.map((raw) => {
    const value = parseLeadingNumber(raw);
    const distanceFromCurrentPrice = value !== null && currentPriceValue !== null ? value - currentPriceValue : null;
    const distanceFromCurrentPricePct =
      distanceFromCurrentPrice !== null && currentPriceValue !== null && currentPriceValue !== 0
        ? (distanceFromCurrentPrice / currentPriceValue) * 100
        : null;
    return {
      kind,
      raw,
      value,
      proximity: "unknown",
      distanceFromCurrentPrice,
      distanceFromCurrentPricePct,
      reliable: true,
      evidence: [buildEvidence(field, raw)],
    };
  });
}

/** Marks a support zone unreliable if it sits at or above ANY resistance
 *  zone's value, and vice versa — the per-zone refinement of Sprint 2's
 *  aggregate contradiction check (see this file's header). Mutates the
 *  `reliable` flag on the passed-in zones in place; returns nothing. */
function flagContradictions(supports: SyntheticLevelZone[], resistances: SyntheticLevelZone[]): boolean {
  let anyFlagged = false;
  for (const s of supports) {
    if (s.value === null) continue;
    if (resistances.some((r) => r.value !== null && r.value <= s.value!)) {
      s.reliable = false;
      anyFlagged = true;
    }
  }
  for (const r of resistances) {
    if (r.value === null) continue;
    if (supports.some((s) => s.value !== null && s.value >= r.value!)) {
      r.reliable = false;
      anyFlagged = true;
    }
  }
  return anyFlagged;
}

function applyProximity(zones: SyntheticLevelZone[], supports: SyntheticLevelZone[], resistances: SyntheticLevelZone[]): void {
  const supportValues = supports.map((s) => s.value).filter((v): v is number => v !== null);
  const resistanceValues = resistances.map((r) => r.value).filter((v): v is number => v !== null);
  if (!supportValues.length || !resistanceValues.length) return; // can't compute a spread — leave "unknown"

  const spread = Math.max(...resistanceValues) - Math.min(...supportValues);
  if (!Number.isFinite(spread) || spread < 0) return;

  for (const zone of zones) {
    if (zone.distanceFromCurrentPrice === null) continue;
    const threshold = spread * NEAR_PROXIMITY_FRACTION;
    zone.proximity = Math.abs(zone.distanceFromCurrentPrice) <= threshold ? "near" : "distant";
  }
}

function derivePosition(
  currentPriceValue: number | null,
  supportValues: number[],
  resistanceValues: number[]
): SyntheticPricePosition {
  if (currentPriceValue === null) return "unknown";
  if (resistanceValues.length && currentPriceValue > Math.max(...resistanceValues)) return "above_resistance";
  if (supportValues.length && currentPriceValue < Math.min(...supportValues)) return "below_support";
  if (resistanceValues.length && supportValues.length) return "inside_range";
  return "unknown";
}

function nearest(zones: SyntheticLevelZone[]): SyntheticLevelZone | null {
  const withDistance = zones.filter((z) => z.distanceFromCurrentPrice !== null);
  if (!withDistance.length) return null;
  return withDistance.reduce((best, z) => (Math.abs(z.distanceFromCurrentPrice!) < Math.abs(best.distanceFromCurrentPrice!) ? z : best));
}

export function analyzeSupportResistance(
  intelligence: SyntheticChartIntelligence,
  role: SyntheticAnalyticalRole
): SyntheticSupportResistanceAnalysis {
  const { supportLevels, resistanceLevels } = intelligence.priceStructure;
  // As in market-structure.ts: the status decision below is driven by the
  // generic, table-sourced `role`, never by re-deriving a category
  // special-case here. `isStep` is used ONLY to pick more specific wording.
  const notApplicableRole = role === "not_applicable";
  const isStep = intelligence.instrument.category === "STEP";

  if (!hasAnyText(supportLevels, resistanceLevels)) {
    return {
      status: notApplicableRole ? "not_applicable" : "insufficient_evidence",
      role,
      zones: [],
      nearestSupport: null,
      nearestResistance: null,
      currentPricePosition: "unknown",
      confidence: 0,
      summary: notApplicableRole
        ? isStep
          ? "Step Index has no support/resistance structure by design — an empty assessment is the expected, correct result."
          : "Support/resistance analysis does not meaningfully apply to this instrument category, and no levels were extracted either."
        : "No support or resistance levels were extracted, so this dimension cannot be assessed.",
      evidence: [],
      notes: notApplicableRole ? [] : ["Insufficient chart intelligence to assess support/resistance."],
    };
  }

  const currentPriceValue = intelligence.currentPrice.value ? parseLeadingNumber(intelligence.currentPrice.value) : null;
  const supports = buildZones(supportLevels, "support", "priceStructure.supportLevels", currentPriceValue);
  const resistances = buildZones(resistanceLevels, "resistance", "priceStructure.resistanceLevels", currentPriceValue);
  const zones = [...supports, ...resistances];

  const anyContradiction = flagContradictions(supports, resistances);
  applyProximity(zones, supports, resistances);

  const supportValues = supports.map((s) => s.value).filter((v): v is number => v !== null);
  const resistanceValues = resistances.map((r) => r.value).filter((v): v is number => v !== null);
  const currentPricePosition = derivePosition(currentPriceValue, supportValues, resistanceValues);

  const notes: string[] = [];
  if (anyContradiction) {
    notes.push("One or more extracted levels contradict each other (a support at or above a resistance) — the specific affected zones are flagged unreliable, not dropped.");
  }
  if (currentPriceValue === null && intelligence.currentPrice.value) {
    notes.push("The current price string could not be parsed as a number, so proximity/position relative to price could not be computed.");
  }
  if (notApplicableRole) {
    notes.push(
      isStep
        ? "Support/resistance language was found for a Step Index chart, which is atypical — Step Index has no range structure by design. Treat this observation with extra caution."
        : "Support/resistance levels were found for a category where this dimension is not typically applicable — treat this observation with extra caution."
    );
  }

  const parseableCount = zones.filter((z) => z.value !== null).length;
  let base = parseableCount >= 3 ? 75 : parseableCount === 2 ? 65 : parseableCount === 1 ? 55 : 35;
  if (anyContradiction) base -= 15;
  if (currentPriceValue === null) base -= 10;
  const confidence = capConfidence(clampConfidence(base), intelligence);

  const evidence = dedupeEvidence(zones.flatMap((z) => z.evidence));

  const summaryParts: string[] = [];
  summaryParts.push(`${supports.length} support level${supports.length === 1 ? "" : "s"} and ${resistances.length} resistance level${resistances.length === 1 ? "" : "s"} extracted.`);
  if (currentPricePosition !== "unknown") {
    summaryParts.push(
      currentPricePosition === "inside_range"
        ? "Current price sits within the extracted range."
        : currentPricePosition === "above_resistance"
          ? "Current price sits above every extracted resistance level."
          : "Current price sits below every extracted support level."
    );
  }

  return {
    status: "ok",
    role,
    zones,
    nearestSupport: nearest(supports),
    nearestResistance: nearest(resistances),
    currentPricePosition,
    confidence,
    summary: summaryParts.join(" "),
    evidence,
    notes,
  };
}
