// Per-visitor demo session tokens and routing (hosting/lib/demo-session.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import { mintToken, verifyToken, routeDemo, DEMO_HEADER } from "../lib/demo-session.mjs";

const KEY = "test-key-not-a-secret";
const ns = { idFromName: (n) => n, get: (id) => ({ name: id }) };

test("a minted token verifies; a tampered, foreign-key or expired one does not", async () => {
  const t = await mintToken(KEY, { ttlSeconds: 60 });
  assert.equal((await verifyToken(KEY, t.token)).sid, t.sid);
  assert.equal(await verifyToken("other", t.token), null);
  assert.equal(await verifyToken(KEY, t.token.slice(0, -2) + "AA"), null);
  assert.equal(await verifyToken(KEY, t.token, Date.now() + 61_000), null);
  assert.equal(await verifyToken(KEY, "garbage"), null);
});

test("routing: no parameter -> main (client header dropped); valid token -> its sandbox; bad token -> 403", async () => {
  const env = { NEIGHBOR_DEMO_SESSION_KEY: KEY };
  const plain = await routeDemo(new Request("https://x.example/mcp", { method: "POST", body: "{}", headers: { [DEMO_HEADER]: "forged" } }), env, ns);
  assert.equal(plain.stub.name, "main");
  assert.equal(plain.request.headers.get(DEMO_HEADER), null);
  const t = await mintToken(KEY, { ttlSeconds: 60 });
  const s = await routeDemo(new Request("https://x.example/mcp?demo_session=" + t.token, { method: "POST", body: "{}" }), env, ns);
  assert.equal(s.stub.name, "demo:" + t.sid);
  assert.equal(new URL(s.request.url).search, "");
  assert.equal(s.request.headers.get(DEMO_HEADER), t.token);
  assert.equal(await s.request.text(), "{}");
  const bad = await routeDemo(new Request("https://x.example/mcp?demo_session=v1.x"), env, ns);
  assert.equal(bad.error.status, 403);
  const off = await routeDemo(new Request("https://x.example/mcp?demo_session=" + t.token), {}, ns);
  assert.equal(off.error.status, 404);
});
