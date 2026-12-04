// Cross-stream check: the vendor accepts results released by the real S3 tallies
// (real Prio3Count shares, real Ed25519 signatures, keys fetched from their well-known files)
// and refuses a replay of one tally's result paired with a stranger's.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { startPair, makeQuery } from "../../tally/test/harness.mjs";
import { createNodeVendor, loadCohort } from "../src/node.mjs";
import { tallyKeyFetcher } from "../src/tally-keys.mjs";

let p;
before(async () => { p = await startPair(); });
after(async () => { await p.stop(); });

let n = 0;
const BITS = { r1: 1, r2: 1, r3: 1, r4: 1, r5: 0, r6: 0, r7: 0 };
async function release(bits) {
  // a fresh asker origin per query: the tallies' 24 h query budget is per (asker, feed, field, deviation)
  const q = makeQuery({ asker: `http://asker-${++n}.neighbor.localhost:8700` });
  await p.open(q);
  for (const [rid, bit] of Object.entries(bits)) await p.answer(q, rid, bit);
  for (let i = 0; i < 100; i++) {
    const rs = await p.results(q.query_id);
    if (rs.every((r) => r.status === "released")) return { q, rs };
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("not released");
}
const newVendor = () => {
  const cohort = loadCohort();
  return createNodeVendor({ cohort, stateDir: mkdtempSync(path.join(tmpdir(), "neighbor-vendor-real-")), getTallyKey: tallyKeyFetcher(cohort, { baseUrls: p.urls }) });
};
const args = (q, rs, over = {}) => ({ idempotency_key: randomUUID(), query: q, evidence: { tally_results: rs }, likely_cause_version: "2.3.0", contact_origin: q.asker, ...over });

test("real tallies: 4 of 7 yes is accepted, count 4, replay works", async () => {
  const v = newVendor();
  const { q, rs } = await release(BITS);
  const a = args(q, rs);
  const first = (await v.fileJointIncident(a)).result;
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(first.affected_count, 4); assert.equal(first.cohort_size, 7); assert.equal(first.replayed, false);
  assert.equal((await v.fileJointIncident(a)).result.replayed, true);
});

test("real tallies: 2 of 7 yes is released but below the filing threshold", async () => {
  const v = newVendor();
  const { q, rs } = await release({ r1: 1, r2: 1, r3: 0, r4: 0, r5: 0, r6: 0, r7: 0 });
  const out = (await v.fileJointIncident(args(q, rs))).result;
  assert.equal(out.code, "BELOW_THRESHOLD");
  assert.equal(v.store.incidents.length, 0);
});

test("real tallies: results from two different queries cannot be mixed", async () => {
  const v = newVendor();
  const one = await release(BITS);
  const two = await release(BITS);
  const out = (await v.fileJointIncident(args(one.q, [one.rs[0], two.rs[1]]))).result;
  assert.equal(out.code, "BAD_EVIDENCE");
  const swapped = (await v.fileJointIncident(args(two.q, one.rs))).result;
  assert.equal(swapped.code, "BAD_EVIDENCE");
});

test("real tallies: a result that was altered after signing is refused", async () => {
  const v = newVendor();
  const { q, rs } = await release(BITS);
  const forged = [{ ...rs[0], submitted: 6 }, rs[1]];
  assert.equal((await v.fileJointIncident(args(q, forged))).result.code, "BAD_EVIDENCE");
});
