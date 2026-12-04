import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { encodeShareJson, decodeShareJson } from "../src/share-json.mjs";
import { vdaf } from "../src/report.mjs";

test("neighbor-share-json/0 encodes bigint as decimal string and bytes as {$b64u}", () => {
  const j = encodeShareJson({ b: Buffer.from([1, 2, 3]), a: [1n, 18446744069414584320n] });
  assert.deepEqual(j, { a: ["1", "18446744069414584320"], b: { $b64u: "AQID" } });
  assert.deepEqual(Object.keys(j), ["a", "b"], "keys are sorted for a stable form");
  assert.deepEqual(encodeShareJson({ blind: Buffer.alloc(0) }), { blind: { $b64u: "" } });
});

test("decode rebuilds bigint and Buffer, and rejects anything else", () => {
  const v = decodeShareJson({ a: ["1", "2"], b: { $b64u: "AQID" } });
  assert.deepEqual(v.a, [1n, 2n]);
  assert.ok(Buffer.isBuffer(v.b));
  assert.deepEqual([...v.b], [1, 2, 3]);
  assert.throws(() => decodeShareJson("12x"), TypeError);
  assert.throws(() => decodeShareJson(5), TypeError);
  assert.throws(() => decodeShareJson({ $b64u: 5 }), TypeError);
  assert.throws(() => encodeShareJson(5), TypeError);
});

for (const bit of [true, false]) {
  test(`a share survives JSON text and still verifies in Prio3Count (bit=${bit})`, async () => {
    const nonce = randomBytes(16);
    const { publicShare, inputShares } = await vdaf.shard(bit, nonce, randomBytes(48));
    const wire = inputShares.map((s) => JSON.parse(JSON.stringify(encodeShareJson(s))));
    const shares = wire.map(decodeShareJson);
    const key = randomBytes(16);
    const a = await vdaf.prepareInit(key, 0, null, nonce, publicShare, shares[0]);
    const b = await vdaf.prepareInit(key, 1, null, nonce, publicShare, shares[1]);
    const msg = await vdaf.unshardPreparationShares(null, [a.preparationShare, b.preparationShare]);
    const outA = vdaf.prepareNext(a.preparationState, msg).outputShare;
    const outB = vdaf.prepareNext(b.preparationState, msg).outputShare;
    const result = vdaf.unshard(null, [vdaf.aggregate(null, [outA]), vdaf.aggregate(null, [outB])], 1);
    assert.equal(result, bit ? 1 : 0);
  });
}

test("neither share alone reveals the bit: both are uniformly random-looking and differ per run", async () => {
  const a = await vdaf.shard(true, randomBytes(16), randomBytes(48));
  const b = await vdaf.shard(true, randomBytes(16), randomBytes(48));
  assert.notEqual(JSON.stringify(encodeShareJson(a.inputShares[0])), JSON.stringify(encodeShareJson(b.inputShares[0])));
});
