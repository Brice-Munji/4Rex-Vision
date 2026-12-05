/**
 * Focused tests for assembling the final SyntheticChartIntelligence object
 * (buildSyntheticChartIntelligence). Pure, deterministic, no DB/network.
 * Run with:
 *   npx tsx src/lib/synthetic/chart/__tests__/parser.test.ts
 */
import { buildSyntheticChartIntelligence } from "../parser";
import { lookupSyntheticInstrumentBySymbol } from "../../instruments";
import type { SyntheticVisionRead, SyntheticChartReadability } from "../types";

let passed = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail = "") {
  if (cond) passed++;
  else failures.push(`${name}${detail ? " — " + detail : ""}`);
}

function baseRead(overrides: Partial<SyntheticVisionRead> = {}): SyntheticVisionRead {
  return {
    isTradingChart: true,
    platform: "DTrader",
    platformConfidence: 80,
    instrumentRaw: "Volatility 75 Index",
    instrumentConfidence: 90,
    otherInstrumentMentions: [],
    timeframeRaw: "1h",
    timeframe: "H1",
    timeframeConfidence: 90,
    timeframeUnclear: false,
    currentPrice: "912.45",
    priceConfidence: 85,
    priceAxisLegible: true,
    numericConfidenceNote: null,
    imageQualityAi: "Good",
    visionConfidence: 0.85,
    visibleIndicators: [],
    supportLevels: ["905.00"],
    resistanceLevels: ["920.00"],
    candlestickObservations: ["bullish engulfing near support"],
    priceStructureNotes: ["higher highs and higher lows"],
    notDetected: [],
    ...overrides,
  };
}

const readability: SyntheticChartReadability = { pixelScore: 88, pixelLabel: "Good", pixelIssues: [], aiAssessment: "Good" };
const vol75 = lookupSyntheticInstrumentBySymbol("VOLATILITY_75")!;
const stepIndex = lookupSyntheticInstrumentBySymbol("STEP_INDEX")!;

// 1. Happy path — every required field present, confidence computed sanely.
{
  const intelligence = buildSyntheticChartIntelligence({
    read: baseRead(),
    matched: vol75,
    rawDetectedText: "Volatility 75 Index",
    readability,
    provider: "gemini",
    imageHash: "deadbeef",
  });
  check("1a instrument identity carries the registry's own fields", intelligence.instrument.symbol === "VOLATILITY_75" && intelligence.instrument.displayName === "Volatility 75 Index");
  check("1b instrument.verified is honestly carried forward as false (Sprint 1 finding)", intelligence.instrument.verified === false);
  check("1c instrument.category present", intelligence.instrument.category === "VOLATILITY");
  check("1d rawDetectedText matches what was passed in, not re-derived", intelligence.instrument.rawDetectedText === "Volatility 75 Index");
  check("1e timeframe mapped", intelligence.timeframe.value === "H1" && intelligence.timeframe.unclear === false);
  check("1f price present", intelligence.currentPrice.value === "912.45" && intelligence.currentPrice.axisLegible === true);
  check("1g readability passed through untouched", intelligence.readability.pixelScore === 88);
  check("1h price structure notes carried", intelligence.priceStructure.notes.length === 1);
  check("1i candlestick observations carried", intelligence.candlesticks.observations.length === 1);
  check("1j indicators empty array, not omitted", Array.isArray(intelligence.indicators.visible) && intelligence.indicators.visible.length === 0);
  check("1k provider/imageHash passed through", intelligence.provider === "gemini" && intelligence.imageHash === "deadbeef");
  check("1l overall confidence is a sane 0-100 number", intelligence.extractionConfidence.overall >= 0 && intelligence.extractionConfidence.overall <= 100);
  check(
    "1m NO buy/sell/trade-setup-shaped fields leak onto the object",
    !("bias" in intelligence) && !("priceLevels" in intelligence) && !("suggestedDirection" in intelligence) && !("entryZone" in intelligence)
  );
}

// 2. Overall confidence excludes fields that were legitimately absent
//    (never dilutes the average with a zero for an absent field).
{
  const withoutPrice = buildSyntheticChartIntelligence({
    read: baseRead({ currentPrice: null, priceConfidence: 0 }),
    matched: vol75,
    rawDetectedText: "Volatility 75 Index",
    readability,
    provider: "openai",
    imageHash: "abc123",
  });
  // Only instrumentConfidence (90) and timeframeConfidence (90) should be
  // averaged — price is excluded entirely, not counted as 0.
  check(
    "2a a missing price is excluded from the confidence average rather than counted as 0",
    withoutPrice.extractionConfidence.overall === 90,
    `got ${withoutPrice.extractionConfidence.overall}`
  );
}

// 3. Validation warnings surface inside the ok-result, derived from the read.
{
  const withGap = buildSyntheticChartIntelligence({
    read: baseRead({ currentPrice: null, priceConfidence: 0 }),
    matched: vol75,
    rawDetectedText: "Volatility 75 Index",
    readability,
    provider: "mistral",
    imageHash: "xyz",
  });
  check("3a a missing price produces a validation warning in the output", withGap.validationWarnings.some((w) => /price/i.test(w)));
}

// 4. Step Index: an empty structural read produces NO warning (category's
//    normal signature) — this is the one place parser.ts must consult the
//    matched instrument's category, not just the raw read.
{
  const stepRead = baseRead({
    instrumentRaw: "Step Index",
    supportLevels: [],
    resistanceLevels: [],
    candlestickObservations: [],
    priceStructureNotes: [],
  });
  const intelligence = buildSyntheticChartIntelligence({
    read: stepRead,
    matched: stepIndex,
    rawDetectedText: "Step Index",
    readability,
    provider: "anthropic",
    imageHash: "step1",
  });
  check(
    "4a Step Index with zero structural notes produces NO insufficient-history warning",
    !intelligence.validationWarnings.some((w) => /structural reading/i.test(w))
  );
  check("4b Step Index's own category is carried through", intelligence.instrument.category === "STEP");
}

// 5. missingInformation is sourced from the read's own notDetected list,
//    independent of (and not duplicating) validationWarnings' source.
{
  const intelligence = buildSyntheticChartIntelligence({
    read: baseRead({ notDetected: ["visibleIndicators", "chartTitle"] }),
    matched: vol75,
    rawDetectedText: "Volatility 75 Index",
    readability,
    provider: "nvidia",
    imageHash: "m1",
  });
  check("5a missingInformation carries the model's own self-reported gaps", intelligence.missingInformation.includes("visibleIndicators"));
}

const total = passed + failures.length;
// eslint-disable-next-line no-console
console.log(`\nSynthetic chart-intelligence parser tests: ${passed}/${total} passed`);
if (failures.length) {
  // eslint-disable-next-line no-console
  console.log("FAILURES:\n - " + failures.join("\n - "));
  process.exitCode = 1;
}
