// Tally A (leader) and tally B (helper) as Workers on local workerd (wrangler dev, no
// Cloudflare account), both real, in one process: share submit, replay protection, the
// minimum cohort (withheld below n_min, closed by the Durable Object alarm), the query
// budget, leader + helper aggregate shares combining to the right count (4 of 7) with the
// prep exchange over the TALLY_B service binding, the link token on the helper's TallyLink
// entrypoint, state surviving a restart mid-query, and a local CPU check of the prep steps.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { spawnSync } from "node:child_process";
import { createPrivateKey, randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { HOSTING_DIR, REPO_ROOT, loadHostingConfig, hostedOrigin } from "../lib/config.mjs";
import { startWranglerDev } from "./wrangler-dev.mjs";
import { specAvailable } from "../../kit/site/spec.mjs";
import { buildReports } from "../../tally/lib/report.mjs";
import { combineResults } from "../../tally/lib/verify-result.mjs";
import { queryHash, signedBytes } from "../../tally/lib/codec.mjs";
import { publicKeyB64u, signB64u, verifyB64u } from "../../tally/lib/sign.mjs";

const SKIP = !existsSync(path.join(HOSTING_DIR, "node_modules/wrangler/package.json"))
  ? "wrangler not installed (run npm --prefix hosting ci)"
  : !specAvailable() ? "spec checkout not found (set NEIGHBOR_SPEC_DIR)" : false;

const WINDOW_S = 20;       // short query window for the test (NEIGHBOR_QUERY_WINDOW_SECONDS); production is 180
const CPU_BUDGET_MS = 10;  // free-plan CPU cap per request
const cfg = loadHostingConfig();
const ORIGIN = { a: hostedOrigin(cfg, "tally-a"), b: hostedOrigin(cfg, "tally-b") };
const cohort = JSON.parse(readFileSync(path.join(REPO_ROOT, "kit/contract/cohort.json"), "utf8"));
const demo = JSON.parse(readFileSync(path.join(REPO_ROOT, "kit/contract/examples/valid/01_demo_notional_unit_shift.json"), "utf8"));
const DEMO_BITS = { r1: 1, r2: 1, r3: 1, r4: 1, r5: 0, r6: 0, r7: 0 }; // 4 of 7

const tmp = mkdtempSync(path.join(tmpdir(), "neighbor-tally-workerd-"));
const keyDir = path.join(tmp, "keys");
const persist = path.join(tmp, "state");
let dev;
let configs;
const responderKey = (rid) => createPrivateKey({ key: Buffer.from(readFileSync(path.join(keyDir, `${rid}.ed25519.pkcs8.b64u`), "utf8").trim(), "base64url"), format: "der", type: "pkcs8" });
const tallyPublic = (id) => publicKeyB64u(createPrivateKey({ key: Buffer.from(readFileSync(path.join(keyDir, `${id}.ed25519.pkcs8.b64u`), "utf8").trim(), "base64url"), format: "der", type: "pkcs8" }));
const linkToken = () => readFileSync(path.join(keyDir, "tally-link-token.b64u"), "utf8").trim();
const tallyKeys = () => ({ "tally-a": tallyPublic("tally-a"), "tally-b": tallyPublic("tally-b") });
const makeQuery = (asker, over = {}) => ({ ...demo, query_id: randomUUID(), asker, ...over });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function rpc(t, method, params, { origin } = {}) {
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };
  if (origin) headers.origin = origin;
  const resp = await fetch(`${dev.base}/${t}/mcp`, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: randomUUID(), method, params }) });
  return { resp, json: await resp.json() };
}
const call = async (t, name, args, opts) => (await rpc(t, "tools/call", { name, arguments: args }, opts)).json.result.structuredContent;
const open = (q) => Promise.all(["a", "b"].map((t) => call(t, "neighbor_open_query", { query: q }, { origin: q.asker })));
const results = (qid, origin) => Promise.all(["a", "b"].map((t) => call(t, "neighbor_get_result", { query_id: qid }, { origin })));
const submit = (t, report) => call(t, "neighbor_submit_share", { report }); // server-to-server: no Origin
async function answer(q, rid, bit) {
  const built = await buildReports({ query: q, responder_id: rid, bit, privateKey: responderKey(rid) });
  return { built, ackA: await submit("a", built.reports[0]), ackB: await submit("b", built.reports[1]) };
}
/** Poll tally B only: B gets a result only when the leader finalizes, so this shows the leader closed on its own. */
async function waitHelperClosed(qid, origin, ms) {
  const deadline = Date.now() + ms;
  for (;;) {
    const rb = await call("b", "neighbor_get_result", { query_id: qid }, { origin });
    if (rb.status !== "open") return rb;
    if (Date.now() > deadline) throw new Error(`helper still open after ${ms} ms: ${JSON.stringify(rb)}`);
    await sleep(250);
  }
}

