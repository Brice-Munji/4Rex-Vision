/**
 * Regression test for the monochrome-candlestick classifier fix (Sprint 1.2).
 *
 * Root cause this guards against: `classifyChart()`'s candle-presence gate
 * previously required `greenRatio + redRatio > 0.004` unconditionally — true
 * for TradingView-style coloured candles, but ALWAYS ZERO for achromatic
 * (black/white) candlestick themes such as MetaTrader 5's default. A real,
 * perfectly legible MT5 EUR/USD Daily screenshot was being rejected as
 * `isChart: false` ("Could not detect candlesticks or a price/time grid")
 * BEFORE the image ever reached a vision provider — no prompt improvement to
 * Gemini/Cloudflare could have fixed that, since they were never called.
 *
 * Uses a genuine, freely-licensed real-world screenshot (see fixtures/
 * README.md for provenance) — not a synthetic/mocked image — for the
 * positive monochrome case, per the "test with actual chart screenshots"
 * requirement.
 *
 * Run with:
 *   NODE_OPTIONS="--require ./src/lib/synthetic/__tests__/stub-server-only.cjs" \
 *     npx tsx src/lib/rex/__tests__/classify-chart.test.ts
 */
import fs from "fs";
import path from "path";
import { analyzeImage } from "../image-analysis";
import { classifyChart } from "../vision";

let passed = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail = "") {
  if (cond) passed++;
  else failures.push(`${name}${detail ? " — " + detail : ""}`);
}

function solidPng(
  width: number,
  height: number,
  paint: (x: number, y: number) => [number, number, number]
): Buffer {
  // Minimal raw-RGB buffer built the same way the other ad-hoc verification
  // scripts in this session did; re-encoded via sharp at call time by the
  // caller (kept here as a plain pixel generator for readability).
  const buf = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = paint(x, y);
      const i = (y * width + x) * 3;
      buf[i] = r;
      buf[i + 1] = g;
      buf[i + 2] = b;
    }
  }
  return buf;
}

async function toPng(raw: Buffer, width: number, height: number): Promise<Buffer> {
  const sharp = (await import("sharp")).default;
  return sharp(raw, { raw: { width, height, channels: 3 } }).png().toBuffer();
}

