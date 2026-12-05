/**
 * Focused tests for volatility.ts — qualitative character detection, the
 * deterministic visible-range-% geometric calculation, per-category
 * context notes, and a durable source-text check that no Forex pip-based
 * vocabulary leaked into this module ("Do not apply Forex pip-based
 * calculations", Sprint 3 §3). Pure, deterministic, no DB/network. Run
 * with:
 *   npx tsx src/lib/synthetic/analysis/__tests__/volatility.test.ts
 */
import { readFileSync } from "fs";
import { join } from "path";
import { analyzeVolatility } from "../volatility";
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
    currentPrice: { value: "1000", confidence: 85, axisLegible: true },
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

function run(intelligence: SyntheticChartIntelligence, role: "primary" | "secondary" | "not_applicable" = "primary") {
  const sr = analyzeSupportResistance(intelligence, "primary");
  return analyzeVolatility(intelligence, sr, role);
}

// 1. "steady"/"calm" -> low.
{
  const r = run(baseIntelligence({ priceStructure: { notes: ["Price action has been steady and calm"], supportLevels: [], resistanceLevels: [] } }));
  check("1a low character", r.observedCharacter === "low");
}

// 2. "choppy"/"sharp move" -> elevated.
{
  const r = run(baseIntelligence({ priceStructure: { notes: ["Choppy, sharp moves across the visible range"], supportLevels: [], resistanceLevels: [] } }));
  check("2a elevated character", r.observedCharacter === "elevated");
}

// 3. Both present -> unknown + conflict note.
{
  const r = run(baseIntelligence({ priceStructure: { notes: ["Mostly calm but with one sharp move"], supportLevels: [], resistanceLevels: [] } }));
  check("3a unknown on conflict", r.observedCharacter === "unknown");
  check("3b conflict note present", r.notes.some((n) => n.toLowerCase().includes("both low-volatility")));
}

// 4. "moderate volatility" phrase -> moderate.
{
  const r = run(baseIntelligence({ priceStructure: { notes: ["Moderate volatility throughout the session"], supportLevels: [], resistanceLevels: [] } }));
  check("4a moderate character", r.observedCharacter === "moderate");
}

// 5. Numeric visibleRangePct computed precisely from extracted levels.
{
  const r = run(
    baseIntelligence({ priceStructure: { notes: [], supportLevels: ["950"], resistanceLevels: ["1050"] }, currentPrice: { value: "1000", confidence: 85, axisLegible: true } })
  );
  // (1050 - 950) / 1000 * 100 = 10%
  check("5a visibleRangePct computed correctly", r.visibleRangePct === 10, `got ${r.visibleRangePct}`);
}

// 6. No qualitative text and no numeric data -> insufficient_evidence.
{
  const r = run(baseIntelligence({ currentPrice: { value: null, confidence: 0, axisLegible: false } }));
  check("6a insufficient_evidence", r.status === "insufficient_evidence");
  check("6b confidence zero", r.confidence === 0);
}

// 7. Category-specific context notes.
{
  const vol = run(baseIntelligence({ priceStructure: { notes: ["calm"], supportLevels: [], resistanceLevels: [] } }));
  check("7a Volatility gets a tier-context note", !!vol.instrumentContextNote && vol.instrumentContextNote.includes("constant-volatility"));

  const step = run(
    baseIntelligence({
      instrument: { symbol: "STEP_INDEX", displayName: "Step Index", category: "STEP", verified: false, rawDetectedText: "Step Index", confidence: 90 },
      priceStructure: { notes: ["calm"], supportLevels: [], resistanceLevels: [] },
    }),
    "secondary"
  );
  check("7b Step gets a fixed-increment note", !!step.instrumentContextNote && step.instrumentContextNote.includes("fixed-size increments"));

  const boom = run(
    baseIntelligence({
      instrument: { symbol: "BOOM_1000", displayName: "Boom 1000 Index", category: "BOOM_CRASH", verified: false, rawDetectedText: "Boom 1000 Index", confidence: 90 },
      priceStructure: { notes: ["calm"], supportLevels: [], resistanceLevels: [] },
    }),
    "secondary"
  );
  check("7c Boom/Crash gets a discrete-events note", !!boom.instrumentContextNote && boom.instrumentContextNote.toLowerCase().includes("discrete spike"));

  const rangeBreak = run(
    baseIntelligence({
      instrument: { symbol: "RANGE_BREAK_100", displayName: "Range Break 100 Index", category: "RANGE_BREAK", verified: false, rawDetectedText: "Range Break 100 Index", confidence: 90 },
      priceStructure: { notes: ["calm"], supportLevels: [], resistanceLevels: [] },
    }),
    "secondary"
  );
  check("7d Range Break gets no special context note", rangeBreak.instrumentContextNote === null);
}

// 8. Durable guard: no Forex pip-based CALCULATION in this module's actual
// code. Comments are stripped first — this module's header legitimately
// explains IN PROSE why it never does this ("NEVER a pip-based
// calculation"), quoting the Sprint 3 spec; that explanatory comment must
// not itself trip the guard it documents.
{
  const source = readFileSync(join(__dirname, "..", "volatility.ts"), "utf8");
  const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  check("8a executable code contains no pip-based terminology", !/\bpip/i.test(withoutComments));
}

// 9. Confidence never exceeds the chart's own extraction confidence.
{
  const r = run(
    baseIntelligence({
      extractionConfidence: { overall: 25, visionModelConfidence: 0.3 },
      priceStructure: { notes: ["sharp choppy moves"], supportLevels: ["950"], resistanceLevels: ["1050"] },
    })
  );
  check("9a confidence capped", r.confidence <= 25);
}

const total = passed + failures.length;
// eslint-disable-next-line no-console
console.log(`\nSynthetic APA volatility tests: ${passed}/${total} passed`);
if (failures.length) {
  // eslint-disable-next-line no-console
  console.log("FAILURES:\n - " + failures.join("\n - "));
  process.exitCode = 1;
}
