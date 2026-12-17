/**
 * Forex/Synthetic isolation — a CI-enforceable import-boundary test, the
 * exact thing the Sprint 0 architecture spec (§9/§10) recommended but
 * flagged as not yet built ("Recommend a lint rule or code-review
 * checklist item... turns the 'silent fallback' guarantee from a one-time
 * check into a standing regression test"). Two layers:
 *
 *  1. STRUCTURAL — reads every .ts source file under src/lib/synthetic/
 *     chart/ (this sprint's own code) and src/lib/synthetic/instruments.ts
 *     (Sprint 1's) and asserts their import statements never reach a
 *     Forex-specific file. This is a real source-code scan, not a
 *     hand-maintained claim — it fails the moment a future edit adds a
 *     forbidden import, with no reliance on anyone remembering to re-check.
 *
 *  2. BEHAVIORAL — confirms the chart-intelligence pipeline's own
 *     instrument gate actually rejects Forex-shaped input end-to-end
 *     (narrower, chart-pipeline-specific version of the same guarantee
 *     Sprint 1's instruments.test.ts already covers for the bare registry).
 *
 * Pure, deterministic, no DB/network. Run with:
 *   npx tsx src/lib/synthetic/chart/__tests__/isolation.test.ts
 */
import { readFileSync, readdirSync } from "fs";
import { join } from "path";
import { assessSyntheticInstrumentExtraction } from "../validation";

let passed = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail = "") {
  if (cond) passed++;
  else failures.push(`${name}${detail ? " — " + detail : ""}`);
}

const PROJECT_ROOT = join(__dirname, "..", "..", "..", "..", "..");

/** Every Forex-specific file src/lib/synthetic/** must NEVER import, per
 *  the Sprint 0 spec §9's explicit named blocklist. */
const FOREX_SPECIFIC_MODULES = [
  "trade-setup",
  "pair-integrity",
  "correlation",
  "economic",
  "instruments", // rex's OWN instruments.ts — not src/lib/synthetic/instruments.ts
];

/** Within src/lib/synthetic/chart/**, these three rex/** files (and ONLY
 *  these) are allowed — confirmed genuinely instrument-agnostic and
 *  explicitly whitelisted by the Sprint 0 spec §3 (see chart-context.ts's
 *  header for the full reasoning). Everything else under rex/, INCLUDING
 *  the vision-provider adapters the spec expected to be reusable, is
 *  off-limits — that expectation did not survive inspection (see
 *  providers/openai.ts's header). */
const CHART_ALLOWED_REX_MODULES = ["image-analysis", "vision", "types"];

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
function rexModuleName(importPath: string): string | null {
  const aliasMatch = importPath.match(/^@\/lib\/rex\/([^/]+)/);
  if (aliasMatch) return aliasMatch[1];
  const relativeMatch = importPath.match(/(?:^|\/)rex\/([^/]+)$/);
  if (relativeMatch) return relativeMatch[1];
  return null;
}

/** Recursively collects every *.ts file under `dir` using plain Node `fs`
 *  (no new dependency), skipping any directory named `__tests__` — a test
 *  file is allowed to import whatever it needs to exercise, including
 *  Forex code for an explicit isolation-proving fixture (see
 *  providers.test.ts / chart-context.test.ts), so test files are
 *  intentionally exempt from this source-code scan. */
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
  const chartDir = join(PROJECT_ROOT, "src", "lib", "synthetic", "chart");
  const instrumentsFile = join(PROJECT_ROOT, "src", "lib", "synthetic", "instruments.ts");

  const chartFiles = listTsFiles(chartDir);
  check("0a found the expected chart/** source files to scan", chartFiles.length >= 11, `found ${chartFiles.length}: ${chartFiles.join(", ")}`);

  // 1. No file under src/lib/synthetic/chart/** (excluding __tests__) ever
  //    imports a Forex-specific module, and only the 3 whitelisted rex/**
  //    modules are reached at all.
  for (const file of chartFiles) {
    const source = readFileSync(file, "utf8");
    const importPaths = extractImportPaths(source);
    for (const p of importPaths) {
      const rexModule = rexModuleName(p);
      if (rexModule === null) continue; // not a rex/** import at all — fine
      check(
        `1a ${file.replace(PROJECT_ROOT, "")} importing rex/${rexModule} is on the explicit allow-list`,
        CHART_ALLOWED_REX_MODULES.includes(rexModule),
        `import path was "${p}"`
      );
      check(
        `1b ${file.replace(PROJECT_ROOT, "")} importing rex/${rexModule} is never one of the Forex-specific blocked files`,
        !FOREX_SPECIFIC_MODULES.includes(rexModule)
      );
    }
  }

  // 2. src/lib/synthetic/instruments.ts (Sprint 1) has ZERO rex/** imports
  //    at all — its own, stricter, absolute rule (see that file's header).
  {
    const source = readFileSync(instrumentsFile, "utf8");
    const importPaths = extractImportPaths(source);
    const rexImports = importPaths.filter((p) => rexModuleName(p) !== null);
    check("2a instruments.ts has zero imports from src/lib/rex/ at all", rexImports.length === 0, JSON.stringify(rexImports));
  }

  // 3. No Forex file imports FROM src/lib/synthetic/ — the reverse
  //    direction of the same guarantee. Scan the whole rex/ tree.
  {
    const rexDir = join(PROJECT_ROOT, "src", "lib", "rex");
    const rexFiles = listTsFiles(rexDir);
    let anySyntheticImport = false;
    const offenders: string[] = [];
    for (const file of rexFiles) {
      const source = readFileSync(file, "utf8");
      const importPaths = extractImportPaths(source);
      if (importPaths.some((p) => /synthetic/i.test(p))) {
        anySyntheticImport = true;
        offenders.push(file.replace(PROJECT_ROOT, ""));
      }
    }
    check("3a no file under src/lib/rex/ imports anything from src/lib/synthetic/", !anySyntheticImport, JSON.stringify(offenders));
  }

  // 4. BEHAVIORAL — the chart pipeline's own instrument gate rejects
  //    Forex-shaped input, never silently accepting it.
  {
    const forex = assessSyntheticInstrumentExtraction({ rawText: "EURUSD", instrumentConfidence: 95, otherInstrumentMentions: [] });
    check("4a a Forex pair is rejected by the chart pipeline's instrument gate", forex.confident === false);

    const gold = assessSyntheticInstrumentExtraction({ rawText: "XAUUSD", instrumentConfidence: 95, otherInstrumentMentions: [] });
    check("4b Gold is rejected by the chart pipeline's instrument gate too", gold.confident === false);

    const real = assessSyntheticInstrumentExtraction({ rawText: "Range Break 100 Index", instrumentConfidence: 90, otherInstrumentMentions: [] });
    check("4c a genuine registered synthetic instrument is still accepted (the gate isn't just rejecting everything)", real.confident === true);
  }
}

main()
  .then(() => {
    const total = passed + failures.length;
    // eslint-disable-next-line no-console
    console.log(`\nForex/Synthetic isolation tests: ${passed}/${total} passed`);
    if (failures.length) {
      // eslint-disable-next-line no-console
      console.log("FAILURES:\n - " + failures.join("\n - "));
      process.exitCode = 1;
    }
  })
  .catch((err) => {
    // eslint-disable-next-line no-console
    console.error("Forex/Synthetic isolation tests crashed:", err);
    process.exitCode = 1;
  });