async function main() {
  /* ── 1. Real MT5 screenshot — monochrome candles must now be recognized ── */
  const fixturePath = path.join(__dirname, "fixtures", "mt5-eurusd-daily-real.png");
  const realBuf = fs.readFileSync(fixturePath);
  const realMetrics = await analyzeImage(realBuf, realBuf.length);
  check("1a real MT5 screenshot produces metrics", !!realMetrics);
  if (realMetrics) {
    check("1b real MT5 screenshot has zero green/red ratio (monochrome theme)", realMetrics.greenRatio === 0 && realMetrics.redRatio === 0);
    check("1c real MT5 screenshot has a meaningful darkRatio (candle bodies)", realMetrics.darkRatio > 0.02);
    const realClass = classifyChart(realMetrics);
    check("1d real MT5 screenshot is now classified as a chart", realClass.isChart === true, JSON.stringify(realClass));
    check(
      "1e reason mentions monochrome candles specifically",
      realClass.reasons.some((r) => /monochrome/i.test(r))
    );
  }

  /* ── 1f. Second real screenshot, a different monochrome STYLE (OHLC bars,
   *      not candlesticks) — confirms the fix generalizes, not overfit ───── */
  const barChartPath = path.join(__dirname, "fixtures", "eurusd-ohlc-bar-chart-real.png");
  const barBuf = fs.readFileSync(barChartPath);
  const barMetrics = await analyzeImage(barBuf, barBuf.length);
  check("1g real OHLC bar chart screenshot produces metrics", !!barMetrics);
  if (barMetrics) {
    const barClass = classifyChart(barMetrics);
    check("1h real OHLC bar chart (monochrome, non-candlestick) is classified as a chart", barClass.isChart === true, JSON.stringify(barClass));
  }

  /* ── 2. Regression: coloured (red/green) candle chart must still pass ──── */
  const width = 1600, height = 900;
  let seed = 42;
  function rand() {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return (seed % 1000) / 1000;
  }
  const coloredRaw = solidPng(width, height, () => [24, 26, 34]); // dark bg base
  // Paint a grid + candles directly (mirrors the provider test-fixture script
  // used earlier this session).
  for (let x = 0; x < width; x += 50) for (let y = 0; y < height; y++) { const i = (y * width + x) * 3; coloredRaw[i] = 48; coloredRaw[i + 1] = 50; coloredRaw[i + 2] = 60; }
  for (let y = 0; y < height; y += 50) for (let x = 0; x < width; x++) { const i = (y * width + x) * 3; coloredRaw[i] = 48; coloredRaw[i + 1] = 50; coloredRaw[i + 2] = 60; }
  let cx = 40;
  while (cx < width - 40) {
    const isGreen = rand() > 0.5;
    const top = 150 + Math.floor(rand() * 500);
    const h = 30 + Math.floor(rand() * 250);
    const [r, g, b] = isGreen ? [40, 200, 120] : [220, 70, 70];
    for (let yy = top; yy < Math.min(height, top + h); yy++) {
      for (let xx = cx; xx < cx + 8; xx++) {
        const i = (yy * width + xx) * 3;
        coloredRaw[i] = r; coloredRaw[i + 1] = g; coloredRaw[i + 2] = b;
      }
    }
    cx += 12;
  }
  const coloredPng = await toPng(coloredRaw, width, height);
  const coloredMetrics = await analyzeImage(coloredPng, coloredPng.length);
  check("2a coloured candle chart still produces metrics", !!coloredMetrics);
  if (coloredMetrics) {
    const coloredClass = classifyChart(coloredMetrics);
    check("2b coloured (red/green) candle chart is still classified as a chart (no regression)", coloredClass.isChart === true, JSON.stringify(coloredClass));
  }

  /* ── 3. Regression: a non-chart gradient photo must still be rejected ──── */
  const gradientRaw = solidPng(width, height, (x, y) => [
    Math.floor((x * 255) / width),
    Math.floor((y * 255) / height),
    (x + y) % 255,
  ]);
  const gradientPng = await toPng(gradientRaw, width, height);
  const gradientMetrics = await analyzeImage(gradientPng, gradientPng.length);
  check("3a gradient photo still produces metrics", !!gradientMetrics);
  if (gradientMetrics) {
    const gradientClass = classifyChart(gradientMetrics);
    check("3b gradient (non-chart) photo is still rejected", gradientClass.isChart === false, JSON.stringify(gradientClass));
  }

  /* ── 4. No false positive: a white page with sparse scattered dark pixels
   *     (simulating a text-heavy, non-chart screenshot) must stay rejected ── */
  const textLikeRaw = solidPng(width, height, () => [255, 255, 255]);
  let tseed = 7;
  function trand() {
    tseed = (tseed * 1103515245 + 12345) & 0x7fffffff;
    return (tseed % 1000) / 1000;
  }
  for (let i = 0; i < Math.floor(width * height * 0.01); i++) {
    const x = Math.floor(trand() * width);
    const y = Math.floor(trand() * height);
    const idx = (y * width + x) * 3;
    textLikeRaw[idx] = 0; textLikeRaw[idx + 1] = 0; textLikeRaw[idx + 2] = 0;
  }
  const textLikePng = await toPng(textLikeRaw, width, height);
  const textLikeMetrics = await analyzeImage(textLikePng, textLikePng.length);
  check("4a text-like screenshot still produces metrics", !!textLikeMetrics);
  if (textLikeMetrics) {
    const textLikeClass = classifyChart(textLikeMetrics);
    check(
      "4b a sparse-dark-pixel (text-like) non-chart screenshot is NOT misclassified as a monochrome chart",
      textLikeClass.isChart === false,
      JSON.stringify(textLikeClass)
    );
  }
}

main()
  .then(() => {
    const total = passed + failures.length;
    // eslint-disable-next-line no-console
    console.log(`\nclassifyChart monochrome-candle tests: ${passed}/${total} passed`);
    if (failures.length) {
      // eslint-disable-next-line no-console
      console.log("FAILURES:\n - " + failures.join("\n - "));
      process.exitCode = 1;
    }
  })
  .catch((err) => {
    // eslint-disable-next-line no-console
    console.error("classifyChart tests crashed:", err);
    process.exitCode = 1;
  });
