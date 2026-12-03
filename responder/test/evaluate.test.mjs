import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { evaluateQuery } from "../src/evaluate.mjs";
import { DEMO_QUERY } from "./helpers/fixtures.mjs";

const monitors = (id) => JSON.parse(readFileSync(new URL(`../data/${id}/monitors.json`, import.meta.url), "utf8"));

test("demo query: r1-r4 say yes, r5-r7 say no (CONTRACT.md section 6)", () => {
  const bits = ["r1", "r2", "r3", "r4", "r5", "r6", "r7"].map((id) => evaluateQuery(monitors(id), DEMO_QUERY));
  assert.deepEqual(bits, [1, 1, 1, 1, 0, 0, 0]);
});

test("window edges are inclusive: since <= fired_at <= issued_at", () => {
  const m = monitors("r1"); // alert at 02:10:00
  assert.equal(evaluateQuery(m, { ...DEMO_QUERY, since: "2026-12-15T02:10:00Z" }), 1);
  assert.equal(evaluateQuery(m, { ...DEMO_QUERY, since: "2026-12-15T02:15:00Z" }), 0);
  assert.equal(evaluateQuery(m, { ...DEMO_QUERY, issued_at: "2026-12-15T02:10:00Z" }), 1);
  assert.equal(evaluateQuery(m, { ...DEMO_QUERY, issued_at: "2026-12-15T02:09:59Z" }), 0);
});

test("a monitor only matches on the same field, deviation and baseline window", () => {
  const m = monitors("r1");
  assert.equal(evaluateQuery(m, { ...DEMO_QUERY, baseline_hours: 24 }), 0);
  assert.equal(evaluateQuery(m, { ...DEMO_QUERY, baseline_hours: 168 }), 0);
  assert.equal(evaluateQuery(m, { ...DEMO_QUERY, field: "rate" }), 0);
  assert.equal(evaluateQuery(m, { ...DEMO_QUERY, deviation: "distribution_shift" }), 0);
});

test("an alert that is not on the queried field does not count, one that is does", () => {
  const stale = { ...DEMO_QUERY, field: "published_at", deviation: "staleness", baseline_hours: 24, since: "2026-12-12T04:30:00Z", issued_at: "2026-12-12T09:00:00Z" };
  assert.equal(evaluateQuery(monitors("r7"), stale), 1);
  assert.equal(evaluateQuery(monitors("r3"), stale), 1);
  assert.equal(evaluateQuery(monitors("r1"), stale), 0);
  // the same alert is outside the demo-day window
  assert.equal(evaluateQuery(monitors("r7"), { ...stale, since: "2026-12-15T02:00:00Z", issued_at: "2026-12-15T09:14:27Z" }), 0);
});

test("not monitoring a field gives 0, the same as no deviation", () => {
  assert.equal(evaluateQuery(monitors("r6"), DEMO_QUERY), 0);
  assert.equal(evaluateQuery(monitors("r7"), DEMO_QUERY), 0);
  assert.equal(evaluateQuery({ monitors: [] }, DEMO_QUERY), 0);
});

test("evaluation is deterministic", () => {
  const m = monitors("r2");
  assert.equal(evaluateQuery(m, DEMO_QUERY), evaluateQuery(m, DEMO_QUERY));
});
