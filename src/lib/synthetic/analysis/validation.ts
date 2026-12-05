/**
 * Synthetic APA Engine — shared deterministic helpers (Sprint 3).
 *
 * Three independent concerns, kept together in one small file because each
 * is tiny and every analytical module in this directory needs all three:
 *   1. Text-signal matching — case-insensitive phrase detection over the
 *      free-text fields Sprint 2 extracted, plus the evidence-ref builders
 *      every module uses to keep claims traceable.
 *   2. Confidence arithmetic — in particular `capConfidence()`, which
 *      mechanically enforces that no section of a `SyntheticApaReport` can
 *      ever report higher confidence than Sprint 2's own
 *      `extractionConfidence.overall` for the chart it reasons about. This
 *      is the single mechanism behind "every analytical conclusion must be
 *      traceable to available chart intelligence" (Sprint 3 §5) — Sprint 3
 *      is strictly downstream of Sprint 2 and must never compound false
 *      certainty on top of an uncertain read.
 *   3. Input/output guards — `validateSyntheticApaInput()` (defensive
 *      runtime check before engine.ts does any analysis at all) and
 *      `isValidSyntheticApaReport()` (the "strict output schema" Sprint 3
 *      §7 asks for). Hand-rolled rather than a schema library, deliberately
 *      matching chart/validation.ts's and chart/vision-schema.ts's existing
 *      style in this same feature — see this directory's completion report
 *      for why that consistency was chosen over introducing a different
 *      validation idiom into one corner of the Synthetic engine.
 *
 * Reuse: `parseLeadingNumber` is imported directly from Sprint 2's own
 * chart/validation.ts rather than re-implemented — see this directory's
 * header comment on reuse discipline. Everything else here is new, Sprint-3
 * -specific logic with no Sprint 2 analog.
 */

import { parseLeadingNumber } from "../chart/validation";
import { SYNTHETIC_CATEGORIES, type SyntheticCategory } from "../instruments";
import type {
  SyntheticApaReport,
  SyntheticAnalysisStatus,
  SyntheticEvidenceRef,
  SyntheticEvidenceSourceField,
} from "./types";
import type { SyntheticChartIntelligence } from "../chart/types";

export { parseLeadingNumber };

/* ------------------------------- Text matching ------------------------------- */

/** Case-insensitive substring check against a list of candidate phrases. */
export function containsAny(text: string, phrases: readonly string[]): boolean {
  const lower = text.toLowerCase();
  return phrases.some((p) => lower.includes(p.toLowerCase()));
}

/** Which phrase (if any) first matches `text`, else null. Used where the
 *  caller needs to know not just THAT something matched but WHAT matched
 *  (e.g. to classify by matched keyword). */
export function firstMatch(text: string, phrases: readonly string[]): string | null {
  const lower = text.toLowerCase();
  return phrases.find((p) => lower.includes(p.toLowerCase())) ?? null;
}

/** Every string in `texts` that matches at least one phrase in `phrases`,
 *  paired with which phrase matched first — the raw material for building
 *  an evidence trail. */
export function findMatches(
  texts: readonly string[],
  phrases: readonly string[]
): Array<{ text: string; matched: string }> {
  const out: Array<{ text: string; matched: string }> = [];
  for (const text of texts) {
    const matched = firstMatch(text, phrases);
    if (matched) out.push({ text, matched });
  }
  return out;
}

/* -------------------------------- Evidence refs ------------------------------- */

export function buildEvidence(field: SyntheticEvidenceSourceField, quote: string): SyntheticEvidenceRef {
  return { field, quote };
}

/** De-duplicates by (field, quote) pair, preserving first-seen order — used
 *  when flattening per-signal evidence into a section- or report-level
 *  evidence list so the same quoted source doesn't appear twice just
 *  because two different signals both cited it. */
