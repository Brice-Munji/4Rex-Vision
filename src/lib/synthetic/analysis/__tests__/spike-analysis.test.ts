/**
 * Focused tests for spike-analysis.ts — spike detection vs. ordinary candle
 * movement, direction classification, the definitional (not chart-derived)
 * Boom/Crash/Jump direction bias, and category applicability. Pure,
 * deterministic, no DB/network. Run with:
 *   npx tsx src/lib/synthetic/analysis/__tests__/spike-analysis.test.ts
 */
import { analyzeSpikes } from "../spike-analysis";
import type { SyntheticChartIntelligence } from "../../chart/types";

let passed = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail = "") {
  if (cond) passed++;
  else failures.push(`${name}${detail ? " — " + detail : ""}`);
}

function baseIntelligence(overrides: Partial<SyntheticChartIntelligence> = {}): SyntheticChartIntelligence {
  return {
    instrument: { symbol: "BOOM_1000", displayName: "Boom 1000 Index", category: "BOOM_CRASH", verified: false, rawDetectedText: "Boom 1000 Index", confidence: 90 },
    timeframe: { value: "M5", raw: "5m", confidence: 90, unclear: false },
    currentPrice: { value: "9123.4", confidence: 85, axisLegible: true },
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

// 1. Clear upward spike language -> observed, direction up.
{
  const r = analyzeSpikes(baseIntelligence({ priceStructure: { notes: ["A sudden spike up occurred near the middle of the chart"], supportLevels: [], resistanceLevels: [] } }), "primary");
  check("1a status ok", r.status === "ok");
  check("1b spike observed", r.spikesObserved.length === 1);
  check("1c direction up", r.spikesObserved[0]?.direction === "up");
}

// 2. Clear downward spike language -> direction down.
{
  const r = analyzeSpikes(baseIntelligence({ priceStructure: { notes: ["A sharp plunge is visible on the right side"], supportLevels: [], resistanceLevels: [] } }), "primary");
  check("2a direction down", r.spikesObserved[0]?.direction === "down");
}

// 3. Ordinary candle movement language is NOT classified as a spike.
{
  const r = analyzeSpikes(baseIntelligence({ candlesticks: { observations: ["price moved up slightly on a bullish candle"] } }), "primary");
  check("3a no spike observed from ordinary movement", r.spikesObserved.length === 0);
  check("3b summary says no clear spike", r.summary.toLowerCase().includes("no clear spike"));
}

// 4. "Since the last spike"-style phrase is carried through verbatim, never invented.
{
  const r = analyzeSpikes(
    baseIntelligence({ priceStructure: { notes: ["It has been about 15 candles since the last spike occurred"], supportLevels: [], resistanceLevels: [] } }),
    "primary"
  );
  check("4a time-since clause captured", !!r.spikesObserved[0]?.approxTimeSinceLastSpike);
  check("4b clause contains the actual phrase", (r.spikesObserved[0]?.approxTimeSinceLastSpike ?? "").includes("since the last spike"));
}

// 5. expectedDirectionBias is definitional per category/display name, not chart-derived.
{
  const boom = analyzeSpikes(baseIntelligence(), "primary");
  check("5a Boom bias is up", boom.expectedDirectionBias === "up");

  const crash = analyzeSpikes(
    baseIntelligence({ instrument: { symbol: "CRASH_1000", displayName: "Crash 1000 Index", category: "BOOM_CRASH", verified: false, rawDetectedText: "Crash 1000 Index", confidence: 90 } }),
    "primary"
  );
  check("5b Crash bias is down", crash.expectedDirectionBias === "down");

  const jump = analyzeSpikes(
    baseIntelligence({ instrument: { symbol: "JUMP_25", displayName: "Jump 25 Index", category: "JUMP", verified: false, rawDetectedText: "Jump 25 Index", confidence: 90 } }),
    "primary"
  );
  check("5c Jump bias is none (bidirectional by design)", jump.expectedDirectionBias === "none");

  const volatility = analyzeSpikes(
    baseIntelligence({ instrument: { symbol: "VOLATILITY_75", displayName: "Volatility 75 Index", category: "VOLATILITY", verified: false, rawDetectedText: "Volatility 75 Index", confidence: 90 } }),
    "not_applicable"
  );
  check("5d Volatility bias is none", volatility.expectedDirectionBias === "none");
}

// 6. Category role not_applicable (Volatility) with no spike text -> not_applicable.
{
  const r = analyzeSpikes(
    baseIntelligence({ instrument: { symbol: "VOLATILITY_75", displayName: "Volatility 75 Index", category: "VOLATILITY", verified: false, rawDetectedText: "Volatility 75 Index", confidence: 90 } }),
    "not_applicable"
  );
  check("6a not_applicable with nothing to go on", r.status === "not_applicable");
}

// 7. Category role not_applicable but spike language unexpectedly present -> still surfaced.
{
  const r = analyzeSpikes(
    baseIntelligence({
      instrument: { symbol: "VOLATILITY_75", displayName: "Volatility 75 Index", category: "VOLATILITY", verified: false, rawDetectedText: "Volatility 75 Index", confidence: 90 },
      priceStructure: { notes: ["An unusual sudden spike up occurred"], supportLevels: [], resistanceLevels: [] },
    }),
    "not_applicable"
  );
  check("7a status ok when unexpectedly present", r.status === "ok");
  check("7b caution note present", r.notes.some((n) => n.toLowerCase().includes("extra caution")));
}

// 8. Empty text, category role primary (Boom/Crash) -> insufficient_evidence.
{
  const r = analyzeSpikes(baseIntelligence(), "primary");
  check("8a insufficient_evidence", r.status === "insufficient_evidence");
  check("8b confidence zero", r.confidence === 0);
}

const total = passed + failures.length;
// eslint-disable-next-line no-console
console.log(`\nSynthetic APA spike-analysis tests: ${passed}/${total} passed`);
if (failures.length) {
  // eslint-disable-next-line no-console
  console.log("FAILURES:\n - " + failures.join("\n - "));
  process.exitCode = 1;
}
