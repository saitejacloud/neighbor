import { generateKeyPairSync, sign, randomUUID, randomInt } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createNodeVendor, loadCohort } from "../src/node.mjs";
import { createServer } from "../src/http.mjs";
import { FaultMode } from "../src/fault.mjs";
import { queryHash } from "../src/canonical.mjs";
import { FIELD_P } from "../src/evidence.mjs";

export const SITE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "site");
export const ASKER = "http://asker.neighbor.localhost:8700";

export function makeTally(id) {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const jwk = publicKey.export({ format: "jwk" });
  return { id, privateKey, signing_key: jwk.x };
}

/** Sign like a tally: JSON of the object without sig, in its own key order. */
export function signedResult(tally, query, share, submitted = 7, overrides = {}) {
  const body = {
    ok: true, status: "released", submitted, rejected: 0,
    agg_share: Buffer.from(share.toString(16).padStart(16, "0"), "hex").reverse().toString("hex"),
    agg_param: null, query_hash: queryHash(query), tally: tally.id, ...overrides,
  };
  return { ...body, sig: sign(null, Buffer.from(JSON.stringify(body)), tally.privateKey).toString("base64url") };
}

export function makeQuery(over = {}) {
  return {
    schema: "neighbor-query/0.1", query_id: randomUUID(), feed_id: "quillon.fx_spot.5m", field: "notional",
    deviation: "unit_shift", since: "2026-12-15T02:05:00Z", baseline_hours: 72, issued_at: "2026-12-15T09:00:00Z", asker: ASKER, ...over,
  };
}

/** Split `count` into two Field64 shares, like Prio3Count aggregate shares. */
export function sharesOf(count) {
  const a = BigInt(randomInt(1, 2 ** 40)) * 977n;
  return [a, (((BigInt(count) - a) % FIELD_P) + FIELD_P) % FIELD_P];
}

export function makeArgs({ count = 4, tallies, query = makeQuery(), key = randomUUID(), submitted = 7, version = "2.3.0" } = {}) {
  const [a, b] = sharesOf(count);
  return {
    idempotency_key: key, query,
    evidence: { tally_results: [signedResult(tallies[0], query, a, submitted), signedResult(tallies[1], query, b, submitted)] },
    likely_cause_version: version, contact_origin: query.asker,
  };
}

export async function boot({ stateDir = mkdtempSync(path.join(tmpdir(), "neighbor-vendor-")), testMode = false, now = () => Date.parse("2026-12-15T09:00:00Z") } = {}) {
  const cohort = loadCohort();
  const tallies = [makeTally("tally-a"), makeTally("tally-b")];
  const keys = Object.fromEntries(tallies.map((t) => [t.id, t.signing_key]));
  const fault = testMode ? new FaultMode() : null;
  const vendor = createNodeVendor({ cohort, now, stateDir, fault, getTallyKey: async (id) => { if (!keys[id]) throw new Error("down"); return keys[id]; } });
  const server = createServer({ vendor, siteDir: SITE_DIR, origin: cohort.vendor.origin, fault });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const client = new Mcp(base);
  return { base, vendor, server, tallies, keys, fault, stateDir, client, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) };
}

export class Mcp {
  constructor(base) { this.base = base; this.id = 0; }
  async rpc(method, params, { headers = {}, signal } = {}) {
    const resp = await fetch(`${this.base}/mcp`, { method: "POST", signal, headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id: ++this.id, method, params }) });
    return { resp, json: await resp.json() };
  }
  async call(name, args, opts) {
    const { json } = await this.rpc("tools/call", { name, arguments: args }, opts);
    if (json.error) return json;
    return JSON.parse(json.result.content[0].text);
  }
}