export function dedupeEvidence(refs: readonly SyntheticEvidenceRef[]): SyntheticEvidenceRef[] {
  const seen = new Set<string>();
  const out: SyntheticEvidenceRef[] = [];
  for (const ref of refs) {
    const key = `${ref.field}\u0000${ref.quote}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(ref);
  }
  return out;
}

/* -------------------------------- Confidence math ----------------------------- */

export function clampConfidence(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

/**
 * Caps a locally-computed confidence score at Sprint 2's own
 * `extractionConfidence.overall` for this chart. This is the mechanical
 * enforcement of "Sprint 3 must never be more certain than Sprint 2" — see
 * this file's header. Always apply this LAST, after any other blending, so
 * nothing downstream can accidentally bypass the cap.
 */
export function capConfidence(computed: number, intelligence: SyntheticChartIntelligence): number {
  return clampConfidence(Math.min(computed, intelligence.extractionConfidence.overall));
}

/** Simple weighted average, ignoring any entry whose weight is 0 — used to
 *  blend multiple sections' confidence into one overall figure without
 *  letting a not_applicable/zero-weight section silently drag the average
 *  down. */
export function weightedAverage(entries: Array<{ value: number; weight: number }>): number {
  const total = entries.reduce((s, e) => s + e.weight, 0);
  if (total <= 0) return 0;
  const sum = entries.reduce((s, e) => s + e.value * e.weight, 0);
  return sum / total;
}

/* ------------------------------ Source-text helpers --------------------------- */

/** True when a chart had NOTHING at all in its free-text structural fields
 *  — the one case every module must distinguish from "text was present but
 *  described nothing relevant" (see each module's own insufficient_evidence
 *  gating). */
export function hasAnyText(...textGroups: Array<readonly string[]>): boolean {
  return textGroups.some((group) => group.length > 0);
}

/* ------------------------------ Input validation ------------------------------ */

export interface SyntheticApaInputCheck {
  ok: boolean;
  reason?: string;
}

/**
 * Defensive runtime guard, called first by engine.ts, before any analysis
 * runs. `SyntheticChartIntelligence` is a TypeScript interface, not a
 * runtime-enforced schema — a caller reaching this engine through anything
 * other than Sprint 2's own `analyzeSyntheticChartIntelligence()` (a direct
 * construction in a test, a future route handler that deserializes JSON, a
 * stale/partial object from a cache) could hand this engine something that
 * satisfies the TYPE at compile time but is semantically broken at runtime.
 * Mirrors Sprint 2's own `normalizeSyntheticVisionRead()` philosophy
 * ("never throws; a missing/malformed field becomes a clear rejection, not
 * a silent guess") — this function rejects rather than guesses.
 */
export function validateSyntheticApaInput(intelligence: unknown): SyntheticApaInputCheck {
  if (!intelligence || typeof intelligence !== "object") {
    return { ok: false, reason: "Chart intelligence input is missing or not an object." };
  }
  const i = intelligence as Partial<SyntheticChartIntelligence>;

  if (!i.instrument || typeof i.instrument !== "object") {
    return { ok: false, reason: "Chart intelligence is missing instrument identity." };
  }
  const { symbol, displayName, category } = i.instrument;
  if (!symbol || typeof symbol !== "string") {
    return { ok: false, reason: "Chart intelligence instrument is missing a symbol." };
  }
  if (!displayName || typeof displayName !== "string") {
    return { ok: false, reason: "Chart intelligence instrument is missing a display name." };
  }
  if (!category || !SYNTHETIC_CATEGORIES.includes(category as SyntheticCategory)) {
    return { ok: false, reason: `Chart intelligence instrument has an unrecognized category: ${String(category)}.` };
  }

  if (!i.priceStructure || typeof i.priceStructure !== "object") {
    return { ok: false, reason: "Chart intelligence is missing priceStructure." };
  }
  if (!Array.isArray(i.priceStructure.notes) || !Array.isArray(i.priceStructure.supportLevels) || !Array.isArray(i.priceStructure.resistanceLevels)) {
    return { ok: false, reason: "Chart intelligence priceStructure fields must be arrays." };
  }

  if (!i.candlesticks || typeof i.candlesticks !== "object" || !Array.isArray(i.candlesticks.observations)) {
    return { ok: false, reason: "Chart intelligence is missing candlesticks.observations." };
  }

  if (!i.currentPrice || typeof i.currentPrice !== "object") {
    return { ok: false, reason: "Chart intelligence is missing currentPrice." };
  }

  if (!i.extractionConfidence || typeof i.extractionConfidence.overall !== "number") {
    return { ok: false, reason: "Chart intelligence is missing extractionConfidence.overall." };
  }

  if (!Array.isArray(i.missingInformation) || !Array.isArray(i.validationWarnings)) {
    return { ok: false, reason: "Chart intelligence missingInformation/validationWarnings must be arrays." };
  }

  if (!i.imageHash || typeof i.imageHash !== "string" || !i.provider) {
    return { ok: false, reason: "Chart intelligence is missing imageHash/provider traceability fields." };
  }

  return { ok: true };
}

/* ------------------------------ Output validation ------------------------------ */

const ANALYSIS_STATUSES: readonly SyntheticAnalysisStatus[] = ["ok", "insufficient_evidence", "not_applicable"];

/** Key names that must NEVER appear anywhere in a `SyntheticApaReport` —
 *  the Sprint 3 §4 exclusion list made into an executable check instead of
 *  just a type-level promise (a future careless edit that widens a type
 *  with `[key: string]: unknown` or spreads an unrelated object in would
 *  still be caught here). Checked structurally, see `scanForForbiddenKeys`. */
const FORBIDDEN_TRADE_SETUP_KEYS = [
  "entry",
  "entryZone",
  "entryPrice",
  "stopLoss",
  "stop_loss",
  "takeProfit",
  "take_profit",
  "riskReward",
  "risk_reward",
  "positionSize",
  "position_size",
  "lotSize",
  "lot_size",
  "pips",
  "pipValue",
];

/** Recursively walks an arbitrary value and returns any object key that
 *  matches the forbidden list, case-insensitively. Depth-limited so a
 *  pathological/cyclic input can't hang this check. */
export function scanForForbiddenKeys(value: unknown, depth = 0): string[] {
  if (depth > 12 || value === null || typeof value !== "object") return [];
  const found: string[] = [];
  const forbiddenLower = FORBIDDEN_TRADE_SETUP_KEYS.map((k) => k.toLowerCase());
  const entries: Array<[string, unknown]> = Array.isArray(value)
    ? value.map((v, idx) => [String(idx), v])
    : Object.entries(value as Record<string, unknown>);
  for (const [key, val] of entries) {
    if (!Array.isArray(value) && forbiddenLower.includes(key.toLowerCase())) {
      found.push(key);
    }
    found.push(...scanForForbiddenKeys(val, depth + 1));
  }
  return found;
}

export interface SyntheticApaReportCheck {
  ok: boolean;
  errors: string[];
}

/**
 * Hand-rolled "strict output schema" check (Sprint 3 §7) — not a
 * replacement for the TypeScript interface (which is the primary
 * compile-time contract), but a runtime second opinion that:
 *   (a) every required section/field is present and well-typed, and
 *   (b) none of the Sprint 3 §4 forbidden trade-setup concepts leaked in.
 * Used by engine.ts defensively (dev-time assertion) and directly by this
 * directory's tests.
 */
export function isValidSyntheticApaReport(report: unknown): SyntheticApaReportCheck {
  const errors: string[] = [];
  if (!report || typeof report !== "object") {
    return { ok: false, errors: ["report is missing or not an object"] };
  }
  const r = report as Partial<SyntheticApaReport>;

  if (!r.instrument || typeof r.instrument.symbol !== "string" || typeof r.instrument.category !== "string") {
    errors.push("instrument is missing or malformed");
  }
  for (const section of ["marketStructure", "supportResistance", "priceAction", "breakout", "volatility", "spikeAnalysis"] as const) {
    const s = r[section] as { status?: string; confidence?: number } | undefined;
    if (!s || typeof s !== "object") {
      errors.push(`${section} section is missing`);
      continue;
    }
    if (!ANALYSIS_STATUSES.includes(s.status as SyntheticAnalysisStatus)) {
      errors.push(`${section}.status is not a valid SyntheticAnalysisStatus: ${String(s.status)}`);
    }
    if (typeof s.confidence !== "number" || s.confidence < 0 || s.confidence > 100) {
      errors.push(`${section}.confidence must be a number in [0,100], got ${String(s.confidence)}`);
    }
  }
  if (typeof r.overallSummary !== "string" || !r.overallSummary) {
    errors.push("overallSummary is missing or empty");
  }
  if (typeof r.overallConfidence !== "number" || r.overallConfidence < 0 || r.overallConfidence > 100) {
    errors.push("overallConfidence must be a number in [0,100]");
  }
  if (!Array.isArray(r.evidence)) errors.push("evidence must be an array");
  if (!Array.isArray(r.uncertainty)) errors.push("uncertainty must be an array");
  if (!Array.isArray(r.validationWarnings)) errors.push("validationWarnings must be an array");
  if (typeof r.generatedFromImageHash !== "string" || !r.generatedFromImageHash) {
    errors.push("generatedFromImageHash is missing");
  }

  const forbidden = scanForForbiddenKeys(report);
  if (forbidden.length) {
    errors.push(`forbidden trade-setup keys present: ${Array.from(new Set(forbidden)).join(", ")}`);
  }

  return { ok: errors.length === 0, errors };
}
