/**
 * Synthetic APA Engine — entry point (Sprint 3).
 *
 * Pipeline: Validated Synthetic Chart Intelligence (Sprint 2)
 * → `runSyntheticApaAnalysis()` (this file) → Validated Synthetic APA
 * Report (`SyntheticApaReport`, types.ts). One exported, pure, synchronous
 * function — the "smallest appropriate synthetic analysis entry point"
 * Sprint 3 §6 asks for.
 *
 * NO SECOND AI CALL (Sprint 3 §6's explicit question, answered here): this
 * engine performs zero vision-provider calls and zero LLM reasoning calls.
 * Every analytical module in this directory (market-structure.ts,
 * support-resistance.ts, price-action.ts, breakout.ts, volatility.ts,
 * spike-analysis.ts) is a deterministic function of the already-validated
 * `SyntheticChartIntelligence` Sprint 2 produced. This was a deliberate
 * judgment call, not an oversight — Sprint 2 already extracts everything
 * this engine needs (structural/candlestick free text, support/resistance
 * levels, current price, instrument category) and Sprint 3 §6 explicitly
 * instructs: "Do not introduce a second unnecessary AI call if
 * deterministic analysis of the existing structured chart intelligence is
 * sufficient." It is sufficient here — see this directory's completion
 * report for the full reasoning. Consequently this module needs no API
 * key, no network access, and no `server-only` marker (unlike Sprint 2's
 * chart-context.ts, this file touches no secret/server-only resource at
 * all — see this file's own export for why that's a precise, not just
 * convenient, choice). A future sprint that genuinely needs an AI
 * reasoning call should add it as its own separate synthetic-specific
 * prompt/schema (Sprint 3 §6) rather than retrofitting one in here.
 *
 * Isolation: imports only from `../chart/*` and `../instruments` (Sprint 1
 * and Sprint 2's own modules — reuse, not duplication, per Sprint 3 §1) and
 * this directory's own siblings. Zero imports from `src/lib/rex/` anywhere
 * in this directory — see `__tests__/isolation.test.ts`.
 */

import type { SyntheticChartIntelligence } from "../chart/types";
import { analyzeMarketStructure } from "./market-structure";
import { analyzeSupportResistance } from "./support-resistance";
import { analyzePriceAction } from "./price-action";
import { analyzeBreakout } from "./breakout";
import { analyzeVolatility } from "./volatility";
import { analyzeSpikes } from "./spike-analysis";
import { SYNTHETIC_CATEGORY_ROLES, type SyntheticApaReport, type SyntheticApaResult } from "./types";
import { clampConfidence, dedupeEvidence, validateSyntheticApaInput, weightedAverage } from "./validation";

const ROLE_WEIGHT: Record<"primary" | "secondary" | "not_applicable", number> = {
  primary: 3,
  secondary: 1,
  not_applicable: 0,
};

interface SectionSummaryInput {
  label: string;
  role: "primary" | "secondary" | "not_applicable";
  status: "ok" | "insufficient_evidence" | "not_applicable";
  summary: string;
  notes: string[];
}

function buildOverallSummary(sections: SectionSummaryInput[]): string {
  const ordered = [...sections].sort((a, b) => ROLE_WEIGHT[b.role] - ROLE_WEIGHT[a.role]);
  const lines = ordered.filter((s) => s.status === "ok").map((s) => `${s.label}: ${s.summary}`);
  const gaps = ordered.filter((s) => s.status === "insufficient_evidence").map((s) => s.label);

  const parts: string[] = [];
  if (lines.length) parts.push(lines.join(" "));
  if (gaps.length) parts.push(`Insufficient evidence for: ${gaps.join(", ")}.`);
  if (!lines.length && !gaps.length) parts.push("No analytical dimension for this chart produced a conclusive observation.");
  parts.push(
    "This is a descriptive, evidence-based read of the extracted chart content — not a trading recommendation, entry/exit instruction, or win-probability estimate."
  );
  return parts.join(" ");
}

function buildUncertainty(intelligence: SyntheticChartIntelligence, sections: SectionSummaryInput[]): string[] {
  const out: string[] = [...intelligence.missingInformation];
  for (const s of sections) {
    for (const note of s.notes) out.push(`${s.label}: ${note}`);
  }
  return Array.from(new Set(out));
}

/**
 * Promotes specific, cleanly-typed conflict/contradiction conditions
 * (already detected by individual modules and expressed in their `notes`)
 * into report-level `validationWarnings`, alongside whatever Sprint 2
 * itself already flagged. Deliberately re-derives each condition from
 * typed fields rather than string-matching the modules' own note text, so
 * this stays correct even if that prose changes later.
 */
