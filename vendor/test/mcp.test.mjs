import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { boot, SITE_DIR } from "./helpers.mjs";

test("MCP handshake, tool list with effect labels, session id header exposed", async () => {
  const s = await boot();
  try {
    const { resp, json } = await s.client.rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "0" } }, { headers: { origin: "http://asker.neighbor.localhost:8700" } });
    assert.equal(json.result.protocolVersion, "2025-06-18");
    assert.ok(resp.headers.get("mcp-session-id"));
    assert.equal(resp.headers.get("access-control-expose-headers"), "Mcp-Session-Id");
    assert.equal(resp.headers.get("access-control-allow-origin"), "http://asker.neighbor.localhost:8700");
    const note = await fetch(`${s.base}/mcp`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) });
    assert.equal(note.status, 202);
    const { json: list } = await s.client.rpc("tools/list", {});
    const effects = Object.fromEntries(list.result.tools.map((t) => [t.name, t.effect]));
    assert.deepEqual(effects, { vendor_status: "read", vendor_read_changelog: "read", file_joint_incident: "irreversible" });
    for (const t of list.result.tools) assert.equal(t.inputSchema.type, "object");
  } finally { await s.close(); }
});

test("preflight allows the MCP headers; other origins get * for reads", async () => {
  const s = await boot();
  try {
    const pre = await fetch(`${s.base}/mcp`, { method: "OPTIONS", headers: { origin: "http://elsewhere.example", "access-control-request-method": "POST" } });
    assert.equal(pre.status, 204);
    assert.match(pre.headers.get("access-control-allow-headers"), /mcp-session-id/);
    assert.equal(pre.headers.get("access-control-allow-origin"), "*");
  } finally { await s.close(); }
});

test("vendor_status is green and checked_at comes from the clock", async () => {
  const s = await boot();
  try {
    const out = await s.client.call("vendor_status", { feed_id: "quillon.fx_spot.5m" });
    assert.deepEqual(out, { ok: true, feed_id: "quillon.fx_spot.5m", status: "operational", checked_at: "2026-12-15T09:00:00Z" });
    const bad = await s.client.call("vendor_status", { feed_id: "other" });
    assert.equal(bad.ok, false); assert.equal(bad.code, "UNKNOWN_FEED");
  } finally { await s.close(); }
});

test("changelog: v2.3.0 entry is raw, exact, and first; older entries exist", async () => {
  const s = await boot();
  try {
    const out = await s.client.call("vendor_read_changelog", { feed_id: "quillon.fx_spot.5m", since: "2026-12-14T00:00:00Z", until: "2026-12-15T12:00:00Z" });
    assert.equal(out.ok, true);
    assert.deepEqual(out.entries, [{
      version: "2.3.0", released_at: "2026-12-15T02:05:00Z", title: "Notional reporting harmonised",
      body_markdown: "Notional values are now reported in base currency units for consistency across products.", fields: ["notional"],
    }]);
    const wide = await s.client.call("vendor_read_changelog", { feed_id: "quillon.fx_spot.5m", since: "2026-12-10T00:00:00Z" }); // until defaults to +7d
    assert.equal(wide.entries[0].version, "2.3.0");
    const older = await s.client.call("vendor_read_changelog", { feed_id: "quillon.fx_spot.5m", since: "2026-10-18T00:00:00Z", until: "2026-10-25T00:00:00Z" });
    assert.deepEqual(older.entries.map((e) => e.version), ["2.2.0"]);
    const none = await s.client.call("vendor_read_changelog", { feed_id: "quillon.fx_spot.5m", since: "2026-12-15T02:05:01Z", until: "2026-12-15T03:00:00Z" });
    assert.deepEqual(none.entries, []);
    const edge = await s.client.call("vendor_read_changelog", { feed_id: "quillon.fx_spot.5m", since: "2026-12-15T02:05:00Z", until: "2026-12-15T02:05:00Z" });
    assert.equal(edge.entries.length, 1, "bounds are inclusive");
  } finally { await s.close(); }
});

test("changelog refusals", async () => {
  const s = await boot();
  try {
    const f = "quillon.fx_spot.5m";
    assert.equal((await s.client.call("vendor_read_changelog", { feed_id: f, since: "yesterday" })).code, "BAD_RANGE");
    assert.equal((await s.client.call("vendor_read_changelog", { feed_id: f, since: "2026-12-15T00:00:00Z", until: "2026-12-14T00:00:00Z" })).code, "BAD_RANGE");
    assert.equal((await s.client.call("vendor_read_changelog", { feed_id: f, since: "2026-12-01T00:00:00Z", until: "2026-12-09T00:00:00Z" })).code, "SPAN_TOO_LONG");
    assert.equal((await s.client.call("vendor_read_changelog", { feed_id: "x", since: "2026-12-01T00:00:00Z" })).code, "UNKNOWN_FEED");
    const e = await s.client.call("nope", {});
    assert.equal(e.error.code, -32602);
  } finally { await s.close(); }
});

test("pages and JSON endpoints", async () => {
  const s = await boot();
  try {
    for (const p of ["/", "/changelog", "/incidents"]) {
      const r = await fetch(s.base + p);
      assert.equal(r.status, 200); assert.match(r.headers.get("content-type"), /text\/html/);
    }
    const idx = await (await fetch(s.base + "/")).text();
    assert.match(idx, /Quillon Market Data/); assert.match(idx, /fictional/);
    assert.equal((await fetch(s.base + "/vendor.js")).status, 200);
    assert.equal((await fetch(s.base + "/../package.json")).status, 404);
    assert.equal((await fetch(s.base + "/%2e%2e/package.json")).status, 404);
    const wk = await (await fetch(s.base + "/.well-known/neighbor.json")).json();
    assert.equal(wk.id, "vendor"); assert.equal(wk.role, "vendor"); assert.ok(wk.signing_key);
    const cl = await (await fetch(s.base + "/changelog.json")).json();
    assert.equal(cl.entries[0].released_at, "2026-12-15T02:05:00Z");
    assert.ok(cl.entries.length >= 4);
    const feed = await (await fetch(`${s.base}/feed/quillon.fx_spot.5m.json?from=2026-12-15T02:00:00Z&to=2026-12-15T02:10:00Z&pair=USDJPY`)).json();
    assert.equal(feed.records.length, 2);
    assert.equal(feed.records[1].schema_version, "2.3.0");
    assert.equal((await fetch(s.base + "/_test/fault")).status, 404, "no fault control outside test mode");
    assert.doesNotMatch(readFileSync(SITE_DIR + "/vendor.js", "utf8"), /innerHTML/);
  } finally { await s.close(); }
});
