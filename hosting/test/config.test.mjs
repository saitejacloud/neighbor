// Plain Node tests of the hosting config, names and bindings (no wrangler needed).
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadHostingConfig, workerName, hostedOrigin, hostedCohort, originMap, REPO_ROOT } from "../lib/config.mjs";
import { DEPLOY_ORDER, peersOf, bindingName, peerFetcher } from "../lib/bindings.mjs";
import { wranglerConfig, PORTED } from "../build.mjs";

const cfg = loadHostingConfig();
const raw = JSON.parse(readFileSync(path.join(REPO_ROOT, "kit/contract/cohort.json"), "utf8"));

test("slug and subdomain come from hosting/config.json; fallback is one flag", () => {
  assert.equal(workerName(cfg, "tally-a"), "neighbor-tally-a");
  const primary = { ...cfg, use_fallback_subdomain: false };
  assert.equal(hostedOrigin(primary, "vendor"), "https://neighbor-vendor.neighbor.workers.dev");
  const fb = { ...cfg, use_fallback_subdomain: true };
  assert.equal(hostedOrigin(fb, "r3"), "https://neighbor-r3.neighbor-agents.workers.dev");
  // Deployed 8 Dec 2026: "neighbor" was taken, the account has "neighbor-agents".
  assert.equal(cfg.use_fallback_subdomain, true);
  const bad = path.join(mkdtempSync(path.join(tmpdir(), "neighbor-cfg-")), "c.json");
  writeFileSync(bad, JSON.stringify({ ...cfg, slug: "Neighbor!" }));
  assert.throws(() => loadHostingConfig(bad), /DNS label/);
});

test("hosted cohort covers all eleven origins with no local hosts left", () => {
  const hosted = [...originMap(cfg, raw).values()].sort();
  assert.deepEqual(hosted, DEPLOY_ORDER.map((id) => hostedOrigin(cfg, id)).sort());
  const text = JSON.stringify(hostedCohort(cfg, raw));
  assert.doesNotMatch(text, /localhost|127\.0\.0\.1|"port"/);
});

test("bindings: known peers only, no cycles, deploy order puts peers first", () => {
  for (const id of DEPLOY_ORDER) {
    for (const p of peersOf(id)) {
      assert.ok(DEPLOY_ORDER.includes(p), `${id} -> ${p}`);
      assert.ok(DEPLOY_ORDER.indexOf(p) < DEPLOY_ORDER.indexOf(id), `${p} deploys before ${id}`);
      assert.ok(!peersOf(p).includes(id), `no cycle ${id} <-> ${p}`);
    }
  }
  assert.equal(bindingName("tally-b"), "TALLY_B");
  assert.throws(() => peerFetcher({})("tally-a"), /TALLY_A/);
});

test("wrangler config for every origin: names, service bindings, DO only when ported", () => {
  for (const id of DEPLOY_ORDER) {
    const c = wranglerConfig(cfg, id, { port: undefined, dynamicPaths: [] });
    assert.equal(c.name, `neighbor-${id}`);
    assert.equal(c.workers_dev, true);
    assert.deepEqual((c.services || []).map((s) => s.service), peersOf(id).map((p) => `neighbor-${p}`));
    assert.equal(c.durable_objects, undefined);
  }
  const v = wranglerConfig(cfg, "vendor", { port: { durableObject: { binding: "VENDOR", className: "VendorState" } }, dynamicPaths: ["/mcp"] });
  assert.deepEqual(v.migrations, [{ tag: "v1", new_sqlite_classes: ["VendorState"] }]);
  assert.deepEqual(v.assets.run_worker_first, ["/mcp"]);
});

test("tallies: leader reaches the helper's TallyLink entrypoint; /internal/* is never a public path", async () => {
  const a = wranglerConfig(cfg, "tally-a", { port: PORTED["tally-a"], dynamicPaths: await PORTED["tally-a"].dynamicPaths() });
  assert.deepEqual(a.services, [{ binding: "TALLY_B", service: "neighbor-tally-b", entrypoint: "TallyLink" }]);
  assert.deepEqual(a.durable_objects.bindings, [{ name: "TALLY", class_name: "TallyState" }]);
  assert.deepEqual(a.assets.run_worker_first, ["/mcp", "/.well-known/neighbor.json"]);
  const b = wranglerConfig(cfg, "tally-b", { port: PORTED["tally-b"], dynamicPaths: await PORTED["tally-b"].dynamicPaths() });
  assert.equal(b.services, undefined);
  assert.ok(!b.assets.run_worker_first.some((p) => p.startsWith("/internal")));
  // responders and the vendor use the helper's default (public) entrypoint
  for (const id of ["r1", "vendor"]) {
    const c = wranglerConfig(cfg, id, { port: undefined, dynamicPaths: [] });
    assert.ok(c.services.every((s) => s.entrypoint === undefined), id);
  }
});
