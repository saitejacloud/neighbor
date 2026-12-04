import { test } from "node:test";
import assert from "node:assert/strict";
import { startResponderServer, toolList } from "../src/mcp-server.mjs";
import { startStubTally, tallyCount } from "./helpers/stub-tally.mjs";
import { DEMO_QUERY, makeResponder, cohort } from "./helpers/fixtures.mjs";

const ASKER = cohort.asker.origin;

async function rpc(base, method, params, { id = 1, headers = {} } = {}) {
  const r = await fetch(`${base}/mcp`, {
    method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18", ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", ...(id === null ? {} : { id }), method, params }),
  });
  return r;
}

async function boot(id, urls) {
  const responder = makeResponder(id, urls);
  const h = await startResponderServer(responder, { port: 0 });
  return { responder, base: `http://127.0.0.1:${h.port}`, close: h.close };
}

test("initialize, notifications/initialized, tools/list: two tools with effect labels", async () => {
  const s = await boot("r1", {});
  try {
    const init = await rpc(s.base, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } }, { headers: { origin: ASKER } });
    assert.equal(init.status, 200);
    assert.ok(init.headers.get("mcp-session-id"));
    assert.equal(init.headers.get("access-control-allow-origin"), ASKER);
    assert.equal(init.headers.get("access-control-expose-headers"), "Mcp-Session-Id");
    const body = await init.json();
    assert.equal(body.result.protocolVersion, "2025-06-18");
    assert.ok(body.result.capabilities.tools);
    const note = await rpc(s.base, "notifications/initialized", {}, { id: null });
    assert.equal(note.status, 202);
    const list = await (await rpc(s.base, "tools/list", {}, { id: 2 })).json();
    const tools = Object.fromEntries(list.result.tools.map((t) => [t.name, t]));
    assert.deepEqual(Object.keys(tools).sort(), ["neighbor_answer_query", "neighbor_describe"]);
    assert.equal(tools.neighbor_describe._meta.effect, "read");
    assert.equal(tools.neighbor_answer_query._meta.effect, "write");
    assert.equal(tools.neighbor_answer_query.inputSchema.properties.query.properties.schema.const, "neighbor-query/0.1");
    assert.deepEqual(toolList().map((t) => t.name), ["neighbor_describe", "neighbor_answer_query"]);
  } finally { await s.close(); }
});

test("tools/call: text content and structuredContent hold the same JSON", async () => {
  const s = await boot("r3", {});
  try {
    const r = await (await rpc(s.base, "tools/call", { name: "neighbor_describe", arguments: {} })).json();
    assert.equal(r.result.content.length, 1);
    assert.equal(r.result.content[0].type, "text");
    assert.deepEqual(JSON.parse(r.result.content[0].text), r.result.structuredContent);
    assert.equal(r.result.structuredContent.responder_id, "r3");
  } finally { await s.close(); }
});

test("full flow over HTTP: 7 responder servers, 2 stub tallies, browser-style CORS, count 4", async () => {
  const a = await startStubTally("tally-a");
  const b = await startStubTally("tally-b");
  const urls = { "tally-a": a.url, "tally-b": b.url };
  const servers = [];
  try {
    for (const id of ["r1", "r2", "r3", "r4", "r5", "r6", "r7"]) servers.push(await boot(id, urls));
    for (const s of servers) {
      const pre = await fetch(`${s.base}/mcp`, { method: "OPTIONS", headers: { origin: ASKER, "access-control-request-method": "POST", "access-control-request-headers": "content-type,mcp-session-id" } });
      assert.equal(pre.status, 204);
      assert.equal(pre.headers.get("access-control-allow-origin"), ASKER);
      assert.match(pre.headers.get("access-control-allow-headers"), /mcp-session-id/);
      const out = await (await rpc(s.base, "tools/call", { name: "neighbor_answer_query", arguments: { query: DEMO_QUERY } }, { headers: { origin: ASKER } })).json();
      const receipt = out.result.structuredContent;
      assert.equal(receipt.status, "submitted");
      assert.equal(receipt.responder_id, s.responder.config.id);
    }
    assert.deepEqual(await tallyCount(a, b, DEMO_QUERY.query_id), { count: 4, submitted: 7, rejected: 0 });
  } finally { for (const s of servers) await s.close(); await a.close(); await b.close(); }
});

test("a refusal is returned as a normal result with ok:false and a code", async () => {
  const s = await boot("r1", {});
  try {
    const out = await (await rpc(s.base, "tools/call", { name: "neighbor_answer_query", arguments: { query: { ...DEMO_QUERY, field: "x" } } })).json();
    assert.equal(out.result.structuredContent.ok, false);
    assert.equal(out.result.structuredContent.code, "INVALID_QUERY");
    assert.ok(!out.result.isError);
  } finally { await s.close(); }
});

