/**
 * Synthetic APA Engine — market structure analysis (Sprint 3).
 *
 * Honesty note on WHAT this module actually does, stated explicitly because
 * it is easy to oversell: Sprint 2 never extracts a numeric, candle-by-candle
 * OHLC series (see chart/types.ts's header — only free-text descriptive
 * notes and a handful of price/level strings exist downstream of the vision
 * call). This module therefore does NOT independently re-derive swing highs
 * and lows from pixel/price data — that data doesn't exist in this
 * pipeline. What it DOES do is deterministically scan the free-text
 * `priceStructure.notes` and `candlesticks.observations` Sprint 2 already
 * extracted for structural language (explicit mentions of higher
 * highs/lows, lower highs/lows, breaks of structure, trend words), and
 * turn that into a structured, evidence-linked signal set. This is
 * "structuring what the AI already said in prose," not "independently
 * discovering structure from the chart." Every signal below carries the
 * exact source quote it came from (`evidence`) so this distinction is
 * checkable, not just asserted.
 *
 * Category awareness (Sprint 3 §3): Step Index is designed as a fixed-size
 * random walk with no directional tendency — "do not require conventional
 * directional market structure... an empty or non-directional structure
 * assessment is valid." This module still ALWAYS runs the same detection
 * regardless of category (see types.ts's header on `SyntheticAnalyticalRole`
 * — a category never suppresses real extracted evidence). For Step Index
 * specifically: if nothing structural is found (the expected, normal case),
 * status is `not_applicable` with an explanatory note; if the extracted
 * text unexpectedly DOES contain structural language anyway, status is
 * `ok` with a caution note flagging that this is atypical for the category,
 * rather than silently discarding it.
 */

import type { SyntheticChartIntelligence } from "../chart/types";
import type {
  SyntheticAnalyticalRole,
  SyntheticMarketStructureAnalysis,
  SyntheticStructureSignal,
  SyntheticStructureSignalType,
  SyntheticTrendDirection,
} from "./types";
import { buildEvidence, capConfidence, clampConfidence, dedupeEvidence, findMatches, hasAnyText } from "./validation";

/* ------------------------------- Phrase tables -------------------------------- */

const BOS_PHRASES = ["break of structure", "bos", "broke structure", "structure break", "structure was broken"];
const CHOCH_PHRASES = ["change of character", "choch"];
const HH_PHRASES = ["higher high", "higher-high", "new high", "making higher highs", "pushing to new highs"];
const HL_PHRASES = ["higher low", "higher-low", "higher lows"];
const LH_PHRASES = ["lower high", "lower-high", "lower highs"];
const LL_PHRASES = ["lower low", "lower-low", "new low", "making lower lows"];
const UPTREND_PHRASES = ["uptrend", "up trend", "bullish trend", "bullish structure", "trending up", "ascending"];
const DOWNTREND_PHRASES = ["downtrend", "down trend", "bearish trend", "bearish structure", "trending down", "descending"];
const SIDEWAYS_PHRASES = ["sideways", "range-bound", "rangebound", "ranging", "consolidat", "choppy", "flat price action"];

interface SignalRule {
  type: SyntheticStructureSignalType;
  phrases: readonly string[];
  direction: "up" | "down" | "neutral";
}

// Checked in this order — most specific (explicit structure-break
// vocabulary) before generic trend words, so a note using both gets credit
// for the more precise classification without losing the broader one.
const SIGNAL_RULES: readonly SignalRule[] = [
  { type: "BOS", phrases: BOS_PHRASES, direction: "neutral" },
  { type: "CHOCH", phrases: CHOCH_PHRASES, direction: "neutral" },
  { type: "HH", phrases: HH_PHRASES, direction: "up" },
  { type: "HL", phrases: HL_PHRASES, direction: "up" },
  { type: "LH", phrases: LH_PHRASES, direction: "down" },
  { type: "LL", phrases: LL_PHRASES, direction: "down" },
];

function describeSignal(type: SyntheticStructureSignalType, quote: string): string {
  const labels: Record<SyntheticStructureSignalType, string> = {
    HH: "Higher high",
    HL: "Higher low",
    LH: "Lower high",
    LL: "Lower low",
    BOS: "Break of structure",
    CHOCH: "Change of character",
  };
  return `${labels[type]} language found in the extracted chart text: "${quote}"`;
}

function collectSignals(
  texts: Array<{ value: string; field: "priceStructure.notes" | "candlesticks.observations" }>
): SyntheticStructureSignal[] {
  const signals: SyntheticStructureSignal[] = [];
  for (const rule of SIGNAL_RULES) {
    const matches = findMatches(texts.map((t) => t.value), rule.phrases);
    for (const m of matches) {
      const source = texts.find((t) => t.value === m.text);
      if (!source) continue;
      signals.push({
        type: rule.type,
        description: describeSignal(rule.type, m.text),
        basis: "explicit",
        evidence: [buildEvidence(source.field, m.text)],
      });
    }
  }
  return signals;
}