function buildValidationWarnings(
  intelligence: SyntheticChartIntelligence,
  sections: {
    marketStructure: ReturnType<typeof analyzeMarketStructure>;
    supportResistance: ReturnType<typeof analyzeSupportResistance>;
    priceAction: ReturnType<typeof analyzePriceAction>;
    breakout: ReturnType<typeof analyzeBreakout>;
  }
): string[] {
  const out: string[] = [...intelligence.validationWarnings];
  if (sections.marketStructure.trendDirection === "Undetermined" && sections.marketStructure.signals.length > 0) {
    out.push("Market structure analysis found conflicting bullish and bearish structural language.");
  }
  if (sections.supportResistance.zones.some((z) => !z.reliable)) {
    out.push("One or more extracted support/resistance levels contradict each other.");
  }
  if (sections.priceAction.consistent === false) {
    out.push("Price-action observations contain a direct reversal-vs-continuation conflict.");
  }
  if (sections.breakout.breakoutState === "false_breakout_risk") {
    out.push("Breakout analysis flagged a possible false breakout.");
  }
  return Array.from(new Set(out));
}

/**
 * Runs the full Synthetic APA analysis over an already-validated chart
 * intelligence object. Always synchronous and side-effect free. Never
 * throws for well-formed input; malformed input is reported through the
 * returned discriminated union, never via an exception.
 */
export function runSyntheticApaAnalysis(intelligence: SyntheticChartIntelligence): SyntheticApaResult {
  const inputCheck = validateSyntheticApaInput(intelligence);
  if (!inputCheck.ok) {
    return { status: "malformed_input", reason: inputCheck.reason ?? "Chart intelligence failed input validation." };
  }

  const roles = SYNTHETIC_CATEGORY_ROLES[intelligence.instrument.category];

  const marketStructure = analyzeMarketStructure(intelligence, roles.marketStructure);
  const supportResistance = analyzeSupportResistance(intelligence, roles.supportResistance);
  const priceAction = analyzePriceAction(intelligence, roles.priceAction);
  const breakout = analyzeBreakout(intelligence, supportResistance, roles.breakout);
  const volatility = analyzeVolatility(intelligence, supportResistance, roles.volatility);
  const spikeAnalysis = analyzeSpikes(intelligence, roles.spikeAnalysis);

  const sectionSummaries: SectionSummaryInput[] = [
    { label: "Market structure", role: marketStructure.role, status: marketStructure.status, summary: marketStructure.summary, notes: marketStructure.notes },
    { label: "Support/resistance", role: supportResistance.role, status: supportResistance.status, summary: supportResistance.summary, notes: supportResistance.notes },
    { label: "Price action", role: priceAction.role, status: priceAction.status, summary: priceAction.summary, notes: priceAction.notes },
    { label: "Breakout/retest", role: breakout.role, status: breakout.status, summary: breakout.summary, notes: breakout.notes },
    { label: "Volatility", role: volatility.role, status: volatility.status, summary: volatility.summary, notes: volatility.notes },
    { label: "Spike activity", role: spikeAnalysis.role, status: spikeAnalysis.status, summary: spikeAnalysis.summary, notes: spikeAnalysis.notes },
  ];

  const overallConfidence = clampConfidence(
    weightedAverage([
      { value: marketStructure.confidence, weight: ROLE_WEIGHT[marketStructure.role] },
      { value: supportResistance.confidence, weight: ROLE_WEIGHT[supportResistance.role] },
      { value: priceAction.confidence, weight: ROLE_WEIGHT[priceAction.role] },
      { value: breakout.confidence, weight: ROLE_WEIGHT[breakout.role] },
      { value: volatility.confidence, weight: ROLE_WEIGHT[volatility.role] },
      { value: spikeAnalysis.confidence, weight: ROLE_WEIGHT[spikeAnalysis.role] },
    ])
  );

  const evidence = dedupeEvidence([
    ...marketStructure.evidence,
    ...supportResistance.evidence,
    ...priceAction.evidence,
    ...breakout.evidence,
    ...volatility.evidence,
    ...spikeAnalysis.evidence,
  ]);

  const report: SyntheticApaReport = {
    instrument: {
      symbol: intelligence.instrument.symbol,
      displayName: intelligence.instrument.displayName,
      category: intelligence.instrument.category,
      verified: intelligence.instrument.verified,
    },
    timeframe: intelligence.timeframe.value,
    marketStructure,
    supportResistance,
    priceAction,
    breakout,
    volatility,
    spikeAnalysis,
    overallSummary: buildOverallSummary(sectionSummaries),
    overallConfidence,
    evidence,
    uncertainty: buildUncertainty(intelligence, sectionSummaries),
    validationWarnings: buildValidationWarnings(intelligence, { marketStructure, supportResistance, priceAction, breakout }),
    generatedFromImageHash: intelligence.imageHash,
    provider: intelligence.provider,
  };

  return { status: "ok", report };
}
