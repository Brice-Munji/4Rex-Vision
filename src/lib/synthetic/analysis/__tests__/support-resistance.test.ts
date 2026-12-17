/**
 * Focused tests for support-resistance.ts — level parsing, per-zone
 * contradiction flagging, proximity/nearest-zone computation, current
 * price position, and Step Index applicability. Pure, deterministic, no
 * DB/network. Run with:
 *   npx tsx src/lib/synthetic/analysis/__tests__/support-resistance.test.ts
 */
import { analyzeSupportResistance } from "../support-resistance";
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
    currentPrice: { value: "910.00", confidence: 85, axisLegible: true },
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

// 1. Clean, well-ordered levels -> inside_range, both nearest zones correct, all reliable.
{
  const r = analyzeSupportResistance(
    baseIntelligence({ priceStructure: { notes: [], supportLevels: ["900.00"], resistanceLevels: ["925.00"] }, currentPrice: { value: "910.00", confidence: 85, axisLegible: true } }),
    "primary"
  );
  check("1a status ok", r.status === "ok");
  check("1b inside_range", r.currentPricePosition === "inside_range");
  check("1c nearest support value", r.nearestSupport?.value === 900);
  check("1d nearest resistance value", r.nearestResistance?.value === 925);
  check("1e all zones reliable", r.zones.every((z) => z.reliable));
  check("1f evidence quotes raw string verbatim", r.zones[0]?.evidence[0]?.quote === "900.00");
}

// 2. Contradiction isolated to the specific offending pair, not the whole set.
{
  const r = analyzeSupportResistance(
    baseIntelligence({
      priceStructure: { notes: [], supportLevels: ["100", "200"], resistanceLevels: ["150", "300"] },
      currentPrice: { value: "180", confidence: 85, axisLegible: true },
    }),
    "primary"
  );
  const s100 = r.zones.find((z) => z.kind === "support" && z.value === 100);
  const s200 = r.zones.find((z) => z.kind === "support" && z.value === 200);
  const r150 = r.zones.find((z) => z.kind === "resistance" && z.value === 150);
  const r300 = r.zones.find((z) => z.kind === "resistance" && z.value === 300);
  check("2a support 100 remains reliable (not involved in contradiction)", s100?.reliable === true);
  check("2b support 200 flagged unreliable (>= resistance 150)", s200?.reliable === false);
  check("2c resistance 150 flagged unreliable (<= support 200)", r150?.reliable === false);
  check("2d resistance 300 remains reliable", r300?.reliable === true);
  check("2e contradiction note present", r.notes.some((n) => n.toLowerCase().includes("contradict")));
  check("2f no zone silently dropped", r.zones.length === 4);
}

// 3. Price above every resistance -> above_resistance.
{
  const r = analyzeSupportResistance(
    baseIntelligence({ priceStructure: { notes: [], supportLevels: ["900"], resistanceLevels: ["925"] }, currentPrice: { value: "950", confidence: 85, axisLegible: true } }),
    "primary"
  );
  check("3a above_resistance", r.currentPricePosition === "above_resistance");
}

// 4. Price below every support -> below_support.
{
  const r = analyzeSupportResistance(
    baseIntelligence({ priceStructure: { notes: [], supportLevels: ["900"], resistanceLevels: ["925"] }, currentPrice: { value: "850", confidence: 85, axisLegible: true } }),
    "primary"
  );
  check("4a below_support", r.currentPricePosition === "below_support");
}

// 5. Unparseable current price -> position unknown, note explains why.
{
  const r = analyzeSupportResistance(
    baseIntelligence({ priceStructure: { notes: [], supportLevels: ["900"], resistanceLevels: ["925"] }, currentPrice: { value: "unclear", confidence: 10, axisLegible: false } }),
    "primary"
  );
  check("5a position unknown", r.currentPricePosition === "unknown");
  check("5b parse-failure note present", r.notes.some((n) => n.toLowerCase().includes("could not be parsed")));
}

// 6. No levels at all, Volatility category -> insufficient_evidence.
{
  const r = analyzeSupportResistance(baseIntelligence(), "primary");
  check("6a insufficient_evidence", r.status === "insufficient_evidence");
  check("6b confidence zero", r.confidence === 0);
}

// 7. No levels at all, Step Index -> not_applicable.
{
  const r = analyzeSupportResistance(
    baseIntelligence({ instrument: { symbol: "STEP_INDEX", displayName: "Step Index", category: "STEP", verified: false, rawDetectedText: "Step Index", confidence: 90 } }),
    "not_applicable"
  );
  check("7a not_applicable for Step Index", r.status === "not_applicable");
}

// 8. Step Index with UNEXPECTED levels present -> still surfaced, status ok, caution note.
{
  const r = analyzeSupportResistance(
    baseIntelligence({
      instrument: { symbol: "STEP_INDEX", displayName: "Step Index", category: "STEP", verified: false, rawDetectedText: "Step Index", confidence: 90 },
      priceStructure: { notes: [], supportLevels: ["900"], resistanceLevels: ["925"] },
    }),
    "not_applicable"
  );
  check("8a status ok when unexpectedly present for Step", r.status === "ok");
  check("8b caution note present", r.notes.some((n) => n.toLowerCase().includes("atypical")));
}

// 9. Proximity is relative to the chart's own visible spread, not a fixed global threshold.
{
  const r = analyzeSupportResistance(
    baseIntelligence({ priceStructure: { notes: [], supportLevels: ["1000"], resistanceLevels: ["1100"] }, currentPrice: { value: "1005", confidence: 85, axisLegible: true } }),
    "primary"
  );
  const support = r.zones.find((z) => z.kind === "support");
  const resistance = r.zones.find((z) => z.kind === "resistance");
  // spread = 100; support is 5 away (5% of spread) -> near; resistance is 95 away (95% of spread) -> distant.
  check("9a nearby support flagged near", support?.proximity === "near");
  check("9b distant resistance flagged distant", resistance?.proximity === "distant");
}

// 10. Confidence never exceeds the chart's own extraction confidence.
{
  const r = analyzeSupportResistance(
    baseIntelligence({
      extractionConfidence: { overall: 15, visionModelConfidence: 0.2 },
      priceStructure: { notes: [], supportLevels: ["900", "895"], resistanceLevels: ["925", "930"] },
    }),
    "primary"
  );
  check("10a confidence capped", r.confidence <= 15);
}

const total = passed + failures.length;
// eslint-disable-next-line no-console
console.log(`\nSynthetic APA support-resistance tests: ${passed}/${total} passed`);
if (failures.length) {
  // eslint-disable-next-line no-console
  console.log("FAILURES:\n - " + failures.join("\n - "));
  process.exitCode = 1;
}
