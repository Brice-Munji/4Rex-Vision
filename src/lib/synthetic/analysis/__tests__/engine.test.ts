/**
 * Integration tests for engine.ts — the full
 * SyntheticChartIntelligence -> SyntheticApaReport pipeline across every
 * instrument category, malformed-input handling, insufficient-evidence
 * end-to-end behaviour, and the strict output schema (including a direct
 * check that no Sprint 4 trade-setup concept ever leaks into the report).
 * Pure, deterministic, no DB/network, no AI calls. Run with:
 *   npx tsx src/lib/synthetic/analysis/__tests__/engine.test.ts
 */
import { runSyntheticApaAnalysis } from "../engine";
import { isValidSyntheticApaReport, scanForForbiddenKeys } from "../validation";
import type { SyntheticChartIntelligence } from "../../chart/types";
import type { SyntheticApaReport } from "../types";

let passed = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail = "") {
  if (cond) passed++;
  else failures.push(`${name}${detail ? " — " + detail : ""}`);
}

function baseIntelligence(overrides: Partial<SyntheticChartIntelligence> = {}): SyntheticChartIntelligence {
  return {
    instrument: { symbol: "VOLATILITY_75", displayName: "Volatility 75 Index", category: "VOLATILITY", verified: false, rawDetectedText: "Volatility 75 Index", confidence: 90 },
    timeframe: { value: "H1", raw: "1h", confidence: 90, unclear: false },
    currentPrice: { value: "912.45", confidence: 85, axisLegible: true },
    readability: { pixelScore: 80, pixelLabel: "Good", pixelIssues: [], aiAssessment: "Good" },
    priceStructure: { notes: [], supportLevels: [], resistanceLevels: [] },
    candlesticks: { observations: [] },
    indicators: { visible: [] },
    extractionConfidence: { overall: 85, visionModelConfidence: 0.8 },
    missingInformation: [],
    validationWarnings: [],
    provider: "openai",
    imageHash: "abc123",
    ...overrides,
  };
}

/* ── 1. Full pipeline, realistic Volatility fixture ─────────────────────── */
{
  const intelligence = baseIntelligence({
    priceStructure: { notes: ["Price is making higher highs and higher lows across the visible range"], supportLevels: ["900.00"], resistanceLevels: ["925.00"] },
    candlesticks: { observations: ["bullish engulfing candle near support"] },
  });
  const result = runSyntheticApaAnalysis(intelligence);
  check("1a status ok", result.status === "ok");
  if (result.status === "ok") {
    const check1 = isValidSyntheticApaReport(result.report);
    check("1b passes strict output schema", check1.ok, check1.errors.join("; "));
    check("1c market structure found an uptrend", result.report.marketStructure.trendDirection === "Uptrend");
    check("1d overall confidence <= extraction confidence", result.report.overallConfidence <= intelligence.extractionConfidence.overall);
    check("1e disclaimer sentence present", result.report.overallSummary.includes("not a trading recommendation"));
    check("1f evidence is non-empty and traceable", result.report.evidence.some((e) => e.quote === "900.00"));
  }
}

