// LOCAL RUNS ONLY: build all eleven Workers into a temp dir with one key dir and run them
// together in one `wrangler dev` (local workerd, no Cloudflare account), behind router.mjs.
// Service bindings between the Workers (responders -> tallies, vendor -> tallies,
// leader -> helper's TallyLink) are the real ones from each generated wrangler.json.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { HOSTING_DIR, hostedOrigin, loadHostingConfig, workerName } from "../lib/config.mjs";
import { DEPLOY_ORDER, bindingName } from "../lib/bindings.mjs";
import { startWranglerDev } from "../test/wrangler-dev.mjs";

/**
 * Build every origin. Keys come from NEIGHBOR_HOSTING_KEY_DIR (set it before importing build.mjs's
 * key module: keys.mjs reads it at import), so the tallies pin the same responder keys.
 * :returns: { root, configs: {id: wrangler.json path}, origins: {id: hosted origin} }
 */
export async function buildAll({ root = mkdtempSync(path.join(tmpdir(), "neighbor-cluster-")), windowSeconds = 3, logTimings = false } = {}) {
  const { build } = await import("../build.mjs");
  const cfg = loadHostingConfig();
  const configs = {};
  const origins = {};
  for (const id of DEPLOY_ORDER) {
    const tally = id.startsWith("tally-");
    const extraVars = tally ? { NEIGHBOR_QUERY_WINDOW_SECONDS: String(windowSeconds), ...(logTimings ? { NEIGHBOR_LOG_TIMINGS: "1" } : {}) } : {};
    const outDir = path.join(root, id);
    await build(id, { devKeys: true, outDir, extraVars });
    configs[id] = path.join(outDir, "wrangler.json");
    origins[id] = hostedOrigin(cfg, id);
  }
  const routerConfig = path.join(root, "router.wrangler.json");
  writeFileSync(routerConfig, JSON.stringify({
    name: `${cfg.slug}-local-router`, main: path.join(HOSTING_DIR, "local/router.mjs"), compatibility_date: cfg.compatibility_date,
    vars: { ORIGINS: JSON.stringify(origins) },
    services: DEPLOY_ORDER.map((id) => ({ binding: bindingName(id), service: workerName(cfg, id) })),
  }, null, 2));
  return { root, routerConfig, configs, origins };
}

/** Start the built cluster. :returns: { base, baseOf(id), stop, log } */
export async function startCluster(built, { persistTo = path.join(built.root, `state-${Date.now()}`) } = {}) {
  mkdirSync(persistTo, { recursive: true });
  const dev = await startWranglerDev({ configs: [built.routerConfig, ...DEPLOY_ORDER.map((id) => built.configs[id])], persistTo, timeoutMs: 120000 });
  return { ...dev, baseOf: (id) => `${dev.base}/_o/${id}`, persistTo };
}
