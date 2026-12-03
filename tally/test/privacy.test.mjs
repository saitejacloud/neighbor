// Neither tally alone learns any individual bit. Everything a single tally sees for one
// report is (a) its own input share and (b) the other tally's prep share (verifier
// share); the prep message for Prio3Count is empty. We show each is independent of the
// bit: exactly for the helper's input share, statistically (deterministic seeds) for the
// rest. Two colluding tallies DO learn every bit; README states that limit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { shardBit, rebuildInputShare, prepInit, decodeNonce, vdaf } from "../lib/vdaf.mjs";

const P = vdaf.flp.field.modulus;
const det = (label, i, len) => {
  const out = [];
  for (let c = 0; out.length * 32 < len; c++) out.push(createHash("sha256").update(`${label}/${i}/${c}`).digest());
  return Buffer.concat(out).subarray(0, len);
};
const verifyKey = det("verify-key", 0, 16);
const BUCKETS = 16;
const CHI2_15_P001 = 37.7; // chi-square critical value, 15 dof, p = 0.001
const bucket = (x) => Number((x * BigInt(BUCKETS)) / P);
function chi2Uniform(values) {
  const counts = new Array(BUCKETS).fill(0);
  for (const v of values) counts[bucket(v)]++;
  const e = values.length / BUCKETS;
  return counts.reduce((s, c) => s + (c - e) ** 2 / e, 0);
}
function chi2TwoSample(a, b) {
  const ca = new Array(BUCKETS).fill(0), cb = new Array(BUCKETS).fill(0);
  for (const v of a) ca[bucket(v)]++;
  for (const v of b) cb[bucket(v)]++;
  let s = 0;
  for (let i = 0; i < BUCKETS; i++) if (ca[i] + cb[i]) s += (ca[i] - cb[i]) ** 2 / (ca[i] + cb[i]);
  return s;
}

async function views(bit, n, label) {
  const leaderMeas = [], leaderSeesVerifier = [], helperSeesVerifier = [];
  for (let i = 0; i < n; i++) {
    const s = await shardBit(bit, { nonce: det(`${label}-nonce`, i, 16), rand: det(`${label}-rand`, i, 48) });
    const nonce = decodeNonce(s.nonce);
    const a = await rebuildInputShare(s.input_shares[0], 0);
    const b = await rebuildInputShare(s.input_shares[1], 1);
    const pa = await prepInit(verifyKey, 0, nonce, a);
    const pb = await prepInit(verifyKey, 1, nonce, b);
    leaderMeas.push(a.measurementShare[0]);
    leaderSeesVerifier.push(pb.preparationShare.verifiersShare[0]); // helper -> leader
    helperSeesVerifier.push(pa.preparationShare.verifiersShare[0]); // leader -> helper
  }
  return { leaderMeas, leaderSeesVerifier, helperSeesVerifier };
}

test("helper's input share is byte-identical for bit 0 and bit 1 (same randomness)", async () => {
  for (let i = 0; i < 20; i++) {
    const opts = { nonce: det("n", i, 16), rand: det("r", i, 48) };
    const s0 = await shardBit(0, opts), s1 = await shardBit(1, opts);
    assert.ok(s0.encoded[1].equals(s1.encoded[1]));
    assert.deepEqual(s0.input_shares[1], s1.input_shares[1]);
    // the leader's share differs, but only by the bit itself, masked by the helper's share
    const m0 = BigInt(s0.input_shares[0].measurementShare[0]), m1 = BigInt(s1.input_shares[0].measurementShare[0]);
    assert.equal((m1 - m0 + P) % P, 1n);
  }
});

test("what each tally sees is uniform and does not depend on the bit", async () => {
  const N = 1600;
  const v0 = await views(0, N, "zero");
  const v1 = await views(1, N, "one");
  for (const key of ["leaderMeas", "leaderSeesVerifier", "helperSeesVerifier"]) {
    assert.ok(chi2Uniform(v0[key]) < CHI2_15_P001, `${key} not uniform for bit 0`);
    assert.ok(chi2Uniform(v1[key]) < CHI2_15_P001, `${key} not uniform for bit 1`);
    assert.ok(chi2TwoSample(v0[key], v1[key]) < CHI2_15_P001, `${key} distinguishes the bit`);
  }
});

test("one tally's aggregate share alone says nothing about the count", async () => {
  const N = 400;
  const aggs = { 0: [], 4: [] };
  for (const yes of [0, 4]) {
    for (let j = 0; j < N; j++) {
      let agg = 0n;
      for (let i = 0; i < 7; i++) {
        const s = await shardBit(i < yes ? 1 : 0, { nonce: det(`agg${yes}-n`, j * 7 + i, 16), rand: det(`agg${yes}-r`, j * 7 + i, 48) });
        agg = (agg + BigInt(s.input_shares[0].measurementShare[0])) % P;
      }
      aggs[yes].push(agg);
    }
  }
  assert.ok(chi2TwoSample(aggs[0], aggs[4]) < CHI2_15_P001);
  assert.ok(chi2Uniform(aggs[4]) < CHI2_15_P001);
});
