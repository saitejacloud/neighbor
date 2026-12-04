// Entry point: NEIGHBOR_ID=vendor node vendor/server.mjs   (contract section 5.1)
import { fileURLToPath } from "node:url";
import path from "node:path";
import { createNodeVendor, loadCohort, loadOrCreateSigner } from "./src/node.mjs";
import { tallyKeyFetcher } from "./src/tally-keys.mjs";
import { createServer } from "./src/http.mjs";
import { FaultMode } from "./src/fault.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

export async function start(env = process.env) {
  if ((env.NEIGHBOR_ID || "vendor") !== "vendor") throw new Error("vendor/server.mjs serves NEIGHBOR_ID=vendor only");
  const cohort = loadCohort();
  const port = Number(env.NEIGHBOR_PORT || cohort.vendor.port);
  const stateDir = env.NEIGHBOR_STATE_DIR || path.join(here, ".state");
  const testMode = env.NEIGHBOR_VENDOR_TEST_MODE === "1";
  const fault = testMode ? new FaultMode() : null;
  const fixed = env.NEIGHBOR_NOW ? Date.parse(env.NEIGHBOR_NOW) : null;
  if (env.NEIGHBOR_NOW && Number.isNaN(fixed)) throw new Error("NEIGHBOR_NOW is not a valid time");
  const signer = loadOrCreateSigner(env.NEIGHBOR_KEY_DIR || path.join(here, ".keys"));
  const vendor = createNodeVendor({
    signer,
    cohort,
    now: fixed == null ? Date.now : () => fixed,
    getTallyKey: tallyKeyFetcher(cohort, { baseUrls: env.NEIGHBOR_TALLY_BASE_URLS ? JSON.parse(env.NEIGHBOR_TALLY_BASE_URLS) : {} }),
    stateDir,
    fault,
  });
  const extraOrigins = (env.NEIGHBOR_ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  const server = createServer({ vendor, siteDir: path.join(here, "site"), origin: cohort.vendor.origin, extraOrigins, fault });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(port, "127.0.0.1", resolve); });
  console.log(`vendor (Quillon Market Data) listening on http://127.0.0.1:${server.address().port}${testMode ? "  [TEST MODE: fault injection on]" : ""}`);
  return { server, vendor };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  start().catch((e) => { console.error(String(e.message || e)); process.exit(1); });
}
