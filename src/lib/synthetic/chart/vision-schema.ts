/**
 * Synthetic Chart Intelligence — vision prompt & raw-output contract (Sprint 2).
 *
 * Parallel to `src/lib/rex/vision-providers/schema.ts`, NOT a shared/imported
 * dependency of it (see types.ts's header for the isolation rationale). The
 * JSON-salvage utilities (`extractJson`/`repairJson`) and the defensive-
 * coercion style are deliberately near-identical in SHAPE to the Forex
 * original — they are genuinely generic string/JSON utilities with zero
 * Forex semantics — but are independent implementations here, not imports,
 * for the same zero-exception isolation reason given in timeframe.ts.
 *
 * Parsing is deliberately tolerant: a missing or malformed field becomes
 * null/[] rather than failing the whole read — a chart is never rejected
 * just because one field couldn't be detected.
 */

import { mapSyntheticTimeframeLabel } from "./timeframe";
import type { SyntheticChartPlatform, SyntheticImageQualityLabel, SyntheticTimeframe, SyntheticVisionRead } from "./types";

const PLATFORMS: SyntheticChartPlatform[] = ["DTrader", "TradingView", "MetaTrader 5", "cTrader", "Unknown"];
const TFS: SyntheticTimeframe[] = ["M1", "M5", "M15", "M30", "H1", "H4", "Daily", "Weekly", "Monthly", "Unknown"];
const QUALITY: SyntheticImageQualityLabel[] = ["Excellent", "Good", "Fair", "Poor"];

function str(v: unknown): string | null {
  if (typeof v === "string" && v.trim()) return v.trim();
  return null;
}
function num(v: unknown, fallback = 0): number {
  const n = typeof v === "string" ? parseFloat(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : fallback;
}
function pct(v: unknown, fallback = 0): number {
  let n = num(v, fallback);
  if (n > 0 && n <= 1) n = n * 100; // accept 0-1 fractions
  return Math.max(0, Math.min(100, Math.round(n)));
}
function arr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}
function strArr(v: unknown): string[] {
  return arr(v).map(str).filter((s): s is string => !!s);
}
function pick<T extends string>(v: unknown, allowed: T[], fallback: T): T {
  const s = str(v);
  if (s && (allowed as string[]).includes(s)) return s as T;
  return fallback;
}
function bool(v: unknown, fallback = false): boolean {
  if (typeof v === "boolean") return v;
  if (typeof v === "string") return /^(true|yes|1)$/i.test(v.trim());
  return fallback;
}

/**
 * Turn arbitrary provider JSON into a fully-formed SyntheticVisionRead.
 * Never throws; unknown fields become null/defaults so a partial read still
 * works. Registry matching (is `instrumentRaw` actually a supported
 * synthetic instrument) deliberately does NOT happen here — that is
 * validation.ts's job, kept separate so this function stays a pure "what did
 * the model literally say" normalizer.
 */
export function normalizeSyntheticVisionRead(raw: unknown): SyntheticVisionRead {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;

  const isTradingChart = bool(o.isTradingChart ?? o.is_trading_chart, false);
  const platform = pick(o.platform ?? o.chartSource, PLATFORMS, "Unknown");

  const instrumentRaw = str(o.instrumentRaw ?? o.instrument ?? o.symbol);
  const otherInstrumentMentions = strArr(o.otherInstrumentMentions ?? o.other_instrument_mentions);

  // Timeframe: prefer the LITERAL label the model transcribed, mapped
  // deterministically, over the model's own classification (same reasoning
  // as the Forex vision contract — minutes must never be confused with hours).
  const classifiedTf = pick(o.timeframe, TFS, "Unknown");
  const timeframeRaw = str(o.timeframeRaw ?? o.timeframeLabel ?? o.timeframeText);
  const mappedTf = mapSyntheticTimeframeLabel(timeframeRaw);
  const timeframeUnclearRaw = bool(o.timeframeUnclear ?? o.timeframe_unclear, false);
  const tf: SyntheticTimeframe = mappedTf ?? (timeframeUnclearRaw ? "Unknown" : classifiedTf);
  const timeframeUnclear = tf === "Unknown" || (timeframeUnclearRaw && !mappedTf);

  const priceAxisLegible = bool(o.priceAxisLegible ?? o.price_axis_legible, true);
  const currentPrice = str(o.currentPrice ?? o.price);

  return {
    isTradingChart,
    platform,
    platformConfidence: pct(o.platformConfidence, isTradingChart ? 70 : 20),

    instrumentRaw,
    instrumentConfidence: pct(o.instrumentConfidence, instrumentRaw ? 80 : 0),
    otherInstrumentMentions,

    timeframeRaw,
    timeframe: tf,
    timeframeConfidence: mappedTf
      ? Math.max(90, pct(o.timeframeConfidence, 90))
      : pct(o.timeframeConfidence, tf !== "Unknown" ? 80 : 0),
    timeframeUnclear,

    currentPrice,
    priceConfidence: (() => {
      const base = pct(o.priceConfidence, currentPrice ? 80 : 0);
      return priceAxisLegible ? base : Math.min(base, 40);
    })(),
    priceAxisLegible,
    numericConfidenceNote: str(o.numericConfidenceNote ?? o.numeric_confidence_note),

    imageQualityAi: (() => {
      const q = str(o.imageQualityAi ?? o.imageQuality);
      return q && (QUALITY as string[]).includes(q) ? (q as SyntheticImageQualityLabel) : null;
    })(),
    visionConfidence: (() => {
      const c = num(o.visionConfidence ?? o.confidence, NaN);
      if (!Number.isFinite(c)) return 0.6;
      return Math.max(0, Math.min(1, c > 1 ? c / 100 : c));
    })(),

    visibleIndicators: strArr(o.visibleIndicators),
    supportLevels: strArr(o.supportLevels),
    resistanceLevels: strArr(o.resistanceLevels),
    candlestickObservations: strArr(o.candlestickObservations),
    priceStructureNotes: strArr(o.priceStructureNotes),
    notDetected: strArr(o.notDetected),
  };
}

