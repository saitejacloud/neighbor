import test from "node:test";
import assert from "node:assert/strict";
import { records, record, PAIRS, V23_START } from "../src/feed.mjs";

test("feed is deterministic from the seed", () => {
  const a = records({ from: "2026-12-14T00:00:00Z", to: "2026-12-14T06:00:00Z" });
  const b = records({ from: "2026-12-14T00:00:00Z", to: "2026-12-14T06:00:00Z" });
  assert.deepEqual(a, b);
  assert.equal(a.records.length, 72 * PAIRS.length);
  assert.equal(record("EURUSD", Date.parse("2026-12-14T03:05:00Z")).rate, a.records.find((r) => r.pair === "EURUSD" && r.bucket_start === "2026-12-14T03:05:00Z").rate);
});

test("record shape: decimals, JPY 3dp, publication delay 20-40s", () => {
  const { records: rs } = records({ from: "2026-12-14T00:00:00Z", to: "2026-12-14T12:00:00Z" });
  for (const r of rs) {
    assert.match(r.rate, r.pair === "USDJPY" ? /^\d+\.\d{3}$/ : /^\d+\.\d{5}$/);
    const lag = (Date.parse(r.published_at) - Date.parse(r.bucket_start)) / 1000;
    assert.ok(lag >= 20 && lag <= 40, `lag ${lag}`);
    assert.ok(Number.isInteger(r.trade_count) && r.trade_count > 0);
    assert.equal(r.schema_version, "2.2.0");
    assert.ok(r.notional >= 1000 && r.notional <= 50000, `notional ${r.notional}`);
  }
});

test("the silent unit change starts at the 02:05 bucket and keeps the field name", () => {
  const before = record("GBPUSD", Date.parse("2026-12-15T02:00:00Z"));
  const after = record("GBPUSD", Date.parse(V23_START));
  assert.equal(before.schema_version, "2.2.0");
  assert.equal(after.schema_version, "2.3.0");
  assert.deepEqual(Object.keys(before), Object.keys(after));
  assert.ok(before.notional < 50001, "thousands of USD before");
  assert.ok(after.notional >= 1_000_000 && Number.isInteger(after.notional), "USD after");
});

test("range errors", () => {
  assert.equal(records({ from: "bad", to: "2026-12-15T00:00:00Z" }).code, "BAD_RANGE");
  assert.equal(records({ from: "2026-12-15T00:00:00Z", to: "2026-12-14T00:00:00Z" }).code, "BAD_RANGE");
  assert.equal(records({ from: "2026-12-01T00:00:00Z", to: "2026-12-20T00:00:00Z" }).code, "SPAN_TOO_LONG");
});
