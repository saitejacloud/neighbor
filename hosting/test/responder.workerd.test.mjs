// W1: a responder Worker (r1; r2..r7 share the template) on local workerd (wrangler dev, no
// Cloudflare account): landing page and static files, the well-known key from the secret,
// MCP over CORS, neighbor_answer_query delivering one share to each stub tally over the service
// bindings, answer-once replay on Durable Object storage, also across a restart.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { spawnSync } from "node:child_process";
import { createPrivateKey, createPublicKey, randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { HOSTING_DIR, loadHostingConfig, hostedOrigin, workerName } from "../lib/config.mjs";
import { startWranglerDev } from "./wrangler-dev.mjs";
import { specAvailable } from "../../kit/site/spec.mjs";
import { verifyObject, queryHash } from "../../responder/src/canonical.mjs";

const SKIP = !existsSync(path.join(HOSTING_DIR, "node_modules/wrangler/package.json"))
  ? "wrangler not installed (run npm --prefix hosting ci)"
  : !specAvailable() ? "spec checkout not found (set NEIGHBOR_SPEC_DIR)" : false;

const cfg = loadHostingConfig();
const ID = "r1";
const ASKER = hostedOrigin(cfg, "asker");
const SELF = hostedOrigin(cfg, ID);
const tmp = mkdtempSync(path.join(tmpdir(), "neighbor-responder-workerd-"));
const keyDir = path.join(tmp, "keys");
const persist = path.join(tmp, "state");
let dev;
let configs;

const query = (over = {}) => ({
  schema: "neighbor-query/0.1", query_id: randomUUID(), feed_id: "quillon.fx_spot.5m",
  field: "notional", deviation: "unit_shift", since: "2026-12-15T02:00:00Z", baseline_hours: 72,
  issued_at: "2026-12-15T09:14:27Z", asker: ASKER, ...over,
});

function stubConfig(id) {
  const file = path.join(tmp, `${id}.wrangler.json`);
  writeFileSync(file, JSON.stringify({ name: workerName(cfg, id), main: path.join(HOSTING_DIR, "test/fixtures/stub-tally.mjs"), compatibility_date: cfg.compatibility_date, vars: { TALLY_ID: id, SIGNING_KEY: "unused" } }));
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
const publicKey = () => {
  const der = Buffer.from(readFileSync(path.join(keyDir, `${ID}.ed25519.pkcs8.b64u`), "utf8").trim(), "base64url");
  return createPublicKey(createPrivateKey({ key: der, format: "der", type: "pkcs8" })).export({ format: "jwk" }).x;
};

before(async () => {
  if (SKIP) return;
  const b = spawnSync(process.execPath, [path.join(HOSTING_DIR, "build.mjs"), ID, "--dev-keys"], { env: { ...process.env, NEIGHBOR_HOSTING_KEY_DIR: keyDir }, encoding: "utf8" });
  assert.equal(b.status, 0, b.stderr);
  configs = [path.join(HOSTING_DIR, `dist/${ID}/wrangler.json`), stubConfig("tally-a"), stubConfig("tally-b")];
  dev = await startWranglerDev({ configs, persistTo: persist });
});
after(async () => { await dev?.stop(); });

test("static and landing: / is the responder's own page with its strict CSP; assistant page and agent files are assets", { skip: SKIP }, async () => {
  const home = await fetch(`${dev.base}/`);
  assert.equal(home.status, 200);
  const html = await home.text();
  assert.match(html, /neighbor responder/);
  assert.ok(html.includes(`${SELF}/mcp`));
  assert.match(home.headers.get("content-security-policy"), /^default-src 'none'/);
  assert.equal((await fetch(`${dev.base}/assistant.html`)).status, 200);
  const manifest = await fetch(`${dev.base}/agent-manifest.json`);
  assert.equal(manifest.headers.get("access-control-allow-origin"), "*");
  assert.ok((await manifest.text()).includes(SELF));
  assert.equal((await fetch(`${dev.base}/.dev.vars`)).status, 404);
});

test("well-known file carries the public half of the NEIGHBOR_SIGNING_KEY secret", { skip: SKIP }, async () => {
  const wk = await fetch(`${dev.base}/.well-known/neighbor.json`);
  assert.equal(wk.headers.get("access-control-allow-origin"), "*");
  assert.deepEqual(await wk.json(), { schema: "neighbor-wellknown/0.1", id: ID, role: "responder", origin: SELF, signing_key: publicKey() });
});

test("MCP CORS: the hosted asker gets Mcp-Session-Id exposed; a foreign origin is refused", { skip: SKIP }, async () => {
  const pre = await fetch(`${dev.base}/mcp`, { method: "OPTIONS", headers: { origin: ASKER, "access-control-request-method": "POST" } });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get("access-control-allow-origin"), ASKER);
  const init = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "0" } });
  assert.match(init.resp.headers.get("mcp-session-id"), /^[0-9a-f-]{36}$/);
  assert.equal(init.resp.headers.get("access-control-expose-headers"), "Mcp-Session-Id");
  const list = await rpc("tools/list", {}, { session: "any-session-id" });
  assert.deepEqual(list.json.result.tools.map((t) => t.name), ["neighbor_describe", "neighbor_answer_query"]);
  const d = await call("neighbor_describe", {});
  assert.deepEqual([d.responder_id, d.signing_key, d.tallies], [ID, publicKey(), [hostedOrigin(cfg, "tally-a"), hostedOrigin(cfg, "tally-b")]]);
  const foreign = await fetch(`${dev.base}/mcp`, { method: "POST", headers: { origin: "https://evil.example", "content-type": "application/json" }, body: "{}" });
  assert.equal(foreign.status, 403);
});

test("neighbor_answer_query: both tallies acknowledge over the bindings; replay returns the same receipt; a changed question or bad query is refused", { skip: SKIP }, async () => {
  const q = query();
  const r = await call("neighbor_answer_query", { query: q });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.status, "submitted");
  assert.deepEqual(r.tallies.map((t) => [t.tally, t.ack_sig]), [["tally-a", "stub-tally-a"], ["tally-b", "stub-tally-b"]]);
  assert.equal(r.query_hash, queryHash(q).toString("hex"));
  assert.ok(verifyObject(r, publicKey()), "receipt signed with the secret key");
  assert.equal(r.bit, undefined, "the answer itself never leaves");
  const again = await call("neighbor_answer_query", { query: q });
  assert.equal(again.code, "ALREADY_ANSWERED");
  assert.deepEqual(again.receipt, r);
  const changed = await call("neighbor_answer_query", { query: { ...q, field: "rate" } });
  assert.equal(changed.code, "ALREADY_ANSWERED");
  assert.equal(changed.receipt, undefined);
  const bad = await call("neighbor_answer_query", { query: { ...query(), deviation: "nope" } });
  assert.equal(bad.code, "INVALID_QUERY");
  assert.match(bad.reason, /neighbor-query\/0\.1: \/deviation/);
  writeFileSync(path.join(tmp, "answered.json"), JSON.stringify({ q, r }));
});

test("the answer log survives a restart (Durable Object storage): replay gives the original receipt", { skip: SKIP }, async () => {
  const { q, r } = JSON.parse(readFileSync(path.join(tmp, "answered.json"), "utf8"));
  await dev.stop();
  dev = await startWranglerDev({ configs, persistTo: persist });
  const again = await call("neighbor_answer_query", { query: q });
  assert.equal(again.code, "ALREADY_ANSWERED");
  assert.deepEqual(again.receipt, r);
});
