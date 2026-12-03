import { test } from "node:test";
import assert from "node:assert/strict";
import { FIELD64_P, parseField64LE, encodeField64LE, combineShares, combineResults } from "../public/js/lib/combine.js";
import { randomBytes } from "node:crypto";

test("p is 2^64 - 2^32 + 1", () => { assert.equal(FIELD64_P, 18446744069414584321n); });

test("little-endian hex round trip", () => {
  assert.equal(encodeField64LE(1n), "0100000000000000");
  assert.equal(parseField64LE("0100000000000000"), 1n);
  assert.equal(parseField64LE("0001000000000000"), 256n);
  assert.equal(parseField64LE(encodeField64LE(FIELD64_P - 1n)), FIELD64_P - 1n);
  for (let i = 0; i < 200; i++) {
    const v = BigInt("0x" + randomBytes(8).toString("hex")) % FIELD64_P;
    assert.equal(parseField64LE(encodeField64LE(v)), v);
  }
});

test("rejects bad shares", () => {
  assert.throws(() => parseField64LE("01"));
  assert.throws(() => parseField64LE("ZZ00000000000000"));
  assert.throws(() => parseField64LE("FFFFFFFFFFFFFFFF"));          // uppercase
  assert.throws(() => parseField64LE("ffffffffffffffff"));          // >= p
});

test("random 2-way sharing of every count 0..7 recombines mod p", () => {
  for (let count = 0n; count <= 7n; count++) for (let i = 0; i < 50; i++) {
    const a = BigInt("0x" + randomBytes(8).toString("hex")) % FIELD64_P;
    const b = ((count - a) % FIELD64_P + FIELD64_P) % FIELD64_P;
    assert.equal(combineShares(encodeField64LE(a), encodeField64LE(b)), count);
  }
});

test("wrap-around: a + b exceeds 2^64", () => {
  const a = FIELD64_P - 2n, b = 6n; // (p - 2 + 6) mod p = 4
  assert.equal(combineShares(encodeField64LE(a), encodeField64LE(b)), 4n);
});

const rel = (agg, extra = {}) => ({ ok: true, status: "released", submitted: 7, rejected: 0, agg_share: encodeField64LE(agg), query_hash: "h", ...extra });

test("combineResults checks the pair before trusting it", () => {
  const a = 123456789n, b = (4n - a + FIELD64_P) % FIELD64_P;
  assert.deepEqual(combineResults(rel(a), rel(b), { queryHash: "h", nMin: 5 }), { count: 4, submitted: 7, rejected: 0 });
  assert.throws(() => combineResults(rel(a), rel(b, { query_hash: "x" }), { queryHash: "h" }), /different query/);
  assert.throws(() => combineResults(rel(a), rel(b, { submitted: 6 }), {}), /disagree/);
  assert.throws(() => combineResults(rel(a), { ok: true, status: "withheld" }, {}), /withheld/);
  assert.throws(() => combineResults(rel(a), rel(999n), {}), /larger than/);
  assert.throws(() => combineResults(rel(a, { submitted: 4 }), rel(b, { submitted: 4 }), { nMin: 5 }), /n_min/);
});
