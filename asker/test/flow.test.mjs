// End-to-end asker flow against the contract stubs, in Node (no browser, no LLM).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { startStubs } from "../dev/stubs.mjs";
import { Ledger } from "../public/js/lib/ledger.js";
import { AskerFlow } from "../public/js/lib/flow.js";
import { buildQuery } from "../public/js/lib/query.js";
import { testCohort } from "./helpers.mjs";
import { combineResults as verifyResults } from "../../tally/lib/verify-result.mjs";

const sha = (s) => createHash("sha256").update(s).digest("hex");

async function setup(opts = {}, consentFn) {
  const cohort = testCohort(0);
  const query = buildQuery({ field: "notional", deviation: "unit_shift", baseline_hours: 72, since: "2026-12-15T02:00:00Z" },
    { now: new Date("2026-12-15T09:14:27Z"), asker: cohort.asker.origin });
  const stubs = await startStubs({ cohort, ...opts });
  const ledger = new Ledger();
  const asked = [];
  const flow = new AskerFlow({
    cohort, ledger, verifyResults, pollMs: 20, writeTimeoutMs: opts.writeTimeoutMs || 3000,
    consent: async (req) => { asked.push(req); return consentFn ? consentFn(req) : "approved-once"; },
  });
  return { cohort, stubs, ledger, flow, query, asked };
}

test("demo scenario: count 4 of 7, filing allowed, v2.3.0 likely cause, incident filed once", async () => {
  const { stubs, ledger, flow, query, asked } = await setup();
  try {
    await flow.openQuery(query);
    const receipts = await flow.askResponders();
    assert.equal(receipts.length, 7);
    for (const r of receipts) {
      assert.equal(r.status, "submitted");
      assert.deepEqual(r.leaks, [], "receipt carries no bit, salt or share");
      assert.ok(r.hash_ok);
    }
    const count = await flow.getCount();
    assert.deepEqual([count.status, count.count, count.submitted, count.filing_allowed], ["released", 4, 7, true]);
    const cl = await flow.readChangelog({ firstAnomalyAt: "2026-12-15T02:10:00Z" });
    assert.equal(cl.likely.entry.version, "2.3.0");
    assert.equal(cl.likely.lead_minutes, 5);
    const draft = flow.draftFiling();
    assert.match(draft.args.idempotency_key, /^[0-9a-f-]{36}$/);
    assert.equal(draft.destination, flow.cohort.vendor.origin + "/mcp");
    const filed = await flow.fileIncident();
    assert.equal(filed.status, "filed");
    assert.equal(filed.result.affected_count, 4);
    assert.equal(filed.result.replayed, false);
    // irreversible consent card carried destination, args and key
    const card = asked.find((a) => a.irreversible);
    assert.equal(card.destination, draft.destination);
    assert.equal(card.idempotency_key, draft.args.idempotency_key);
    // manual re-send with the same key replays rather than filing twice
    const again = await flow.fileIncident();
    assert.equal(again.result.replayed, true);
    assert.equal(stubs.incidents.size, 1);

    // Ledger completeness: every request the stub origins received has exactly one ledger
    // entry with the same bytes and hash, and vice versa.
    assert.equal(ledger.entries.length, stubs.log.length);
    const got = stubs.log.map((l) => sha(l.body)).sort();
    const led = ledger.entries.map((e) => e.sha256).sort();
    assert.deepEqual(led, got);
    for (const e of ledger.entries) {
      assert.equal(e.sha256, sha(e.body));
      assert.equal(e.bytes, Buffer.byteLength(e.body));
      assert.ok(e.consent && e.consent.startsWith("approved"), `entry ${e.seq} has consent`);
      assert.notEqual(e.response_summary, "pending");
    }
    // Discovery is in the ledger for each contacted origin.
    for (const r of flow.cohort.responders) {
      const purposes = ledger.entries.filter((e) => e.origin === r.origin).map((e) => e.purpose);
      assert.deepEqual(purposes, ["discovery: initialize", "discovery: initialized", "discovery: tools/list", "neighbor_answer_query"]);
    }
    assert.equal(count.signatures_verified, true);
    assert.equal(ledger.entries.filter((e) => e.purpose === "public key (GET well-known)").length, 2);
    // No outbound byte carries the asker's own monitor data.
    assert.ok(!ledger.entries.some((e) => e.body.includes("observed_ratio")));
  } finally { await stubs.close(); }
});

