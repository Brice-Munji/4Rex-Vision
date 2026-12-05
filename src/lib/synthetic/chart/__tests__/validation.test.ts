/**
 * Focused tests for synthetic chart validation — instrument extraction
 * (hard errors) and general chart-read validation (warnings). Pure,
 * deterministic, no DB/network. Run with:
 *   npx tsx src/lib/synthetic/chart/__tests__/validation.test.ts
 */
import {
  assessSyntheticInstrumentExtraction,
  validateSyntheticChartRead,
  parseLeadingNumber,
  SYNTHETIC_INSTRUMENT_MIN_CONFIDENCE,
} from "../validation";
import type { SyntheticVisionRead } from "../types";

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

/* ── Instrument extraction — the hard-error gate ──────────────────────── */

// 1. Happy path — a real, confident, unambiguous registry match.
{
  const r = assessSyntheticInstrumentExtraction({
    rawText: "Volatility 75 Index",
    instrumentConfidence: 90,
    otherInstrumentMentions: [],
  });
  check("1a confident match", r.confident === true);
  check("1b matched entry is the right one", r.matched?.symbol === "VOLATILITY_75");
}

// 2. No instrument text at all -> hard error, reason "no-instrument".
{
  const r = assessSyntheticInstrumentExtraction({ rawText: null, instrumentConfidence: 0, otherInstrumentMentions: [] });
  check("2a no text -> not confident", r.confident === false);
  check("2b reason is no-instrument", r.reason === "no-instrument");
}

// 3. Unrecognized/out-of-registry text -> hard error, reason "unsupported".
//    Covers BOTH a genuine Forex pair and a real-but-out-of-scope Deriv
//    product (per Sprint 0's scope decision) — neither should ever be
//    silently accepted.
{
  const forex = assessSyntheticInstrumentExtraction({ rawText: "EURUSD", instrumentConfidence: 95, otherInstrumentMentions: [] });
  check("3a a Forex pair is rejected as unsupported, never matched", forex.confident === false && forex.reason === "unsupported");

  const outOfScope = assessSyntheticInstrumentExtraction({
    rawText: "Volatility 150 Index",
    instrumentConfidence: 95,
    otherInstrumentMentions: [],
  });
  check(
    "3b a real-but-out-of-scope Deriv product is rejected, NOT silently matched to a nearby registered tier",
    outOfScope.confident === false && outOfScope.reason === "unsupported"
  );
  check("3c unsupported detail message mentions the raw text", !!outOfScope.detail && outOfScope.detail.includes("Volatility 150 Index"));
}

// 4. Low confidence, even on a real registry match -> hard error.
{
  const r = assessSyntheticInstrumentExtraction({
    rawText: "Volatility 75 Index",
    instrumentConfidence: SYNTHETIC_INSTRUMENT_MIN_CONFIDENCE - 1,
    otherInstrumentMentions: [],
  });
  check("4a below the confidence floor is rejected even for a real instrument", r.confident === false && r.reason === "low-confidence");
}
{
  const r = assessSyntheticInstrumentExtraction({
    rawText: "Volatility 75 Index",
    instrumentConfidence: SYNTHETIC_INSTRUMENT_MIN_CONFIDENCE,
    otherInstrumentMentions: [],
  });
  check("4b exactly at the floor is accepted (floor is inclusive)", r.confident === true);
}

// 5. Conflicting instrument identification -> hard error.
{
  const r = assessSyntheticInstrumentExtraction({
    rawText: "Volatility 75 Index",
    instrumentConfidence: 90,
    otherInstrumentMentions: ["Boom 1000 Index"],
  });
  check("5a two different registered instruments on one chart -> conflicting", r.confident === false && r.reason === "conflicting");
  check("5b conflict detail names both instruments", !!r.detail && r.detail.includes("Volatility 75") && r.detail.includes("Boom 1000"));
}
// 5c. Unrelated text in otherInstrumentMentions that ISN'T a known
//     instrument must NOT be treated as a conflict (it's just incidental
//     text — a watchlist entry, a currency pair mentioned elsewhere, etc).
{
  const r = assessSyntheticInstrumentExtraction({
    rawText: "Volatility 75 Index",
    instrumentConfidence: 90,
    otherInstrumentMentions: ["EURUSD", "random watchlist text"],
  });
  check("5c unrelated/unrecognized other mentions are NOT a conflict", r.confident === true);
}
// 5d. The SAME instrument mentioned twice (e.g. once in the title, once in
//     a watermark) must NOT be treated as a conflict.
{
  const r = assessSyntheticInstrumentExtraction({
    rawText: "Volatility 75 Index",
    instrumentConfidence: 90,
    otherInstrumentMentions: ["VOL75"], // same instrument via alias
  });
  check("5d the same instrument repeated under an alias is NOT a conflict", r.confident === true);
}

