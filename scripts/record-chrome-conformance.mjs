// Record the §6 checks that need a browser, in real headless Chrome, into
// evidence/conformance/chrome_*.txt (and the asker's spec-runtime path to count = 4).
//
//   unshare -rn sh -c 'ip link set lo up; node scripts/record-chrome-conformance.mjs'
//   node scripts/record-chrome-conformance.mjs --only 08 --no-write
//
// -rn: a private network namespace, because the shared box has other servers on the
// cohort ports, and Chrome then needs --no-sandbox (it is set here). Uses no LLM key.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";
import { REPO_ROOT } from "../kit/site/cohort.mjs";
import { SPEC_COMMIT } from "../kit/site/spec.mjs";
import { startAll } from "./start-all.mjs";
import { startHello } from "../kit/site/examples/hello/server.mjs";
import * as S from "../kit/site/conformance/scenarios.mjs";
import { scenarioChromePublicCors } from "../kit/site/conformance/scenarios-chrome.mjs";
import { launchChrome, runChromeTurn } from "../kit/site/conformance/chrome.mjs";
import { saveResults } from "../kit/site/conformance/summary.mjs";

const argv = process.argv.slice(2);
const only = argv.includes("--only") ? argv[argv.indexOf("--only") + 1].split(",") : null;
const write = !argv.includes("--no-write");
const outDir = path.join(REPO_ROOT, "evidence", "conformance");
const logDir = mkdtempSync(path.join(os.tmpdir(), "neighbor-conf-chrome-logs-"));
const stamp = new Date().toLocaleString("en-US", { timeZone: "America/Chicago", dateStyle: "medium", timeStyle: "short" });
const head = (() => { try { return execSync("git rev-parse --short HEAD", { cwd: REPO_ROOT }).toString().trim(); } catch { return "?"; } })();

const all = await startAll({ logDir, freshState: true, quiet: true });
const hello = await startHello({ quiet: true, logFile: path.join(logDir, "hello.jsonl") });
const chrome = await launchChrome();
S.backend.name = "chrome";
S.backend.run = (opts) => runChromeTurn({ chrome, ...opts });
S.backend.viaUi = true;
S.backend.shots = true;
let screenshot = null;

const plan = [
  ["C1", () => scenarioChromePublicCors(chrome)],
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
    try { r = await fn(); } catch (error) {
      r = { id, slug: "error", title: `scenario ${id} crashed`, spec: "", pass: false, lines: [String(error.stack || error)] };
    }
    const cid = r.id === "C1" ? "C1" : `C${r.id}`;
    r = { ...r, id: cid, title: r.title.startsWith("Real Chrome") ? r.title : `Real Chrome: ${r.title}` };
    results.push(r);
    const file = `chrome_${r.id}_${r.slug}.txt`;
    r.file = file;
    const header = [
      `# ${r.id} ${r.title}`,
      `# Spec: ${r.spec} (spec repo ${SPEC_COMMIT.slice(0, 8)})`,
      `# Recorded ${stamp} CT by scripts/record-chrome-conformance.mjs on repo ${head}; ${chrome.version}; node ${process.version}; all origins on 127.0.0.1 (*.neighbor.localhost names), launched by scripts/start-all.mjs; model scripted, fake key`,
      `# Result: ${r.pass ? "PASS" : "FAIL"}`,
      "",
    ].join("\n");
    console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.id} ${r.title}`);
    const text = `${header}${r.lines.join("\n")}\n`;
    if (!write) console.log(text);
    if (write) { mkdirSync(outDir, { recursive: true }); writeFileSync(path.join(outDir, file), text); }
    if (r.screenshot) { screenshot = `chrome_${r.id}_asker-assistant.png`; if (write) writeFileSync(path.join(outDir, screenshot), r.screenshot); }
  }
} finally {
  await chrome.close();
  await hello.close();
  await all.stop();
}
if (write && !only) {
  saveResults("chrome", {
    stamp, head, browser: chrome.version, screenshot,
    results: results.map((r) => ({ id: r.id, title: r.title, spec: r.spec, pass: r.pass, file: r.file })),
    origins: all.results.map((r) => ({ id: r.id, origin: r.origin, entry: r.entry, ok: r.ok, mcp: r.mcp })),
  });
}
const failed = results.filter((r) => !r.pass).length;
console.log(failed ? `${failed} scenario(s) FAILED` : "All Chrome scenarios PASS");
process.exit(failed ? 1 : 0);