function deriveTrendDirection(signals: SyntheticStructureSignal[], anyText: string): {
  trendDirection: SyntheticTrendDirection;
  conflict: boolean;
} {
  const up = signals.some((s) => s.type === "HH" || s.type === "HL");
  const down = signals.some((s) => s.type === "LH" || s.type === "LL");
  const upWord = containsAnyLower(anyText, UPTREND_PHRASES);
  const downWord = containsAnyLower(anyText, DOWNTREND_PHRASES);
  const sidewaysWord = containsAnyLower(anyText, SIDEWAYS_PHRASES);

  const hasUp = up || upWord;
  const hasDown = down || downWord;

  if (hasUp && hasDown) return { trendDirection: "Undetermined", conflict: true };
  if (hasUp) return { trendDirection: "Uptrend", conflict: false };
  if (hasDown) return { trendDirection: "Downtrend", conflict: false };
  if (sidewaysWord) return { trendDirection: "Sideways", conflict: false };
  return { trendDirection: "Undetermined", conflict: false };
}

function containsAnyLower(text: string, phrases: readonly string[]): boolean {
  const lower = text.toLowerCase();
  return phrases.some((p) => lower.includes(p));
}

export function analyzeMarketStructure(
  intelligence: SyntheticChartIntelligence,
  role: SyntheticAnalyticalRole
): SyntheticMarketStructureAnalysis {
  const notes = intelligence.priceStructure.notes;
  const observations = intelligence.candlesticks.observations;
  const category = intelligence.instrument.category;
  // Generic, table-driven decision — the not_applicable/insufficient_evidence
  // branch below is driven by `role` (ultimately sourced from
  // SYNTHETIC_CATEGORY_ROLES), never by re-deriving a category special-case
  // in this module. Step Index is the only category where market structure
  // is not_applicable today, so `category === "STEP"` is used ONLY to pick
  // more specific wording below — never to decide the status itself — so
  // this stays correct even if the role table changes which categories
  // this applies to.
  const notApplicableRole = role === "not_applicable";
  const isStep = category === "STEP";

  if (!hasAnyText(notes, observations)) {
    return {
      status: notApplicableRole ? "not_applicable" : "insufficient_evidence",
      role,
      trendDirection: "Undetermined",
      confirmed: false,
      signals: [],
      confidence: 0,
      summary: notApplicableRole
        ? isStep
          ? "Step Index is a fixed-size random walk with no structural tendency by design — an empty structure assessment is the expected, correct result."
          : "Market structure does not meaningfully apply to this instrument category, and no structural text was available either."
        : "No price-structure or candlestick text was extracted, so market structure cannot be assessed.",
      evidence: [],
      notes: notApplicableRole
        ? isStep
          ? ["No directional structure is expected for Step Index."]
          : []
        : ["Insufficient chart intelligence to assess market structure."],
    };
  }

  const texts = [
    ...notes.map((value) => ({ value, field: "priceStructure.notes" as const })),
    ...observations.map((value) => ({ value, field: "candlesticks.observations" as const })),
  ];
  const signals = dedupeByEvidence(collectSignals(texts));
  const combinedText = texts.map((t) => t.value).join(" \n ");
  const { trendDirection, conflict } = deriveTrendDirection(signals, combinedText);

  const notesOut: string[] = [];
  if (conflict) {
    notesOut.push(
      "The extracted chart text contains both bullish (higher high/low or uptrend) and bearish (lower high/low or downtrend) structural language — preserved as Undetermined rather than forcing a single direction."
    );
  }

  if (notApplicableRole && signals.length > 0) {
    notesOut.push(
      isStep
        ? "Structural/directional language was found for a Step Index chart, which is atypical — Step Index is designed as a fixed-size random walk with no structural tendency. Treat this observation with extra caution."
        : "Structural/directional language was found for a category where this dimension is not typically applicable — treat this observation with extra caution."
    );
  }

  const status = notApplicableRole && signals.length === 0 ? "not_applicable" : "ok";
  if (notApplicableRole && signals.length === 0) {
    notesOut.push(isStep ? "No directional structure is expected for Step Index." : "Market structure is not typically applicable for this instrument category.");
  }

  const confirmed = signals.length > 0;
  // A not_applicable result carries zero confidence by convention (mirrors
  // the early-return branch above) — confidence is meaningless once a
  // dimension has been judged not to apply at all, regardless of what the
  // (zero-signal) detection pass would otherwise have computed.
  const baseConfidence = status === "not_applicable" ? 0 : signals.length === 0 ? 40 : conflict ? 35 : Math.min(55 + signals.length * 10, 85);
  const confidence = capConfidence(clampConfidence(baseConfidence), intelligence);

  const evidence = dedupeEvidence(signals.flatMap((s) => s.evidence));

  const summary =
    signals.length === 0
      ? isStep
        ? "No structural tendency is expected or observed for this Step Index chart."
        : "No clear higher-high/higher-low or lower-high/lower-low language was found in the extracted chart text; structure is Undetermined."
      : `${trendDirection === "Undetermined" ? "Conflicting structural signals were found" : `Structural language in the extracted chart text is consistent with a ${trendDirection.toLowerCase()}`} (${signals.length} structural signal${signals.length === 1 ? "" : "s"} found: ${signals.map((s) => s.type).join(", ")}).`;

  return {
    status,
    role,
    trendDirection,
    confirmed,
    signals,
    confidence,
    summary,
    evidence,
    notes: notesOut,
  };
}

function dedupeByEvidence(signals: SyntheticStructureSignal[]): SyntheticStructureSignal[] {
  const seen = new Set<string>();
  const out: SyntheticStructureSignal[] = [];
  for (const s of signals) {
    const key = `${s.type}\u0000${s.evidence[0]?.quote ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
  }
  return out;
}
