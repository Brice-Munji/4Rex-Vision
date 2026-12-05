/**
 * Synthetic Chart Intelligence — assembly (Sprint 2).
 *
 * Pure function, no I/O: turns an already-normalized `SyntheticVisionRead`
 * plus an already-confirmed instrument match (via
 * `assessSyntheticInstrumentExtraction` in validation.ts) into the final,
 * public `SyntheticChartIntelligence` contract. Deliberately the ONLY place
 * that assembles the public type, so every field's provenance is traceable
 * to one spot.
 */

import type { SyntheticInstrument } from "../instruments";
import { validateSyntheticChartRead } from "./validation";
import type {
  SyntheticChartIntelligence,
  SyntheticChartReadability,
  SyntheticVisionProviderName,
  SyntheticVisionRead,
} from "./types";

export interface BuildChartIntelligenceInput {
  read: SyntheticVisionRead;
  /** The registry entry an earlier `assessSyntheticInstrumentExtraction`
   *  call already confirmed for this read. This function does not
   *  re-validate the match — it trusts the caller ran that gate first. */
  matched: SyntheticInstrument;
  /** The exact on-chart text the instrument match was made from, passed
   *  explicitly (rather than re-read from `read.instrumentRaw`) so this
   *  function's output can guarantee a non-null string without an
   *  unchecked fallback. */
  rawDetectedText: string;
  readability: SyntheticChartReadability;
  provider: SyntheticVisionProviderName;
  imageHash: string;
}

function average(values: number[]): number {
  if (!values.length) return 0;
  return Math.round(values.reduce((s, n) => s + n, 0) / values.length);
}

export function buildSyntheticChartIntelligence(
  input: BuildChartIntelligenceInput
): SyntheticChartIntelligence {
  const { read, matched, rawDetectedText, readability, provider, imageHash } = input;

  const emptyStructureIsExpected = matched.category === "STEP";
  const issues = validateSyntheticChartRead({ read, emptyStructureIsExpected });
  const validationWarnings = issues.filter((i) => i.severity === "warning").map((i) => i.message);

  // Overall confidence is averaged only across fields this read actually
  // detected — a field that's legitimately absent (e.g. no visible price)
  // must never dilute confidence down by being counted as a zero (mirrors
  // Forex's buildMetadata() overallConfidence pattern in src/actions/analyze.ts).
  const detected: number[] = [read.instrumentConfidence];
  if (read.timeframe !== "Unknown") detected.push(read.timeframeConfidence);
  if (read.currentPrice) detected.push(read.priceConfidence);

  return {
    instrument: {
      symbol: matched.symbol,
      displayName: matched.displayName,
      category: matched.category,
      verified: matched.verified,
      rawDetectedText,
      confidence: read.instrumentConfidence,
    },
    timeframe: {
      value: read.timeframe === "Unknown" ? null : read.timeframe,
      raw: read.timeframeRaw,
      confidence: read.timeframe === "Unknown" ? 0 : read.timeframeConfidence,
      unclear: read.timeframeUnclear || read.timeframe === "Unknown",
    },
    currentPrice: {
      value: read.currentPrice,
      confidence: read.currentPrice ? read.priceConfidence : 0,
      axisLegible: read.priceAxisLegible,
    },
    readability,
    priceStructure: {
      notes: read.priceStructureNotes,
      supportLevels: read.supportLevels,
      resistanceLevels: read.resistanceLevels,
    },
    candlesticks: { observations: read.candlestickObservations },
    indicators: { visible: read.visibleIndicators },
    extractionConfidence: {
      overall: average(detected),
      visionModelConfidence: read.visionConfidence,
    },
    missingInformation: read.notDetected,
    validationWarnings,
    provider,
    imageHash,
  };
}
