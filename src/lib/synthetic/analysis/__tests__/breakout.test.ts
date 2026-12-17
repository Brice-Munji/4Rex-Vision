/**
 * Focused tests for breakout.ts — numeric vs. textual evidence
 * combination, false-breakout detection, and the retest state machine
 * (never declaring a retest complete without explicit evidence). Builds
 * its `SyntheticSupportResistanceAnalysis` input via the real
 * support-resistance.ts analyzer (not a hand-built stub) so the two
 * modules are exercised together the same way engine.ts composes them.
 * Pure, deterministic, no DB/network. Run with:
 *   npx tsx src/lib/synthetic/analysis/__tests__/breakout.test.ts
 */
import { analyzeBreakout } from "../breakout";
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
    instrument: { symbol: "RANGE_BREAK_100", displayName: "Range Break 100 Index", category: "RANGE_BREAK", verified: false, rawDetectedText: "Range Break 100 Index", confidence: 90 },
    timeframe: { value: "H1", raw: "1h", confidence: 90, unclear: false },
    currentPrice: { value: "950", confidence: 85, axisLegible: true },
    readability: { pixelScore: 80, pixelLabel: "Good", pixelIssues: [], aiAssessment: "Good" },
    priceStructure: { notes: [], supportLevels: ["900"], resistanceLevels: ["925"] },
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
  return { sr, breakout: analyzeBreakout(intelligence, sr, role) };
}

// 1. Numeric above_resistance + explicit breakout text -> confirmed_breakout, direction up.
{
  const { breakout } = run(baseIntelligence({ priceStructure: { notes: ["Price broke above resistance decisively"], supportLevels: ["900"], resistanceLevels: ["925"] } }));
  check("1a confirmed_breakout", breakout.breakoutState === "confirmed_breakout");
  check("1b direction up", breakout.direction === "up");
}

// 2. Numeric above_resistance alone, no text -> potential_breakout (not confirmed), with a note.
{
  const { breakout } = run(baseIntelligence()); // current price 950 > resistance 925, no breakout text
  check("2a potential_breakout from numeric alone", breakout.breakoutState === "potential_breakout");
  check("2b note explains numeric-only basis", breakout.notes.some((n) => n.toLowerCase().includes("inferred from price position")));
}

// 3. Text says breakout but numeric position is inside_range -> potential_breakout, text-only note.
{
  const { breakout } = run(
    baseIntelligence({ priceStructure: { notes: ["Clean breakout pattern forming"], supportLevels: ["900"], resistanceLevels: ["1000"] }, currentPrice: { value: "950", confidence: 85, axisLegible: true } })
  );
  check("3a potential_breakout from text alone", breakout.breakoutState === "potential_breakout");
  check("3b note explains text-only basis", breakout.notes.some((n) => n.toLowerCase().includes("could not numerically confirm")));
}

// 4. False breakout language -> false_breakout_risk.
{
  const { breakout } = run(baseIntelligence({ priceStructure: { notes: ["This looks like a false breakout above resistance"], supportLevels: ["900"], resistanceLevels: ["925"] } }));
  check("4a false_breakout_risk", breakout.breakoutState === "false_breakout_risk");
}

// 5. Retest state machine.
{
  const awaitBase = baseIntelligence({ priceStructure: { notes: ["Price broke above resistance"], supportLevels: ["900"], resistanceLevels: ["925"] } });
  const { breakout: awaiting } = run(awaitBase);
  check("5a awaiting_retest with no retest language", awaiting.retestState === "awaiting_retest");

  const { breakout: inProgress } = run(
    baseIntelligence({ priceStructure: { notes: ["Price broke above resistance and is now retesting the level"], supportLevels: ["900"], resistanceLevels: ["925"] } })
  );
  check("5b retest_in_progress when outcome unresolved", inProgress.retestState === "retest_in_progress");
  check("5c not declared complete without evidence", inProgress.notes.some((n) => n.toLowerCase().includes("not declared complete")));

  const { breakout: holding } = run(
    baseIntelligence({ priceStructure: { notes: ["Price broke above resistance, retested, and is holding above the level"], supportLevels: ["900"], resistanceLevels: ["925"] } })
  );
  check("5d retest_holding with explicit holding language", holding.retestState === "retest_holding");

  const { breakout: failed } = run(
    baseIntelligence({ priceStructure: { notes: ["Price broke above resistance but the retest failed and it broke back below"], supportLevels: ["900"], resistanceLevels: ["925"] } })
  );
  check("5e retest_failed with explicit failure language", failed.retestState === "retest_failed");
}

// 6. Approaching: no breakout yet, but near a level / explicit "testing" language.
{
  const { breakout } = run(
    baseIntelligence({ priceStructure: { notes: ["Price is testing resistance"], supportLevels: ["900"], resistanceLevels: ["925"] }, currentPrice: { value: "920", confidence: 85, axisLegible: true } })
  );
  check("6a approaching", breakout.breakoutState === "approaching");
  check("6b retest not_applicable before any breakout", breakout.retestState === "not_applicable");
}

// 7. Nothing at all, category role not_applicable (e.g. Step Index) -> not_applicable.
{
  const stepIntel = baseIntelligence({
    instrument: { symbol: "STEP_INDEX", displayName: "Step Index", category: "STEP", verified: false, rawDetectedText: "Step Index", confidence: 90 },
    priceStructure: { notes: [], supportLevels: [], resistanceLevels: [] },
  });
  const { breakout } = run(stepIntel, "not_applicable");
  check("7a not_applicable for Step Index with nothing to go on", breakout.status === "not_applicable");
}

// 8. Nothing at all, category role primary (Range Break) -> insufficient_evidence.
{
  const emptyRangeBreak = baseIntelligence({ priceStructure: { notes: [], supportLevels: [], resistanceLevels: [] } });
  const { breakout } = run(emptyRangeBreak, "primary");
  check("8a insufficient_evidence for Range Break with nothing to go on", breakout.status === "insufficient_evidence");
}

// 9. Category role not_applicable (Boom/Crash) but breakout language unexpectedly present -> still surfaced.
{
  const boomIntel = baseIntelligence({
    instrument: { symbol: "BOOM_1000", displayName: "Boom 1000 Index", category: "BOOM_CRASH", verified: false, rawDetectedText: "Boom 1000 Index", confidence: 90 },
    priceStructure: { notes: ["Price broke above resistance"], supportLevels: ["900"], resistanceLevels: ["925"] },
  });
  const { breakout } = run(boomIntel, "not_applicable");
  check("9a status ok when unexpectedly present for Boom/Crash", breakout.status === "ok");
  check("9b caution note present", breakout.notes.some((n) => n.toLowerCase().includes("extra caution")));
}

const total = passed + failures.length;
// eslint-disable-next-line no-console
console.log(`\nSynthetic APA breakout tests: ${passed}/${total} passed`);
if (failures.length) {
  // eslint-disable-next-line no-console
  console.log("FAILURES:\n - " + failures.join("\n - "));
  process.exitCode = 1;
}