test("declined responders are skipped and sent nothing; below n_min the count is withheld", async () => {
  const declined = new Set(["r1", "r2", "r3"]);
  const { stubs, ledger, flow, query, cohort } = await setup({ closeMs: 300 }, (req) => {
    const r = cohort.responders.find((x) => x.origin === req.origin);
    return r && declined.has(r.id) ? "declined" : "approved-always";
  });
  try {
    await flow.openQuery(query);
    const receipts = await flow.askResponders();
    assert.equal(receipts.filter((r) => r.status === "declined").length, 3);
    for (const id of declined) {
      const o = cohort.responders.find((x) => x.id === id).origin;
      assert.equal(ledger.entries.filter((e) => e.origin === o).length, 0);
      assert.equal(stubs.log.filter((l) => l.server === id).length, 0);
    }
    const count = await flow.getCount();
    assert.equal(count.status, "withheld");
    assert.throws(() => flow.draftFiling(), /at least k/);
  } finally { await stubs.close(); }
});

test("filing timeout is shown as unknown outcome, never retried automatically", async () => {
  const { stubs, ledger, flow, query } = await setup({ vendorDelayMs: 1500, writeTimeoutMs: 300 });
  try {
    await flow.openQuery(query); await flow.askResponders(); await flow.getCount();
    await flow.readChangelog({ firstAnomalyAt: "2026-12-15T02:10:00Z" });
    const draft = flow.draftFiling();
    const res = await flow.fileIncident();
    assert.equal(res.status, "unknown");
    assert.match(res.reason, /unknown/i);
    await new Promise((r) => setTimeout(r, 1700)); // let the slow vendor finish
    const sends = ledger.entries.filter((e) => e.purpose === "file_joint_incident");
    assert.equal(sends.length, 1, "exactly one write attempt");
    assert.match(sends[0].response_summary, /outcome unknown/);
    // The vendor did create it; a manual re-send with the same key returns it as replayed.
    assert.equal(stubs.incidents.size, 1);
    const again = await flow.fileIncident();
    assert.equal(again.status, "filed");
    assert.equal(again.result.replayed, true);
    assert.equal(JSON.parse(ledger.entries.filter((e) => e.purpose === "file_joint_incident")[1].body).params.arguments.idempotency_key, draft.args.idempotency_key);
  } finally { await stubs.close(); }
});

test("dropped connection on the write is also unknown outcome", async () => {
  const { stubs, flow, query } = await setup({ vendorDrop: true });
  try {
    await flow.openQuery(query); await flow.askResponders(); await flow.getCount();
    await flow.readChangelog({ firstAnomalyAt: "2026-12-15T02:10:00Z" });
    flow.draftFiling();
    assert.equal((await flow.fileIncident()).status, "unknown");
  } finally { await stubs.close(); }
});

test("declining the irreversible card sends nothing", async () => {
  const { stubs, ledger, flow, query } = await setup({}, (req) => (req.irreversible ? "declined" : "approved-always"));
  try {
    await flow.openQuery(query); await flow.askResponders(); await flow.getCount();
    await flow.readChangelog({ firstAnomalyAt: "2026-12-15T02:10:00Z" });
    flow.draftFiling();
    assert.equal((await flow.fileIncident()).status, "cancelled");
    assert.equal(ledger.entries.filter((e) => e.purpose === "file_joint_incident").length, 0);
  } finally { await stubs.close(); }
});

