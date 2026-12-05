/**
 * Focused tests for market-structure.ts — HH/HL/LH/LL + BOS/CHOCH
 * detection, trend-direction derivation, conflict handling, Step Index
 * applicability, and confidence capping. Pure, deterministic, no
 * DB/network. Run with:
 *   npx tsx src/lib/synthetic/analysis/__tests__/market-structure.test.ts
 */
import { analyzeMarketStructure } from "../market-structure";
import type { SyntheticChartIntelligence } from "../../chart/types";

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

// 1. Higher high + higher low text -> Uptrend, confirmed.
{
  const r = analyzeMarketStructure(
    baseIntelligence({ priceStructure: { notes: ["Price is making a higher high and a higher low across the visible range"], supportLevels: [], resistanceLevels: [] } }),
    "primary"
  );
  check("1a status ok", r.status === "ok");
  check("1b trend uptrend", r.trendDirection === "Uptrend");
  check("1c confirmed true", r.confirmed === true);
  check("1d has HH signal", r.signals.some((s) => s.type === "HH"));
  check("1e has HL signal", r.signals.some((s) => s.type === "HL"));
  check("1f evidence quotes the source verbatim", r.evidence[0]?.quote === "Price is making a higher high and a higher low across the visible range");
  check("1g evidence field is priceStructure.notes", r.evidence[0]?.field === "priceStructure.notes");
}

// 2. Lower high + lower low text -> Downtrend.
{
  const r = analyzeMarketStructure(
    baseIntelligence({ priceStructure: { notes: ["A lower high followed by a lower low confirms bearish structure"], supportLevels: [], resistanceLevels: [] } }),
    "primary"
  );
  check("2a trend downtrend", r.trendDirection === "Downtrend");
  check("2b has LH signal", r.signals.some((s) => s.type === "LH"));
  check("2c has LL signal", r.signals.some((s) => s.type === "LL"));
}

// 3. Conflicting bullish + bearish language in the same read -> Undetermined, flagged.
{
  const r = analyzeMarketStructure(
    baseIntelligence({ priceStructure: { notes: ["Price shows a higher high near the top", "Price shows a lower low near the bottom"], supportLevels: [], resistanceLevels: [] } }),
    "primary"
  );
  check("3a trend undetermined on conflict", r.trendDirection === "Undetermined");
  check("3b conflict note present", r.notes.some((n) => n.includes("both bullish") || n.toLowerCase().includes("conflict") || n.toLowerCase().includes("bullish") ));
}

// 4. Sideways/range-bound language alone -> Sideways.
{
  const r = analyzeMarketStructure(
    baseIntelligence({ priceStructure: { notes: ["Price action looks range-bound with no clear direction"], supportLevels: [], resistanceLevels: [] } }),
    "primary"
  );
  check("4a trend sideways", r.trendDirection === "Sideways");
  check("4b no structural signals invented", r.signals.length === 0);
}

// 5. Text present but nothing structural described -> Undetermined, status ok (not insufficient).
{
  const r = analyzeMarketStructure(
    baseIntelligence({ candlesticks: { observations: ["A green candle followed by a red candle"] } }),
    "primary"
  );
  check("5a status ok even with no structure found", r.status === "ok");
  check("5b trend undetermined", r.trendDirection === "Undetermined");
}

// 6. Completely empty text, non-Step category -> insufficient_evidence.
{
  const r = analyzeMarketStructure(baseIntelligence(), "primary");
  check("6a insufficient_evidence for empty text on Volatility", r.status === "insufficient_evidence");
  check("6b confidence zero", r.confidence === 0);
}

// 7. Completely empty text, Step Index -> not_applicable (expected, not a gap).
{
  const r = analyzeMarketStructure(
    baseIntelligence({ instrument: { symbol: "STEP_INDEX", displayName: "Step Index", category: "STEP", verified: false, rawDetectedText: "Step Index", confidence: 90 } }),
    "not_applicable"
  );
  check("7a not_applicable for empty Step Index", r.status === "not_applicable");
  check("7b trend undetermined", r.trendDirection === "Undetermined");
}

// 8. Step Index with UNEXPECTED structural language -> still surfaced, status ok, caution note.
{
  const r = analyzeMarketStructure(
    baseIntelligence({
      instrument: { symbol: "STEP_INDEX", displayName: "Step Index", category: "STEP", verified: false, rawDetectedText: "Step Index", confidence: 90 },
      priceStructure: { notes: ["Unusual higher high observed"], supportLevels: [], resistanceLevels: [] },
    }),
    "not_applicable"
  );
  check("8a status ok when evidence unexpectedly present for Step", r.status === "ok");
  check("8b signal still captured, not discarded", r.signals.some((s) => s.type === "HH"));
  check("8c atypical caution note present", r.notes.some((n) => n.toLowerCase().includes("atypical")));
}

// 9. Confidence never exceeds the chart's own extraction confidence.
{
  const r = analyzeMarketStructure(
    baseIntelligence({
      extractionConfidence: { overall: 20, visionModelConfidence: 0.3 },
      priceStructure: { notes: ["higher high", "higher low", "break of structure confirmed"], supportLevels: [], resistanceLevels: [] },
    }),
    "primary"
  );
  check("9a confidence capped at extraction confidence", r.confidence <= 20);
}

// 10. BOS / CHOCH language detected.
{
  const r = analyzeMarketStructure(
    baseIntelligence({ priceStructure: { notes: ["A clear break of structure occurred, followed by a change of character"], supportLevels: [], resistanceLevels: [] } }),
    "primary"
  );
  check("10a BOS detected", r.signals.some((s) => s.type === "BOS"));
  check("10b CHOCH detected", r.signals.some((s) => s.type === "CHOCH"));
}

// 11. role is passed straight through.
{
  const r = analyzeMarketStructure(baseIntelligence({ priceStructure: { notes: ["uptrend"], supportLevels: [], resistanceLevels: [] } }), "secondary");
  check("11a role passthrough", r.role === "secondary");
}

const total = passed + failures.length;
// eslint-disable-next-line no-console
console.log(`\nSynthetic APA market-structure tests: ${passed}/${total} passed`);
if (failures.length) {
  // eslint-disable-next-line no-console
  console.log("FAILURES:\n - " + failures.join("\n - "));
  process.exitCode = 1;
}
