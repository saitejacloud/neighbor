// Tests for the shared site kit: MCP server behaviour over HTTP, CORS, origin and host
// guards, and that every generated bundle passes the spec's build_network.mjs --check.
import assert from "node:assert/strict";
import { test } from "node:test";
import { startSite } from "../site-server.mjs";
import { listSites, loadCohort } from "../cohort.mjs";
import { generateOne } from "../generate.mjs";
import { specAvailable, SPEC_COMMIT } from "../spec.mjs";
import { buildHello } from "../examples/hello/build.mjs";
import { startHello } from "../examples/hello/server.mjs";

const SITE = { id: "t1", role: "test", name: "Test", origin: "http://t1.neighbor.localhost:8799", port: 0 };
const ASKER = "http://asker.neighbor.localhost:8700";

const tools = [
  { name: "public_read", description: "r", effect: "read", inputSchema: { type: "object", properties: { x: { type: "integer" } }, required: ["x"], additionalProperties: false }, handler: async ({ x }) => ({ ok: true, x }) },
  { name: "server_only", description: "s", effect: "write", exposure: "server", handler: async () => ({ ok: true, secret: "s2s" }) },
  { name: "refuses", description: "f", effect: "write", handler: async () => ({ ok: false, reason: "No.", code: "NOPE" }) },
  { name: "throws", description: "t", effect: "irreversible", handler: async () => { throw new Error("boom"); } },
];

async function rpc(base, method, params, { origin, session } = {}) {
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" };
  if (origin) headers.origin = origin;
  if (session) headers["mcp-session-id"] = session;
  const r = await fetch(`${base}/mcp`, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const text = await r.text();
  return { status: r.status, headers: r.headers, body: text ? JSON.parse(text) : null };
}

test("MCP over HTTP: session id, CORS exposing Mcp-Session-Id, results with structuredContent", async (t) => {
  const s = await startSite({ site: SITE, port: 0, tools, mcpOrigins: [ASKER], publicDir: "/nonexistent", quiet: true });
  t.after(() => s.close());
  const init = await rpc(s.url, "initialize", { protocolVersion: "2025-06-18" }, { origin: ASKER });
  assert.equal(init.status, 200);
  assert.equal(init.body.result.protocolVersion, "2025-06-18");
  const sid = init.headers.get("mcp-session-id");
  assert.match(sid, /^[0-9a-f-]{36}$/);
  assert.equal(init.headers.get("access-control-allow-origin"), ASKER);
  assert.equal(init.headers.get("access-control-expose-headers"), "Mcp-Session-Id");
  const call = await rpc(s.url, "tools/call", { name: "public_read", arguments: { x: 7 } }, { origin: ASKER, session: sid });
  assert.deepEqual(call.body.result.structuredContent, { ok: true, x: 7 });
  assert.deepEqual(JSON.parse(call.body.result.content[0].text), { ok: true, x: 7 });
  const bad = await rpc(s.url, "tools/call", { name: "public_read", arguments: { x: "no" } }, { origin: ASKER });
  assert.equal(bad.body.result.structuredContent.code, "BAD_INPUT");
  const refused = await rpc(s.url, "tools/call", { name: "refuses", arguments: {} }, { origin: ASKER });
  assert.deepEqual(refused.body.result.structuredContent, { ok: false, reason: "No.", code: "NOPE" });
  const thrown = await rpc(s.url, "tools/call", { name: "throws", arguments: {} }, { origin: ASKER });
  assert.equal(thrown.status, 500, "a thrown handler is an unknown outcome, never a success");
});

test("server-only tools are hidden from and refused for browser callers", async (t) => {
  const s = await startSite({ site: SITE, port: 0, tools, mcpOrigins: [ASKER], publicDir: "/nonexistent", quiet: true });
  t.after(() => s.close());
  const browserList = await rpc(s.url, "tools/list", {}, { origin: ASKER });
  const names = browserList.body.result.tools.map((x) => x.name);
  assert.ok(!names.includes("server_only"));
  assert.equal(browserList.body.result.tools.find((x) => x.name === "throws").annotations.destructiveHint, true);
  const browserCall = await rpc(s.url, "tools/call", { name: "server_only", arguments: {} }, { origin: ASKER });
  assert.equal(browserCall.body.error.code, -32602);
  const serverCall = await rpc(s.url, "tools/call", { name: "server_only", arguments: {} });
  assert.equal(serverCall.body.result.structuredContent.secret, "s2s");
});

test("a denied origin gets 403 with no CORS grant; preflight too", async (t) => {
  const s = await startSite({ site: SITE, port: 0, tools, mcpOrigins: [ASKER], publicDir: "/nonexistent", quiet: true });
  t.after(() => s.close());
  const denied = await rpc(s.url, "initialize", {}, { origin: "http://evil.example" });
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get("access-control-allow-origin"), null);
  const pre = await fetch(`${s.url}/mcp`, { method: "OPTIONS", headers: { origin: "http://evil.example", "access-control-request-method": "POST" } });
  assert.equal(pre.status, 403);
  const okPre = await fetch(`${s.url}/mcp`, { method: "OPTIONS", headers: { origin: ASKER, "access-control-request-method": "POST", "access-control-request-headers": "content-type, mcp-session-id" } });
  assert.equal(okPre.status, 204);
  assert.match(okPre.headers.get("access-control-allow-headers"), /mcp-session-id/);
});

