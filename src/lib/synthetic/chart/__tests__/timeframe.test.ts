/**
 * Focused tests for synthetic chart timeframe-label mapping. Pure,
 * deterministic, no DB/network. Run with:
 *   npx tsx src/lib/synthetic/chart/__tests__/timeframe.test.ts
 */
import { mapSyntheticTimeframeLabel } from "../timeframe";

let passed = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail = "") {
  if (cond) passed++;
  else failures.push(`${name}${detail ? " — " + detail : ""}`);
}

// Minute forms.
check("M1 letter-number -> M1", mapSyntheticTimeframeLabel("M1") === "M1");
check("1m tradingview minute -> M1", mapSyntheticTimeframeLabel("1m") === "M1");
check("5 bare number -> M5", mapSyntheticTimeframeLabel("5") === "M5");
check("15m -> M15", mapSyntheticTimeframeLabel("15m") === "M15");
check("30min -> M30", mapSyntheticTimeframeLabel("30min") === "M30");
check("M30 -> M30", mapSyntheticTimeframeLabel("M30") === "M30");

// Hour forms.
check("H1 -> H1", mapSyntheticTimeframeLabel("H1") === "H1");
check("1h -> H1", mapSyntheticTimeframeLabel("1h") === "H1");
check("60 bare number (minutes) -> H1", mapSyntheticTimeframeLabel("60") === "H1");
check("4h -> H4", mapSyntheticTimeframeLabel("4h") === "H4");
check("H4 -> H4", mapSyntheticTimeframeLabel("H4") === "H4");
check("240 bare number (minutes) -> H4", mapSyntheticTimeframeLabel("240") === "H4");
check("3h (uncommon hour) -> H4 bucket", mapSyntheticTimeframeLabel("3h") === "H4");

// Day/week/month forms — the critical minute/month disambiguation.
check("Daily word -> Daily", mapSyntheticTimeframeLabel("Daily") === "Daily");
check("1D (uppercase day) -> Daily", mapSyntheticTimeframeLabel("1D") === "Daily");
check("D1 -> Daily", mapSyntheticTimeframeLabel("D1") === "Daily");
check("1W -> Weekly", mapSyntheticTimeframeLabel("1W") === "Weekly");
check("Weekly word -> Weekly", mapSyntheticTimeframeLabel("Weekly") === "Weekly");
check(
  "CRITICAL: uppercase 1M (month) is never confused with lowercase 1m (minute)",
  mapSyntheticTimeframeLabel("1M") === "Monthly" && mapSyntheticTimeframeLabel("1m") === "M1"
);
check("Monthly word -> Monthly", mapSyntheticTimeframeLabel("Monthly") === "Monthly");
check("MN1 -> Monthly", mapSyntheticTimeframeLabel("MN1") === "Monthly");

// Noise tolerance.
check("leading 'Timeframe:' prefix stripped", mapSyntheticTimeframeLabel("Timeframe: 1h") === "H1");
check("symbol-header form takes the last token", mapSyntheticTimeframeLabel("Volatility 75 Index, 1m") === "M1");
check("whitespace-only -> null", mapSyntheticTimeframeLabel("   ") === null);
check("empty string -> null", mapSyntheticTimeframeLabel("") === null);
check("null -> null", mapSyntheticTimeframeLabel(null) === null);
check("undefined -> null", mapSyntheticTimeframeLabel(undefined) === null);
check("gibberish -> null (caller must fall back, never guess)", mapSyntheticTimeframeLabel("banana") === null);

const total = passed + failures.length;
// eslint-disable-next-line no-console
console.log(`\nSynthetic timeframe mapping tests: ${passed}/${total} passed`);
if (failures.length) {
  // eslint-disable-next-line no-console
  console.log("FAILURES:\n - " + failures.join("\n - "));
  process.exitCode = 1;
}