function frontConfig() {
  const file = path.join(tmp, "front.wrangler.json");
  writeFileSync(file, JSON.stringify({
    name: "neighbor-test-tally-front", main: path.join(HOSTING_DIR, "test/fixtures/tally-front.mjs"),
    compatibility_date: cfg.compatibility_date, vars: { ORIGIN_A: ORIGIN.a, ORIGIN_B: ORIGIN.b },
    services: [
      { binding: "TALLY_A", service: "neighbor-tally-a" },
      { binding: "TALLY_B", service: "neighbor-tally-b" },
      { binding: "TALLY_B_LINK", service: "neighbor-tally-b", entrypoint: "TallyLink" },
    ],
  }));
  return file;
}

function withTestVars(id) {
  const file = path.join(HOSTING_DIR, "dist", id, "wrangler.json");
  const c = JSON.parse(readFileSync(file, "utf8"));
  c.vars = { ...c.vars, NEIGHBOR_QUERY_WINDOW_SECONDS: String(WINDOW_S), NEIGHBOR_LOG_TIMINGS: "1" };
  writeFileSync(file, JSON.stringify(c, null, 2));
  return file;
}

before(async () => {
  if (SKIP) return;
  for (const id of ["tally-b", "tally-a"]) {
    const b = spawnSync(process.execPath, [path.join(HOSTING_DIR, "build.mjs"), id, "--dev-keys"], { env: { ...process.env, NEIGHBOR_HOSTING_KEY_DIR: keyDir }, encoding: "utf8" });
    assert.equal(b.status, 0, b.stderr);
  }
  configs = [frontConfig(), withTestVars("tally-a"), withTestVars("tally-b")];
  dev = await startWranglerDev({ configs, persistTo: persist });
});
after(async () => { await dev?.stop(); });

// Opened first: it runs out its window while the other tests run, and is checked near the end.
let fewQuery;
test("below n_min, part 1: open and 4 submit (the window runs out while the other tests run)", { skip: SKIP }, async () => {
  fewQuery = makeQuery("https://asker-few.example");
  const [oa, ob] = await open(fewQuery);
  assert.deepEqual([oa.ok, ob.ok, oa.n_min, oa.k, oa.cohort_size], [true, true, 5, 3, 7]);
  for (const rid of ["r1", "r2", "r3", "r4"]) {
    const { ackA, ackB } = await answer(fewQuery, rid, 1);
    assert.equal(ackA.ok, true, JSON.stringify(ackA));
    assert.equal(ackB.ok, true, JSON.stringify(ackB));
  }
  const [ra] = await results(fewQuery.query_id, fewQuery.asker);
  assert.deepEqual([ra.status, ra.submitted, ra.cohort_size], ["open", 4, 7]);
});

