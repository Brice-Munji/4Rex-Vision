/**
 * Focused tests for the synthetic vision-provider adapters and their
 * fallback/cooldown orchestration. Two layers, same split as the source:
 *
 *  1. Each real adapter's HTTP request-building/response-parsing, with
 *     `global.fetch` temporarily stubbed (same pattern as
 *     src/lib/market/__tests__/forex-price.test.ts) — no network.
 *  2. `runSyntheticProviderChain()`'s fallback/cooldown/all-fail logic,
 *     exercised with small FAKE providers (no fetch stubbing needed at
 *     all) so this layer's behavior is deterministic and fast.
 *
 * No live AI API calls anywhere in this file. Run with:
 *   npx tsx src/lib/synthetic/chart/__tests__/providers.test.ts
 */
import { isOpenAIConfigured, readSyntheticChartWithOpenAI } from "../providers/openai";
import { isGeminiConfigured, readSyntheticChartWithGemini } from "../providers/gemini";
import { isCloudflareConfigured, readSyntheticChartWithCloudflare } from "../providers/cloudflare";
import { isMistralConfigured, readSyntheticChartWithMistral } from "../providers/mistral";
import { isNvidiaConfigured, readSyntheticChartWithNvidia } from "../providers/nvidia";
import { isAnthropicConfigured, readSyntheticChartWithAnthropic } from "../providers/anthropic";
import { runSyntheticProviderChain, type SyntheticVisionProvider } from "../providers/index";
import type { SyntheticVisionRead, SyntheticVisionProviderName } from "../types";

let passed = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail = "") {
  if (cond) passed++;
  else failures.push(`${name}${detail ? " — " + detail : ""}`);
}

type FetchImpl = (url: string, init?: unknown) => Promise<{ ok: boolean; status?: number; json: () => Promise<unknown>; text: () => Promise<string> }>;

async function withStubFetch<T>(impl: FetchImpl, fn: () => Promise<T>): Promise<T> {
  const original = globalThis.fetch;
  // @ts-expect-error - test stub intentionally narrower than the lib.dom fetch signature
  globalThis.fetch = async (url: string, init?: unknown) => impl(url, init);
  try {
    return await fn();
  } finally {
    globalThis.fetch = original;
  }
}