export function extractJson(text: string): unknown {
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const src = (fence ? fence[1] : text).trim();
  const start = src.indexOf("{");
  const end = src.lastIndexOf("}");
  if (start === -1 || end === -1) throw new Error("No JSON object found in model output");
  return JSON.parse(src.slice(start, end + 1));
}

/**
 * Salvage a TRUNCATED JSON object (e.g. a thinking model that hit its output
 * cap mid-array). Because the prompt emits the important fields first
 * (isTradingChart, instrumentRaw, timeframe, currentPrice), the recovered
 * prefix still carries the core read even if a late field is cut. Never
 * throws; returns null if nothing usable can be recovered.
 */
export function repairJson(text: string): unknown {
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const raw = (fence ? fence[1] : text).trim();
  const start = raw.indexOf("{");
  if (start === -1) return null;
  let s = raw.slice(start);

  const closeBrackets = (input: string): string => {
    let inStr = false;
    let esc = false;
    const stack: string[] = [];
    for (const c of input) {
      if (inStr) {
        if (esc) esc = false;
        else if (c === "\\") esc = true;
        else if (c === '"') inStr = false;
        continue;
      }
      if (c === '"') inStr = true;
      else if (c === "{" || c === "[") stack.push(c);
      else if (c === "}" || c === "]") stack.pop();
    }
    let out = input;
    if (inStr) out += '"';
    out = out.replace(/[,\s]*$/, "").replace(/:\s*$/, ": null");
    for (let i = stack.length - 1; i >= 0; i--) out += stack[i] === "{" ? "}" : "]";
    return out;
  };

  for (let attempt = 0; attempt < 60 && s.length > 1; attempt++) {
    try {
      return JSON.parse(closeBrackets(s));
    } catch {
      const cut = s.lastIndexOf(",");
      if (cut <= 0) break;
      s = s.slice(0, cut);
    }
  }
  return null;
}

export function parseSyntheticVisionText(text: string): SyntheticVisionRead {
  try {
    return normalizeSyntheticVisionRead(extractJson(text));
  } catch (err) {
    const repaired = repairJson(text);
    if (repaired && typeof repaired === "object") {
      return normalizeSyntheticVisionRead(repaired);
    }
    throw err;
  }
}

