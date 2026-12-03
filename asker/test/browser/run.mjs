#!/usr/bin/env node
// Headless Chrome check of the asker page against the contract stubs (or against the real
// services with --real). Drives the page over the Chrome DevTools Protocol, clicks every
// consent card like a visitor would, and saves screenshots.
// Usage: node asker/test/browser/run.mjs [--chrome /usr/bin/google-chrome] [--out evidence/s5] [--real] [--timeout-write]
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { startStubs } from "../../dev/stubs.mjs";
import { createAskerServer } from "../../server.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const chrome = opt("--chrome", process.env.CHROME || "/usr/bin/google-chrome");
const out = resolve(opt("--out", join(here, "../../../evidence/s5")));
const real = args.includes("--real");
const slowWrite = args.includes("--timeout-write");
mkdirSync(out, { recursive: true });

let cohort;
if (real) cohort = JSON.parse(readFileSync(join(here, "../../../kit/contract/cohort.json"), "utf8"));
else {
  // Same names as the demo, shifted ports so the demo ports stay free.
  cohort = JSON.parse(readFileSync(join(here, "../../../kit/contract/cohort.json"), "utf8"));
  const base = Number(opt("--port-base", 18700));
  for (const x of [cohort.asker, cohort.vendor, ...cohort.tallies, ...cohort.responders]) {
    x.port = x.port - 8700 + base; x.origin = x.origin.replace(/:\d+$/, ":" + x.port);
  }
}
// --real: start the 11 real origins on the contract ports with S6's launcher (fresh temp
// state and keys). Run it in a private network namespace if other work holds those ports:
//   unshare -rn sh -c 'ip link set lo up && node asker/test/browser/run.mjs --real'
let launched = null, asker = null;
const stubs = real ? null : await startStubs({ cohort, vendorDelayMs: slowWrite ? 30000 : 0 });
if (real) {
  const { launchOrigins } = await import("../../../scripts/e2e/launch.mjs");
  if (slowWrite) process.env.CC_VENDOR_TEST_MODE = "1";
  launched = await launchOrigins({ windowSeconds: 60 });
  if (launched.missing.length || launched.notUp.length) console.log("launcher:", JSON.stringify({ missing: launched.missing, notUp: launched.notUp, logs: launched.logDir }));
  if (slowWrite) {
    // Ask the vendor's test-only fault mode to delay the next filing past the asker's 20 s timeout.
    const r = await fetch(`http://127.0.0.1:${cohort.vendor.port}/_test/fault`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "delay", delay_ms: 30000 }) }).catch((e) => ({ ok: false, status: e.message }));
    console.log("vendor fault mode:", r.status);
  }
} else {
  asker = createAskerServer({ cohort });
  await new Promise((r) => asker.listen(cohort.asker.port, "127.0.0.1", r));
}

const profile = mkdtempSync(join(tmpdir(), "cc-s5-chrome-"));
const port = 9300 + Math.floor(Math.random() * 500);
const proc = spawn(chrome, ["--headless=new", "--no-sandbox", "--disable-gpu", "--no-first-run", `--user-data-dir=${profile}`, `--remote-debugging-port=${port}`, "--window-size=1440,1000", "about:blank"], { stdio: "ignore" });
const cleanup = async () => { proc.kill("SIGKILL"); if (asker) asker.close(); if (stubs) await stubs.close(); if (launched) await launched.stop(); };

