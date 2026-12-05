/**
 * Focused tests for price-action.ts — pattern classification, the
 * unclassified fallback (never inventing a named pattern from vague
 * text), and the narrowly-scoped reversal-vs-continuation consistency
 * check. Pure, deterministic, no DB/network. Run with:
 *   npx tsx src/lib/synthetic/analysis/__tests__/price-action.test.ts
 */
import { analyzePriceAction } from "../price-action";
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

// 1. Named-pattern classification, one per family.
{
  const cases: Array<[string, string]> = [
    ["bullish engulfing candle near support", "engulfing"],
    ["a clear pin bar formed at the high", "pin_bar"],
    ["a doji appeared at the swing high", "doji"],
    ["a hammer candle printed at the low", "hammer"],
    ["long lower wick suggesting a rejection", "rejection"],
    ["price shows signs of a reversal here", "reversal"],
    ["strong continuation candle in the same direction", "continuation"],
    ["small-bodied indecisive candles throughout", "indecision"],
  ];
  for (const [text, expected] of cases) {
    const r = analyzePriceAction(baseIntelligence({ candlesticks: { observations: [text] } }), "primary");
    check(`1 "${text}" classifies as ${expected}`, r.observations[0]?.pattern === expected, `got ${r.observations[0]?.pattern}`);
  }
}

// 2. Vague/unmatched text -> unclassified, description preserved, no pattern invented.
{
  const r = analyzePriceAction(baseIntelligence({ candlesticks: { observations: ["the chart looks interesting"] } }), "primary");
  check("2a unclassified", r.observations[0]?.pattern === "unclassified");
  check("2b description preserved verbatim", r.observations[0]?.description === "the chart looks interesting");
}

// 3. Reversal + continuation together -> flagged inconsistent.
{
  const r = analyzePriceAction(
    baseIntelligence({ candlesticks: { observations: ["this looks like a reversal", "this looks like a continuation"] } }),
    "primary"
  );
  check("3a consistent is false", r.consistent === false);
  check("3b conflict note present", r.notes.some((n) => n.toLowerCase().includes("directly opposed")));
}

// 4. Two classified-but-not-opposed observations -> consistent true.
{
  const r = analyzePriceAction(
    baseIntelligence({ candlesticks: { observations: ["a doji formed", "a hammer formed"] } }),
    "primary"
  );
  check("4a consistent true for non-opposed pair", r.consistent === true);
}

// 5. Fewer than two classified observations -> consistent null (not enough to judge).
{
  const r = analyzePriceAction(baseIntelligence({ candlesticks: { observations: ["a doji formed", "nothing notable here"] } }), "primary");
  check("5a consistent null", r.consistent === null);
}

// 6. Empty observations -> insufficient_evidence.
{
  const r = analyzePriceAction(baseIntelligence(), "primary");
  check("6a insufficient_evidence", r.status === "insufficient_evidence");
  check("6b confidence zero", r.confidence === 0);
}

// 7. Confidence never exceeds the chart's own extraction confidence.
{
  const r = analyzePriceAction(
    baseIntelligence({ extractionConfidence: { overall: 10, visionModelConfidence: 0.1 }, candlesticks: { observations: ["bullish engulfing candle", "a clear pin bar"] } }),
    "primary"
  );
  check("7a confidence capped", r.confidence <= 10);
}

// 8. Evidence traceability — quote matches the exact source string.
{
  const r = analyzePriceAction(baseIntelligence({ candlesticks: { observations: ["a doji appeared at the top"] } }), "primary");
  check("8a evidence quote matches source", r.evidence[0]?.quote === "a doji appeared at the top");
  check("8b evidence field is candlesticks.observations", r.evidence[0]?.field === "candlesticks.observations");
}

const total = passed + failures.length;
// eslint-disable-next-line no-console
console.log(`\nSynthetic APA price-action tests: ${passed}/${total} passed`);
if (failures.length) {
  // eslint-disable-next-line no-console
  console.log("FAILURES:\n - " + failures.join("\n - "));
  process.exitCode = 1;
}