/* ── 2. Every category produces a valid, well-formed report ─────────────── */
const categoryFixtures: Array<{ label: string; intelligence: SyntheticChartIntelligence }> = [
  {
    label: "Volatility",
    intelligence: baseIntelligence({
      priceStructure: { notes: ["uptrend with higher highs"], supportLevels: ["900"], resistanceLevels: ["925"] },
      candlesticks: { observations: ["bullish engulfing near support"] },
    }),
  },
  {
    label: "Boom/Crash",
    intelligence: baseIntelligence({
      instrument: { symbol: "BOOM_1000", displayName: "Boom 1000 Index", category: "BOOM_CRASH", verified: false, rawDetectedText: "Boom 1000 Index", confidence: 90 },
      priceStructure: { notes: ["A sudden spike up occurred about 10 candles ago"], supportLevels: [], resistanceLevels: [] },
      candlesticks: { observations: ["small-bodied candles drifting downward between spikes"] },
    }),
  },
  {
    label: "Step Index",
    intelligence: baseIntelligence({
      instrument: { symbol: "STEP_INDEX", displayName: "Step Index", category: "STEP", verified: false, rawDetectedText: "Step Index", confidence: 90 },
      priceStructure: { notes: [], supportLevels: [], resistanceLevels: [] },
      candlesticks: { observations: [] },
    }),
  },
  {
    label: "Jump",
    intelligence: baseIntelligence({
      instrument: { symbol: "JUMP_25", displayName: "Jump 25 Index", category: "JUMP", verified: false, rawDetectedText: "Jump 25 Index", confidence: 90 },
      priceStructure: { notes: ["A sharp jump down occurred recently"], supportLevels: [], resistanceLevels: [] },
      candlesticks: { observations: [] },
    }),
  },
  {
    label: "Range Break",
    intelligence: baseIntelligence({
      instrument: { symbol: "RANGE_BREAK_100", displayName: "Range Break 100 Index", category: "RANGE_BREAK", verified: false, rawDetectedText: "Range Break 100 Index", confidence: 90 },
      priceStructure: { notes: ["Price broke above the range resistance"], supportLevels: ["900"], resistanceLevels: ["925"] },
      currentPrice: { value: "950", confidence: 85, axisLegible: true },
      candlesticks: { observations: [] },
    }),
  },
];

for (const { label, intelligence } of categoryFixtures) {
  const result = runSyntheticApaAnalysis(intelligence);
  check(`2 [${label}] status ok`, result.status === "ok");
  if (result.status === "ok") {
    const schemaCheck = isValidSyntheticApaReport(result.report);
    check(`2 [${label}] passes strict output schema`, schemaCheck.ok, schemaCheck.errors.join("; "));
    check(`2 [${label}] instrument category matches`, result.report.instrument.category === intelligence.instrument.category);
    check(`2 [${label}] overall confidence within [0,100]`, result.report.overallConfidence >= 0 && result.report.overallConfidence <= 100);
    check(`2 [${label}] overall confidence <= extraction confidence`, result.report.overallConfidence <= intelligence.extractionConfidence.overall);
  }
}

// Category-specific role expectations spot-check.
{
  const stepResult = runSyntheticApaAnalysis(categoryFixtures.find((c) => c.label === "Step Index")!.intelligence);
  if (stepResult.status === "ok") {
    check("2b Step Index market structure is not_applicable", stepResult.report.marketStructure.status === "not_applicable");
    check("2b Step Index support/resistance is not_applicable", stepResult.report.supportResistance.status === "not_applicable");
  }
  const boomResult = runSyntheticApaAnalysis(categoryFixtures.find((c) => c.label === "Boom/Crash")!.intelligence);
  if (boomResult.status === "ok") {
    check("2c Boom/Crash spike analysis role is primary", boomResult.report.spikeAnalysis.role === "primary");
    check("2c Boom/Crash breakout role is not_applicable", boomResult.report.breakout.role === "not_applicable");
    check("2c Boom/Crash spike found with up direction (Boom)", boomResult.report.spikeAnalysis.spikesObserved[0]?.direction === "up");
  }
  const rangeBreakResult = runSyntheticApaAnalysis(categoryFixtures.find((c) => c.label === "Range Break")!.intelligence);
  if (rangeBreakResult.status === "ok") {
    check("2d Range Break support/resistance role is primary", rangeBreakResult.report.supportResistance.role === "primary");
    check("2d Range Break breakout role is primary", rangeBreakResult.report.breakout.role === "primary");
    check("2d Range Break spike analysis is not_applicable", rangeBreakResult.report.spikeAnalysis.status === "not_applicable");
  }
}

