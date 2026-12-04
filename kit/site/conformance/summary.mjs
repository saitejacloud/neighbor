// Builds evidence/conformance/SUMMARY.md from the two recorders' result files
// (results-node.json from scripts/record-conformance.mjs, results-chrome.json from
// scripts/record-chrome-conformance.mjs), so one index covers both.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { REPO_ROOT } from "../cohort.mjs";
import { SPEC_COMMIT } from "../spec.mjs";

const DIR = path.join(REPO_ROOT, "evidence", "conformance");

export function saveResults(kind, data) {
  writeFileSync(path.join(DIR, `results-${kind}.json`), JSON.stringify(data, null, 2) + "\n");
  writeSummary();
}

function load(kind) {
  const f = path.join(DIR, `results-${kind}.json`);
  return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : null;
}

function table(data) {
  const rows = data.results.map((r) => `| ${r.id} | ${r.title} | ${r.spec} | ${r.pass ? "PASS" : "**FAIL**"} | [${r.file}](./${r.file}) |`).join("\n");
  return `| # | Check | Spec | Result | Evidence |\n|---|---|---|---|---|\n${rows}`;
}

export function writeSummary() {
  const node = load("node");
  const chrome = load("chrome");
  const parts = [`# Spec §6 conformance runs

Two recorded runs of the spec's MVP interoperability checks (§6) against all 11 origins
plus the hello site, all on loopback (\`*.neighbor.localhost\` names), launched by
\`scripts/start-all.mjs\`. Spec repo pinned at \`${SPEC_COMMIT}\`. No LLM key is used: a
scripted model router answers model calls, with a fake key that is checked to reach only
that router. Error cases replace one served file in the page's view only (the servers are
not changed). The same scenarios (\`kit/site/conformance/scenarios.mjs\`) run on both
backends.
`];
  if (node) {
    parts.push(`## 1. Runtime in Node with a browser-like fetch

Recorded ${node.stamp} CT on repo \`${node.head}\`, \`node scripts/record-conformance.mjs\`
(inside \`unshare -rn sh -c 'ip link set lo up; ...'\`). The real runtime (\`runtime/engine.js\`)
runs in Node; fetch adds the Origin header and enforces CORS preflight, response and
exposed-header rules like a browser.

${table(node)}
`);
  }
  if (chrome) {
    parts.push(`## 2. Real headless Chrome

Recorded ${chrome.stamp} CT on repo \`${chrome.head}\`, ${chrome.browser}, \`node scripts/record-chrome-conformance.mjs\`
(inside \`unshare -rn\`, \`--no-sandbox\` because Chrome cannot create its sandbox in that
user namespace). Chrome loads each site's \`/assistant.html\`, runs the spec runtime from
\`/runtime/\` with the visitor's router and a fake key set in the tab's sessionStorage,
enforces CORS and CSP itself, and the runtime's own consent cards are clicked in the DOM.
Staged files are served through DevTools Fetch interception. Network facts come from
Chrome's own network events. C08 runs the asker's \`/assistant.html\` through the chat box
and Send button (screenshot: \`${chrome.screenshot || "n/a"}\`).

${table(chrome)}
`);
  }
  const last = chrome || node;
  if (last && last.origins) {
    parts.push(`Origins during the run:

| id | origin | server | state | MCP |
|---|---|---|---|---|
${last.origins.map((r) => `| ${r.id} | ${r.origin} | ${r.entry} | ${r.ok ? "up" : "DOWN"} | ${r.mcp} |`).join("\n")}
`);
  }
  parts.push(`Honest limits: loopback HTTP, not HTTPS (hosting is milestone B4, needs Sai's host
decision); one person runs every origin (see README threat model); the model is scripted,
so these runs prove the protocol, consent, isolation and error behaviour of the runtime and
the sites, not the quality of any real model's tool choices.
`);
  writeFileSync(path.join(DIR, "SUMMARY.md"), parts.join("\n"));
}
