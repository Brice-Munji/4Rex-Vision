/**
 * Focused test for the Forex Cloudflare Workers AI vision adapter — the same
 * fetch-stubbing style already established by the Synthetic pipeline's
 * `src/lib/synthetic/chart/__tests__/providers.test.ts` (no network, no
 * live AI calls). This is the first test file under `src/lib/rex/
 * vision-providers/` — the other adapters (openai/gemini/mistral/nvidia/
 * anthropic) predate this sprint and have no existing coverage either; this
 * file is scoped to the new Cloudflare adapter only, not a retrofit of the
 * whole directory.
 *
 * Run with:
 *   npx tsx src/lib/rex/vision-providers/__tests__/cloudflare.test.ts
 */
import { isCloudflareConfigured, readChartWithCloudflare } from "../cloudflare";

let passed = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail = "") {
  if (cond) passed++;
  else failures.push(`${name}${detail ? " — " + detail : ""}`);
}

type FetchImpl = (url: string, init?: any) => Promise<{ ok: boolean; status?: number; json: () => Promise<unknown>; text: () => Promise<string> }>;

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
function jsonResponse(body: unknown) {
  return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
}
function errorResponse(status: number, body = "") {
  return { ok: false, status, json: async () => ({}), text: async () => body };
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
  await withEnv(
    { CLOUDFLARE_ACCOUNT_ID: "acct-test", CLOUDFLARE_API_TOKEN: "cf-test" },
    () => check("1a isCloudflareConfigured true when both vars set", isCloudflareConfigured() === true)
  );
  await withEnv(
    { CLOUDFLARE_ACCOUNT_ID: undefined, CLOUDFLARE_API_TOKEN: "cf-test" },
    () => check("1b isCloudflareConfigured false when account id missing", isCloudflareConfigured() === false)
  );
  await withEnv(
    { CLOUDFLARE_ACCOUNT_ID: "acct-test", CLOUDFLARE_API_TOKEN: undefined },
    () => check("1c isCloudflareConfigured false when token missing", isCloudflareConfigured() === false)
  );

  await withEnv({ CLOUDFLARE_ACCOUNT_ID: "acct-test", CLOUDFLARE_API_TOKEN: "cf-test" }, async () => {
    const noCreds = await withEnv(
      { CLOUDFLARE_API_TOKEN: undefined },
      () => readChartWithCloudflare("Zm9v", "image/png")
    );
    check("2a returns null (not throw) when unconfigured", noCreds === null);

    let requestedUrl = "";
    let requestedBody: any = null;
    let requestedAuth = "";
    const ok = await withStubFetch(
      async (url, init: any) => {
        requestedUrl = url;
        requestedAuth = init?.headers?.Authorization ?? "";
        requestedBody = JSON.parse(init.body);
        return jsonResponse({
          success: true,
          result: { response: '{"isTradingChart":true,"instrument":"EUR/USD"}' },
        });
      },
      () => readChartWithCloudflare("Zm9v", "image/png")
    );
    check("2b parses a valid Cloudflare-shaped response", ok?.instrument === "EUR/USD");
    check("2c calls the account-scoped ai/run endpoint for the default model", requestedUrl === "https://api.cloudflare.com/client/v4/accounts/acct-test/ai/run/@cf/meta/llama-3.2-11b-vision-instruct");
    check("2d authenticates with a Bearer token, never embedding it in the URL", requestedAuth === "Bearer cf-test");
    check(
      "2e sends the image as a top-level base64 data-URI string, with the user message as a plain string (Cloudflare's own shape, not OpenAI's image_url content-block array)",
      requestedBody?.image === "data:image/png;base64,Zm9v" && typeof requestedBody?.messages?.[1]?.content === "string"
    );

    let threw = false;
    let errMessage = "";
    await withStubFetch(
      async () => jsonResponse({ success: false, errors: [{ code: 10000, message: "Authentication error" }] }),
      async () => {
        try {
          await readChartWithCloudflare("Zm9v", "image/png");
        } catch (e) {
          threw = true;
          errMessage = e instanceof Error ? e.message : "";
        }
      }
    );
    check("2f a success:false envelope throws with the API's error detail (never swallowed as a fabricated read)", threw && errMessage.includes("Authentication error"));

    let httpThrew = false;
    await withStubFetch(
      async () => errorResponse(500, "upstream error"),
      async () => {
        try {
          await readChartWithCloudflare("Zm9v", "image/png");
        } catch {
          httpThrew = true;
        }
      }
    );
    check("2g a non-ok HTTP status throws (caller's orchestration treats this as a failure, eligible for cooldown)", httpThrew);
  });

  await withEnv(
    { CLOUDFLARE_ACCOUNT_ID: "acct-test", CLOUDFLARE_API_TOKEN: "cf-test", CLOUDFLARE_AI_MODEL: "@cf/some/other-model" },
    async () => {
      let requestedUrl = "";
      await withStubFetch(
        async (url) => {
          requestedUrl = url;
          return jsonResponse({ success: true, result: { response: '{"isTradingChart":false}' } });
        },
        () => readChartWithCloudflare("Zm9v", "image/png")
      );
      check("3a CLOUDFLARE_AI_MODEL override is respected in the endpoint URL", requestedUrl.endsWith("/ai/run/@cf/some/other-model"));
    }
  );
}

main()
  .then(() => {
    const total = passed + failures.length;
    // eslint-disable-next-line no-console
    console.log(`\nForex Cloudflare vision-provider tests: ${passed}/${total} passed`);
    if (failures.length) {
      // eslint-disable-next-line no-console
      console.log("FAILURES:\n - " + failures.join("\n - "));
      process.exitCode = 1;
    }
  })
  .catch((err) => {
    // eslint-disable-next-line no-console
    console.error("Forex Cloudflare vision-provider tests crashed:", err);
    process.exitCode = 1;
  });