test("partial, failed and already-answered receipts are reported as such", async () => {
  const { stubs, ledger, flow, query } = await setup({ tallyDown: { r6: ["tally-a", "tally-b"], r7: ["tally-b"] }, closeMs: 300 });
  try {
    await flow.openQuery(query);
    const first = await flow.askResponders();
    const by = Object.fromEntries(first.map((r) => [r.responder, r]));
    assert.equal(by.r6.status, "failed");
    assert.equal(by.r7.status, "partial");
    assert.deepEqual(by.r7.acked, ["tally-a"]);
    assert.equal(by.r1.status, "submitted");
    assert.match(ledger.entries.find((e) => e.origin === flow.cohort.responders[5].origin && e.purpose === "neighbor_answer_query").response_summary, /failed \(no tally acknowledged\)/);
    // Asking again with the same query_id: every responder returns its original receipt.
    const second = await flow.askResponders();
    for (const r of second) { assert.equal(r.replayed, true); assert.equal(r.status, by[r.responder].status); assert.deepEqual(r.leaks, []); }
    assert.ok(ledger.entries.some((e) => /already answered; original receipt returned/.test(e.response_summary)));
  } finally { await stubs.close(); }
});

test("after an unknown outcome the vendor's incident page is read through the ledger", async () => {
  const { stubs, ledger, flow, query } = await setup({ vendorDrop: true });
  try {
    await flow.openQuery(query); await flow.askResponders(); await flow.getCount();
    await flow.readChangelog({ firstAnomalyAt: "2026-12-15T02:10:00Z" });
    flow.draftFiling();
    assert.equal((await flow.fileIncident()).status, "unknown");
    const chk = await flow.checkIncidentPage();
    assert.match(chk.found.incident_id, /^QMD-INC-/);
    const e = ledger.last();
    assert.equal(e.method, "GET"); assert.equal(e.body, ""); assert.match(e.url, /incidents\.json\?query_id=/);
    assert.equal(ledger.entries.length, stubs.log.length);
  } finally { await stubs.close(); }
});

test("a tally result with a bad signature stops the flow before any count is shown", async () => {
  const { stubs, flow, query } = await setup();
  try {
    await flow.openQuery(query); await flow.askResponders();
    flow.tallyKeys = { "tally-a": Buffer.alloc(32, 7).toString("base64url"), "tally-b": Buffer.alloc(32, 7).toString("base64url") };
    await assert.rejects(flow.getCount(), /BAD_SIGNATURE/);
    assert.equal(flow.count, undefined);
  } finally { await stubs.close(); }
});

test("a network error on discovery is re-sent once (both in the ledger); a write is never re-sent", async () => {
  const { Ledger: L } = await import("../public/js/lib/ledger.js");
  const { LedgerMcpClient } = await import("../public/js/lib/mcp.js");
  let calls = 0;
  const flaky = async (url, init) => { calls++; if (calls === 1) throw new TypeError("Failed to fetch"); return new Response(JSON.stringify({ jsonrpc: "2.0", id: JSON.parse(init.body).id, result: { tools: [] } }), { headers: { "Content-Type": "application/json" } }); };
  const ledger = new L({ fetchImpl: flaky });
  const c = new LedgerMcpClient({ url: "http://127.0.0.1:9/mcp", ledger });
  c.initialized = true;
  await c.discover("approved-once");
  assert.equal(ledger.entries.length, 2);
  assert.match(ledger.entries[1].purpose, /re-sent 1: read only/);
  calls = 0;
  const ledger2 = new L({ fetchImpl: flaky });
  const w = new LedgerMcpClient({ url: "http://127.0.0.1:9/mcp", ledger: ledger2 });
  w.initialized = true; w.tools = [];
  await assert.rejects(w.call("file_joint_incident", {}), /outcome unknown/);
  assert.equal(ledger2.entries.length, 1);
});
