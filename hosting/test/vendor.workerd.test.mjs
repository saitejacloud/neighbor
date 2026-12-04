// The vendor Worker on local workerd (wrangler dev, no Cloudflare account): static files and
// headers, the well-known key from the Worker secret, MCP over CORS with Mcp-Session-Id,
// the three tools, and file_joint_incident idempotency and replay on Durable Object storage,
// including across a restart. Tally keys come through the service bindings (stub tallies).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { spawnSync } from "node:child_process";
import { createPrivateKey, createPublicKey, randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { HOSTING_DIR, loadHostingConfig, hostedOrigin, workerName } from "../lib/config.mjs";
import { startWranglerDev } from "./wrangler-dev.mjs";
import { makeArgs, makeQuery, makeTally } from "../../vendor/test/helpers.mjs";
import { specAvailable } from "../../kit/site/spec.mjs";

// Needs wrangler (npm --prefix hosting ci) and the spec checkout (NEIGHBOR_SPEC_DIR) to build the bundle.
const SKIP = !existsSync(path.join(HOSTING_DIR, "node_modules/wrangler/package.json"))
  ? "wrangler not installed (run npm --prefix hosting ci)"
  : !specAvailable() ? "spec checkout not found (set NEIGHBOR_SPEC_DIR)" : false;

const cfg = loadHostingConfig();
const ASKER = hostedOrigin(cfg, "asker");
const VENDOR = hostedOrigin(cfg, "vendor");
const tmp = mkdtempSync(path.join(tmpdir(), "neighbor-vendor-workerd-"));
const keyDir = path.join(tmp, "keys");
const persist = path.join(tmp, "state");
const tallies = [makeTally("tally-a"), makeTally("tally-b")];
let dev;
let configs;

function stubConfig(t) {
  const file = path.join(tmp, `${t.id}.wrangler.json`);
  writeFileSync(file, JSON.stringify({
    name: workerName(cfg, t.id), main: path.join(HOSTING_DIR, "test/fixtures/stub-tally.mjs"),
    compatibility_date: cfg.compatibility_date, vars: { TALLY_ID: t.id, SIGNING_KEY: t.signing_key },
  }));
  return file;
}

async function rpc(method, params, { origin = ASKER, session } = {}) {
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };
  if (origin) headers.origin = origin;
  if (session) headers["mcp-session-id"] = session;
  const resp = await fetch(`${dev.base}/mcp`, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: randomUUID(), method, params }) });
  return { resp, json: await resp.json() };
}
const call = async (name, args, opts) => (await rpc("tools/call", { name, arguments: args }, opts)).json.result.structuredContent;
const hostedArgs = (over = {}) => makeArgs({ tallies, query: makeQuery({ asker: ASKER }), ...over });

before(async () => {
  if (SKIP) return;
  const b = spawnSync(process.execPath, [path.join(HOSTING_DIR, "build.mjs"), "vendor", "--dev-keys"], { env: { ...process.env, NEIGHBOR_HOSTING_KEY_DIR: keyDir }, encoding: "utf8" });
  assert.equal(b.status, 0, b.stderr);
  configs = [path.join(HOSTING_DIR, "dist/vendor/wrangler.json"), ...tallies.map(stubConfig)];
  dev = await startWranglerDev({ configs, persistTo: persist });
});
after(async () => { await dev?.stop(); });

test("static: vendor pages, public agent files with CORS *, runtime CSP, no local origins", { skip: SKIP }, async () => {
  const home = await fetch(`${dev.base}/`);
  assert.equal(home.status, 200);
  assert.match(await home.text(), /Quillon Market Data/);
  assert.match(home.headers.get("content-security-policy"), /connect-src 'self' https:/);
  const manifest = await fetch(`${dev.base}/agent-manifest.json`);
  assert.equal(manifest.headers.get("access-control-allow-origin"), "*");
  const text = await manifest.text();
  assert.ok(text.includes(VENDOR) && !/neighbor\.localhost/.test(text));
  assert.equal((await fetch(`${dev.base}/assistant.html`)).status, 200);
  assert.equal((await fetch(`${dev.base}/changelog`)).status, 200);
  const sw = await fetch(`${dev.base}/runtime/sandbox-worker.js`);
  assert.equal(sw.status, 200);
  assert.equal(sw.headers.get("content-security-policy"), "default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'");
  assert.equal((await fetch(`${dev.base}/_test/fault`)).status, 404, "fault control is never routed when hosted");
  assert.equal((await fetch(`${dev.base}/.dev.vars`)).status, 404);
});

