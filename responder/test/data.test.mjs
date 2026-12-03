import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { generateFeed, V23_AT, PAIRS } from "../src/feed.mjs";
import { runMonitors } from "../src/monitors.mjs";

const profiles = JSON.parse(readFileSync(new URL("../config/responders.json", import.meta.url), "utf8")).profiles;
const onDisk = (id) => readFileSync(new URL(`../data/${id}/monitors.json`, import.meta.url), "utf8");

test("feed generator is deterministic and the pin changes only the unit", () => {
  const a = generateFeed({ end: "2026-12-15T03:00:00Z" });
  const b = generateFeed({ end: "2026-12-15T03:00:00Z" });
  const c = generateFeed({ end: "2026-12-15T03:00:00Z", pin: "2.2" });
  assert.deepEqual(a, b);
  assert.equal(a.length, c.length);
  a.forEach((r, i) => {
    const { notional: _n, schema_version: _v, ...rest } = r;
    const { notional: _n2, schema_version: _v2, ...restC } = c[i];
    assert.deepEqual(rest, restC);
    if (r.bucket_start >= V23_AT) {
      assert.equal(r.schema_version, "2.3.0");
      assert.equal(r.notional, c[i].notional * 1000);
      assert.equal(c[i].schema_version, "2.2.0");
    } else {
      assert.equal(r.notional, c[i].notional);
      assert.equal(r.schema_version, "2.2.0");
    }
  });
});

test("feed records have the contract's shape", () => {
  const f = generateFeed({ end: "2026-12-07T00:10:00Z" });
  assert.equal(f.length, 2 * PAIRS.length);
  for (const r of f) {
    assert.match(r.rate, r.pair === "USDJPY" ? /^\d+\.\d{3}$/ : /^\d+\.\d{5}$/);
    assert.ok(r.notional >= 1000 && r.notional <= 50000);
    const lag = (Date.parse(r.published_at) - Date.parse(r.bucket_start)) / 1000;
    assert.ok(lag >= 20 && lag <= 40);
  }
});

test("data/<id>/monitors.json on disk equals a fresh deterministic generation", () => {
  const feeds = { latest: generateFeed({ pin: "latest" }), "2.2": generateFeed({ pin: "2.2" }) };
  for (const [id, profile] of Object.entries(profiles)) {
    const text = JSON.stringify(runMonitors(id, profile, { feed: feeds[profile.endpoint_pin] }), null, 2) + "\n";
    assert.equal(onDisk(id), text, `${id} is stale: run npm run gen:data`);
  }
});

test("first notional alerts match the contract: r1 02:10, r2 02:15, r3 02:10, r4 02:25, r5 none", () => {
  const first = (id) => JSON.parse(onDisk(id)).monitors.find((m) => m.field === "notional" && m.deviation === "unit_shift")?.alerts[0]?.fired_at;
  assert.equal(first("r1"), "2026-12-15T02:10:00Z");
  assert.equal(first("r2"), "2026-12-15T02:15:00Z");
  assert.equal(first("r3"), "2026-12-15T02:10:00Z");
  assert.equal(first("r4"), "2026-12-15T02:25:00Z");
  assert.equal(first("r5"), undefined);
  assert.equal(first("r6"), undefined);
  assert.equal(first("r7"), undefined);
});

test("unit-shift alerts see about x1000 and nothing fires before v2.3 on any non-staleness monitor", () => {
  for (const id of ["r1", "r2", "r3", "r4"]) {
    const m = JSON.parse(onDisk(id)).monitors.find((x) => x.deviation === "unit_shift");
    assert.equal(m.alerts.length, 1);
    assert.ok(m.alerts[0].observed_ratio > 300 && m.alerts[0].observed_ratio < 3000, `${id} ratio ${m.alerts[0].observed_ratio}`);
  }
  for (const id of Object.keys(profiles)) {
    for (const m of JSON.parse(onDisk(id)).monitors) {
      if (m.deviation === "staleness") continue;
      for (const a of m.alerts) assert.ok(a.fired_at >= V23_AT, `${id}/${m.monitor_id} fired early`);
    }
  }
});

test("the monitor file has no private data other than monitors and alerts", () => {
  for (const id of Object.keys(profiles)) {
    const doc = JSON.parse(onDisk(id));
    assert.deepEqual(Object.keys(doc), ["responder_id", "monitors"]);
    assert.equal(doc.responder_id, id);
  }
});
