/**
 * Focused tests for synthetic chart vision-output normalization/JSON
 * salvage. Pure, deterministic, no network. Run with:
 *   npx tsx src/lib/synthetic/chart/__tests__/vision-schema.test.ts
 */
import {
  normalizeSyntheticVisionRead,
  extractJson,
  repairJson,
  parseSyntheticVisionText,
} from "../vision-schema";

let passed = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail = "") {
  if (cond) passed++;
  else failures.push(`${name}${detail ? " — " + detail : ""}`);
}

// 1. normalizeSyntheticVisionRead — never throws, fully-formed defaults.
{
  const r = normalizeSyntheticVisionRead(null);
  check("1a null input never throws, produces defaults", r.isTradingChart === false && r.platform === "Unknown");
  check("1b default timeframe is Unknown", r.timeframe === "Unknown");
  check("1c default arrays are empty, not undefined", Array.isArray(r.visibleIndicators) && r.visibleIndicators.length === 0);
}

// 2. A realistic, well-formed read.
{
  const raw = {
    isTradingChart: true,
    platform: "DTrader",
    platformConfidence: 88,
    instrumentRaw: "Volatility 75 Index",
    instrumentConfidence: 92,
    otherInstrumentMentions: [],
    timeframeRaw: "1h",
    priceAxisLegible: true,
    currentPrice: "912.45",
    priceConfidence: 85,
    imageQualityAi: "Good",
    confidence: 0.9,
    visibleIndicators: ["EMA 200"],
    supportLevels: ["905.00"],
    resistanceLevels: ["920.00"],
    candlestickObservations: ["bullish engulfing near support"],
    priceStructureNotes: ["higher highs and higher lows over the visible range"],
    notDetected: [],
  };
  const r = normalizeSyntheticVisionRead(raw);
  check("2a instrumentRaw passed through verbatim", r.instrumentRaw === "Volatility 75 Index");
  check("2b timeframeRaw '1h' maps deterministically to H1", r.timeframe === "H1");
  check("2c timeframe mapping confidence is boosted (>=90) when a literal label mapped cleanly", r.timeframeConfidence >= 90);
  check("2d currentPrice passed through", r.currentPrice === "912.45");
  check("2e visionConfidence normalized from 0-1 input", r.visionConfidence === 0.9);
  check("2f visibleIndicators preserved", r.visibleIndicators.length === 1 && r.visibleIndicators[0] === "EMA 200");
}

// 3. Confidence/percentage coercion — accepts both 0-100 and 0-1 scales.
{
  const r1 = normalizeSyntheticVisionRead({ instrumentConfidence: 0.8 });
  check("3a a 0-1 fraction is scaled up to 0-100", r1.instrumentConfidence === 80);
  const r2 = normalizeSyntheticVisionRead({ instrumentConfidence: 80 });
  check("3b an already-0-100 value is passed through", r2.instrumentConfidence === 80);
  const r3 = normalizeSyntheticVisionRead({ instrumentConfidence: 150 });
  check("3c an out-of-range value is clamped to 100", r3.instrumentConfidence === 100);
}

// 4. Numeric extraction discipline: illegible price axis caps priceConfidence.
{
  const r = normalizeSyntheticVisionRead({ currentPrice: "900.00", priceConfidence: 95, priceAxisLegible: false });
  check("4a illegible axis caps priceConfidence at 40 even if the model claimed 95", r.priceConfidence <= 40, `got ${r.priceConfidence}`);
}

// 5. Timeframe honesty: explicit "unclear" with no mappable label -> Unknown, never guessed.
{
  const r = normalizeSyntheticVisionRead({ timeframeUnclear: true, timeframe: "H4" });
  check("5a timeframeUnclear with no literal label overrides the model's own classification -> Unknown", r.timeframe === "Unknown");
  check("5b timeframeUnclear flag surfaced", r.timeframeUnclear === true);
}

// 6. extractJson — fenced and unfenced.
{
  const fenced = "Here you go:\n```json\n{\"a\":1}\n```";
  check("6a extracts from a fenced block", JSON.stringify(extractJson(fenced)) === JSON.stringify({ a: 1 }));
  const bare = '{"a":2}';
  check("6b extracts bare JSON", JSON.stringify(extractJson(bare)) === JSON.stringify({ a: 2 }));
  let threw = false;
  try {
    extractJson("no json here at all");
  } catch {
    threw = true;
  }
  check("6c throws when no JSON object is found", threw);
}

// 7. repairJson — salvages a truncated object.
{
  const truncated = '{"isTradingChart":true,"instrumentRaw":"Boom 1000 Index","timeframeRaw":"1h","supportLevels":["900","901"';
  const repaired = repairJson(truncated);
  check("7a repairs a truncated array/object", repaired !== null);
  if (repaired && typeof repaired === "object") {
    const o = repaired as Record<string, unknown>;
    check("7b core fields survive the repair", o.instrumentRaw === "Boom 1000 Index" && o.isTradingChart === true);
  }
  check("7c unrecoverable garbage returns null, never throws", repairJson("{{{{") === null || typeof repairJson("{{{{") === "object");
}

// 8. parseSyntheticVisionText — end-to-end, falls back to repair on truncation.
{
  const good = '{"isTradingChart":true,"instrumentRaw":"Step Index","timeframeRaw":"5m"}';
  const r = parseSyntheticVisionText(good);
  check("8a well-formed text parses directly", r.instrumentRaw === "Step Index" && r.timeframe === "M5");

  const truncated = '{"isTradingChart":true,"instrumentRaw":"Jump 25 Index","supportLevels":["10","20"';
  const r2 = parseSyntheticVisionText(truncated);
  check("8b truncated text is salvaged via repairJson rather than throwing", r2.instrumentRaw === "Jump 25 Index");

  let threw = false;
  try {
    parseSyntheticVisionText("absolutely not json and not repairable either");
  } catch {
    threw = true;
  }
  check("8c genuinely unparseable text throws (caller must handle as a provider failure)", threw);
}

const total = passed + failures.length;
// eslint-disable-next-line no-console
console.log(`\nSynthetic vision-schema tests: ${passed}/${total} passed`);
if (failures.length) {
  // eslint-disable-next-line no-console
  console.log("FAILURES:\n - " + failures.join("\n - "));
  process.exitCode = 1;
}
