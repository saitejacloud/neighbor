// cohort.json is the single source for origins and ports (CONTRACT.md section 5).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const cohort = JSON.parse(readFileSync(new URL("../cohort.json", import.meta.url), "utf8"));
const all = [cohort.asker, cohort.vendor, ...cohort.tallies, ...cohort.responders];

test("7 responders, 2 tallies, n_min 5 <= cohort, k 3 <= n_min", () => {
  assert.equal(cohort.responders.length, 7);
  assert.equal(cohort.tallies.length, 2);
  assert.ok(cohort.n_min <= cohort.responders.length && cohort.k <= cohort.n_min);
});

test("every origin is http://<id>.neighbor.localhost:<port>, ports unique and not 8790/8791", () => {
  const ports = new Set();
  for (const s of all) {
    assert.equal(s.origin, `http://${s.id}.neighbor.localhost:${s.port}`);
    assert.ok(!ports.has(s.port), `duplicate port ${s.port}`);
    assert.ok(![8790, 8791].includes(s.port));
    ports.add(s.port);
  }
});