test("an unexpected Host header is refused (DNS rebinding guard)", async (t) => {
  const s = await startSite({ site: SITE, port: 0, tools, publicDir: "/nonexistent", quiet: true });
  t.after(() => s.close());
  const http = await import("node:http");
  const status = await new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port: s.port, path: "/agent-manifest.json", headers: { host: "rebind.example" } }, (res) => { res.resume(); resolve(res.statusCode); }).on("error", reject);
  });
  assert.equal(status, 421);
});

test("hello site: public artifacts carry ACAO *, private paths do not, runtime is mounted", async (t) => {
  const s = await startHello({ port: 0, quiet: true });
  t.after(() => s.close());
  for (const p of ["/agent-manifest.json", "/hello_neighbor.network.json", "/links.json", "/agent-mcp.json", "/.well-known/nsdeploy.json"]) {
    const r = await fetch(`${s.url}${p}`);
    assert.equal(r.status, 200, p);
    assert.equal(r.headers.get("access-control-allow-origin"), "*", p);
    assert.equal(r.headers.get("access-control-allow-credentials"), null, p);
  }
  const page = await fetch(`${s.url}/`);
  assert.equal(page.headers.get("access-control-allow-origin"), null);
  assert.match(page.headers.get("content-security-policy"), /default-src 'self'/);
  assert.equal((await fetch(`${s.url}/runtime/index.js`)).status, 200);
  assert.equal((await fetch(`${s.url}/runtime/sandbox-worker.js`)).headers.get("content-security-policy").startsWith("default-src 'none'"), true);
  assert.equal((await fetch(`${s.url}/../package.json`)).status, 404);
});

const NEEDS_SPEC = specAvailable() ? false : `needs the agentic-web spec checkout at ${SPEC_COMMIT} (set NEIGHBOR_SPEC_DIR or clone it next to this repo; see docs/spec-pin.md)`;

test("hello site bundle passes the spec's build_network.mjs --check", { skip: NEEDS_SPEC }, async () => {
  const r = await buildHello({ check: true });
  assert.deepEqual(r.problems, []);
  assert.equal(r.build.status, 0, r.build.stdout);
  assert.doesNotMatch(r.build.stdout, /WARNING/);
});

test("all 11 cohort bundles are up to date and pass build_network.mjs --check with zero warnings", { skip: NEEDS_SPEC }, async () => {
  const cohort = loadCohort();
  for (const site of listSites(cohort)) {
    const r = await generateOne(site, { check: true, cohort });
    assert.deepEqual(r.problems, [], site.id);
    assert.equal(r.build.status, 0, `${site.id}: ${r.build.stdout}`);
    assert.doesNotMatch(r.build.stdout, /^WARNING:/m, `${site.id} has build warnings`);
  }
});
