/**
 * Synthetic APA Engine — volatility assessment (Sprint 3).
 *
 * Two independent kinds of signal, combined but never conflated:
 *   1. QUALITATIVE — deterministic phrase detection over the free-text
 *      fields ("steady", "choppy", "sharp move", etc.), the same keyword-
 *      matching approach every other module in this directory uses.
 *   2. NUMERIC — `visibleRangePct`, a purely geometric calculation: the
 *      extracted resistance-support spread as a percentage of current
 *      price. This is deliberately NOT presented as a statistical
 *      volatility measure (no standard deviation, ATR, or time-series
 *      computation is possible from the fields Sprint 2 extracts — there
 *      is no OHLC series, only a handful of point-in-time level strings)
 *      and is NEVER a pip-based calculation ("Do not apply Forex pip-based
 *      calculations", Sprint 3 §3) — it's a plain percentage of price,
 *      meaningful identically across every synthetic category.
 *
 * `instrumentContextNote` is a THIRD, explicitly separate kind of content:
 * general, category-level product context (e.g. "Volatility indices are
 * named for an approximate constant-volatility tier"). This is definitional
 * knowledge about the PRODUCT CATEGORY, not something derived from this
 * particular chart — it is never used in the calculation above, and never
 * counted as "chart evidence" for this section's `status`. It is also,
 * per src/lib/synthetic/instruments.ts's module header, NOT independently
 * verified against Deriv's platform this session — presented as general
 * context, not an authoritative constant.
 */

import type { SyntheticChartIntelligence } from "../chart/types";
import type { SyntheticAnalyticalRole, SyntheticEvidenceRef, SyntheticSupportResistanceAnalysis, SyntheticVolatilityAnalysis, SyntheticVolatilityCharacter } from "./types";
import { buildEvidence, capConfidence, clampConfidence, dedupeEvidence, hasAnyText, parseLeadingNumber } from "./validation";
import type { SyntheticCategory } from "../instruments";

const LOW_PHRASES = ["steady", "calm", "low volatility", "tight range", "small-bodied candles", "small bodied candles", "quiet"];
const ELEVATED_PHRASES = ["sharp move", "sharp spike", "large range", "choppy", "volatile", "wide swings", "big candles", "aggressive move", "sharp rally", "sharp drop"];
const MODERATE_PHRASES = ["moderate volatility", "normal volatility", "average range", "moderate price action"];

function contextNoteFor(category: SyntheticCategory, displayName: string): string | null {
  switch (category) {
    case "VOLATILITY":
      return (
        `${displayName} is named for an approximate constant-volatility tier; Deriv documents each Volatility ` +
        `Index's target annualized volatility level to roughly match its number. This is general product context ` +
        `carried from the instrument registry, not independently verified from this chart or this session (see ` +
        `src/lib/synthetic/instruments.ts), and is not used in any calculation in this section.`
      );
    case "STEP":
      return (
        "Step Index moves in fixed-size increments by design — its tick-level displacement is constant by " +
        "construction, not something this chart's visible range can meaningfully characterize as 'high' or 'low' " +
        "volatility in the conventional sense."
      );
    case "BOOM_CRASH":
      return (
        `${displayName}'s volatility character is dominated by discrete spike events rather than continuous price ` +
        "fluctuation — see the spike analysis section for the event-driven view. This section covers only the " +
        "continuous, between-events displacement."
      );
    case "JUMP":
      return (
        `${displayName}'s volatility character is dominated by discrete jump events rather than continuous price ` +
        "fluctuation — see the spike analysis section for the event-driven view. This section covers only the " +
        "continuous, between-events displacement."
      );
    case "RANGE_BREAK":
      return null;
    default:
      return null;
  }
}

function classifyCharacter(text: string[]): { character: SyntheticVolatilityCharacter; conflict: boolean; matchedLow: string[]; matchedElevated: string[]; matchedModerate: string[] } {
  const lower = text.map((t) => t.toLowerCase());
  const matchedLow = text.filter((_, i) => LOW_PHRASES.some((p) => lower[i].includes(p)));
  const matchedElevated = text.filter((_, i) => ELEVATED_PHRASES.some((p) => lower[i].includes(p)));
  const matchedModerate = text.filter((_, i) => MODERATE_PHRASES.some((p) => lower[i].includes(p)));

  if (matchedModerate.length && !matchedLow.length && !matchedElevated.length) {
    return { character: "moderate", conflict: false, matchedLow, matchedElevated, matchedModerate };
  }
  if (matchedLow.length && matchedElevated.length) {
    return { character: "unknown", conflict: true, matchedLow, matchedElevated, matchedModerate };
  }
  if (matchedElevated.length) return { character: "elevated", conflict: false, matchedLow, matchedElevated, matchedModerate };
  if (matchedLow.length) return { character: "low", conflict: false, matchedLow, matchedElevated, matchedModerate };
  return { character: "unknown", conflict: false, matchedLow, matchedElevated, matchedModerate };
}

