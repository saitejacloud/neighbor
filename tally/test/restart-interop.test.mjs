import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateKeyPairSync, randomUUID, createHash } from "node:crypto";
import { startTally, loadCohort } from "../lib/server.mjs";
import { publicKeyB64u } from "../lib/keys.mjs";
import { buildReports } from "../lib/report.mjs";
import { combineResults } from "../lib/verify-result.mjs";
import { queryHash, utcSeconds } from "../lib/codec.mjs";

const cohort = loadCohort();
const S2_REPORT = process.env.NEIGHBOR_INTEROP_RESPONDER_REPORT ? new URL(`file://${process.env.NEIGHBOR_INTEROP_RESPONDER_REPORT}`) : new URL("../../responder/src/report.mjs", import.meta.url);

async function pair(dir, { resolveResponderKey }) {
  const common = { keysDir: join(dir, "keys"), stateDir: join(dir, "state"), resolveResponderKey, tickMs: 0 };
  const b = startTally({ id: "tally-b", port: 0, ...common });
  const bUrl = await b.ready;
  const a = startTally({ id: "tally-a", port: 0, peerUrl: bUrl, ...common });
  await a.ready;
  return { a, b, stop: async () => { await a.close(); await b.close(); } };
}

const query = () => ({ schema: "neighbor-query/0.1", query_id: randomUUID(), feed_id: "quillon.fx_spot.5m", field: "notional",
  deviation: "unit_shift", since: "2026-12-15T02:00:00Z", baseline_hours: 72, issued_at: utcSeconds(Date.now()), asker: "http://asker.neighbor.localhost:8700" });

test("state survives a restart of both tallies mid-query (NEIGHBOR_STATE_DIR)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "neighbor-tally-restart-"));
  const keys = new Map(cohort.responders.map((r) => [r.id, generateKeyPairSync("ed25519").privateKey]));
  const resolveResponderKey = async (id) => publicKeyB64u(keys.get(id));
  try {
    const q = query();
    let p = await pair(dir, { resolveResponderKey });
    for (const t of [p.a, p.b]) assert.equal(t.tally.openQuery({ query: q }).ok, true);
    const bits = { r1: 1, r2: 0, r3: 1, r4: 1, r5: 0, r6: 1, r7: 0 };
    const first = {};
    for (const rid of ["r1", "r2", "r3"]) {
      const built = await buildReports({ query: q, responder_id: rid, bit: bits[rid], privateKey: keys.get(rid) });
      first[rid] = built;
      assert.equal((await p.a.tally.submitShare({ report: built.reports[0] })).ok, true);
      assert.equal((await p.b.tally.submitShare({ report: built.reports[1] })).ok, true);
    }
    await p.stop();
    p = await pair(dir, { resolveResponderKey });
    // budget and duplicates are remembered
    assert.equal(p.a.tally.openQuery({ query: { ...q, query_id: randomUUID() } }).code, "QUERY_BUDGET");
    const again = await buildReports({ query: q, responder_id: "r1", bit: 0, privateKey: keys.get("r1") });
    assert.equal((await p.a.tally.submitShare({ report: again.reports[0] })).code, "DUPLICATE");
    for (const rid of ["r4", "r5", "r6", "r7"]) {
      const built = await buildReports({ query: q, responder_id: rid, bit: bits[rid], privateKey: keys.get(rid) });
      assert.equal((await p.b.tally.submitShare({ report: built.reports[1] })).ok, true);
      assert.equal((await p.a.tally.submitShare({ report: built.reports[0] })).ok, true);
    }
    await p.a.tally.close(q.query_id);
    const rs = [await p.a.tally.getResult({ query_id: q.query_id }), await p.b.tally.getResult({ query_id: q.query_id })];
    const c = await combineResults(rs, { tallyKeys: { "tally-a": p.a.wellKnown.signing_key, "tally-b": p.b.wellKnown.signing_key }, expectedQueryHash: queryHash(q), k: 3 });
    assert.deepEqual(c, { ok: true, count: 4, submitted: 7, rejected: 0, filing_allowed: true });
    await p.stop();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("interop: reports built by the responder stream's own code (responder/src/report.mjs)", { skip: !existsSync(S2_REPORT) && "responder/src/report.mjs not on this branch yet" }, async () => {
  const { buildReports: s2Build, makeCommitment } = await import(S2_REPORT);
  const dir = mkdtempSync(join(tmpdir(), "neighbor-tally-interop-"));
  const keys = new Map(cohort.responders.map((r) => [r.id, generateKeyPairSync("ed25519").privateKey]));
  const p = await pair(dir, { resolveResponderKey: async (id) => publicKeyB64u(keys.get(id)) });
  try {
    const q = query();
    for (const t of [p.a, p.b]) assert.equal(t.tally.openQuery({ query: q }).ok, true);
    const qh = Buffer.from(queryHash(q), "hex");
    const bits = [1, 1, 1, 1, 0, 0, 0];
    for (const [i, r] of cohort.responders.entries()) {
      const salt = createHash("sha256").update(r.id).digest();
      const { envelopes } = await s2Build({ query: q, queryHashBytes: qh, responderId: r.id, bit: bits[i],
        commitment: makeCommitment(qh, bits[i], salt), privateKeyPem: keys.get(r.id).export({ format: "pem", type: "pkcs8" }),
        sentAt: utcSeconds(Date.now()) });
      const viaJson = envelopes.map((e) => JSON.parse(JSON.stringify(e)));
      assert.equal((await p.a.tally.submitShare({ report: viaJson[0] })).ok, true, r.id);
      assert.equal((await p.b.tally.submitShare({ report: viaJson[1] })).ok, true, r.id);
    }
    // all 7 in: the leader closed early
    await new Promise((r) => setTimeout(r, 200));
    const rs = [await p.a.tally.getResult({ query_id: q.query_id }), await p.b.tally.getResult({ query_id: q.query_id })];
    const c = await combineResults(rs, { tallyKeys: { "tally-a": p.a.wellKnown.signing_key, "tally-b": p.b.wellKnown.signing_key }, expectedQueryHash: queryHash(q), k: 3 });
    assert.equal(c.count, 4);
  } finally { await p.stop(); rmSync(dir, { recursive: true, force: true }); }
});