/* ── General chart-read validation — warnings only ────────────────────── */

// 6. A clean, fully-populated read produces no warnings.
{
  const issues = validateSyntheticChartRead({ read: baseRead(), emptyStructureIsExpected: false });
  check("6a a clean read has zero warnings", issues.length === 0, JSON.stringify(issues));
}

// 7. Missing/unclear timeframe -> warning, never a hard error (this
//    function has no concept of hard errors at all).
{
  const issues = validateSyntheticChartRead({
    read: baseRead({ timeframe: "Unknown", timeframeUnclear: true }),
    emptyStructureIsExpected: false,
  });
  check("7a unclear timeframe produces a warning", issues.some((i) => i.code === "timeframe_unclear"));
  check("7b every issue from this function is severity:warning, never error", issues.every((i) => i.severity === "warning"));
}

// 8. Missing price -> warning.
{
  const issues = validateSyntheticChartRead({ read: baseRead({ currentPrice: null }), emptyStructureIsExpected: false });
  check("8a missing price produces a warning", issues.some((i) => i.code === "price_not_detected"));
}

// 9. Illegible price axis (price present) -> warning.
{
  const issues = validateSyntheticChartRead({
    read: baseRead({ priceAxisLegible: false }),
    emptyStructureIsExpected: false,
  });
  check("9a illegible axis produces a warning", issues.some((i) => i.code === "price_axis_not_legible"));
}

// 10. Insufficient structural signal -> warning, UNLESS the category
//     expects an empty structural read (Step Index).
{
  const emptyRead = baseRead({
    supportLevels: [],
    resistanceLevels: [],
    candlestickObservations: [],
    priceStructureNotes: [],
  });
  const issuesVolatility = validateSyntheticChartRead({ read: emptyRead, emptyStructureIsExpected: false });
  check("10a empty structure on a Volatility-like instrument IS a warning", issuesVolatility.some((i) => i.code === "insufficient_price_history"));

  const issuesStep = validateSyntheticChartRead({ read: emptyRead, emptyStructureIsExpected: true });
  check(
    "10b the SAME empty structure on Step Index is NOT a warning (category's normal, expected signature)",
    !issuesStep.some((i) => i.code === "insufficient_price_history")
  );
}

// 11. Contradictory support/resistance ordering -> warning, read is NOT
//     mutated (this function only reports, never drops/fixes values).
{
  const read = baseRead({ supportLevels: ["920.00"], resistanceLevels: ["905.00"] }); // support ABOVE resistance
  const issues = validateSyntheticChartRead({ read, emptyStructureIsExpected: false });
  check("11a support >= resistance produces a contradictory_levels warning", issues.some((i) => i.code === "contradictory_levels"));
  check("11b the input read object's levels are untouched", read.supportLevels[0] === "920.00" && read.resistanceLevels[0] === "905.00");
}

// 12. Zero visible indicators must NEVER produce a warning — the spec's
//     explicit "do not reject for an absent optional indicator" rule.
{
  const issues = validateSyntheticChartRead({ read: baseRead({ visibleIndicators: [] }), emptyStructureIsExpected: false });
  check(
    "12a zero indicators is never, under any code, treated as a warning",
    !issues.some((i) => i.code.includes("indicator"))
  );
}

// 13. numericConfidenceNote is surfaced as its own warning verbatim.
{
  const issues = validateSyntheticChartRead({
    read: baseRead({ numericConfidenceNote: "The 905 support level is interpolated between gridlines." }),
    emptyStructureIsExpected: false,
  });
  check(
    "13a numericConfidenceNote is surfaced",
    issues.some((i) => i.code === "numeric_approximate" && i.message.includes("interpolated"))
  );
}

/* ── parseLeadingNumber — tolerant numeric extraction ──────────────────── */

check("14a plain integer", parseLeadingNumber("905") === 905);
check("14b decimal", parseLeadingNumber("905.32") === 905.32);
check("14c thousands separator stripped", parseLeadingNumber("1,234.5") === 1234.5);
check("14d leading tilde/approx text ignored, number still found", parseLeadingNumber("~900") === 900);
check("14e no number at all -> null", parseLeadingNumber("unclear") === null);
check("14f negative number parsed", parseLeadingNumber("-12.5") === -12.5);

const total = passed + failures.length;
// eslint-disable-next-line no-console
console.log(`\nSynthetic validation tests: ${passed}/${total} passed`);
if (failures.length) {
  // eslint-disable-next-line no-console
  console.log("FAILURES:\n - " + failures.join("\n - "));
  process.exitCode = 1;
}
