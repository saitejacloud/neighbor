import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { boot, makeArgs, makeQuery, makeTally, signedResult, sharesOf, ASKER } from "./helpers.mjs";
import { createNodeVendor, loadCohort } from "../src/node.mjs";
import { verifySig } from "../src/evidence.mjs";

const bare = ({ sig, ...rest }) => rest;

const file = (s, args, opts) => s.client.call("file_joint_incident", args, opts);

test("files an incident: count only, verified against both tallies", async () => {
  const s = await boot();
  try {
    const args = makeArgs({ tallies: s.tallies, count: 4 });
    const out = await file(s, args);
    assert.deepEqual(bare(out), { ok: true, incident_id: "QMD-INC-0001", affected_count: 4, cohort_size: 7, status: "open", replayed: false });
    const pub = await (await fetch(`${s.base}/incidents.json`)).json();
    assert.equal(pub.incidents.length, 1);
    assert.equal(pub.incidents[0].affected_count, 4);
    assert.equal(pub.incidents[0].likely_cause_version, "2.3.0");
    assert.equal(pub.incidents[0].query_id, args.query.query_id);
    assert.doesNotMatch(JSON.stringify(pub), /idempotency|tally_results|agg_share|responder/i, "no evidence or key in the public view");
    const bySearch = await (await fetch(`${s.base}/incidents.json?query_id=${args.query.query_id}`)).json();
    assert.equal(bySearch.incidents.length, 1);
    assert.equal((await (await fetch(`${s.base}/incidents.json?query_id=${randomUUID()}`)).json()).incidents.length, 0);
  } finally { await s.close(); }
});

test("idempotent replay: same key and args returns the stored result, one incident", async () => {
  const s = await boot();
  try {
    const args = makeArgs({ tallies: s.tallies });
    const first = await file(s, args);
    const again = await file(s, structuredClone(args));
    assert.deepEqual({ ...bare(again), replayed: false }, bare(first));
    assert.equal(again.replayed, true);
    // key order of the evidence object does not matter
    const reordered = { ...args, evidence: { tally_results: args.evidence.tally_results.map((r) => Object.fromEntries(Object.entries(r).reverse())) } };
    assert.equal((await file(s, reordered)).replayed, true);
    assert.equal(s.vendor.store.incidents.length, 1);
  } finally { await s.close(); }
});

test("the filing result is signed with the key in the well-known file, replayed flag included", async () => {
  const s = await boot();
  try {
    const wk = await (await fetch(`${s.base}/.well-known/common-cause.json`)).json();
    assert.match(wk.signing_key, /^[A-Za-z0-9_-]{43}$/);
    const args = makeArgs({ tallies: s.tallies });
    const first = await file(s, args);
    const again = await file(s, args);
    assert.equal(verifySig(first, wk.signing_key), true);
    assert.equal(verifySig(again, wk.signing_key), true);
    assert.equal(verifySig({ ...first, affected_count: 7 }, wk.signing_key), false, "tampered count");
    assert.equal(verifySig({ ...again, replayed: false }, wk.signing_key), false, "tampered flag");
    assert.equal((await file(s, makeArgs({ tallies: s.tallies, count: 1 }))).sig, undefined, "refusals are unsigned");
  } finally { await s.close(); }
});

test("replay works even when a tally's key can no longer be fetched", async () => {
  const s = await boot();
  try {
    const args = makeArgs({ tallies: s.tallies });
    await file(s, args);
    delete s.keys["tally-a"]; delete s.keys["tally-b"];
    assert.equal((await file(s, args)).replayed, true);
    const fresh = await file(s, makeArgs({ tallies: s.tallies }));
    assert.equal(fresh.code, "TALLY_KEY_UNAVAILABLE");
  } finally { await s.close(); }
});

test("same key with different arguments is a conflict and files nothing", async () => {
  const s = await boot();
  try {
    const args = makeArgs({ tallies: s.tallies });
    const first = await file(s, args);
    const other = makeArgs({ tallies: s.tallies, key: args.idempotency_key, count: 5 });
    const out = await file(s, other);
    assert.equal(out.ok, false); assert.equal(out.code, "IDEMPOTENCY_CONFLICT"); assert.equal(out.incident_id, first.incident_id);
    const changedVersion = await file(s, { ...args, likely_cause_version: "2.2.0" });
    assert.equal(changedVersion.code, "IDEMPOTENCY_CONFLICT");
    assert.equal(s.vendor.store.incidents.length, 1);
  } finally { await s.close(); }
});

test("a second key for the same query is refused, not duplicated", async () => {
  const s = await boot();
  try {
    const query = makeQuery();
    const first = await file(s, makeArgs({ tallies: s.tallies, query }));
    const out = await file(s, makeArgs({ tallies: s.tallies, query }));
    assert.equal(out.code, "ALREADY_FILED"); assert.equal(out.incident_id, first.incident_id);
    assert.equal(s.vendor.store.incidents.length, 1);
  } finally { await s.close(); }
});

test("concurrent requests with one key make one incident", async () => {
  const s = await boot();
  try {
    const args = makeArgs({ tallies: s.tallies });
    const outs = await Promise.all(Array.from({ length: 8 }, () => file(s, args)));
    assert.ok(outs.every((o) => o.ok && o.incident_id === "QMD-INC-0001"));
    assert.equal(outs.filter((o) => !o.replayed).length, 1);
    assert.equal(s.vendor.store.incidents.length, 1);
  } finally { await s.close(); }
});