test("an internal failure is a JSON-RPC error that does not echo internals", async () => {
  const responder = makeResponder("r1", {});
  responder.answerQuery = async () => { throw new Error("secret /home/path detail"); };
  const h = await startResponderServer(responder, { port: 0 });
  try {
    const r = await rpc(`http://127.0.0.1:${h.port}`, "tools/call", { name: "neighbor_answer_query", arguments: { query: DEMO_QUERY } });
    const text = await r.text();
    assert.ok(JSON.parse(text).error);
    assert.ok(!text.includes("secret"));
  } finally { await h.close(); }
});

test("unknown tool, unknown method, bad JSON, batches, wrong verb", async () => {
  const s = await boot("r1", {});
  try {
    assert.equal((await (await rpc(s.base, "tools/call", { name: "neighbor_get_result", arguments: {} })).json()).error.code, -32602);
    assert.equal((await (await rpc(s.base, "resources/list", {})).json()).error.code, -32601);
    const bad = await fetch(`${s.base}/mcp`, { method: "POST", body: "{nope" });
    assert.equal(bad.status, 400);
    const batch = await fetch(`${s.base}/mcp`, { method: "POST", body: "[]" });
    assert.equal(batch.status, 400);
    const get = await fetch(`${s.base}/mcp`);
    assert.equal(get.status, 405);
  } finally { await s.close(); }
});

test("origins: other browser origins and other Host names are refused", async () => {
  const s = await boot("r1", {});
  try {
    const evil = await rpc(s.base, "tools/list", {}, { headers: { origin: "http://evil.example" } });
    assert.equal(evil.status, 403);
    assert.equal(evil.headers.get("access-control-allow-origin"), null);
    const pre = await fetch(`${s.base}/mcp`, { method: "OPTIONS", headers: { origin: "http://evil.example" } });
    assert.equal(pre.status, 403);
    const port = new URL(s.base).port;
    const rebound = await new Promise((resolve) => {
      import("node:http").then(({ request }) => {
        const q = request({ host: "127.0.0.1", port, path: "/mcp", method: "POST", headers: { host: "attacker.example" } }, (res) => resolve(res.statusCode));
        q.end("{}");
      });
    });
    assert.equal(rebound, 421);
    const ok = await rpc(s.base, "tools/list", {}); // no Origin header: server-to-server
    assert.equal(ok.status, 200);
  } finally { await s.close(); }
});

test("/.well-known/neighbor.json publishes the public key and no private data", async () => {
  const s = await boot("r2", {});
  try {
    const r = await fetch(`${s.base}/.well-known/neighbor.json`);
    const j = await r.json();
    assert.equal(j.id, "r2");
    assert.equal(j.signing_key, s.responder.publicKey);
    assert.equal(j.role, "responder");
    assert.equal(j.origin, "http://r2.neighbor.localhost:8712");
    assert.equal(j.schema, "neighbor-wellknown/0.1");
    assert.deepEqual(Object.keys(j), ["schema", "id", "role", "origin", "signing_key"]);
    assert.equal(r.headers.get("access-control-allow-origin"), "*");
    assert.equal((await fetch(`${s.base}/nope`)).status, 404);
  } finally { await s.close(); }
});

test("landing page: company name, no script, strict CSP, and no private data", async () => {
  const s = await boot("r4", {});
  try {
    const r = await fetch(`${s.base}/`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-type"), /text\/html/);
    assert.match(r.headers.get("content-security-policy"), /default-src 'none'/);
    const html = await r.text();
    assert.match(html, /Emberlow Home/);
    assert.ok(!/<script/i.test(html));
    for (const word of ["m-notional-unit", "fired_at", "observed", "salt"]) assert.ok(!html.includes(word));
  } finally { await s.close(); }
});

test("binds only to 127.0.0.1", async () => {
  const s = await boot("r1", {});
  try {
    const ifaces = (await import("node:os")).networkInterfaces();
    const other = Object.values(ifaces).flat().find((i) => i && !i.internal && i.family === "IPv4");
    if (other) await assert.rejects(fetch(`http://${other.address}:${new URL(s.base).port}/.well-known/neighbor.json`, { signal: AbortSignal.timeout(1000) }));
  } finally { await s.close(); }
});

test("sessions are stateless: a call with an unknown or missing Mcp-Session-Id is served", async () => {
  const s = await boot("r2", {});
  try {
    for (const headers of [{ "mcp-session-id": "not-issued-by-this-server" }, {}]) {
      const r = await rpc(s.base, "tools/list", {}, { id: 7, headers });
      assert.equal(r.status, 200);
      assert.equal((await r.json()).result.tools.length, 2);
    }
  } finally { await s.close(); }
});
