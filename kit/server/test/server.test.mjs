import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { memoryBackend, durableObjectBackend } from "../storage.mjs";
import { fileBackend } from "../storage-file.mjs";
import { createNodeServer } from "../node-adapter.mjs";
import { DropConnection, readText, send } from "../http.mjs";
import { mcpCorsHeaders, stripOwnOrigin } from "../cors.mjs";

test("storage backends round-trip a document and isolate copies", () => {
  const fake = new Map();
  const doStorage = { kv: { get: (k) => fake.get(k), put: (k, v) => fake.set(k, structuredClone(v)) } };
  const file = path.join(mkdtempSync(path.join(tmpdir(), "neighbor-store-")), "s", "doc.json");
  for (const b of [memoryBackend(), durableObjectBackend(doStorage), fileBackend(file)]) {
    assert.equal(b.read(), null, b.kind);
    const doc = { incidents: [{ id: 1 }], keys: [["k", { a: 1 }]] };
    b.write(doc);
    doc.incidents.push({ id: 2 });
    assert.deepEqual(b.read(), { incidents: [{ id: 1 }], keys: [["k", { a: 1 }]] }, b.kind);
  }
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")).incidents, [{ id: 1 }]);
  assert.throws(() => durableObjectBackend({}), /SQLite-backed/);
});

test("MCP CORS always exposes Mcp-Session-Id; own-origin requests lose their Origin", () => {
  const h = mcpCorsHeaders("https://a.example", { allowedOrigins: new Set(["https://a.example"]) });
  assert.equal(h["Access-Control-Allow-Origin"], "https://a.example");
  assert.equal(h["Access-Control-Expose-Headers"], "Mcp-Session-Id");
  assert.equal(mcpCorsHeaders("https://b.example", { anyOrigin: false })["Access-Control-Allow-Origin"], undefined);
  const r = stripOwnOrigin(new Request("https://v.example/mcp", { headers: { origin: "https://v.example" } }), "https://v.example");
  assert.equal(r.headers.get("origin"), null);
});

test("node adapter: body limit, JSON send, dropped connection", async () => {
  const server = createNodeServer(async (req) => {
    const p = new URL(req.url).pathname;
    if (p === "/drop") return new DropConnection();
    if (p === "/echo") return send(200, { got: await readText(req, 8) });
    return send(404, "Not found");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const ok = await fetch(`${base}/echo`, { method: "POST", body: "hi" });
    assert.deepEqual([ok.status, await ok.json(), ok.headers.get("x-content-type-options")], [200, { got: "hi" }, "nosniff"]);
    assert.equal((await fetch(`${base}/echo`, { method: "POST", body: "123456789" })).status, 413);
    await assert.rejects(fetch(`${base}/drop`));
    assert.equal((await fetch(`${base}/x`)).status, 404);
  } finally { server.closeAllConnections(); server.close(); }
});