test("well-known: keys come from the Worker secrets; roles leader/helper", { skip: SKIP }, async () => {
  for (const [t, id, role] of [["a", "tally-a", "leader"], ["b", "tally-b", "helper"]]) {
    const r = await fetch(`${dev.base}/${t}/.well-known/neighbor.json`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("access-control-allow-origin"), "*");
    const wk = await r.json();
    assert.deepEqual([wk.id, wk.vdaf_role, wk.origin, wk.n_min, wk.k], [id, role, hostedOrigin(cfg, id), 5, 3]);
    assert.equal(wk.signing_key, tallyPublic(id));
  }
});

test("honest demo: 7 submit (4 yes), leader closes over TALLY_B, shares combine to 4 of 7", { skip: SKIP }, async () => {
  const q = makeQuery("https://asker-demo.example");
  await open(q);
  for (const [rid, bit] of Object.entries(DEMO_BITS)) {
    const { ackA, ackB, built } = await answer(q, rid, bit);
    assert.equal(ackA.ok, true, JSON.stringify(ackA));
    assert.equal(ackB.ok, true, JSON.stringify(ackB));
    assert.equal(ackA.report_id, built.report_id);
    const { ack_sig, ...ack } = ackA;
    assert.ok(verifyB64u(tallyPublic("tally-a"), Buffer.from(JSON.stringify(ack)), ack_sig), "ack signed by tally-a");
  }
  // All 7 in: the leader's alarm closes without anyone asking it (the helper only learns by finalize).
  const rb = await waitHelperClosed(q.query_id, q.asker, 10_000);
  assert.equal(rb.status, "released");
  const [ra, rb2] = await results(q.query_id, q.asker);
  assert.deepEqual(rb2, rb);
  assert.deepEqual([ra.status, ra.submitted, ra.rejected, ra.query_hash], ["released", 7, 0, queryHash(q)]);
  const c = await combineResults([ra, rb], { tallyKeys: tallyKeys(), expectedQueryHash: queryHash(q), k: cohort.k });
  assert.deepEqual(c, { ok: true, count: 4, submitted: 7, rejected: 0, filing_allowed: true });
  // too late now
  assert.equal((await answer(q, "r1", 1)).ackA.code, "QUERY_CLOSED");
});

test("responder interface: initialize, notifications/initialized, neighbor_submit_share with the session -> {ok, tally, report_id, ack_sig}", { skip: SKIP }, async () => {
  const q = makeQuery("https://asker-iface.example");
  await open(q);
  const built = await buildReports({ query: q, responder_id: "r2", bit: 1, privateKey: responderKey("r2") });
  for (const [t, id, i] of [["a", "tally-a", 0], ["b", "tally-b", 1]]) {
    const post = (body, session) => fetch(`${dev.base}/${t}/mcp`, { method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(session ? { "mcp-session-id": session } : {}) },
      body: JSON.stringify(body), signal: AbortSignal.timeout(5000) });
    const init = await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "r2", version: "0" } } });
    assert.equal(init.status, 200);
    const session = init.headers.get("mcp-session-id");
    assert.ok(session);
    assert.equal((await post({ jsonrpc: "2.0", method: "notifications/initialized" }, session)).status, 202);
    const res = await (await post({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "neighbor_submit_share", arguments: { report: built.reports[i] } } }, session)).json();
    const ack = res.result.structuredContent;
    assert.deepEqual([ack.ok, ack.tally, ack.report_id, typeof ack.ack_sig], [true, id, built.report_id, "string"]);
  }
});