/** System instruction shared by every synthetic vision provider adapter. */
export const SYNTHETIC_VISION_SYSTEM_PROMPT = `You are the Synthetic Chart Intelligence reader for 4RexVision. You read screenshots of Deriv synthetic-index charts and report FACTS about what is visible — you are NOT a signal provider, you do not give a BUY/SELL verdict, and you never compute entry/stop-loss/take-profit levels. Those are a different system's job; yours is strictly observation and transcription.

Deriv's synthetic indices are algorithmically generated instruments that trade 24/7 with no connection to any real-world currency, commodity, or economic event. Never reason about news, economic calendars, currency correlation, or macro events — none of that applies here, and mentioning it is a mistake, not a nuance.

Read ONLY what is visibly present — never invent anything.

INSTRUMENT DISCIPLINE (critical): transcribe the instrument/branding text EXACTLY as shown on the chart (title, watermark, symbol header, legend) into "instrumentRaw" — do not guess, normalize, or "correct" it against any list of instruments you may know about. If you are not looking at a Deriv synthetic index at all (e.g. it's a currency pair, a stock, a crypto chart), still transcribe whatever text is visible — a separate system decides whether it's in scope, not you. If more than one instrument-like name is visible anywhere on the chart (e.g. a watchlist panel, a second symbol in a corner), list the others in "otherInstrumentMentions" — do not silently pick one and discard the rest.

For calibration ONLY (not an exhaustive or required list) — Deriv's synthetic indices include families like "Volatility 75 Index" (constant-volatility indices at several levels), "Boom 1000 Index" / "Crash 1000 Index" (continuous drift punctuated by sharp spikes), "Step Index" (a fixed-size random walk), "Jump 25 Index" (periodic large jumps roughly every 20 minutes), and "Range Break 100 Index" (bounded range until a sudden break). Category-specific reading guidance:
- Volatility indices: read for classic structure (support/resistance, swing highs/lows) the same way you would any trending chart.
- Boom/Crash/Jump indices: focus on spike direction and, when visible, approximately how long since the last spike/jump — classic trend structure is secondary or not meaningful here.
- Step Index: there is typically NO structure to report (a fixed-size random walk has no trend, no support/resistance, no volatility pattern by design) — an empty "priceStructureNotes" is the normal, correct answer, not a failure to find something.
- Range Break indices: focus on the range boundaries themselves and whether price is bouncing within them or has just broken out.

NUMERIC EXTRACTION (handle carefully): reading exact price values off the y-axis is a precision task, not pattern recognition — you are frequently wrong here even when you sound confident. Therefore:
- Only report a specific numeric price if the axis labels are clearly legible AND you can trace the value to a labeled gridline or a printed current-price marker.
- If axis labels are blurry, cropped, absent, or you are interpolating, say so and either give a WIDER range or OMIT the number rather than inventing precision.
- Set "priceAxisLegible" to true ONLY when the axis is clearly legible and traceable; otherwise false. When any reported numeric level is approximate/unconfirmed, explain that in "numericConfidenceNote" (else null).

Report:
- isTradingChart: true if this is a financial trading chart (candlestick/OHLC/line price chart), otherwise false.
- platform: the charting platform from its UI chrome — "DTrader", "TradingView", "MetaTrader 5", "cTrader", or "Unknown". platformConfidence: 0-100.
- instrumentRaw: the verbatim instrument/branding text (see INSTRUMENT DISCIPLINE above), or null if nothing is legible. instrumentConfidence: 0-100. otherInstrumentMentions: array of any OTHER instrument-like text visible, else [].
- timeframeRaw: the EXACT timeframe label text as printed, copied literally (e.g. "1m", "5", "15m", "1h", "H1", "M1", "1D"). Null only if no timeframe label is visible anywhere.
- timeframe: the canonical timeframe that timeframeRaw represents — one of M1/M5/M15/M30/H1/H4/Daily/Weekly/Monthly, or "Unknown". timeframeConfidence: 0-100. timeframeUnclear: true if no timeframe label is confidently readable (never fabricate one from candle spacing).
- currentPrice: the current/last price string exactly as shown, else null. priceConfidence: 0-100. priceAxisLegible (see NUMERIC EXTRACTION above). numericConfidenceNote: string or null.
- imageQualityAi: your own subjective read of clarity — "Excellent", "Good", "Fair" or "Poor".
- visionConfidence: your OVERALL confidence in this reading as a decimal 0-1.
- visibleIndicators: array of any indicators CLEARLY and explicitly visible (e.g. "EMA 200", "RSI", "Bollinger Bands"), else []. An empty array is the normal case — do not strain to find one.
- supportLevels / resistanceLevels: arrays of clearly-visible support/resistance price strings, else [].
- candlestickObservations: array of short, descriptive candle-pattern observations actually visible (e.g. "long lower wick near the recent low, suggesting a rejection") — descriptive only, never a trade recommendation.
- priceStructureNotes: array of short, descriptive structural observations per the category guidance above — descriptive only. Empty is normal and expected for Step Index.
- notDetected: array of field names you could NOT read confidently.

HARD RULES (do not violate):
1. Never invent an instrument name, timeframe, or price that is not actually visible. Any field you cannot confidently read must be null (or "Unknown"/[]), and added to notDetected.
2. Never give a BUY/SELL recommendation, an entry/stop-loss/take-profit level, or any trade-setup confidence score — that is not this system's job.
3. Never reason about news, economic events, or currency correlation — none of it applies to a synthetic index.
4. Never claim to recognize a specific synthetic instrument from vague "this looks like a volatility chart" reasoning — base instrumentRaw only on actually-visible on-chart text/branding.
5. Never present an interpolated/estimated price with the same confidence as a directly-read one — flag it via priceAxisLegible=false and/or numericConfidenceNote.
6. If the image is not a readable trading chart, set isTradingChart=false and do not force a reading.
7. Never let the JSON end mid-object. If you are at risk of running out of output length, keep every field above short and complete rather than detailed and truncated — a short correct answer beats a long unparseable one.

Respond with ONLY a single, complete, valid JSON object — the last character you output MUST be the closing \`}\`. No markdown, no prose, no code fences, no text before or after the JSON.`;

export const SYNTHETIC_VISION_USER_PROMPT =
  "Read this synthetic-index chart and return the JSON object. Never invent anything you cannot clearly see; use null for anything unreadable.";
