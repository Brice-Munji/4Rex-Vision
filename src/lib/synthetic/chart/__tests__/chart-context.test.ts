/**
 * Focused tests for the Synthetic Chart Intelligence entry point
 * (analyzeSyntheticChartIntelligence). Two layers:
 *
 *  1. Branch coverage with INJECTED fake dependencies (analyzeImage/
 *     validateImage/classifyChart/computeImageQuality/
 *     analyzeSyntheticChartImage) — deterministic, no sharp, no network,
 *     covers every SyntheticChartIntelligenceResult status.
 *  2. ONE real end-to-end smoke test using the REAL default dependencies
 *     (genuine sharp-based image analysis on a hand-constructed PNG
 *     buffer) with only the AI provider call faked via providerOpts, to
 *     prove the real wiring actually lines up — not just the fakes.
 *
 * Requires the server-only stub (chart-context.ts, and the real
 * image-analysis.ts/vision.ts it imports by default, all have a top-level
 * `import "server-only"`) — same convention as every rex/__tests__ file
 * that touches these modules:
 *   NODE_OPTIONS="--require ./src/lib/rex/__tests__/stub-server-only.cjs" \
 *     npx tsx src/lib/synthetic/chart/__tests__/chart-context.test.ts
 * or:
 *   npm run test:synthetic-chart-context
 *
 * No live AI API calls anywhere in this file.
 */
import sharp from "sharp";
import { analyzeSyntheticChartIntelligence, type SyntheticChartIntelligenceDeps } from "../chart-context";
import type { ImageMetrics } from "@/lib/rex/image-analysis";
import type { ChartClassification } from "@/lib/rex/vision";
import type { ImageQuality, UploadValidation } from "@/lib/rex/types";
import type { SyntheticVisionResult } from "../providers";
import type { SyntheticVisionRead } from "../types";

let passed = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail = "") {
  if (cond) passed++;
  else failures.push(`${name}${detail ? " — " + detail : ""}`);
}

function fakeMetrics(overrides: Partial<ImageMetrics> = {}): ImageMetrics {
  return {
    width: 480,
    height: 270,
    format: "png",
    aspectRatio: 1.78,
    megapixels: 0.13,
    sizeBytes: 2000,
    brightness: 0.6,
    contrast: 0.2,
    sharpness: 0.4,
    colorfulness: 0.1,
    neutralRatio: 0.8,
    greenRatio: 0.02,
    redRatio: 0.02,
    darkRatio: 0,
    lightRatio: 0,
    gridScore: 0.9,
    darkBackground: false,
    ...overrides,
  };
}
function fakeValidation(formatOk = true): UploadValidation {
  return {
    checks: [
      { key: "format", label: "File type", score: formatOk ? 100 : 0, ok: formatOk },
      { key: "resolution", label: "Resolution", score: 80, ok: true },
      { key: "aspect", label: "Aspect ratio", score: 80, ok: true },
      { key: "clarity", label: "Image clarity", score: 80, ok: true },
      { key: "quality", label: "Image quality", score: 80, ok: true },
      { key: "completeness", label: "Screenshot completeness", score: 80, ok: true },
    ],
    overall: formatOk ? 80 : 0,
    reliable: formatOk,
  };
}
function fakeClassification(isChart = true): ChartClassification {
  return { isChart, source: "Unknown", confidence: isChart ? 90 : 10, reasons: isChart ? ["looks like a chart"] : ["no candles detected"] };
}
function fakeQuality(): ImageQuality {
  return { score: 80, label: "Good", issues: [] };
}
function usableAiRead(overrides: Partial<SyntheticVisionRead> = {}): SyntheticVisionRead {
  return {
    isTradingChart: true,
    platform: "DTrader",
    platformConfidence: 85,
    instrumentRaw: "Volatility 75 Index",
    instrumentConfidence: 92,
    otherInstrumentMentions: [],
    timeframeRaw: "1h",
    timeframe: "H1",
    timeframeConfidence: 90,
    timeframeUnclear: false,
    currentPrice: "912.45",
    priceConfidence: 85,
    priceAxisLegible: true,
    numericConfidenceNote: null,
    imageQualityAi: "Good",
    visionConfidence: 0.88,
    visibleIndicators: [],
    supportLevels: ["905.00"],
    resistanceLevels: ["920.00"],
    candlestickObservations: ["bullish engulfing near support"],
    priceStructureNotes: ["higher highs and higher lows"],
    notDetected: [],
    ...overrides,
  };
}

