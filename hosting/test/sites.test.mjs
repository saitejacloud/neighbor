// W4: the static site of every one of the eleven origins, built for the hosted origins.
// Plain Node (no wrangler); needs the spec checkout to regenerate the bundles.
import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildAssets, PORTED } from "../build.mjs";
import { DEPLOY_ORDER } from "../lib/bindings.mjs";
import { hostedOrigin, loadHostingConfig } from "../lib/config.mjs";
import { specAvailable } from "../../kit/site/spec.mjs";

const SKIP = specAvailable() ? false : "spec checkout not found (set NEIGHBOR_SPEC_DIR)";
const cfg = loadHostingConfig();
const root = mkdtempSync(path.join(tmpdir(), "neighbor-sites-"));

for (const id of DEPLOY_ORDER) {
  test(`static site for ${id}: bundle, public files with CORS *, sandbox CSP, hosted origins only`, { skip: SKIP }, async () => {
    const assetsDir = path.join(root, id);
    const { publicPaths } = await buildAssets(id, { cfg, assetsDir, port: PORTED[id] });
    const has = (rel) => existsSync(path.join(assetsDir, rel));
    for (const rel of ["agent-manifest.json", "agent-mcp.json", "links.json", "assistant.html", ".well-known/nsdeploy.json", ".well-known/nsdeploy-agent.json", "runtime/index.js", "runtime/sandbox-worker.js", "neighbor-site/assistant-mount.js"]) {
      assert.ok(has(rel), `${id}: ${rel}`);
    }
    assert.ok(readdirSync(assetsDir).some((f) => f.endsWith(".network.json")), `${id}: network JSON`);
    const manifest = readFileSync(path.join(assetsDir, "agent-manifest.json"), "utf8");
    assert.ok(manifest.includes(hostedOrigin(cfg, id)), `${id}: manifest names its hosted origin`);
    const headers = readFileSync(path.join(assetsDir, "_headers"), "utf8");
    for (const p of ["/agent-manifest.json", "/links.json", "/.well-known/nsdeploy.json"]) {
      assert.ok(publicPaths.includes(p), `${id}: ${p} is public`);
      assert.match(headers, new RegExp(`^${p.replace(/\./g, "\\.")}\\n  Access-Control-Allow-Origin: \\*$`, "m"));
    }
    assert.match(headers, /^\/runtime\/sandbox-worker\.js\n  ! Content-Security-Policy\n  Content-Security-Policy: default-src 'none'; script-src blob:/m);
    assert.ok(!publicPaths.some((p) => p.endsWith(".html")), `${id}: no page gets CORS *`);
    // Home page: the service's own (pages or Worker route), else the assistant page.
    const port = PORTED[id];
    const dynamicHome = port?.dynamicPaths && (await port.dynamicPaths()).includes("/");
    assert.equal(has("index.html"), !dynamicHome, `${id}: index.html present unless the Worker serves /`);
  });
}