test("replay protection: retry gets the same ack, a changed vote is DUPLICATE, a re-signed reuse is REPLAY", { skip: SKIP }, async () => {
  const q = makeQuery("https://asker-dup.example");
  await open(q);
  const first = await answer(q, "r3", 1);
  assert.equal(first.ackA.ok, true);
  assert.deepEqual(await submit("a", first.built.reports[0]), first.ackA);
  assert.deepEqual(await submit("b", first.built.reports[1]), first.ackB);
  const second = await answer(q, "r3", 0);
  assert.equal(second.ackA.code, "DUPLICATE");
  assert.equal(second.ackB.code, "DUPLICATE");
  const q2 = makeQuery("https://asker-dup2.example");
  await open(q2);
  const moved = { ...first.built.reports[0], query_id: q2.query_id, query_hash: queryHash(q2) };
  assert.equal((await submit("a", moved)).code, "BAD_SIGNATURE");
  const r = { ...moved, responder_id: "r4" };
  r.sig = signB64u(responderKey("r4"), signedBytes(r));
  assert.equal((await submit("a", r)).code, "REPLAY");
  // a key that is not the pinned responder key does not verify
  const forged = { ...(await buildReports({ query: q2, responder_id: "r5", bit: 1, privateKey: responderKey("r6") })).reports[0] };
  assert.equal((await submit("a", forged)).code, "BAD_SIGNATURE");
});

test("query rules: budget, id conflict, idempotent open, origin binding, no submit from browsers", { skip: SKIP }, async () => {
  const q = makeQuery("https://asker-budget.example");
  const [o1] = await open(q);
  assert.equal(o1.ok, true);
  assert.deepEqual(await call("a", "neighbor_open_query", { query: q }, { origin: q.asker }), o1);
  assert.equal((await call("a", "neighbor_open_query", { query: { ...q, baseline_hours: 24 } }, { origin: q.asker })).code, "QUERY_ID_CONFLICT");
  assert.equal((await call("a", "neighbor_open_query", { query: makeQuery(q.asker) }, { origin: q.asker })).code, "QUERY_BUDGET");
  assert.equal((await call("a", "neighbor_open_query", { query: makeQuery(q.asker, { field: "free text" }) }, { origin: q.asker })).code, "INVALID_QUERY");
  assert.equal((await call("a", "neighbor_open_query", { query: makeQuery("https://someone-else.example") }, { origin: q.asker })).code, "ASKER_ORIGIN_MISMATCH");
  const list = await rpc("a", "tools/list", {}, { origin: q.asker });
  assert.deepEqual(list.json.result.tools.map((t) => t.name).sort(), ["neighbor_get_result", "neighbor_open_query"]);
  assert.equal(list.resp.headers.get("access-control-allow-origin"), q.asker);
  assert.match(list.resp.headers.get("access-control-expose-headers"), /Mcp-Session-Id/);
  assert.ok((await rpc("a", "tools/call", { name: "neighbor_submit_share", arguments: { report: {} } }, { origin: q.asker })).json.error);
  const bad = await fetch(`${dev.base}/a/mcp`, { method: "POST", headers: { origin: "null", "content-type": "application/json" }, body: "{}" });
  assert.equal(bad.status, 403);
});

test("helper prep exchange: only on the TallyLink entrypoint, and only with the link token", { skip: SKIP }, async () => {
  const body = JSON.stringify({ query_id: randomUUID(), report_id: "0000000000000000", leader_prep_share: "AA" });
  // the public URL never routes /internal/*
  assert.equal((await fetch(`${dev.base}/b/internal/prep`, { method: "POST", headers: { authorization: `Bearer ${linkToken()}` }, body })).status, 404);
  // through the binding: no token, wrong token -> 401; a browser -> 404
  assert.equal((await fetch(`${dev.base}/b-link/internal/prep`, { method: "POST", body })).status, 401);
  assert.equal((await fetch(`${dev.base}/b-link/internal/prep`, { method: "POST", headers: { authorization: "Bearer not-the-token" }, body })).status, 401);
  assert.equal((await fetch(`${dev.base}/b-link/internal/prep`, { method: "POST", headers: { origin: ORIGIN.a, authorization: `Bearer ${linkToken()}` }, body })).status, 404);
  // with the token the helper answers (an unknown query here)
  const ok = await fetch(`${dev.base}/b-link/internal/prep`, { method: "POST", headers: { authorization: `Bearer ${linkToken()}`, "content-type": "application/json" }, body });
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).code, "UNKNOWN_QUERY");
  // the entrypoint exposes nothing else
  assert.equal((await fetch(`${dev.base}/b-link/mcp`, { method: "POST", body: "{}" })).status, 404);
  // the leader has no prep endpoints at all
  assert.equal((await fetch(`${dev.base}/a/internal/prep`, { method: "POST", headers: { authorization: `Bearer ${linkToken()}` }, body })).status, 404);
});

