"use strict";
/**
 * Test-only preload shim (loaded via `node --require`, never shipped/
 * imported by any production file) that neutralizes the "server-only"
 * marker package for plain `tsx` test runs.
 *
 * Why this is needed: "server-only"'s index.js throws UNCONDITIONALLY the
 * moment it's required — it relies on Next.js's bundler setting a
 * "react-server" package.json export condition to resolve to its no-op
 * empty.js instead. Passing `--conditions=react-server` directly to Node
 * also "fixes" server-only, but it has a side effect: React's OWN
 * package.json defines a "react-server" condition too, which resolves to a
 * restricted server-only React build missing client APIs like
 * createContext — anything in the import graph that needs full client React
 * (e.g. next-auth's internals) then crashes. Patching module resolution
 * for ONLY the literal "server-only" specifier avoids that collateral
 * effect entirely; every other package resolves completely normally.
 *
 * Recovery note: this shim is generic — zero Forex- or Synthetic-specific
 * content — and originally shipped under src/lib/rex/__tests__/ on
 * agent/vivid-flame-p7ih, shared by both markets' test scripts. It is kept
 * here under src/lib/synthetic/__tests__/ instead so recovering the
 * Synthetic engine's own test scripts does not require creating or
 * touching anything under src/lib/rex/.
 */
const Module = require("module");
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "server-only") {
    return {};
  }
  return originalLoad.call(this, request, parent, isMain);
};