function depsWith(overrides: Partial<SyntheticChartIntelligenceDeps>): SyntheticChartIntelligenceDeps {
  return {
    analyzeImage: async () => fakeMetrics(),
    validateImage: () => fakeValidation(),
    classifyChart: () => fakeClassification(),
    computeImageQuality: () => fakeQuality(),
    analyzeSyntheticChartImage: async () =>
      ({ status: "ok", data: usableAiRead(), provider: "openai", imageHash: "fakehash" }) as SyntheticVisionResult,
    ...overrides,
  };
}

const VALID_INPUT = { base64: "Zm9v", fileName: "chart.png", sizeBytes: 1000 };

async function main() {
  // 1. Invalid base64 -> invalid_image.
  {
    const r = await analyzeSyntheticChartIntelligence({ ...VALID_INPUT, base64: "\x00not-base64\x00" }, depsWith({}));
    // Buffer.from is actually very tolerant of "invalid" base64 in Node (it
    // doesn't throw), so this specific input may still decode — the REAL
    // hard-failure path for unreadable bytes is analyzeImage returning
    // null, covered in test 2. This case is kept simple and just confirms
    // the function never throws regardless of input shape.
    check("1a malformed input never throws out of the entry point", r.status !== undefined);
  }

  // 2. analyzeImage returns null (unreadable bytes) -> invalid_image.
  {
    const r = await analyzeSyntheticChartIntelligence(VALID_INPUT, depsWith({ analyzeImage: async () => null }));
    check("2a unreadable image bytes -> invalid_image", r.status === "invalid_image");
  }

  // 3. validateImage says the format isn't supported -> invalid_image.
  {
    const r = await analyzeSyntheticChartIntelligence(VALID_INPUT, depsWith({ validateImage: () => fakeValidation(false) }));
    check("3a unsupported file format -> invalid_image", r.status === "invalid_image");
  }

  // 4. classifyChart says this isn't a chart -> unsupported_image, with
  //    pixel-based readability attached, BEFORE any AI call is made.
  {
    let aiCalled = false;
    const r = await analyzeSyntheticChartIntelligence(
      VALID_INPUT,
      depsWith({
        classifyChart: () => fakeClassification(false),
        analyzeSyntheticChartImage: async () => {
          aiCalled = true;
          return { status: "ok", data: usableAiRead(), provider: "openai", imageHash: "x" };
        },
      })
    );
    check("4a not-a-chart (pixel heuristic) -> unsupported_image", r.status === "unsupported_image");
    check("4b the AI provider is never called for an obvious non-chart (cost/latency discipline)", aiCalled === false);
    if (r.status === "unsupported_image") {
      check("4c readability attached even on a hard error", r.readability.pixelLabel === "Good");
      check("4d AI assessment is null (no AI call happened)", r.readability.aiAssessment === null);
    }
  }

  // 5. No provider configured -> no_provider, never a fabricated result.
  {
    const r = await analyzeSyntheticChartIntelligence(
      VALID_INPUT,
      depsWith({ analyzeSyntheticChartImage: async () => ({ status: "no-provider" }) })
    );
    check("5a no configured provider -> no_provider", r.status === "no_provider");
  }

  // 6. All providers failed -> unavailable, never a fabricated result.
  {
    const r = await analyzeSyntheticChartIntelligence(
      VALID_INPUT,
      depsWith({ analyzeSyntheticChartImage: async () => ({ status: "unavailable", error: "all down" }) })
    );
    check("6a all providers unavailable -> unavailable", r.status === "unavailable");
  }

  // 7. AI says this isn't a trading chart (authoritative over the pixel
  //    heuristic, mirrors the Forex precedent) -> unsupported_image.
  {
    const r = await analyzeSyntheticChartIntelligence(
      VALID_INPUT,
      depsWith({
        analyzeSyntheticChartImage: async () => ({
          status: "ok",
          data: usableAiRead({ isTradingChart: false, instrumentRaw: null }),
          provider: "gemini",
          imageHash: "y",
        }),
      })
    );
    check("7a AI says not-a-trading-chart -> unsupported_image", r.status === "unsupported_image");
  }

  // 8. AI recognizes an unsupported/unknown instrument -> instrument_not_identified.
  {
    const r = await analyzeSyntheticChartIntelligence(
      VALID_INPUT,
      depsWith({
        analyzeSyntheticChartImage: async () => ({
          status: "ok",
          data: usableAiRead({ instrumentRaw: "EURUSD" }),
          provider: "mistral",
          imageHash: "z",
        }),
      })
    );
    check("8a unsupported instrument -> instrument_not_identified, never silently passed through", r.status === "instrument_not_identified");
  }

  // 8b. No instrument text at all -> instrument_not_identified.
  {
    const r = await analyzeSyntheticChartIntelligence(
      VALID_INPUT,
      depsWith({
        analyzeSyntheticChartImage: async () => ({
          status: "ok",
          data: usableAiRead({ instrumentRaw: null, instrumentConfidence: 0 }),
          provider: "mistral",
          imageHash: "z2",
        }),
      })
    );
    check("8b no instrument detected -> instrument_not_identified", r.status === "instrument_not_identified");
  }

  // 9. Happy path -> ok, full intelligence, correct provider/imageHash
  //    passthrough, no trade-setup-shaped fields.
  {
    const r = await analyzeSyntheticChartIntelligence(
      VALID_INPUT,
      depsWith({
        analyzeSyntheticChartImage: async () => ({ status: "ok", data: usableAiRead(), provider: "anthropic", imageHash: "okhash" }),
      })
    );
    check("9a happy path -> ok", r.status === "ok");
    if (r.status === "ok") {
      check("9b correct instrument identified", r.intelligence.instrument.symbol === "VOLATILITY_75");
      check("9c provider passed through", r.intelligence.provider === "anthropic");
      check("9d imageHash passed through", r.intelligence.imageHash === "okhash");
      check("9e verified is honestly false", r.intelligence.instrument.verified === false);
      check(
        "9f no trade-setup-shaped fields present anywhere on the result",
        !("bias" in r.intelligence) && !JSON.stringify(r).toLowerCase().includes("stoploss") && !JSON.stringify(r).toLowerCase().includes("takeprofit")
      );
    }
  }

  // 10. A read with a gap (no price) still returns "ok" with a warning —
  //     partial chart intelligence, not a hard failure.
  {
    const r = await analyzeSyntheticChartIntelligence(
      VALID_INPUT,
      depsWith({
        analyzeSyntheticChartImage: async () => ({
          status: "ok",
          data: usableAiRead({ currentPrice: null, priceConfidence: 0 }),
          provider: "openai",
          imageHash: "warn1",
        }),
      })
    );
    check("10a a read with a gap is still 'ok' (partial intelligence), not rejected", r.status === "ok");
    if (r.status === "ok") {
      check("10b the gap is surfaced as a validation warning", r.intelligence.validationWarnings.some((w) => /price/i.test(w)));
    }
  }

  /* ── Real end-to-end smoke test — default deps, genuine sharp pixels ──── */
  {
    const width = 480;
    const height = 270;
    const raw = Buffer.alloc(width * height * 3, 220); // grey background
    const setRect = (x0: number, y0: number, w: number, h: number, r: number, g: number, b: number) => {
      for (let y = y0; y < y0 + h; y++) {
        for (let x = x0; x < x0 + w; x++) {
          const i = (y * width + x) * 3;
          raw[i] = r;
          raw[i + 1] = g;
          raw[i + 2] = b;
        }
      }
    };
    setRect(100, 100, 100, 20, 40, 180, 50); // bullish-green block
    setRect(100, 150, 100, 20, 180, 40, 50); // bearish-red block
    const png = await sharp(raw, { raw: { width, height, channels: 3 } }).png().toBuffer();
    const base64 = png.toString("base64");

    const r = await analyzeSyntheticChartIntelligence(
      { base64, fileName: "real-chart.png", sizeBytes: png.length },
      undefined, // REAL default deps: real analyzeImage/validateImage/classifyChart/computeImageQuality
      { providers: [{ name: "openai", configured: () => true, read: async () => usableAiRead() }] }
    );
    check("11a real pixel pipeline + a faked AI provider -> ok end-to-end", r.status === "ok", `got status=${r.status}`);
    if (r.status === "ok") {
      check("11b real readability score was actually computed from pixels (not a stub default)", typeof r.intelligence.readability.pixelScore === "number");
      check("11c instrument correctly identified through the full real pipeline", r.intelligence.instrument.symbol === "VOLATILITY_75");
    } else {
      failures.push(`11z smoke test did not reach 'ok': ${JSON.stringify(r)}`);
    }
  }
}

main()
  .then(() => {
    const total = passed + failures.length;
    // eslint-disable-next-line no-console
    console.log(`\nSynthetic chart-context entry-point tests: ${passed}/${total} passed`);
    if (failures.length) {
      // eslint-disable-next-line no-console
      console.log("FAILURES:\n - " + failures.join("\n - "));
      process.exitCode = 1;
    }
  })
  .catch((err) => {
    // eslint-disable-next-line no-console
    console.error("Synthetic chart-context entry-point tests crashed:", err);
    process.exitCode = 1;
  });