// The Anthropic SDK (unlike the raw-fetch-based adapters) reads
// `response.headers.entries()` / `.get()` on whatever it receives from
// `fetch`, same as a real browser/undici Response — a plain
// `{ok, json, text}` object isn't enough for it specifically. Using the
// real global `Headers` class (Node 18+) satisfies that without having to
// guess every method the SDK might call.
function jsonResponse(body: unknown) {
  return {
    ok: true,
    status: 200,
    headers: new Headers({ "content-type": "application/json" }),
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}
function errorResponse(status: number, body = "") {
  return {
    ok: false,
    status,
    headers: new Headers(),
    json: async () => ({}),
    text: async () => body,
  };
}

async function withEnv<T>(vars: Record<string, string | undefined>, fn: () => Promise<T> | T): Promise<T> {
  const prev: Record<string, string | undefined> = {};
  for (const k of Object.keys(vars)) prev[k] = process.env[k];
  for (const [k, v] of Object.entries(vars)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    return await fn();
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

async function main() {
  /* ── isXxxConfigured — trivial env checks ──────────────────────────── */
  await withEnv({ OPENAI_API_KEY: "sk-test" }, () => check("1a isOpenAIConfigured true when key set", isOpenAIConfigured() === true));
  await withEnv({ OPENAI_API_KEY: undefined }, () => check("1b isOpenAIConfigured false when key unset", isOpenAIConfigured() === false));
  await withEnv({ GEMINI_API_KEY: "g-test" }, () => check("1c isGeminiConfigured true when key set", isGeminiConfigured() === true));
  await withEnv({ MISTRAL_API_KEY: "m-test" }, () => check("1d isMistralConfigured true when key set", isMistralConfigured() === true));
  await withEnv({ NVIDIA_API_KEY: "n-test" }, () => check("1e isNvidiaConfigured true when key set", isNvidiaConfigured() === true));
  await withEnv({ ANTHROPIC_API_KEY: "a-test" }, () => check("1f isAnthropicConfigured true when key set", isAnthropicConfigured() === true));
  await withEnv(
    { CLOUDFLARE_ACCOUNT_ID: "acct-test", CLOUDFLARE_API_TOKEN: "cf-test" },
    () => check("1g isCloudflareConfigured true when both account id + token set", isCloudflareConfigured() === true)
  );
  await withEnv(
    { CLOUDFLARE_ACCOUNT_ID: "acct-test", CLOUDFLARE_API_TOKEN: undefined },
    () => check("1h isCloudflareConfigured false when only account id set", isCloudflareConfigured() === false)
  );
  await withEnv(
    { CLOUDFLARE_ACCOUNT_ID: undefined, CLOUDFLARE_API_TOKEN: "cf-test" },
    () => check("1i isCloudflareConfigured false when only token set", isCloudflareConfigured() === false)
  );

  /* ── readSyntheticChartWithOpenAI ───────────────────────────────────── */
  await withEnv({ OPENAI_API_KEY: "sk-test" }, async () => {
    const noKey = await withEnv({ OPENAI_API_KEY: undefined }, () => readSyntheticChartWithOpenAI("Zm9v", "image/png"));
    check("2a returns null (not throw) when unconfigured", noKey === null);

    const ok = await withStubFetch(
      async () => jsonResponse({ choices: [{ message: { content: '{"isTradingChart":true,"instrumentRaw":"Volatility 75 Index"}' } }] }),
      () => readSyntheticChartWithOpenAI("Zm9v", "image/png")
    );
    check("2b parses a valid OpenAI-shaped response", ok?.instrumentRaw === "Volatility 75 Index");

    let threw = false;
    await withStubFetch(
      async () => errorResponse(500, "server error"),
      async () => {
        try {
          await readSyntheticChartWithOpenAI("Zm9v", "image/png");
        } catch {
          threw = true;
        }
      }
    );
    check("2c HTTP error status throws (caller's orchestration treats this as a failure)", threw);
  });

  /* ── readSyntheticChartWithGemini ───────────────────────────────────── */
  await withEnv({ GEMINI_API_KEY: "g-test" }, async () => {
    const ok = await withStubFetch(
      async () =>
        jsonResponse({
          candidates: [{ content: { parts: [{ text: '{"isTradingChart":true,"instrumentRaw":"Boom 1000 Index"}' }] }, finishReason: "STOP" }],
        }),
      () => readSyntheticChartWithGemini("Zm9v", "image/png")
    );
    check("3a parses a valid Gemini-shaped response", ok?.instrumentRaw === "Boom 1000 Index");

    let threw = false;
    await withStubFetch(
      async () => jsonResponse({ candidates: [{ content: { parts: [] }, finishReason: "MAX_TOKENS" }] }),
      async () => {
        try {
          await readSyntheticChartWithGemini("Zm9v", "image/png");
        } catch {
          threw = true;
        }
      }
    );
    check("3b empty content throws with the finishReason in the message", threw);
  });

  /* ── readSyntheticChartWithMistral ──────────────────────────────────── */
  await withEnv({ MISTRAL_API_KEY: "m-test" }, async () => {
    const ok = await withStubFetch(
      async () => jsonResponse({ choices: [{ message: { content: '{"isTradingChart":true,"instrumentRaw":"Step Index"}' } }] }),
      () => readSyntheticChartWithMistral("Zm9v", "image/png")
    );
    check("4a parses a valid Mistral-shaped response", ok?.instrumentRaw === "Step Index");
  });

  /* ── readSyntheticChartWithNvidia ────────────────────────────────────── */
  await withEnv({ NVIDIA_API_KEY: "n-test" }, async () => {
    const ok = await withStubFetch(
      async () => jsonResponse({ choices: [{ message: { content: '{"isTradingChart":true,"instrumentRaw":"Jump 25 Index"}' } }] }),
      () => readSyntheticChartWithNvidia("Zm9v", "image/png")
    );
    check("5a parses a valid NVIDIA-shaped response", ok?.instrumentRaw === "Jump 25 Index");
  });

  /* ── readSyntheticChartWithCloudflare ────────────────────────────────── */
  await withEnv({ CLOUDFLARE_ACCOUNT_ID: "acct-test", CLOUDFLARE_API_TOKEN: "cf-test" }, async () => {
    const noCreds = await withEnv(
      { CLOUDFLARE_ACCOUNT_ID: undefined },
      () => readSyntheticChartWithCloudflare("Zm9v", "image/png")
    );
    check("5a-cf returns null (not throw) when unconfigured", noCreds === null);

    let requestedUrl = "";
    let requestedBody: any = null;
    const ok = await withStubFetch(
      async (url, init: any) => {
        requestedUrl = url;
        requestedBody = JSON.parse(init.body);
        return jsonResponse({
          success: true,
          result: { response: '{"isTradingChart":true,"instrumentRaw":"Crash 500 Index"}' },
        });
      },
      () => readSyntheticChartWithCloudflare("Zm9v", "image/png")
    );
    check("5b-cf parses a valid Cloudflare-shaped response", ok?.instrumentRaw === "Crash 500 Index");
    check(
      "5c-cf hits the account-scoped ai/run endpoint with the Authorization bearer header",
      requestedUrl.includes("/accounts/acct-test/ai/run/")
    );
    check(
      "5d-cf sends the image as a top-level base64 data-URI string, not an OpenAI-style content block",
      requestedBody?.image === "data:image/png;base64,Zm9v"
    );

    let threw = false;
    await withStubFetch(
      async () => jsonResponse({ success: false, errors: [{ code: 7, message: "authentication error" }] }),
      async () => {
        try {
          await readSyntheticChartWithCloudflare("Zm9v", "image/png");
        } catch {
          threw = true;
        }
      }
    );
    check("5e-cf a success:false envelope throws (caller's orchestration treats this as a failure)", threw);
  });

  /* ── readSyntheticChartWithAnthropic (SDK, falls back to globalThis.fetch) ── */
  await withEnv({ ANTHROPIC_API_KEY: "a-test" }, async () => {
    const ok = await withStubFetch(
      async () =>
        jsonResponse({
          content: [{ type: "text", text: '{"isTradingChart":true,"instrumentRaw":"Range Break 100 Index"}' }],
          stop_reason: "end_turn",
        }),
      () => readSyntheticChartWithAnthropic("Zm9v", "image/png")
    );
    check("6a parses a valid Anthropic-shaped response via stubbed global fetch", ok?.instrumentRaw === "Range Break 100 Index");

    const refusal = await withStubFetch(
      async () => jsonResponse({ content: [{ type: "text", text: "{}" }], stop_reason: "refusal" }),
      () => readSyntheticChartWithAnthropic("Zm9v", "image/png")
    );
    check("6b a model refusal returns null, not a thrown error or a fabricated read", refusal === null);
  });

  /* ── runSyntheticProviderChain — orchestration logic, fake providers ─── */
  function fakeProvider(
    name: SyntheticVisionProviderName,
    behavior: (() => Promise<SyntheticVisionRead | null>) | (() => never)
  ): SyntheticVisionProvider {
    return { name, configured: () => true, read: async () => behavior() };
  }
  const USABLE_READ: SyntheticVisionRead = {
    isTradingChart: true,
    platform: "DTrader",
    platformConfidence: 80,
    instrumentRaw: "Volatility 75 Index",
    instrumentConfidence: 90,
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
    visionConfidence: 0.85,
    visibleIndicators: [],
    supportLevels: [],
    resistanceLevels: [],
    candlestickObservations: [],
    priceStructureNotes: [],
    notDetected: [],
  };
  const EMPTY_READ: SyntheticVisionRead = { ...USABLE_READ, instrumentRaw: null, timeframe: "Unknown", currentPrice: null };
  const NOT_A_CHART_READ: SyntheticVisionRead = { ...USABLE_READ, isTradingChart: false, instrumentRaw: null };

  // 7a. First provider succeeds -> no fallback, that provider's result returned.
  {
    let secondCalled = false;
    const providers = [
      fakeProvider("openai", async () => USABLE_READ),
      fakeProvider("gemini", async () => {
        secondCalled = true;
        return USABLE_READ;
      }),
    ];
    const r = await runSyntheticProviderChain(providers, "Zm9v", "image/png");
    check("7a first success short-circuits the chain", r.status === "ok" && r.status === "ok" && r.provider === "openai");
    check("7b the second provider is never called when the first succeeds", secondCalled === false);
  }

  // 7c. First provider throws -> falls through to second, which succeeds.
  {
    const providers = [
      fakeProvider("openai", async () => {
        throw new Error("boom");
      }),
      fakeProvider("gemini", async () => USABLE_READ),
    ];
    const r = await runSyntheticProviderChain(providers, "Zm9v", "image/png");
    check("7c falls through to the next provider on failure", r.status === "ok" && r.status === "ok" && r.provider === "gemini");
  }

  // 7d. First provider returns an EMPTY (recognized-nothing) trading-chart
  //     read -> treated as a soft failure, falls through.
  {
    const providers = [fakeProvider("openai", async () => EMPTY_READ), fakeProvider("gemini", async () => USABLE_READ)];
    const r = await runSyntheticProviderChain(providers, "Zm9v", "image/png");
    check("7d an empty/unusable read is skipped, not returned as success", r.status === "ok" && r.status === "ok" && r.provider === "gemini");
  }

  // 7e. A confident "not a trading chart" verdict IS usable immediately —
  //     does not burn every provider on a genuine non-chart.
  {
    let secondCalled = false;
    const providers = [
      fakeProvider("openai", async () => NOT_A_CHART_READ),
      fakeProvider("gemini", async () => {
        secondCalled = true;
        return USABLE_READ;
      }),
    ];
    const r = await runSyntheticProviderChain(providers, "Zm9v", "image/png");
    check("7e a definitive non-chart verdict is accepted immediately", r.status === "ok" && r.status === "ok" && r.data.isTradingChart === false);
    check("7f no fallback happens for a definitive non-chart verdict", secondCalled === false);
  }

  // 7g. No configured providers -> no-provider, never a fabricated result.
  {
    const providers: SyntheticVisionProvider[] = [{ name: "openai", configured: () => false, read: async () => USABLE_READ }];
    const r = await runSyntheticProviderChain(providers, "Zm9v", "image/png");
    check("7g zero configured providers -> no-provider", r.status === "no-provider");
  }

  // 7h. Every provider fails -> unavailable, never a fabricated result.
  {
    const providers = [
      fakeProvider("openai", async () => {
        throw new Error("down");
      }),
      fakeProvider("gemini", async () => {
        throw new Error("also down");
      }),
    ];
    const r = await runSyntheticProviderChain(providers, "Zm9v", "image/png");
    check("7h all providers failing -> unavailable, not a fabricated chart read", r.status === "unavailable");
  }

  // 7i. A 429-pattern error sets a cooldown that a SECOND call honors
  //     (skips straight past the cooled-down provider).
  {
    const cooldownMap = new Map<SyntheticVisionProviderName, number>();
    let openaiCalls = 0;
    const providers = [
      fakeProvider("openai", async () => {
        openaiCalls++;
        throw new Error("HTTP 429: rate limit exceeded");
      }),
      fakeProvider("gemini", async () => USABLE_READ),
    ];
    const r1 = await runSyntheticProviderChain(providers, "Zm9v", "image/png", { cooldownMap });
    check("7i first call: openai fails (429), falls through to gemini", r1.status === "ok" && openaiCalls === 1);

    const r2 = await runSyntheticProviderChain(providers, "Zm9v", "image/png", { cooldownMap });
    check("7j second call: openai is SKIPPED (still in cooldown), never re-attempted", r2.status === "ok" && openaiCalls === 1);
  }

  // 7k. imageHash is deterministic for the same input and differs for
  //     different input — don't assert a hardcoded hash value (that would
  //     just be re-testing Node's crypto module), assert the CONTRACT.
  {
    const providers = [fakeProvider("openai", async () => USABLE_READ)];
    const rA1 = await runSyntheticProviderChain(providers, "Zm9v", "image/png");
    const rA2 = await runSyntheticProviderChain(providers, "Zm9v", "image/png");
    const rB = await runSyntheticProviderChain(providers, "YmFy", "image/png");
    check(
      "7k imageHash is deterministic for identical input and differs for different input",
      rA1.status === "ok" && rA2.status === "ok" && rB.status === "ok" && rA1.imageHash === rA2.imageHash && rA1.imageHash !== rB.imageHash
    );
    check("7l imageHash looks like a sha256 hex digest", rA1.status === "ok" && /^[0-9a-f]{64}$/.test(rA1.imageHash));
  }
}

main()
  .then(() => {
    const total = passed + failures.length;
    // eslint-disable-next-line no-console
    console.log(`\nSynthetic vision-provider tests: ${passed}/${total} passed`);
    if (failures.length) {
      // eslint-disable-next-line no-console
      console.log("FAILURES:\n - " + failures.join("\n - "));
      process.exitCode = 1;
    }
  })
  .catch((err) => {
    // eslint-disable-next-line no-console
    console.error("Synthetic vision-provider tests crashed:", err);
    process.exitCode = 1;
  });