let ws, id = 0; const pending = new Map(); const consoleLines = [];
async function cdp(method, params = {}) {
  return new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
}
async function evaluate(expr) {
  const r = await cdp("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}
async function shot(name) {
  const r = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
  writeFileSync(join(out, name), Buffer.from(r.data, "base64"));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(expr, ms = 30000) {
  const t = Date.now();
  while (Date.now() - t < ms) { if (await evaluate(expr)) return; await sleep(100); }
  throw new Error("timed out waiting for: " + expr);
}

const report = { started: new Date().toISOString(), mode: real ? "real services" : "contract stubs", checks: [] };
const check = (name, ok, detail) => { report.checks.push({ name, ok: !!ok, detail }); console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " — " + detail : ""}`); };
try {
  let target;
  for (let i = 0; i < 50 && !target; i++) {
    try { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page"); } catch { await sleep(200); }
  }
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) { const p = pending.get(msg.id); pending.delete(msg.id); msg.error ? p.rej(new Error(msg.error.message)) : p.res(msg.result); }
    if (msg.method === "Runtime.consoleAPICalled") consoleLines.push(msg.params.args.map((a) => a.value ?? a.description).join(" "));
    if (msg.method === "Runtime.exceptionThrown") consoleLines.push("EXCEPTION " + (msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text));
    if (msg.method === "Network.loadingFailed") consoleLines.push(`NETFAIL ${msg.params.errorText} ${msg.params.blockedReason || ""} ${msg.params.corsErrorStatus ? JSON.stringify(msg.params.corsErrorStatus) : ""}`);
    if (msg.method === "Log.entryAdded") consoleLines.push(`${msg.params.entry.level} ${msg.params.entry.text}`);
  });
  await cdp("Page.enable"); await cdp("Runtime.enable"); await cdp("Log.enable"); await cdp("Network.enable");
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await cdp("Page.navigate", { url: cohort.asker.origin + "/" });
  await waitFor("window.__cc && window.__cc.phase === 'ready'");
  await evaluate(`document.getElementById('symptom').value = 'CFO says trade notionals look 1000x too big this morning'; document.getElementById('suggest').click(); true`);
  await shot("01-symptom.png");
  check("query preview built from enums", await evaluate(`document.getElementById('query-bytes').textContent.includes('"field":"notional","deviation":"unit_shift"')`));
  await evaluate(`document.getElementById('ask').click(); true`);
  // Click consent cards: "always" for responders and tallies (one card per origin), so the poll needs no more cards.
  let cards = 0, firstCardShot = false;
  while (true) {
    const phase = await evaluate("window.__cc.phase");
    if (["ready-to-file", "done", "error"].includes(phase)) break;
    const open = await evaluate("!document.getElementById('consent').hidden");
    if (open) {
      if (!firstCardShot && cards === 2) { await shot("02-consent-card.png"); firstCardShot = true; }
      await evaluate(`document.getElementById('c-always').click(); true`); cards++;
    }
    await sleep(60);
  }
  check("flow reached the filing step", (await evaluate("window.__cc.phase")) === "ready-to-file", `${cards} consent cards clicked; error: ${await evaluate("window.__cc.error || 'none'")}`);
  await evaluate(`document.getElementById('step-2').scrollIntoView(); true`);
  await shot("03-receipts-count.png");
  const count = await evaluate("JSON.stringify(window.__cc.flow.count)");
  check("count is 4 of 7 and filing allowed", /"count":4,"submitted":7/.test(count) && /"filing_allowed":true/.test(count), count);
  const peers = await evaluate("[...document.querySelectorAll('#peers .peer .st')].map(e => e.textContent)");
  check("all 7 receipts show both tallies acknowledged and no answer", peers.length === 7 && peers.every((t) => t.startsWith("receipt: both tallies") && t.includes("no answer in it")), peers.join(" | "));
  check("count text shown", (await evaluate("document.getElementById('count').textContent")).includes("4 of 7"));
  check("changelog flags v2.3.0", (await evaluate("document.getElementById('changelog').textContent")).includes("likely cause: 5 min"));
  await evaluate(`document.getElementById('step-4').scrollIntoView(); true`);
  await shot("04-changelog-draft.png");
  await evaluate(`document.getElementById('file').click(); true`);
  await waitFor("!document.getElementById('consent').hidden");
  const card = await evaluate("document.querySelector('#consent .card').textContent");
  check("irreversible card shows destination, key and arguments", card.includes("Destination: " + cohort.vendor.origin + "/mcp") && card.includes("Idempotency key") && card.includes('"idempotency_key"') && !(await evaluate("!document.getElementById('c-always').hidden")));
  await shot("05-irreversible-card.png");
  await evaluate(`document.getElementById('c-once').click(); true`);
  await waitFor("String(window.__cc.phase).startsWith('filed:')", slowWrite ? 60000 : 20000);
  const filing = await evaluate("JSON.stringify(window.__cc.filing)");
  if (slowWrite) check("timeout shown as outcome unknown", filing.includes('"status":"unknown"') && (await evaluate("document.getElementById('filing').textContent")).includes("Outcome unknown"), filing);
  else check("incident filed", filing.includes('"status":"filed"') && filing.includes("QMD-INC-"), filing);
  await evaluate(`document.getElementById('step-5').scrollIntoView(); true`);
  await shot(`${real ? "real-" : ""}${slowWrite ? "06-outcome-unknown" : "06-filed"}.png`);
  // Ledger completeness in the browser: compare with what the stub origins received.
  const led = JSON.parse(await evaluate("JSON.stringify(window.__cc.ledger.entries.map(e => ({o: e.origin, s: e.sha256, c: e.consent, p: e.purpose})))"));
  if (stubs) {
    const { createHash } = await import("node:crypto");
    const got = stubs.log.map((l) => createHash("sha256").update(l.body).digest("hex")).sort();
    check("ledger lists every request the other origins received (bytes hash match)", JSON.stringify(led.map((e) => e.s).sort()) === JSON.stringify(got), `${led.length} ledger entries, ${got.length} received`);
    check("every request carried the asker origin header", stubs.log.every((l) => l.origin === cohort.asker.origin));
  }
  check("every ledger entry has a consent value", led.every((e) => e.c && e.c.startsWith("approved")));
  check("ledger panel rendered all entries", (await evaluate("document.querySelectorAll('#ledger li').length")) === led.length);
  const csp = consoleLines.filter((l) => /Content Security Policy|EXCEPTION/.test(l));
  check("no CSP violations or page exceptions", csp.length === 0, csp.join(" | "));
  await evaluate(`window.scrollTo(0,0); true`);
  await shot("07-ledger.png");
} catch (err) {
  check("browser run", false, err.message);
  try { await shot("99-failure.png"); } catch {}
} finally {
  report.console = consoleLines;
  report.finished = new Date().toISOString();
  writeFileSync(join(out, `browser-run${real ? "-real" : ""}${slowWrite ? "-timeout" : ""}.json`), JSON.stringify(report, null, 2));
  await cleanup();
  const failed = report.checks.filter((c) => !c.ok).length;
  console.log(failed ? `${failed} check(s) failed` : "all browser checks passed");
  process.exit(failed ? 1 : 0);
}
