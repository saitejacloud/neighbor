// Risk R1: the neighbor-share-json/0 wire form round-trips through prepare and aggregate.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { shardBit, rebuildInputShare, decodeNonce, prepInit, encodePrepShare, decodePrepShare,
  prepCombine, prepFinish, aggregate, vdaf } from "../lib/vdaf.mjs";
import { FIELD64_P } from "../lib/codec.mjs";

const verifyKey = randomBytes(16);
const wire = (o) => JSON.parse(JSON.stringify(o)); // what actually crosses the network

async function prepareOne(report) {
  const nonce = decodeNonce(report.nonce);
  const [a, b] = await Promise.all([rebuildInputShare(wire(report.input_shares[0]), 0),
    rebuildInputShare(wire(report.input_shares[1]), 1)]);
  const pa = await prepInit(verifyKey, 0, nonce, a);
  const pb = await prepInit(verifyKey, 1, nonce, b);
  // prep shares cross the network too
  const msg = await prepCombine([decodePrepShare(encodePrepShare(pa.preparationShare)),
    decodePrepShare(encodePrepShare(pb.preparationShare))]);
  if (msg === null) return null;
  return [prepFinish(pa.preparationState, msg), prepFinish(pb.preparationState, msg)];
}

test("JSON shares prepare and aggregate to the right count (4 of 7)", async () => {
  const bits = [1, 1, 1, 1, 0, 0, 0];
  const outA = [], outB = [];
  for (const bit of bits) {
    const r = await shardBit(bit);
    const [oa, ob] = await prepareOne(r);
    outA.push(oa); outB.push(ob);
  }
  const count = (aggregate(outA) + aggregate(outB)) % FIELD64_P;
  assert.equal(count, 4n);
});

test("rebuilt share equals the library's in-memory share, byte for byte", async () => {
  const nonce = randomBytes(16), rand = randomBytes(48);
  const r = await shardBit(1, { nonce, rand });
  const { inputShares } = await vdaf.shard(true, nonce, rand);
  for (const id of [0, 1]) {
    const s = await rebuildInputShare(wire(r.input_shares[id]), id);
    assert.deepEqual(s.measurementShare, inputShares[id].measurementShare);
    assert.deepEqual(s.proofsShare, inputShares[id].proofsShare);
    assert.ok(vdaf.encodeInputShare(s).equals(vdaf.encodeInputShare(inputShares[id])));
    assert.ok(vdaf.encodeInputShare(s).equals(r.encoded[id]));
  }
});

test("a tampered JSON number is refused even if the wire bytes are intact", async () => {
  const r = wire(await shardBit(0));
  r.input_shares[1].measurementShare[0] = "5";
  await assert.rejects(rebuildInputShare(r.input_shares[1], 1), { code: "MALFORMED_SHARE" });
});

test("an invalid measurement (2) fails the proof and is dropped", async () => {
  // Build a share of bit 0, then shift the leader's measurement share by +2 consistently.
  const r = wire(await shardBit(0));
  const { field } = vdaf.flp;
  const s = await rebuildInputShare(r.input_shares[0], 0);
  const m = [(s.measurementShare[0] + 2n) % field.modulus];
  r.input_shares[0].measurementShare = m.map(String);
  r.input_shares[0].wireMeasurementShare = { $b64u: Buffer.from(field.encode(m)).toString("base64url") };
  assert.equal(await prepareOne(r), null);
});

test("malformed JSON shapes are refused", async () => {
  const good = wire(await shardBit(1));
  const cases = [
    null, [], "x",
    { ...good.input_shares[0], extra: 1 },
    { ...good.input_shares[0], measurementShare: ["-1"] },
    { ...good.input_shares[0], measurementShare: [1] },
    { ...good.input_shares[0], blind: { $b64u: "AA" } },
    { ...good.input_shares[0], wireProofShare: { $b64u: "AA==" } },
    { ...good.input_shares[0], wireMeasurementShare: "abc" },
  ];
  for (const c of cases) await assert.rejects(rebuildInputShare(c, 0), { code: "MALFORMED_SHARE" });
  // a helper share offered as a leader share has the wrong length
  await assert.rejects(rebuildInputShare(good.input_shares[1], 0), { code: "MALFORMED_SHARE" });
});
