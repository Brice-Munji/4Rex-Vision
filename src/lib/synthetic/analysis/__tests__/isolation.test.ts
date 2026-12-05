/**
 * Synthetic APA Engine / Forex isolation (Sprint 3) — mirrors
 * chart/__tests__/isolation.test.ts's structural-scan approach, scoped to
 * this directory. Two layers:
 *
 *  1. STRUCTURAL — reads every .ts source file under src/lib/synthetic/
 *     analysis/ (excluding __tests__) and asserts its imports never reach
 *     into src/lib/rex/ AT ALL. This is deliberately STRICTER than
 *     chart/'s own isolation test, which allow-lists three genuinely
 *     instrument-agnostic pixel-math modules (image-analysis.ts,
 *     vision.ts, types.ts) — this engine does zero image processing (it
 *     consumes only the already-extracted `SyntheticChartIntelligence`),
 *     so it has no legitimate reason to import anything from rex/ at all.
 *     Mirrors the same absolute-zero rule src/lib/synthetic/instruments.ts
 *     holds itself to. Imports from this package's own siblings
 *     (`../chart/*`, `../instruments`) and within this directory are
 *     expected and fine — reuse within the Synthetic engine is the point
 *     of Sprint 3 §1, not a violation of this boundary.
 *
 *  2. BEHAVIORAL — confirms the engine's own defensive input guard rejects
 *     a chart-intelligence-shaped object carrying a foreign/Forex-looking
 *     category, the same "never silently accept something that isn't a
 *     genuine supported synthetic instrument" guarantee chart/'s isolation
 *     test proves for its own layer, proven here for this layer.
 *
 * The REVERSE direction (src/lib/rex/** never imports from
 * src/lib/synthetic/**, including this new analysis/ subdirectory) is
 * already fully covered by chart/__tests__/isolation.test.ts's check 3,
 * which scans the entire rex/ tree for any import path containing
 * "synthetic" — re-scanning the same tree here would be redundant, not a
 * meaningfully new guarantee, so it is intentionally not duplicated.
 *
 * Pure, deterministic, no DB/network. Run with:
 *   npx tsx src/lib/synthetic/analysis/__tests__/isolation.test.ts
 */
import { readFileSync, readdirSync } from "fs";
import { join } from "path";
import { validateSyntheticApaInput } from "../validation";

let passed = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail = "") {
  if (cond) passed++;
  else failures.push(`${name}${detail ? " — " + detail : ""}`);
}

const PROJECT_ROOT = join(__dirname, "..", "..", "..", "..", "..");

function extractImportPaths(source: string): string[] {
  const paths: string[] = [];
  const importRe = /\bfrom\s+["']([^"']+)["']/g;
  const requireRe = /\brequire\(\s*["']([^"']+)["']\s*\)/g;
  let m: RegExpExecArray | null;
  while ((m = importRe.exec(source))) paths.push(m[1]);
  while ((m = requireRe.exec(source))) paths.push(m[1]);
  return paths;
}

/** True if an import path resolves into src/lib/rex/ at all, under either
 *  the "@/lib/rex/..." alias or a relative "../rex/..." / "../../rex/..." form. */
function reachesRex(importPath: string): boolean {
  if (/^@\/lib\/rex\//.test(importPath)) return true;
  if (/(?:^|\/)rex\//.test(importPath)) return true;
  return false;
}

function listTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "__tests__") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listTsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith(".ts")) {
      out.push(full);
    }
  }
  return out;
}

async function main() {
  const analysisDir = join(PROJECT_ROOT, "src", "lib", "synthetic", "analysis");
  const analysisFiles = listTsFiles(analysisDir);
  check("0a found the expected analysis/** source files to scan", analysisFiles.length >= 8, `found ${analysisFiles.length}: ${analysisFiles.join(", ")}`);

  // 1. Zero rex/** imports anywhere under src/lib/synthetic/analysis/**
  //    (excluding __tests__) — stricter than chart/'s allow-list, see
  //    this file's header.
  for (const file of analysisFiles) {
    const source = readFileSync(file, "utf8");
    const importPaths = extractImportPaths(source);
    const rexImports = importPaths.filter(reachesRex);
    check(
      `1a ${file.replace(PROJECT_ROOT, "")} has zero imports from src/lib/rex/`,
      rexImports.length === 0,
      JSON.stringify(rexImports)
    );
  }

  // 2. Sanity check the scan isn't vacuous — confirm the sibling chart/**
  //    and instruments.ts imports Sprint 3 is EXPECTED to use are actually
  //    present somewhere (reuse, not duplication, per Sprint 3 §1), so a
  //    future refactor that accidentally deletes all Sprint 2 reuse would
  //    be caught by a different, more direct test than this isolation one.
  {
    const allSource = analysisFiles.map((f) => readFileSync(f, "utf8")).join("\n");
    check("2a at least one file imports from ../chart/* (Sprint 2 reuse)", /from\s+["']\.\.\/chart\//.test(allSource));
    check("2b at least one file imports from ../instruments (Sprint 1 reuse)", /from\s+["']\.\.\/instruments["']/.test(allSource));
  }

  // 3. BEHAVIORAL — the engine's own defensive input guard rejects a
  //    foreign/Forex-looking category outright, never silently accepting it.
  {
    const base = {
      instrument: { symbol: "EURUSD", displayName: "Euro / US Dollar", category: "FOREX", verified: false, rawDetectedText: "EURUSD", confidence: 95 },
      timeframe: { value: "H1", raw: "1h", confidence: 90, unclear: false },
      currentPrice: { value: "1.0950", confidence: 90, axisLegible: true },
      readability: { pixelScore: 80, pixelLabel: "Good", pixelIssues: [], aiAssessment: "Good" },
      priceStructure: { notes: [], supportLevels: [], resistanceLevels: [] },
      candlesticks: { observations: [] },
      indicators: { visible: [] },
      extractionConfidence: { overall: 85, visionModelConfidence: 0.8 },
      missingInformation: [],
      validationWarnings: [],
      provider: "openai",
      imageHash: "abc123",
    };
    const result = validateSyntheticApaInput(base);
    check("3a a Forex-category-shaped input is rejected by the engine's own input guard", result.ok === false);

    const realSynthetic = { ...base, instrument: { ...base.instrument, symbol: "VOLATILITY_75", category: "VOLATILITY" } };
    const okResult = validateSyntheticApaInput(realSynthetic);
    check("3b a genuine synthetic category is still accepted (the guard isn't just rejecting everything)", okResult.ok === true);
  }
}

main()
  .then(() => {
    const total = passed + failures.length;
    // eslint-disable-next-line no-console
    console.log(`\nSynthetic APA analysis/Forex isolation tests: ${passed}/${total} passed`);
    if (failures.length) {
      // eslint-disable-next-line no-console
      console.log("FAILURES:\n - " + failures.join("\n - "));
      process.exitCode = 1;
    }
  })
  .catch((err) => {
    // eslint-disable-next-line no-console
    console.error("Synthetic APA analysis/Forex isolation tests crashed:", err);
    process.exitCode = 1;
  });
