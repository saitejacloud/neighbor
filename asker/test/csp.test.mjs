// The asker page's CSP (asker/csp.mjs): the page's own origins as before, plus exactly what the
// embedded runtime assistant needs to run the published network on the visitor's own key.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { MODEL_PROVIDER_ORIGINS, askerPageCsp } from "../csp.mjs";
import { createAskerServer, loadCohort } from "../server.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "../..");
const directives = (csp) => Object.fromEntries(csp.split(";").map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));
const OTHERS = ["https://r1.example", "https://tally-a.example", "https://vendor.example"];

test("script and framing stay locked down; the cohort origins are reachable", () => {
  const d = directives(askerPageCsp(OTHERS));
  assert.deepEqual(d["script-src"], ["'self'"]);
  assert.deepEqual(d["frame-ancestors"], ["'none'"]);
  assert.deepEqual(d["form-action"], ["'none'"]);
  assert.deepEqual(d["base-uri"], ["'none'"]);
  assert.deepEqual(d["object-src"], ["'none'"]);
  for (const o of OTHERS) {
    assert.ok(d["connect-src"].includes(o), o);
    assert.ok(d["frame-src"].includes(o), o);
  }
  // No blanket scheme sources: the page can reach only the listed origins.
  for (const k of ["connect-src", "frame-src"]) assert.ok(!d[k].some((s) => /^(https?:|\*)$/.test(s)), k);
});

test("every model router the runtime knows is in connect-src", () => {
  const d = directives(askerPageCsp(OTHERS));
  const runtimeDir = join(repo, "runtime");
  const found = new Set();
  for (const f of readdirSync(runtimeDir).filter((n) => n.endsWith(".js"))) {
    const src = readFileSync(join(runtimeDir, f), "utf8");
    // Provider table entries (router: "https://…") and the connect flows' endpoints (ROUTER, EU_ROUTER, TOKEN_URL, KEYS_URL).
    for (const m of src.matchAll(/(?:router:|(?:ROUTER|EU_ROUTER|TOKEN_URL|KEYS_URL)\s*=)\s*"(https:\/\/[^"]+)"/g)) found.add(new URL(m[1]).origin);
  }
  assert.ok(found.size >= 6, [...found].join(" "));
  for (const o of found) assert.ok(d["connect-src"].includes(o), "runtime calls " + o + " but the asker CSP does not allow it");
  for (const o of MODEL_PROVIDER_ORIGINS) assert.ok(found.has(o), o + " is allowed but the runtime never calls it");
});

test("the manifest's default and BYOK routers are allowed", () => {
  const m = JSON.parse(readFileSync(join(repo, "sites/asker/agent-manifest.json"), "utf8"));
  const d = directives(askerPageCsp(OTHERS));
  for (const u of [m.llm_router.base_url, m.llm_router.byok_router]) assert.ok(d["connect-src"].includes(new URL(u).origin), u);
});

test("the local asker server sends this CSP on / and serves the assistant files", async () => {
  const cohort = loadCohort();
  const server = createAskerServer({ cohort, env: {} });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = "http://127.0.0.1:" + server.address().port;
  try {
    const r = await fetch(base + "/");
    const others = [...cohort.responders, ...cohort.tallies, cohort.vendor].map((x) => x.origin);
    assert.equal(r.headers.get("content-security-policy"), askerPageCsp(others));
    for (const p of ["/neighbor-site/assistant.css", "/neighbor-site/assistant-mount.js", "/neighbor-site/agent-check-marks.js"]) {
      assert.equal((await fetch(base + p)).status, 200, p);
    }
  } finally { server.close(); }
});
