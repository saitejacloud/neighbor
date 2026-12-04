import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadCohort, loadResponderConfig } from "../../src/config.mjs";
import { createNodeResponder } from "../../src/node.mjs";

export const DEMO_QUERY = {
  schema: "neighbor-query/0.1", query_id: "3f1c2a9e-7b4d-4c1a-9e2f-5a6b7c8d9e01", feed_id: "quillon.fx_spot.5m",
  field: "notional", deviation: "unit_shift", since: "2026-12-15T02:00:00Z", baseline_hours: 72,
  issued_at: "2026-12-15T09:14:27Z", asker: "http://asker.neighbor.localhost:8700",
};
export const uuid = (n) => `3f1c2a9e-7b4d-4c1a-9e2f-${String(n).padStart(12, "0")}`;
export const cohort = loadCohort();

export function tmpConfig(id, port) {
  const base = mkdtempSync(join(tmpdir(), `neighbor-resp-${id}-`));
  return { ...loadResponderConfig(id, { cohort, port }), keysDir: join(base, "keys"), stateDir: join(base, "state") };
}

export function makeResponder(id, tallyUrls, opts = {}) {
  return createNodeResponder(tmpConfig(id), { tallyUrls, ...opts });
}