export function analyzeVolatility(
  intelligence: SyntheticChartIntelligence,
  supportResistance: SyntheticSupportResistanceAnalysis,
  role: SyntheticAnalyticalRole
): SyntheticVolatilityAnalysis {
  const { category, displayName } = intelligence.instrument;
  const instrumentContextNote = contextNoteFor(category, displayName);

  const texts = [...intelligence.priceStructure.notes, ...intelligence.candlesticks.observations];
  const { character, conflict, matchedLow, matchedElevated, matchedModerate } = classifyCharacter(texts);

  const supportValues = supportResistance.zones.filter((z) => z.kind === "support" && z.value !== null).map((z) => z.value as number);
  const resistanceValues = supportResistance.zones.filter((z) => z.kind === "resistance" && z.value !== null).map((z) => z.value as number);
  const currentPriceRaw = intelligence.currentPrice.value;
  const currentPriceValue = currentPriceRaw ? parseLeadingNumber(currentPriceRaw) : null;
  let visibleRangePct: number | null = null;
  if (supportValues.length && resistanceValues.length && currentPriceValue !== null && currentPriceValue !== 0) {
    visibleRangePct = Math.round(((Math.max(...resistanceValues) - Math.min(...supportValues)) / currentPriceValue) * 10000) / 100;
  }

  const qualitativeFound = matchedLow.length + matchedElevated.length + matchedModerate.length > 0;

  const notes: string[] = [];
  if (conflict) {
    notes.push("Both low-volatility and elevated-volatility language were found in the extracted chart text — preserved as unknown rather than resolved in either direction.");
  }
  if (!qualitativeFound && visibleRangePct === null && !hasAnyText(texts)) {
    notes.push("No volatility-related text or numeric level data was available.");
  }

  if (!qualitativeFound && visibleRangePct === null) {
    return {
      status: "insufficient_evidence",
      role,
      observedCharacter: "unknown",
      visibleRangePct: null,
      instrumentContextNote,
      confidence: 0,
      summary: "No chart-derived volatility signal (qualitative language or numeric range) was available.",
      evidence: [],
      notes,
    };
  }

  let base = 30;
  if (qualitativeFound) base += 25;
  if (visibleRangePct !== null) base += 25;
  if (conflict) base -= 20;
  const confidence = capConfidence(clampConfidence(base), intelligence);

  const qualitativeEvidence: SyntheticEvidenceRef[] = [...matchedLow, ...matchedElevated, ...matchedModerate].map((q) =>
    buildEvidence(
      intelligence.priceStructure.notes.includes(q) ? "priceStructure.notes" : "candlesticks.observations",
      q
    )
  );
  // Cite only the zones that actually participated in the visibleRangePct
  // arithmetic above (the max resistance and min support specifically) —
  // not every parseable level extracted, so this evidence list stays an
  // exact account of what produced this number rather than a loose "some
  // of this chart's levels" gesture.
  const numericEvidence: SyntheticEvidenceRef[] =
    visibleRangePct !== null
      ? [
          ...supportResistance.zones.filter((z) => z.kind === "resistance" && z.value === Math.max(...resistanceValues)).map((z) => z.evidence[0]),
          ...supportResistance.zones.filter((z) => z.kind === "support" && z.value === Math.min(...supportValues)).map((z) => z.evidence[0]),
          buildEvidence("currentPrice.value", currentPriceRaw as string),
        ]
      : [];
  const evidence = dedupeEvidence([...qualitativeEvidence, ...numericEvidence]);

  const summaryParts: string[] = [];
  summaryParts.push(
    character === "unknown"
      ? "No single, unambiguous qualitative volatility character could be determined from the extracted text."
      : `Extracted text is consistent with ${character} visible volatility.`
  );
  if (visibleRangePct !== null) {
    summaryParts.push(`The extracted resistance-support spread is approximately ${visibleRangePct}% of current price.`);
  }

  return {
    status: "ok",
    role,
    observedCharacter: character,
    visibleRangePct,
    instrumentContextNote,
    confidence,
    summary: summaryParts.join(" "),
    evidence,
    notes,
  };
}