/* ── 3. Malformed input handling ─────────────────────────────────────────── */
{
  check("3a null input", runSyntheticApaAnalysis(null as unknown as SyntheticChartIntelligence).status === "malformed_input");
  check("3b undefined input", runSyntheticApaAnalysis(undefined as unknown as SyntheticChartIntelligence).status === "malformed_input");
  check("3c missing instrument", runSyntheticApaAnalysis({ ...baseIntelligence(), instrument: undefined as never }).status === "malformed_input");
  check(
    "3d unrecognized category",
    runSyntheticApaAnalysis({
      ...baseIntelligence(),
      instrument: { ...baseIntelligence().instrument, category: "FOREX" as never },
    }).status === "malformed_input"
  );
  check(
    "3e priceStructure fields not arrays",
    runSyntheticApaAnalysis({ ...baseIntelligence(), priceStructure: { notes: "not an array" as never, supportLevels: [], resistanceLevels: [] } }).status ===
      "malformed_input"
  );
}

/* ── 4. Insufficient evidence end-to-end ─────────────────────────────────── */
{
  const sparse = baseIntelligence({ currentPrice: { value: null, confidence: 0, axisLegible: false } });
  const result = runSyntheticApaAnalysis(sparse);
  check("4a status still ok (a report is always produced for well-formed input)", result.status === "ok");
  if (result.status === "ok") {
    check("4b market structure insufficient_evidence", result.report.marketStructure.status === "insufficient_evidence");
    check("4c support/resistance insufficient_evidence", result.report.supportResistance.status === "insufficient_evidence");
    check("4d price action insufficient_evidence", result.report.priceAction.status === "insufficient_evidence");
    check("4e overall summary names the gaps", result.report.overallSummary.includes("Insufficient evidence for"));
    check("4f overall confidence is low", result.report.overallConfidence <= 20);
    check("4g missingInformation carried through uncertainty", Array.isArray(result.report.uncertainty));
  }
}

/* ── 5. Strict output schema catches forbidden trade-setup keys ─────────── */
{
  const good = runSyntheticApaAnalysis(baseIntelligence());
  if (good.status === "ok") {
    const goodCheck = isValidSyntheticApaReport(good.report);
    check("5a well-formed report passes", goodCheck.ok, goodCheck.errors.join("; "));

    const corrupted = JSON.parse(JSON.stringify(good.report)) as SyntheticApaReport & { stopLoss?: number };
    corrupted.stopLoss = 123;
    const corruptedCheck = isValidSyntheticApaReport(corrupted);
    check("5b corrupted report with a forbidden key fails", corruptedCheck.ok === false);
    check("5c error message names the offending key", corruptedCheck.errors.some((e) => e.includes("stopLoss")));

    const nestedCorrupted = JSON.parse(JSON.stringify(good.report)) as SyntheticApaReport;
    (nestedCorrupted.marketStructure as unknown as Record<string, unknown>).entryZone = "900-905";
    check("5d nested forbidden key also detected", scanForForbiddenKeys(nestedCorrupted).includes("entryZone"));
  }
}

/* ── 6. No trade-setup concept anywhere in a real, fully-populated report ── */
{
  const result = runSyntheticApaAnalysis(
    baseIntelligence({
      priceStructure: { notes: ["Price broke above resistance and is retesting the level, holding above it"], supportLevels: ["900"], resistanceLevels: ["925"] },
      currentPrice: { value: "930", confidence: 85, axisLegible: true },
      candlesticks: { observations: ["bullish engulfing candle, strong continuation"] },
    })
  );
  if (result.status === "ok") {
    const forbidden = scanForForbiddenKeys(result.report);
    check("6a zero forbidden trade-setup keys in a fully-populated report", forbidden.length === 0, JSON.stringify(forbidden));
  }
}

const total = passed + failures.length;
// eslint-disable-next-line no-console
console.log(`\nSynthetic APA engine integration tests: ${passed}/${total} passed`);
if (failures.length) {
  // eslint-disable-next-line no-console
  console.log("FAILURES:\n - " + failures.join("\n - "));
  process.exitCode = 1;
}
