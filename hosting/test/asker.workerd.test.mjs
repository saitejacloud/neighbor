// W3: the asker as an assets-only Worker on local workerd: its page with its own CSP and
// no-referrer, the contract files and public config it reads (hosted cohort, LLM off),
// the assistant page with the bundle CSP, and no /api/propose.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { HOSTING_DIR, loadHostingConfig, hostedOrigin } from "../lib/config.mjs";
import { startWranglerDev } from "./wrangler-dev.mjs";
import { specAvailable } from "../../kit/site/spec.mjs";

const SKIP = !existsSync(path.join(HOSTING_DIR, "node_modules/wrangler/package.json"))
  ? "wrangler not installed (run npm --prefix hosting ci)"
  : !specAvailable() ? "spec checkout not found (set NEIGHBOR_SPEC_DIR)" : false;
const cfg = loadHostingConfig();
const tmp = mkdtempSync(path.join(tmpdir(), "neighbor-asker-workerd-"));
let dev;

before(async () => {
  if (SKIP) return;
  const b = spawnSync(process.execPath, [path.join(HOSTING_DIR, "build.mjs"), "asker"], { encoding: "utf8" });
  assert.equal(b.status, 0, b.stderr);
  dev = await startWranglerDev({ configs: [path.join(HOSTING_DIR, "dist/asker/wrangler.json")], persistTo: path.join(tmp, "state") });
});
after(async () => { await dev?.stop(); });

test("asker page: own CSP listing the hosted origins, no-referrer, frame-ancestors none", { skip: SKIP }, async () => {
  const r = await fetch(`${dev.base}/`);
  assert.equal(r.status, 200);
  assert.match(await r.text(), /Ashgrove/);
  const csp = r.headers.get("content-security-policy");
  assert.match(csp, /frame-ancestors 'none'/);
  for (const id of ["r1", "r7", "tally-a", "tally-b", "vendor"]) assert.ok(csp.includes(hostedOrigin(cfg, id)), id);
  assert.doesNotMatch(csp, /localhost|127\.0\.0\.1/);
  assert.equal(r.headers.get("referrer-policy"), "no-referrer");
  assert.equal((await fetch(`${dev.base}/js/app.js`)).headers.get("referrer-policy"), "no-referrer");
});

test("asker page embeds the BYOK assistant: provider origins in its CSP, mount files served", { skip: SKIP }, async () => {
  const r = await fetch(`${dev.base}/`);
  const html = await r.text();
  assert.match(html, /neighbor-site\/assistant-mount\.js/);
  assert.match(html, /id="agent-app"/);
  // workerd also sends the bundle CSP from "/*"; browsers enforce both, so the asker's own (the stricter) governs.
  const own = r.headers.get("content-security-policy").split(",").map((s) => s.trim()).find((s) => /frame-ancestors 'none'/.test(s));
  assert.ok(own, "asker CSP present");
  for (const o of ["https://api.otari.ai", "https://openrouter.ai", "https://api.openai.com"]) assert.ok(new RegExp("connect-src [^;]*" + o.replace(/[.]/g, "[.]")).test(own), o);
  assert.match(own, /script-src 'self';/);
  for (const p of ["/neighbor-site/assistant-mount.js", "/neighbor-site/agent-check-marks.js", "/runtime/index.js", "/agent-manifest.json"]) {
    assert.equal((await fetch(`${dev.base}${p}`)).status, 200, p);
  }
});

test("contract files and config: hosted cohort, LLM mode off, shared verifier as a module", { skip: SKIP }, async () => {
  const cohort = await (await fetch(`${dev.base}/contract/cohort.json`)).json();
  assert.equal(cohort.asker.origin, hostedOrigin(cfg, "asker"));
  assert.equal(cohort.responders.length, 7);
  assert.ok(cohort.responders.every((r) => r.port === undefined && r.origin.startsWith("https://")));
  assert.deepEqual(await (await fetch(`${dev.base}/config.json`)).json(), { scenario_now: cfg.scenario_now, llm: null, demo_sessions: Boolean(cfg.demo_sessions?.enabled) });
  assert.equal((await (await fetch(`${dev.base}/contract/query.schema.json`)).json()).properties.schema.const, "neighbor-query/0.1");
  assert.equal((await fetch(`${dev.base}/data/own-monitors.json`)).status, 200);
  const v = await fetch(`${dev.base}/shared/verify-result.mjs`);
  assert.equal(v.status, 200);
  assert.match(v.headers.get("content-type"), /javascript/);
});

test("assistant page keeps the bundle CSP; agent files are public; no LLM proxy", { skip: SKIP }, async () => {
  const a = await fetch(`${dev.base}/assistant.html`);
  assert.equal(a.status, 200);
  assert.match(a.headers.get("content-security-policy"), /connect-src 'self' https:/);
  assert.equal((await fetch(`${dev.base}/agent-manifest.json`)).headers.get("access-control-allow-origin"), "*");
  assert.equal((await fetch(`${dev.base}/site-actions.js`)).status, 200);
  const propose = await fetch(`${dev.base}/api/propose`, { method: "POST", body: "{}", headers: { "content-type": "application/json" } });
  assert.ok([404, 405].includes(propose.status), String(propose.status));
});
