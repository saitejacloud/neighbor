// Record runs of every spec §6 interoperability check into evidence/conformance/.
//
//   node scripts/record-conformance.mjs            # start all origins, run, write evidence
//   node scripts/record-conformance.mjs --only 04  # one scenario (still starts the origins)
//   node scripts/record-conformance.mjs --no-write # print only
//
// Needs the cohort ports (8700-8732) and 8740 free. On the shared build box run it in a
// private network namespace:
//   unshare -rn sh -c 'ip link set lo up; node scripts/record-conformance.mjs'
// Uses no LLM key: a scripted router answers model calls, with a fake key that is checked
// to reach only that router.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";
import { REPO_ROOT } from "../kit/site/cohort.mjs";
import { SPEC_COMMIT, specDir } from "../kit/site/spec.mjs";
import { startAll } from "./start-all.mjs";
import { startHello } from "../kit/site/examples/hello/server.mjs";
import * as S from "../kit/site/conformance/scenarios.mjs";
import { saveResults } from "../kit/site/conformance/summary.mjs";

const argv = process.argv.slice(2);
const only = argv.includes("--only") ? argv[argv.indexOf("--only") + 1].split(",") : null;
const write = !argv.includes("--no-write");
const outDir = path.join(REPO_ROOT, "evidence", "conformance");
const logDir = mkdtempSync(path.join(os.tmpdir(), "neighbor-conf-logs-"));

const stamp = new Date();
const ct = stamp.toLocaleString("en-US", { timeZone: "America/Chicago", dateStyle: "medium", timeStyle: "short" });
const head = (() => { try { return execSync("git rev-parse --short HEAD", { cwd: REPO_ROOT }).toString().trim(); } catch { return "?"; } })();
const specHead = (() => { try { return execSync("git rev-parse HEAD", { cwd: specDir() }).toString().trim(); } catch { return "?"; } })();

process.env.NEIGHBOR_QUIET = "1";
const all = await startAll({ logDir, freshState: true, quiet: true });
const hello = await startHello({ quiet: true, logFile: path.join(logDir, "hello.jsonl") });
const down = all.results.filter((r) => !r.ok);
if (down.length) console.error(`Origins not up: ${down.map((r) => r.id).join(", ")}`);

const plan = [
  ["01", () => S.scenarioPublish()],
  ["02", () => S.scenarioRunInBrowser()],
  ["03", () => S.scenarioInternalAgentMcp()],
  ["04", () => S.scenarioSecondOrigin()],
  ["05", () => S.scenarioKeyIsolation(logDir)],
  ["06", () => S.scenarioPrivateContext()],
  ["07", () => S.scenarioErrors()],
  ["08", () => S.scenarioCohortThroughRuntime()],
];
const results = [];
try {
  for (const [id, fn] of plan) {
    if (only && !only.includes(id)) continue;
    let r;
    try {
      r = await fn();
    } catch (error) {
      r = { id, slug: "error", title: `scenario ${id} crashed`, spec: "", pass: false, lines: [String(error.stack || error)] };
    }
    results.push(r);
    const header = [
      `# ${r.id} ${r.title}`,
      `# Spec: ${r.spec} (Worldwide Agentic Web MVP profile, spec repo ${SPEC_COMMIT.slice(0, 8)}; checkout at ${specHead.slice(0, 8)})`,
      `# Recorded ${ct} CT by scripts/record-conformance.mjs on repo ${head}; node ${process.version}; all origins on 127.0.0.1 (*.neighbor.localhost names), launched by scripts/start-all.mjs`,
      `# Result: ${r.pass ? "PASS" : "FAIL"}`,
      "",
    ].join("\n");
    const text = `${header}${r.lines.join("\n")}\n`;
    console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.id} ${r.title}`);
    if (!write) console.log(text);
    if (write) {
      mkdirSync(outDir, { recursive: true });
      writeFileSync(path.join(outDir, `${r.id}_${r.slug}.txt`), text);
    }
  }
} finally {
  await hello.close();
  await all.stop();
}

if (write && !only) {
  saveResults("node", {
    stamp: ct, head,
    results: results.map((r) => ({ id: r.id, title: r.title, spec: r.spec, pass: r.pass, file: `${r.id}_${r.slug}.txt` })),
    origins: all.results.map((r) => ({ id: r.id, origin: r.origin, entry: r.entry, ok: r.ok, mcp: r.mcp })),
  });
}
const failed = results.filter((r) => !r.pass).length;
console.log(failed ? `${failed} scenario(s) FAILED` : "All scenarios PASS");
process.exit(failed ? 1 : 0);