test("well-known file carries the public half of the NEIGHBOR_SIGNING_KEY secret", { skip: SKIP }, async () => {
  const wk = await (await fetch(`${dev.base}/.well-known/neighbor.json`)).json();
  const der = Buffer.from(readFileSync(path.join(keyDir, "vendor.ed25519.pkcs8.b64u"), "utf8").trim(), "base64url");
  const x = createPublicKey(createPrivateKey({ key: der, format: "der", type: "pkcs8" })).export({ format: "jwk" }).x;
  assert.deepEqual([wk.id, wk.origin, wk.signing_key], ["vendor", VENDOR, x]);
});

test("MCP: preflight and initialize expose Mcp-Session-Id to the hosted asker origin; three tools", { skip: SKIP }, async () => {
  const pre = await fetch(`${dev.base}/mcp`, { method: "OPTIONS", headers: { origin: ASKER, "access-control-request-method": "POST", "access-control-request-headers": "content-type, mcp-session-id" } });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get("access-control-allow-origin"), ASKER);
  assert.match(pre.headers.get("access-control-allow-headers"), /mcp-session-id/);
  const init = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "0" } });
  assert.equal(init.resp.status, 200);
  const sid = init.resp.headers.get("mcp-session-id");
  assert.match(sid, /^[0-9a-f-]{36}$/);
  assert.equal(init.resp.headers.get("access-control-expose-headers"), "Mcp-Session-Id");
  const list = await rpc("tools/list", {}, { session: sid });
  assert.deepEqual(list.json.result.tools.map((t) => t.name), ["vendor_status", "vendor_read_changelog", "file_joint_incident"]);
  assert.equal((await call("vendor_status", { feed_id: "quillon.fx_spot.5m" })).status, "operational");
  const log = await call("vendor_read_changelog", { feed_id: "quillon.fx_spot.5m", since: "2026-12-14T00:00:00Z" });
  assert.ok(log.entries.some((e) => e.version === "2.3.0"));
});

test("file_joint_incident: files once, replays the same result, refuses a changed retry, a second key and a foreign origin", { skip: SKIP }, async () => {
  const args = hostedArgs();
  const first = await call("file_joint_incident", args);
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(first.replayed, false);
  assert.equal(first.affected_count, 4);
  const again = await call("file_joint_incident", args);
  assert.deepEqual([again.ok, again.replayed, again.incident_id], [true, true, first.incident_id]);
  const changed = await call("file_joint_incident", { ...args, likely_cause_version: "2.2.4" });
  assert.equal(changed.code, "IDEMPOTENCY_CONFLICT");
  const otherKey = await call("file_joint_incident", { ...args, idempotency_key: randomUUID() });
  assert.equal(otherKey.code, "ALREADY_FILED");
  const foreign = await call("file_joint_incident", hostedArgs(), { origin: "https://evil.example" });
  assert.equal(foreign.code, "ORIGIN_NOT_ALLOWED");
  const pub = await (await fetch(`${dev.base}/incidents.json?query_id=${args.query.query_id}`)).json();
  assert.equal(pub.incidents.length, 1);
  assert.equal(pub.test_mode, false);
  writeFileSync(path.join(tmp, "filed.json"), JSON.stringify({ args, incident_id: first.incident_id }));
});

test("the stored incident and its idempotency key survive a restart (Durable Object storage)", { skip: SKIP }, async () => {
  const { args, incident_id } = JSON.parse(readFileSync(path.join(tmp, "filed.json"), "utf8"));
  await dev.stop();
  dev = await startWranglerDev({ configs, persistTo: persist });
  const replay = await call("file_joint_incident", args);
  assert.deepEqual([replay.ok, replay.replayed, replay.incident_id], [true, true, incident_id]);
  const fresh = await call("file_joint_incident", hostedArgs());
  assert.equal(fresh.ok, true);
  assert.notEqual(fresh.incident_id, incident_id, "ids keep counting from the stored state");
});
