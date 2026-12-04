import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { boot, makeArgs, makeTally } from "./helpers.mjs";
import { FaultMode } from "../src/fault.mjs";
import { tallyKeyFetcher } from "../src/tally-keys.mjs";
import { loadCohort } from "../src/node.mjs";

const file = (s, args, opts) => s.client.call("file_joint_incident", args, opts);
const fault = (s, body) => fetch(`${s.base}/_test/fault`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const landed = async (s, queryId) => (await (await fetch(`${s.base}/incidents.json?query_id=${queryId}`)).json()).incidents.length;

test("lose_response: the write lands, the caller sees an error (unknown outcome), same-key resend replays", async () => {
  const s = await boot({ testMode: true });
  try {
    assert.equal((await fault(s, { kind: "lose_response" })).status, 200);
    const args = makeArgs({ tallies: s.tallies });
    await assert.rejects(file(s, args), "the call fails with no JSON answer");
    assert.equal(await landed(s, args.query.query_id), 1, "the incident is on the public page");
    const resend = await file(s, args); // fault was one-shot
    assert.equal(resend.ok, true); assert.equal(resend.replayed, true); assert.equal(resend.incident_id, "QMD-INC-0001");
    assert.equal(s.vendor.store.incidents.length, 1);
  } finally { await s.close(); }
});

test("fail_before: nothing lands; same-key resend files it once", async () => {
  const s = await boot({ testMode: true });
  try {
    await fault(s, { kind: "fail_before" });
    const args = makeArgs({ tallies: s.tallies });
    await assert.rejects(file(s, args));
    assert.equal(await landed(s, args.query.query_id), 0);
    const resend = await file(s, args);
    assert.equal(resend.ok, true); assert.equal(resend.replayed, false);
    assert.equal(await landed(s, args.query.query_id), 1);
  } finally { await s.close(); }
});

test("delay: caller times out first, the write still lands, then replays", async () => {
  const s = await boot({ testMode: true });
  try {
    await fault(s, { kind: "delay", delay_ms: 1500 });
    const args = makeArgs({ tallies: s.tallies });
    const t0 = Date.now();
    await assert.rejects(file(s, args, { signal: AbortSignal.timeout(200) }), /timeout|abort/i);
    assert.ok(Date.now() - t0 < 1200, "the client gave up early");
    assert.equal(await landed(s, args.query.query_id), 1, "the write landed although the caller timed out");
    const resend = await file(s, args);
    assert.equal(resend.replayed, true);
  } finally { await s.close(); }
});

test("delay shorter than the caller's patience still answers normally", async () => {
  const s = await boot({ testMode: true });
  try {
    await fault(s, { kind: "delay", delay_ms: 150 });
    const out = await file(s, makeArgs({ tallies: s.tallies }), { signal: AbortSignal.timeout(3000) });
    assert.equal(out.ok, true); assert.equal(out.replayed, false);
  } finally { await s.close(); }
});

test("refusals are never faulted (nothing was written, so nothing is unknown); times counts uses", async () => {
  const s = await boot({ testMode: true });
  try {
    await fault(s, { kind: "lose_response", times: 2 });
    const bad = await file(s, makeArgs({ tallies: s.tallies, count: 1 }));
    assert.equal(bad.code, "BELOW_THRESHOLD");
    await assert.rejects(file(s, makeArgs({ tallies: s.tallies })));
    await assert.rejects(file(s, makeArgs({ tallies: s.tallies })));
    assert.equal((await file(s, makeArgs({ tallies: s.tallies }))).ok, true);
    assert.equal(s.vendor.store.incidents.length, 3);
  } finally { await s.close(); }
});

test("fault control: validated, clearable, never from a browser, read tools unaffected", async () => {
  const s = await boot({ testMode: true });
  try {
    assert.equal((await fault(s, { kind: "boom" })).status, 400);
    assert.equal((await fault(s, { kind: "delay", delay_ms: -5 })).status, 400);
    assert.equal((await fetch(`${s.base}/_test/fault`, { method: "POST", headers: { "content-type": "text/plain" }, body: "{}" })).status, 415);
    assert.equal((await fetch(`${s.base}/_test/fault`, { method: "POST", headers: { "content-type": "application/json", origin: "http://asker.neighbor.localhost:8700" }, body: JSON.stringify({ kind: "fail_before" }) })).status, 403);
    const pre = await fetch(`${s.base}/_test/fault`, { method: "OPTIONS", headers: { origin: "http://asker.neighbor.localhost:8700" } });
    assert.equal(pre.headers.get("access-control-allow-origin"), null, "no CORS on fault control");
    await fault(s, { kind: "fail_before", times: 5 });
    assert.equal((await s.client.call("vendor_status", { feed_id: "quillon.fx_spot.5m" })).status, "operational");
    assert.equal((await (await fetch(`${s.base}/_test/fault`)).json()).fault.kind, "fail_before");
    await fetch(`${s.base}/_test/fault`, { method: "DELETE" });
    assert.equal((await (await fetch(`${s.base}/_test/fault`)).json()).fault.kind, null);
    assert.equal((await file(s, makeArgs({ tallies: s.tallies }))).ok, true);
    assert.equal((await (await fetch(`${s.base}/incidents.json`)).json()).test_mode, true);
  } finally { await s.close(); }
});

test("FaultMode unit: one-shot and counted", () => {
  const f = new FaultMode();
  assert.equal(f.take(), null);
  f.set({ kind: "delay", delay_ms: 5, times: 2 });
  assert.equal(f.take().kind, "delay"); assert.equal(f.take().kind, "delay"); assert.equal(f.take(), null);
});

test("tallyKeyFetcher reads signing_key from a tally's well-known file", async () => {
  const t = makeTally("tally-a");
  let hits = 0;
  const stub = http.createServer((req, res) => {
    hits++;
    if (req.url === "/.well-known/neighbor.json") { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ schema: "neighbor-wellknown/0.1", id: "tally-a", role: "tally", origin: "x", signing_key: t.signing_key })); }
    else { res.writeHead(404); res.end(); }
  });
  await new Promise((r) => stub.listen(0, "127.0.0.1", r));
  try {
    const base = `http://127.0.0.1:${stub.address().port}`;
    const get = tallyKeyFetcher(loadCohort(), { baseUrls: { "tally-a": base, "tally-b": base } });
    assert.equal(await get("tally-a"), t.signing_key);
    await assert.rejects(get("tally-b"), "id mismatch is refused");
    await assert.rejects(get("nope"));
    assert.equal(hits, 2);
  } finally { await new Promise((r) => stub.close(r)); }
});

test("the vendor key is created once, kept in the key dir and reused", async () => {
  const { mkdtempSync, readFileSync, statSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const path = await import("node:path");
  const { loadOrCreateSigner } = await import("../src/node.mjs");
  const dir = mkdtempSync(path.join(tmpdir(), "neighbor-vendor-keys-"));
  const a = loadOrCreateSigner(dir);
  const b = loadOrCreateSigner(dir);
  assert.equal(a.publicKeyB64u, b.publicKeyB64u);
  assert.equal(statSync(path.join(dir, "vendor-ed25519.pem")).mode & 0o077, 0, "owner-only file");
  assert.match(readFileSync(path.join(dir, "vendor-ed25519.pem"), "utf8"), /BEGIN PRIVATE KEY/);
});
