import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import { buildQuery, validateQuery, canonicalQuery, queryHash, FIELDS, DEVIATIONS, BASELINES, KEY_ORDER } from "../public/js/lib/query.js";
import { proposeFromText, checkProposal, PRESETS } from "../public/js/lib/symptoms.js";
import { contractDir } from "./helpers.mjs";

const schema = JSON.parse(readFileSync(join(contractDir, "query.schema.json"), "utf8"));
const ajv = new Ajv2020({ strict: true, allErrors: true }).compile(schema);
const ctx = { now: new Date("2026-12-15T09:14:27.600Z"), asker: "http://asker.neighbor.localhost:8700" };

test("enums in code match the contract schema exactly", () => {
  assert.deepEqual(FIELDS, schema.properties.field.enum);
  assert.deepEqual(DEVIATIONS, schema.properties.deviation.enum);
  assert.deepEqual(BASELINES, schema.properties.baseline_hours.enum);
  assert.deepEqual([...KEY_ORDER].sort(), [...schema.required].sort());
});

test("every enum combination builds a query that ajv accepts", () => {
  for (const field of FIELDS) for (const deviation of DEVIATIONS) for (const baseline_hours of BASELINES) {
    const q = buildQuery({ field, deviation, baseline_hours, since: "2026-12-15T02:03:59Z" }, ctx);
    assert.ok(ajv(q), JSON.stringify(ajv.errors));
    assert.equal(q.since, "2026-12-15T02:00:00Z");
    assert.equal(q.issued_at, "2026-12-15T09:14:27Z");
  }
});

test("validateQuery agrees with ajv on every contract example", () => {
  for (const kind of ["valid", "invalid"]) {
    const dir = join(contractDir, "examples", kind);
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".json"))) {
      const doc = JSON.parse(readFileSync(join(dir, f), "utf8"));
      assert.equal(validateQuery(doc).length === 0, ajv(doc), `${kind}/${f}: ${validateQuery(doc)}`);
    }
  }
});

test("validateQuery agrees with ajv on mutated queries", () => {
  const base = buildQuery({ field: "notional", deviation: "unit_shift", baseline_hours: 72, since: "2026-12-15T02:00:00Z" }, ctx);
  const muts = [
    { field: "Notional" }, { deviation: "anything" }, { baseline_hours: "72" }, { baseline_hours: 48 },
    { since: "2026-12-15T02:01:00Z" }, { since: "2026-12-15T02:00:00+00:00" }, { issued_at: "2026-12-15T09:14:27.5Z" },
    { asker: "http://asker.neighbor.localhost:8700/" }, { asker: "javascript:alert(1)" }, { query_id: "not-a-uuid" },
    { schema: "neighbor-query/0.2" }, { note: "free text" }, { feed_id: "other.feed" },
  ];
  for (const m of muts) {
    const q = { ...base, ...m };
    assert.equal(validateQuery(q).length === 0, ajv(q), JSON.stringify(m));
    assert.equal(ajv(q), false, JSON.stringify(m));
  }
  const missing = { ...base }; delete missing.asker;
  assert.equal(ajv(missing), false); assert.ok(validateQuery(missing).length > 0);
});

test("buildQuery refuses non-enum values instead of sending them", () => {
  assert.throws(() => buildQuery({ field: "notional; drop", deviation: "unit_shift", baseline_hours: 72, since: "2026-12-15T02:00:00Z" }, ctx));
  assert.throws(() => buildQuery({ field: "notional", deviation: "unit_shift", baseline_hours: 72, since: "2026-12-15T10:00:00Z" }, ctx), /since is after/);
});

test("canonical bytes use contract key order with no whitespace; hash is stable", async () => {
  const doc = JSON.parse(readFileSync(join(contractDir, "examples/valid/01_demo_notional_unit_shift.json"), "utf8"));
  const shuffled = Object.fromEntries(Object.entries(doc).reverse());
  assert.equal(canonicalQuery(shuffled), canonicalQuery(doc));
  assert.ok(canonicalQuery(doc).startsWith('{"schema":"neighbor-query/0.1","query_id":'));
  assert.ok(!/\s/.test(canonicalQuery(doc)));
  assert.match(await queryHash(doc), /^[0-9a-f]{64}$/);
  assert.equal(await queryHash(shuffled), await queryHash(doc));
});

test("symptom matcher only proposes enum values; typed text never reaches the query", () => {
  const p = proposeFromText("CFO says the trade notionals are 1000x too big since this morning");
  assert.deepEqual(checkProposal(p), { field: "notional", deviation: "unit_shift", baseline_hours: 72 });
  assert.equal(checkProposal({ field: "notional", deviation: "rm -rf" }), null);
  for (const pr of PRESETS) assert.ok(checkProposal(pr));
  const q = buildQuery({ ...checkProposal(proposeFromText("secret customer ACME notional 1000x")), since: "2026-12-15T02:00:00Z" }, ctx);
  assert.ok(!JSON.stringify(q).includes("ACME"));
});
