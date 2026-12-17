/**
 * Synthetic APA Engine — spike analysis (Sprint 3).
 *
 * Boom/Crash/Jump-specific: these products are discrete-event processes —
 * long stretches of drift punctuated by sharp, discontinuous spikes (Boom/
 * Crash) or periodic large jumps roughly every ~20 minutes (Jump) — not
 * continuous trending instruments. Forcing continuous-trend vocabulary
 * (higher-high/lower-low structure) onto them would misrepresent what
 * they actually are; this module instead models the event itself: did the
 * extracted text describe a spike, which direction, and (when stated) how
 * long since the last one.
 *
 * "Distinguish visible spike observations from ordinary candle movement"
 * (Sprint 3 §3): only text containing language for an outsized, sudden,
 * discontinuous move counts as a spike — an ordinary "bullish candle" or
 * "price moved up" mention does NOT get classified as a spike. See
 * `SPIKE_PHRASES` below; deliberately narrower than the general up/down
 * vocabulary used elsewhere in this directory.
 *
 * `expectedDirectionBias` is DEFINITIONAL product context, not something
 * read off this chart: a "Boom" index spikes upward and a "Crash" index
 * spikes downward by product design (Sprint 0 research); Jump indices are
 * explicitly bidirectional with no fixed bias ("equal chance of soaring or
 * plunging"). This is derived from the matched instrument's own category
 * and display name (via the registry — see ../instruments.ts), never
 * inferred from pixels, and is kept in a clearly separate field from the
 * chart-derived `spikesObserved` so a consumer never mistakes one for the
 * other.
 */

import type { SyntheticChartIntelligence } from "../chart/types";
import type { SyntheticAnalyticalRole, SyntheticSpikeAnalysis, SyntheticSpikeDirection, SyntheticSpikeObservation } from "./types";
import { buildEvidence, capConfidence, clampConfidence, dedupeEvidence, hasAnyText } from "./validation";

const SPIKE_PHRASES = [
  "spike",
  "sharp move",
  "sudden move",
  "sudden spike",
  "vertical move",
  "jump",
  "sharp rally",
  "sharp drop",
  "sudden surge",
  "sudden plunge",
  "sharp surge",
  "sharp plunge",
];
const UP_WORDS = ["up", "higher", "rally", "surge", "soar", "upward", "spiked up"];
const DOWN_WORDS = ["down", "lower", "drop", "plunge", "crash", "dive", "downward", "spiked down"];
const TIME_SINCE_RE = /(?:since|after)\s+(?:the\s+)?(?:last\s+)?(?:spike|jump)[^.;]*/i;

function directionOf(text: string): SyntheticSpikeDirection {
  const lower = text.toLowerCase();
  const up = UP_WORDS.some((w) => lower.includes(w));
  const down = DOWN_WORDS.some((w) => lower.includes(w));
  if (up && !down) return "up";
  if (down && !up) return "down";
  return "unknown";
}

function timeSinceClause(text: string): string | null {
  const m = text.match(TIME_SINCE_RE);
  return m ? m[0].trim() : null;
}

export function analyzeSpikes(intelligence: SyntheticChartIntelligence, role: SyntheticAnalyticalRole): SyntheticSpikeAnalysis {
  const { category, displayName } = intelligence.instrument;
  const expectedDirectionBias: "up" | "down" | "none" = /^boom/i.test(displayName)
    ? "up"
    : /^crash/i.test(displayName)
      ? "down"
      : "none";

  const texts = [
    ...intelligence.priceStructure.notes.map((value) => ({ value, field: "priceStructure.notes" as const })),
    ...intelligence.candlesticks.observations.map((value) => ({ value, field: "candlesticks.observations" as const })),
  ];

  // Compute the SPIKE-SPECIFIC match set first, regardless of category or
  // whether any unrelated text exists — "not_applicable" must be decided
  // by whether anything relevant to SPIKES was found, not by whether the
  // combined text pool happens to be non-empty for some other reason (e.g.
  // a Range Break chart's breakout commentary). See this file's header.
  const spikeTexts = texts.filter((t) => SPIKE_PHRASES.some((p) => t.value.toLowerCase().includes(p)));
  const spikesObserved: SyntheticSpikeObservation[] = spikeTexts.map((t) => ({
    direction: directionOf(t.value),
    description: t.value,
    approxTimeSinceLastSpike: timeSinceClause(t.value),
    evidence: [buildEvidence(t.field, t.value)],
  }));

  if (spikesObserved.length === 0) {
    if (role === "not_applicable") {
      return {
        status: "not_applicable",
        role,
        spikesObserved: [],
        expectedDirectionBias,
        confidence: 0,
        summary: "Spike analysis does not meaningfully apply to this instrument category, and no spike-shaped language was found either.",
        evidence: [],
        notes: [],
      };
    }
    if (!hasAnyText(texts.map((t) => t.value))) {
      return {
        status: "insufficient_evidence",
        role,
        spikesObserved: [],
        expectedDirectionBias,
        confidence: 0,
        summary: "No price-structure or candlestick text was extracted, so spike activity cannot be assessed.",
        evidence: [],
        notes: ["Insufficient chart intelligence to assess spike activity."],
      };
    }
    // Text existed and was actually examined, but none of it described a
    // spike — a legitimate, informative negative result, not a gap.
    return {
      status: "ok",
      role,
      spikesObserved: [],
      expectedDirectionBias,
      confidence: capConfidence(clampConfidence(50), intelligence),
      summary: `No clear spike/jump event is described in the extracted chart text for ${displayName}.`,
      evidence: [],
      notes: [],
    };
  }

  const notes: string[] = [];
  if (role === "not_applicable") {
    notes.push(
      "Spike-shaped language was found for a category where discrete spike events are not typically expected — treat this observation with extra caution."
    );
  }

  const confidence = capConfidence(clampConfidence(Math.min(55 + spikesObserved.length * 10, 85)), intelligence);
  const evidence = dedupeEvidence(spikesObserved.flatMap((s) => s.evidence));
  const summary = `${spikesObserved.length} spike/jump observation(s) found (direction: ${Array.from(new Set(spikesObserved.map((s) => s.direction))).join(", ")}).`;

  return { status: "ok", role, spikesObserved, expectedDirectionBias, confidence, summary, evidence, notes };
}
