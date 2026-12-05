/**
 * Synthetic Chart Intelligence — timeframe label mapping (Sprint 2).
 *
 * Deliberately a near-verbatim duplicate of `mapTimeframeLabel()` from
 * `src/lib/rex/vision-providers/schema.ts` — that logic is a 100% generic
 * charting-platform convention (how TradingView/MetaTrader/cTrader print a
 * timeframe label), not Forex-specific, but this directory imports nothing
 * from `src/lib/rex/` at all (see types.ts's header) — the few truly-generic
 * utilities that would otherwise be worth sharing are duplicated rather than
 * imported, so the isolation guarantee is a simple, zero-exception,
 * mechanically-checkable rule ("src/lib/synthetic/chart/** has zero imports
 * from src/lib/rex/**") rather than a maintained whitelist of "these specific
 * imports are fine." Any future bug fix to the parsing rules here or in the
 * Forex original should be applied to both copies — they are independent
 * implementations of the same convention, not one shared source.
 */

import type { SyntheticTimeframe } from "./types";

function minutesToTf(min: number): SyntheticTimeframe {
  if (min >= 60) return hoursToTf(Math.round(min / 60));
  if (min <= 1) return "M1";
  if (min <= 5) return "M5";
  if (min <= 15) return "M15";
  return "M30";
}

function hoursToTf(h: number): SyntheticTimeframe {
  if (h <= 1) return "H1";
  if (h >= 24) return "Daily";
  return "H4"; // 2h/3h/4h → H4
}

/**
 * Map the LITERAL on-chart timeframe label to a canonical timeframe, so the
 * timeframe is decided by what's printed on the chart — not by the model's
 * own (error-prone) classification. Disambiguation is by POSITION, matching
 * how charting platforms print labels:
 *   - "M1" (letter-then-number)      → MetaTrader MINUTE  → M1
 *   - "1m" / "1min"                  → minute form         → M1
 *   - "1M" (number-then-uppercase M) → MONTH form           → Monthly
 *   - "H1" / "1h" / "60"             → HOUR                 → H1
 * Returns null when no confident mapping is possible (caller falls back).
 */
export function mapSyntheticTimeframeLabel(raw: string | null | undefined): SyntheticTimeframe | null {
  if (!raw) return null;
  let s = String(raw).trim();
  if (!s) return null;
  s = s.replace(/^(timeframe|tf|interval)\s*[:=]\s*/i, "").trim();
  if (s.includes(",")) s = s.split(",").pop()!.trim();
  if (/\s/.test(s) && !/^\d+\s*(m|min|h|hr|hour|d|w)/i.test(s)) {
    s = s.split(/\s+/).pop()!.trim();
  }
  if (!s) return null;

  const lower = s.toLowerCase();

  if (/^(daily|1?d|d1)$/.test(lower)) return "Daily";
  if (/^(weekly|1?w|w1)$/.test(lower)) return "Weekly";
  if (/^(monthly|mn|mn1|1?mo|mo)$/.test(lower)) return "Monthly";

  let m: RegExpExecArray | null;

  if ((m = /^m\s*(\d{1,3})$/i.exec(s))) return minutesToTf(parseInt(m[1], 10));
  if ((m = /^h\s*(\d{1,2})$/i.exec(s))) return hoursToTf(parseInt(m[1], 10));

  if (/^\d{1,2}\s*M$/.test(s)) return "Monthly";
  if (/^\d{1,2}\s*D$/.test(s)) return "Daily";
  if (/^\d{1,2}\s*W$/.test(s)) return "Weekly";

  if ((m = /^(\d{1,4})\s*(m|min|mins|minute|minutes)$/i.exec(lower)))
    return minutesToTf(parseInt(m[1], 10));
  if ((m = /^(\d{1,2})\s*(h|hr|hrs|hour|hours)$/i.exec(lower)))
    return hoursToTf(parseInt(m[1], 10));

  if ((m = /^(\d{1,4})$/.exec(s))) return minutesToTf(parseInt(m[1], 10));

  return null;
}
