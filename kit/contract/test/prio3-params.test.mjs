// Pins the Prio3Count facts CONTRACT.md section 4 relies on, against the installed
// @divviup/prio3 0.8.0 (draft-irtf-cfrg-vdaf-08).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { Prio3Count } from "@divviup/prio3";

const FIELD64_P = 18446744069414584321n; // 2^64 - 2^32 + 1
const le = (hex) => BigInt("0x" + Buffer.from(hex, "hex").reverse().toString("hex"));

test("library version is the pinned 0.8.0", () => {
  const require = createRequire(import.meta.url);
  assert.equal(require("@divviup/prio3/package.json").version, "0.8.0");
});

test("Prio3Count with 2 shares: sizes match the contract", () => {
  const v = new Prio3Count({ shares: 2 });
  assert.equal(v.verifyKeySize, 16);
  assert.equal(v.nonceSize, 16);
  assert.equal(v.randSize, 48);
});

test("aggregate shares are 8-byte little-endian Field64; (a + b) mod p is the count", async () => {
  const v = new Prio3Count({ shares: 2 });
  const measurements = [true, true, false, true, false, true, false];
  const run = await v.run({ measurements, aggregationParameter: null });
  assert.equal(run.agg_result, 4);
  assert.equal(run.agg_shares.length, 2);
  for (const s of run.agg_shares) assert.equal(s.length, 16);
  assert.equal((le(run.agg_shares[0]) + le(run.agg_shares[1])) % FIELD64_P, 4n);
});