test("below the threshold: refused, nothing stored, key still usable", async () => {
  const s = await boot();
  try {
    const query = makeQuery();
    const low = makeArgs({ tallies: s.tallies, count: 2, query });
    const out = await file(s, low);
    assert.equal(out.code, "BELOW_THRESHOLD"); assert.equal(s.vendor.store.incidents.length, 0);
    const edge = await file(s, makeArgs({ tallies: s.tallies, count: 3 })); // k = 3
    assert.equal(edge.ok, true); assert.equal(edge.affected_count, 3);
  } finally { await s.close(); }
});

test("evidence checks: signature, query hash, tally identity, minimum cohort, count range", async () => {
  const s = await boot();
  try {
    const base = () => makeArgs({ tallies: s.tallies });
    const code = async (mutate) => { const a = base(); mutate(a); return (await file(s, a)).code; };

    assert.equal(await code((a) => { a.evidence.tally_results[0].sig = a.evidence.tally_results[1].sig; }), "BAD_EVIDENCE", "wrong signature");
    assert.equal(await code((a) => { a.evidence.tally_results[0].agg_share = "0100000000000000"; }), "BAD_EVIDENCE", "tampered share");
    assert.equal(await code((a) => { a.evidence.tally_results[1].tally = "tally-a"; }), "BAD_EVIDENCE", "same tally twice");
    assert.equal(await code((a) => { a.evidence.tally_results.pop(); }), "BAD_EVIDENCE", "one result");
    assert.equal(await code((a) => { a.evidence.tally_results.reverse(); }) , undefined, "order of the two results does not matter");

    const q = makeQuery();
    const [x, y] = sharesOf(4);
    const withOther = (over) => ({ ...makeArgs({ tallies: s.tallies, query: q }), evidence: { tally_results: [signedResult(s.tallies[0], q, x, 7, over), signedResult(s.tallies[1], q, y, 7)] } });
    assert.equal((await file(s, withOther({ query_hash: "0".repeat(64) }))).code, "BAD_EVIDENCE", "query hash mismatch");
    assert.equal((await file(s, withOther({ submitted: 6 }))).code, "BAD_EVIDENCE", "tallies disagree");
    assert.equal((await file(s, withOther({ status: "withheld" }))).code, "BAD_EVIDENCE");
    const small = makeQuery();
    const [p, r] = sharesOf(4);
    assert.equal((await file(s, { ...makeArgs({ tallies: s.tallies, query: small }), evidence: { tally_results: [signedResult(s.tallies[0], small, p, 4), signedResult(s.tallies[1], small, r, 4)] } })).code, "BAD_EVIDENCE", "submitted below n_min");
    const big = makeQuery();
    assert.equal((await file(s, makeArgs({ tallies: s.tallies, query: big, count: 9 }))).code, "BAD_EVIDENCE", "count above submitted");
    const impostor = makeTally("tally-a");
    const wrongKey = makeArgs({ tallies: [impostor, s.tallies[1]] });
    assert.equal((await file(s, wrongKey)).code, "BAD_EVIDENCE", "signed by a key the tally does not publish");
    assert.equal(s.vendor.store.incidents.length, 1, "only the order-swapped filing landed");
  } finally { await s.close(); }
});

test("argument validation", async () => {
  const s = await boot();
  try {
    const mk = () => makeArgs({ tallies: s.tallies });
    const code = async (mutate) => { const a = mk(); mutate(a); return (await file(s, a)).code; };
    assert.equal(await code((a) => { a.idempotency_key = "not-a-uuid"; }), "BAD_ARGS");
    assert.equal(await code((a) => { delete a.idempotency_key; }), "BAD_ARGS");
    assert.equal(await code((a) => { a.query.field = "free text"; }), "BAD_QUERY");
    assert.equal(await code((a) => { a.query.extra = 1; }), "BAD_QUERY");
    assert.equal(await code((a) => { a.contact_origin = "http://evil.example"; }), "BAD_ARGS");
    assert.equal(await code((a) => { a.likely_cause_version = "9.9.9"; }), "UNKNOWN_VERSION");
    assert.equal((await file(s, "nope")).code, "BAD_ARGS");
    assert.equal(s.vendor.store.incidents.length, 0);
  } finally { await s.close(); }
});

test("browser origin must be the asker; no Origin (server-to-server) is allowed", async () => {
  const s = await boot();
  try {
    const out = await file(s, makeArgs({ tallies: s.tallies }), { headers: { origin: "http://evil.example" } });
    assert.equal(out.code, "ORIGIN_NOT_ALLOWED");
    const ok = await file(s, makeArgs({ tallies: s.tallies }), { headers: { origin: ASKER } });
    assert.equal(ok.ok, true);
  } finally { await s.close(); }
});

test("incidents persist across a restart and keep their ids and keys", async () => {
  const s = await boot();
  const args = makeArgs({ tallies: s.tallies });
  try { await file(s, args); } finally { await s.close(); }
  const again = createNodeVendor({ cohort: loadCohort(), stateDir: s.stateDir, getTallyKey: async () => { throw new Error("down"); } });
  const out = await again.fileJointIncident(args);
  assert.equal(out.result.replayed, true); assert.equal(out.result.incident_id, "QMD-INC-0001");
  assert.ok(JSON.parse(readFileSync(path.join(s.stateDir, "incidents.json"), "utf8")).incidents.length === 1);
  const stored = readFileSync(path.join(s.stateDir, "incidents.json"), "utf8");
  assert.doesNotMatch(stored, new RegExp(args.idempotency_key), "the raw key is not stored, only a hash");
});
