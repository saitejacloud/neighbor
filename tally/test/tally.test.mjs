import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { startPair, makeQuery, cohort, ASKER } from "./harness.mjs";
import { combineResults } from "../lib/verify-result.mjs";
import { queryHash, signedBytes } from "../lib/codec.mjs";
import { signB64u, verifyB64u } from "../lib/keys.mjs";
import { buildReports } from "../lib/report.mjs";
import { vdaf } from "../lib/vdaf.mjs";

let p;
before(async () => { p = await startPair(); });
after(async () => { await p.stop(); });

const DEMO_BITS = { r1: 1, r2: 1, r3: 1, r4: 1, r5: 0, r6: 0, r7: 0 };
const tallyKeys = () => ({ "tally-a": p.a.wellKnown.signing_key, "tally-b": p.b.wellKnown.signing_key });
const waitReleased = async (qid) => {
  for (let i = 0; i < 50; i++) {
    const rs = await p.results(qid);
    if (rs.every((r) => r.status !== "open")) return rs;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("tallies did not close");
};

test("honest demo: 7 submit, 4 yes -> both release, count 4, filing allowed", async () => {
  const q = makeQuery({ asker: "http://asker-demo.neighbor.localhost:8700" });
  const [oa, ob] = await p.open(q);
  assert.deepEqual([oa.ok, ob.ok, oa.n_min, oa.k, oa.cohort_size], [true, true, 5, 3, 7]);
  assert.equal(oa.closes_at, "2026-12-15T09:17:37Z"); // fake clock at open + 180 s
  for (const [rid, bit] of Object.entries(DEMO_BITS)) {
    const { ackA, ackB, built } = await p.answer(q, rid, bit);
    assert.equal(ackA.ok, true, JSON.stringify(ackA));
    assert.equal(ackB.ok, true, JSON.stringify(ackB));
    assert.equal(ackA.report_id, built.report_id);
    const { ack_sig, ...ack } = ackA;
    assert.ok(verifyB64u(p.a.wellKnown.signing_key, Buffer.from(JSON.stringify(ack)), ack_sig));
    // nothing the asker or responder gets back carries the bit
    assert.ok(!("bit" in ackA) && !JSON.stringify(ackA).includes("measurement"));
  }
  const [ra, rb] = await waitReleased(q.query_id);
  assert.equal(ra.status, "released");
  assert.equal(rb.status, "released");
  assert.equal(ra.submitted, 7);
  assert.equal(ra.rejected, 0);
  assert.equal(ra.query_hash, queryHash(q));
  assert.match(ra.agg_share, /^[0-9a-f]{16}$/);
  const combined = await combineResults([ra, rb], { tallyKeys: tallyKeys(), expectedQueryHash: queryHash(q), k: cohort.k });
  assert.deepEqual(combined, { ok: true, count: 4, submitted: 7, rejected: 0, filing_allowed: true });
  // a tampered share or signature is caught by the verifier
  const forged = { ...ra, agg_share: "0100000000000000" };
  assert.equal((await combineResults([forged, rb], { tallyKeys: tallyKeys(), k: 3 })).code, "BAD_SIGNATURE");
  // late submissions after close are refused
  const late = await buildReports({ query: q, responder_id: "r1", bit: 1, privateKey: p.responderKeys.get("r1"), now: p.clock.t });
  assert.equal((await p.submit("tally-b", late.reports[1])).code, "QUERY_CLOSED");
});

test("below minimum cohort: 4 submit, deadline passes -> both withhold, no share", async () => {
  const q = makeQuery({ asker: "http://asker-few.neighbor.localhost:8700" });
  await p.open(q);
  for (const rid of ["r1", "r2", "r3", "r4"]) await p.answer(q, rid, 1);
  const [openA] = await p.results(q.query_id);
  assert.deepEqual([openA.status, openA.submitted, openA.cohort_size], ["open", 4, 7]);
  const saved = p.clock.t;
  p.clock.t = saved + 181_000;
  try {
    const [ra, rb] = await waitReleased(q.query_id);
    assert.deepEqual(ra, { ok: true, status: "withheld", submitted: 4, n_min: 5 });
    assert.deepEqual(rb, { ok: true, status: "withheld", submitted: 4, n_min: 5 });
    // a 5th responder is too late now
    const { ackA } = await p.answer(q, "r5", 0);
    assert.equal(ackA.code, "QUERY_CLOSED");
  } finally { p.clock.t = saved; }
});

test("exactly n_min (5) after deadline releases; count 2 releases but filing not allowed", async () => {
  const q = makeQuery({ asker: "http://asker-five.neighbor.localhost:8700" });
  await p.open(q);
  for (const [rid, bit] of [["r1", 1], ["r2", 1], ["r3", 0], ["r4", 0], ["r5", 0]]) await p.answer(q, rid, bit);
  const saved = p.clock.t;
  p.clock.t = saved + 180_000;
  try {
    const rs = await waitReleased(q.query_id);
    const c = await combineResults(rs, { tallyKeys: tallyKeys(), expectedQueryHash: queryHash(q), k: 3 });
    assert.deepEqual(c, { ok: true, count: 2, submitted: 5, rejected: 0, filing_allowed: false });
  } finally { p.clock.t = saved; }
});

test("duplicates and replays are rejected", async () => {
  const q = makeQuery({ asker: "http://asker-dup.neighbor.localhost:8700" });
  await p.open(q);
  const first = await p.answer(q, "r3", 1);
  assert.equal(first.ackA.ok, true);
  // same signed envelope again (a responder retry): the original ack, nothing new stored
  const again = await p.submit("tally-a", first.built.reports[0]);
  assert.deepEqual(again, first.ackA);
  // a fresh answer from the same responder (trying to change its vote): refused, no ack
  const second = await p.answer(q, "r3", 0);
  assert.equal(second.ackA.code, "DUPLICATE");
  assert.equal(second.ackB.code, "DUPLICATE");
  // replay of r3's envelope into another query: query fields are signed, so it fails
  const q2 = makeQuery({ asker: "http://asker-dup2.neighbor.localhost:8700" });
  await p.open(q2);
  const moved = { ...first.built.reports[0], query_id: q2.query_id, query_hash: queryHash(q2) };
  assert.equal((await p.submit("tally-a", moved)).code, "BAD_SIGNATURE");
  // a validly re-signed report reusing a nonce/report_id is a replay
  const r = { ...first.built.reports[0], query_id: q2.query_id, query_hash: queryHash(q2) };
  r.responder_id = "r4";
  r.sig = signB64u(p.responderKeys.get("r4"), signedBytes(r));
  assert.equal((await p.submit("tally-a", r)).code, "REPLAY");
});

test("malformed shares and envelopes are rejected; invalid proofs are dropped at prep", async () => {
  const q = makeQuery({ asker: "http://asker-bad.neighbor.localhost:8700" });
  await p.open(q);
  const key = p.responderKeys.get("r1");
  const resign = (r, privateKey = key) => { const { sig, ...rest } = r; return { ...rest, sig: signB64u(privateKey, signedBytes(rest)) }; };
  const built = await buildReports({ query: q, responder_id: "r1", bit: 1, privateKey: key, now: p.clock.t });
  const [ra] = built.reports;
  const cases = [
    [{ ...ra, input_share: { ...ra.input_share, measurementShare: ["7"] } }, "MALFORMED_SHARE"],
    [{ ...ra, input_share: built.reports[1].input_share }, "MALFORMED_SHARE"], // helper share sent to leader
    [{ ...ra, input_share: { ...ra.input_share, blind: { $b64u: "AAAA" } } }, "MALFORMED_SHARE"],
    [{ ...ra, nonce: "AAAA" }, "MALFORMED_SHARE"],
    [{ ...ra, public_share: "AA" }, "MALFORMED_REPORT"],
    [{ ...ra, report_id: "XYZ" }, "MALFORMED_REPORT"],
    [{ ...ra, extra: 1 }, "MALFORMED_REPORT"],
    [{ ...ra, responder_id: "r99" }, "UNKNOWN_RESPONDER"],
    [{ ...ra, query_id: "00000000-0000-4000-8000-000000000000" }, "UNKNOWN_QUERY"],
  ];
  for (const [r, code] of cases) assert.equal((await p.submit("tally-a", resign(r))).code, code, code);
  assert.equal((await p.submit("tally-a", { ...ra, sig: ra.sig.slice(0, -4) + "AAAA" })).code, "BAD_SIGNATURE");
  assert.equal((await p.submit("tally-a", resign(ra, p.responderKeys.get("r2")))).code, "BAD_SIGNATURE");
  assert.equal((await p.submit("tally-a", null)).code, "MALFORMED_REPORT");

  // A well-formed share of the invalid value 2 (a responder trying to vote twice) passes
  // submit but fails the Prio proof on both tallies; it is dropped and counted.
  const field = vdaf.flp.field;
  for (const [rid, bit] of [["r2", 1], ["r3", 1], ["r4", 0], ["r5", 0], ["r6", 0], ["r7", 1]]) await p.answer(q, rid, bit);
  const evil = await buildReports({ query: q, responder_id: "r1", bit: 0, privateKey: key, now: p.clock.t });
  const lead = evil.reports[0];
  const m = (BigInt(lead.input_share.measurementShare[0]) + 2n) % field.modulus;
  lead.input_share.measurementShare = [m.toString()];
  lead.input_share.wireMeasurementShare = { $b64u: Buffer.from(field.encode([m])).toString("base64url") };
  assert.equal((await p.submit("tally-a", resign(lead))).ok, true);
  assert.equal((await p.submit("tally-b", evil.reports[1])).ok, true);
  const rs = await waitReleased(q.query_id);
  assert.equal(rs[0].submitted, 6);
  assert.equal(rs[0].rejected, 1);
  const c = await combineResults(rs, { tallyKeys: tallyKeys(), expectedQueryHash: queryHash(q), k: 3 });
  assert.equal(c.count, 3);
});

test("query rules: schema, budget, id conflict, idempotent open", async () => {
  const bad = await p.askerCall("tally-a", "neighbor_open_query", { query: { ...makeQuery(), field: "free text" } });
  assert.equal(bad.code, "INVALID_QUERY");
  const q = makeQuery({ asker: "http://asker-budget.neighbor.localhost:8700" });
  const o1 = await p.askerCall("tally-a", "neighbor_open_query", { query: q });
  assert.deepEqual(await p.askerCall("tally-a", "neighbor_open_query", { query: q }), o1);
  assert.equal((await p.askerCall("tally-a", "neighbor_open_query", { query: { ...q, baseline_hours: 24 } })).code, "QUERY_ID_CONFLICT");
  assert.equal((await p.askerCall("tally-a", "neighbor_open_query", { query: makeQuery({ asker: q.asker }) })).code, "QUERY_BUDGET");
  assert.equal((await p.askerCall("tally-a", "neighbor_open_query", { query: makeQuery({ asker: q.asker, deviation: "null_rate" }) })).ok, true);
  // the budget is keyed on issued_at: a query 25 h later is allowed again
  assert.equal((await p.askerCall("tally-a", "neighbor_open_query", { query: makeQuery({ asker: q.asker, issued_at: "2026-12-16T10:14:27Z" }) })).ok, true);
});

test("browser boundary: CORS for the asker only, neighbor_submit_share hidden from browsers, internal endpoints locked", async () => {
  const url = p.urls["tally-a"];
  const pre = await fetch(`${url}/mcp`, { method: "OPTIONS", headers: { Origin: ASKER, "Access-Control-Request-Method": "POST" } });
  assert.equal(pre.headers.get("access-control-allow-origin"), ASKER);
  assert.match(pre.headers.get("access-control-expose-headers"), /Mcp-Session-Id/);
  const evil = await fetch(`${url}/mcp`, { method: "POST", headers: { Origin: "null", "content-type": "application/json" }, body: "{}" });
  assert.equal(evil.status, 403);
  // another site may ask, but only in its own name
  const other = "http://other-asker.neighbor.localhost:8700";
  const openAs = async (origin, query) => (await (await fetch(`${url}/mcp`, { method: "POST", headers: { Origin: origin, "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "neighbor_open_query", arguments: { query } } }) })).json()).result.structuredContent;
  assert.equal((await openAs(other, makeQuery({ asker: ASKER }))).code, "ASKER_ORIGIN_MISMATCH");
  assert.equal((await openAs(other, makeQuery({ asker: other }))).ok, true);
  const list = await fetch(`${url}/mcp`, { method: "POST", headers: { Origin: ASKER, "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
  const names = (await list.json()).result.tools.map((t) => t.name).sort();
  assert.deepEqual(names, ["neighbor_get_result", "neighbor_open_query"]);
  const call = await fetch(`${url}/mcp`, { method: "POST", headers: { Origin: ASKER, "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "neighbor_submit_share", arguments: { report: {} } } }) });
  assert.ok((await call.json()).error);
  const wk = await (await fetch(`${url}/.well-known/neighbor.json`)).json();
  assert.equal(wk.id, "tally-a");
  assert.equal(wk.signing_key, p.a.wellKnown.signing_key);
  const hb = p.urls["tally-b"];
  const noTok = await fetch(`${hb}/internal/prep`, { method: "POST", body: "{}" });
  assert.equal(noTok.status, 401);
  const fromBrowser = await fetch(`${hb}/internal/prep`, { method: "POST", headers: { Origin: ASKER }, body: "{}" });
  assert.equal(fromBrowser.status, 404);
  const badHost = await new Promise((resolve, reject) => {
    const u = new URL(url);
    http.get({ host: u.hostname, port: u.port, path: "/.well-known/neighbor.json", headers: { Host: "attacker.example" } },
      (res) => { res.resume(); resolve(res.statusCode); }).on("error", reject);
  });
  assert.equal(badHost, 421); // DNS-rebinding guard
  const proxied = await new Promise((resolve, reject) => {
    const u = new URL(url);
    http.get({ host: u.hostname, port: u.port, path: "/.well-known/neighbor.json", headers: { Host: "tally-a.neighbor.localhost:8731" } },
      (res) => { res.resume(); resolve(res.statusCode); }).on("error", reject);
  });
  assert.equal(proxied, 200); // the public cohort host:port, as a front proxy forwards it
});