test("below n_min result (alarm-closed, nobody asked the leader)", { skip: SKIP }, async () => {
  const rb = await waitHelperClosed(fewQuery.query_id, fewQuery.asker, (WINDOW_S + 15) * 1000);
  assert.deepEqual(rb, { ok: true, status: "withheld", submitted: 4, n_min: 5 });
  const [ra] = await results(fewQuery.query_id, fewQuery.asker);
  assert.deepEqual(ra, { ok: true, status: "withheld", submitted: 4, n_min: 5 });
  assert.equal((await answer(fewQuery, "r5", 0)).ackA.code, "QUERY_CLOSED");
});

test("CPU check: each prep step well under the 10 ms free-plan cap (local workerd timings)", { skip: SKIP }, async () => {
  const rows = [...dev.log().matchAll(/neighbor-timing (\{[^\n]*\})/g)].map((m) => JSON.parse(m[1]));
  const steps = new Set(rows.map((r) => r.step));
  for (const s of ["leader_prep_init", "leader_prep_combine", "leader_prep_finish", "helper_prep_init", "helper_prep_combine"]) assert.ok(steps.has(s), `timing for ${s}`);
  const worst = Math.max(...rows.map((r) => r.ms));
  console.log(`# prep steps timed: ${rows.length}, worst ${worst.toFixed(3)} ms`);
  // Local workerd timings are wall-clock with a coarse clock; on a loaded box single steps read 5-6 ms.
  // The real CPU check runs on the live service (wrangler tail cpuTime, docs/hosting-cloudflare.md W6:
  // max 3 ms per alarm on 8 Dec 2026), so this local check only guards against blowing the cap itself.
  for (const r of rows) assert.ok(r.ms < CPU_BUDGET_MS, `${r.tally} ${r.step} took ${r.ms} ms`);
});

test("restart: state, budget, duplicates and a half-filled query survive; the count is still right", { skip: SKIP }, async () => {
  const q = makeQuery("https://asker-restart.example");
  await open(q);
  for (const rid of ["r1", "r2", "r3"]) assert.equal((await answer(q, rid, DEMO_BITS[rid])).ackA.ok, true);
  const before = await results(fewQuery.query_id, fewQuery.asker);
  await dev.stop();
  dev = await startWranglerDev({ configs, persistTo: persist });
  // closed results come back identical (same signatures)
  assert.deepEqual(await results(fewQuery.query_id, fewQuery.asker), before);
  // budget and duplicates are remembered
  assert.equal((await call("a", "neighbor_open_query", { query: makeQuery(q.asker) }, { origin: q.asker })).code, "QUERY_BUDGET");
  assert.equal((await answer(q, "r1", 0)).ackA.code, "DUPLICATE");
  for (const rid of ["r4", "r5", "r6", "r7"]) {
    const { ackA, ackB } = await answer(q, rid, DEMO_BITS[rid]);
    assert.equal(ackA.ok, true, JSON.stringify(ackA));
    assert.equal(ackB.ok, true, JSON.stringify(ackB));
  }
  const rb = await waitHelperClosed(q.query_id, q.asker, 10_000);
  const [ra] = await results(q.query_id, q.asker);
  const c = await combineResults([ra, rb], { tallyKeys: tallyKeys(), expectedQueryHash: queryHash(q), k: cohort.k });
  assert.deepEqual(c, { ok: true, count: 4, submitted: 7, rejected: 0, filing_allowed: true });
});
