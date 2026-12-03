// Entry point: CC_ID=vendor node vendor/server.mjs   (contract section 5.1)
import { fileURLToPath } from "node:url";
import path from "node:path";
import { Vendor, loadCohort } from "./src/vendor.mjs";
import { createServer } from "./src/http.mjs";
import { FaultMode } from "./src/fault.mjs";
import { loadOrCreateSigner } from "./src/keys.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

/** Reads a tally's public key from its well-known file, server-to-server (contract 3.5). */
export function tallyKeyFetcher(cohort, baseUrls = {}) {
  return async (tallyId) => {
    const t = cohort.tallies.find((x) => x.id === tallyId);
    if (!t) throw new Error("unknown tally");
    const base = baseUrls[tallyId] || `http://127.0.0.1:${t.port}`;
    const resp = await fetch(`${base}/.well-known/common-cause.json`, { signal: AbortSignal.timeout(3000) });
    if (!resp.ok) throw new Error(`well-known ${resp.status}`);
    const j = await resp.json();
    if (j.id !== tallyId || typeof j.signing_key !== "string") throw new Error("bad well-known file");
    return j.signing_key;
  };
}

export async function start(env = process.env) {
  if ((env.CC_ID || "vendor") !== "vendor") throw new Error("vendor/server.mjs serves CC_ID=vendor only");
  const cohort = loadCohort();
  const port = Number(env.CC_PORT || cohort.vendor.port);
  const stateDir = env.CC_STATE_DIR || path.join(here, ".state");
  const testMode = env.CC_VENDOR_TEST_MODE === "1";
  const fault = testMode ? new FaultMode() : null;
  const fixed = env.CC_NOW ? Date.parse(env.CC_NOW) : null;
  if (env.CC_NOW && Number.isNaN(fixed)) throw new Error("CC_NOW is not a valid time");
  const signer = loadOrCreateSigner(env.CC_KEY_DIR || path.join(here, ".keys"));
  const vendor = new Vendor({
    signer,
    cohort,
    now: fixed == null ? Date.now : () => fixed,
    getTallyKey: tallyKeyFetcher(cohort, env.CC_TALLY_BASE_URLS ? JSON.parse(env.CC_TALLY_BASE_URLS) : {}),
    stateDir,
    fault,
  });
  const extraOrigins = (env.CC_ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  const server = createServer({ vendor, siteDir: path.join(here, "site"), origin: cohort.vendor.origin, extraOrigins, fault });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(port, "127.0.0.1", resolve); });
  console.log(`vendor (Quillon Market Data) listening on http://127.0.0.1:${server.address().port}${testMode ? "  [TEST MODE: fault injection on]" : ""}`);
  return { server, vendor };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  start().catch((e) => { console.error(String(e.message || e)); process.exit(1); });
}
