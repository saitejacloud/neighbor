#!/usr/bin/env node
// Headless Chrome check of the asker page against the contract stubs (or against the real
// services with --real). Drives the page over the Chrome DevTools Protocol, clicks every
// consent card like a visitor would, and saves screenshots.
// Usage: node asker/test/browser/run.mjs [--chrome /usr/bin/google-chrome] [--out evidence/s5] [--real] [--timeout-write]
//        node asker/test/browser/run.mjs --hosted <file> --out <dir>
//          against Workers already running (scripts/e2e/workers.mjs): <file> is JSON
//          { cohort, chromeArgs } with the hosted cohort and the Chrome flags that reach them.
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, rmSync } from "node:fs";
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
const hostedFile = opt("--hosted", null);
const hosted = hostedFile ? JSON.parse(readFileSync(hostedFile, "utf8")) : null;
const real = args.includes("--real") || Boolean(hosted); // real services (Node origins, or hosted Workers)
const clickMode = opt("--click", "cdp"); // cdp: harness clicks consent cards through DevTools; page: an in-page timer clicks them
const noNetworkDomain = args.includes("--no-network-domain");
const loseResponse = args.includes("--lose-response");
const slowWrite = args.includes("--timeout-write") || loseResponse;
mkdirSync(out, { recursive: true });

let cohort;
if (hosted) cohort = hosted.cohort;
else if (real) cohort = JSON.parse(readFileSync(join(here, "../../../kit/contract/cohort.json"), "utf8"));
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
if (hosted && slowWrite) throw new Error("--timeout-write needs the vendor's test fault mode, which hosted Workers do not route");
const stubs = real ? null : await startStubs({ cohort, vendorDelayMs: slowWrite ? 30000 : 0 });
if (hosted) {
  // Workers already running; nothing to start.
} else if (real) {
  const { launchOrigins } = await import("../../../scripts/e2e/launch.mjs");
  if (slowWrite) process.env.NEIGHBOR_VENDOR_TEST_MODE = "1";
  launched = await launchOrigins({ windowSeconds: 60 });
  if (launched.missing.length || launched.notUp.length) console.log("launcher:", JSON.stringify({ missing: launched.missing, notUp: launched.notUp, logs: launched.logDir }));
  if (slowWrite) {
    // Ask the vendor's test-only fault mode to delay the next filing past the asker's 20 s timeout.
    const r = await fetch(`http://127.0.0.1:${cohort.vendor.port}/_test/fault`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(loseResponse ? { kind: "lose_response" } : { kind: "delay", delay_ms: 30000 }) }).catch((e) => ({ ok: false, status: e.message }));
    console.log("vendor fault mode:", r.status);
  }
} else {
  asker = createAskerServer({ cohort });
  await new Promise((r) => asker.listen(cohort.asker.port, "127.0.0.1", r));
}

const profile = mkdtempSync(join(tmpdir(), "neighbor-s5-chrome-"));
const proc = spawn(chrome, ["--headless=new", "--no-sandbox", "--disable-gpu", "--no-first-run", ...(process.env.KEEP_EXTENSIONS ? [] : ["--disable-extensions"]), `--user-data-dir=${profile}`, "--remote-debugging-port=0", "--window-size=1440,1000", ...(hosted?.chromeArgs || []), ...(process.env.NETLOG ? [`--log-net-log=${process.env.NETLOG}`, "--net-log-capture-mode=Everything"] : []), "about:blank"], { stdio: "ignore" });
const cleanup = async () => { proc.kill("SIGKILL"); await new Promise((r) => setTimeout(r, 400)); try { rmSync(profile, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ } if (asker) asker.close(); if (stubs) await stubs.close(); if (launched) await launched.stop(); };

let traceEvents = [], traceDone = false;
let ws, id = 0; const pending = new Map(); const consoleLines = []; const reqUrls = new Map();
async function cdp(method, params = {}) {
  return new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
}
async function evaluate(expr) {
  const r = await cdp("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}
// Full-page captures resize the viewport, which made Chrome abort an in-flight fetch now and
// then; mid-flow shots (requests in flight) therefore capture the viewport only.
async function shot(name, { full = true } = {}) {
  if (process.env.NOSHOT) return;
  const r = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: full });
  writeFileSync(join(out, name), Buffer.from(r.data, "base64"));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(expr, ms = 30000) {
  const t = Date.now();
  while (Date.now() - t < ms) { if (await evaluate(expr)) return; await sleep(100); }
  throw new Error("timed out waiting for: " + expr);
}

const report = { started: new Date().toISOString(), mode: hosted ? "hosted Workers (local workerd)" : real ? "real services" : "contract stubs", checks: [] };
const check = (name, ok, detail) => { report.checks.push({ name, ok: !!ok, detail }); console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " — " + detail : ""}`); };
try {
  // Chrome picks a free debugging port itself (no collisions with other streams' runs) and
  // writes it to <profile>/DevToolsActivePort.
  let target, port;
  for (let i = 0; i < 100 && !target; i++) {
    try {
      port = port || Number(readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]);
      target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page");
    } catch { /* not up yet */ }
    if (!target) await sleep(200);
  }
  if (!target) throw new Error("Chrome did not expose a page target within 20 s");
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) { const p = pending.get(msg.id); pending.delete(msg.id); msg.error ? p.rej(new Error(msg.error.message)) : p.res(msg.result); }
    if (msg.method === "Runtime.consoleAPICalled") consoleLines.push(msg.params.args.map((a) => a.value ?? a.description).join(" "));
    if (msg.method === "Runtime.exceptionThrown") consoleLines.push("EXCEPTION " + (msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text));
    if (msg.method === "Network.requestWillBeSent") reqUrls.set(msg.params.requestId, `${msg.params.request.method} ${msg.params.request.url} ${(msg.params.request.postData || "").slice(0, 80)}`);
    if (process.env.TRACE_PAGE && /^Network\./.test(msg.method) && msg.method !== "Network.dataReceived" && msg.method !== "Network.loadingFinished") {
      const q = msg.params.requestId; const known = reqUrls.get(q);
      if (msg.method === "Network.requestWillBeSent" || known) consoleLines.push(`CDP ${Math.round(msg.params.timestamp * 1000) % 100000} ${msg.method} ${q} ${known ? known.slice(0, 90) : ""} ${msg.method === "Network.loadingFailed" ? JSON.stringify(msg.params) : ""}`);
    }
    if (msg.method === "Network.loadingFailed") consoleLines.push(`NETFAIL ${reqUrls.get(msg.params.requestId) || "?"} ${msg.params.errorText} ${msg.params.blockedReason || ""} ${msg.params.corsErrorStatus ? JSON.stringify(msg.params.corsErrorStatus) : ""}`);
    if (msg.method === "Tracing.dataCollected") traceEvents.push(...msg.params.value);
    if (msg.method === "Tracing.tracingComplete") traceDone = true;
    if (msg.method === "Log.entryAdded") consoleLines.push(`${msg.params.entry.level} ${msg.params.entry.text}`);
  });
  await cdp("Page.enable"); await cdp("Runtime.enable"); await cdp("Log.enable"); if (!noNetworkDomain) await cdp("Network.enable");
  if (process.env.TRACE_PAGE) {
    // Diagnostic only: log every fetch, every AbortController.abort() (with a stack) and page lifecycle events.
    await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
      const L = (m) => console.log("TRACE " + Math.round(performance.now()) + " " + m);
      const of = window.fetch; let n = 0;
      window.fetch = function (u, o) { const id = ++n; L("fetch#" + id + " " + (o && o.method) + " " + u + " " + String((o && o.body) || "").slice(0, 60));
        return of.apply(this, arguments).then((r) => { L("fetch#" + id + " -> " + r.status); return r; }, (e) => { L("fetch#" + id + " FAILED " + e + " signal.aborted=" + !!(o && o.signal && o.signal.aborted)); throw e; }); };
      const oa = AbortController.prototype.abort;
      AbortController.prototype.abort = function () { L("ABORT() " + new Error().stack.split("\\n").slice(1, 4).join(" | ")); return oa.apply(this, arguments); };
      for (const ev of ["pagehide", "beforeunload", "unload", "freeze", "visibilitychange", "resize", "scroll", "focus", "blur", "securitypolicyviolation", "error", "unhandledrejection", "online", "offline", "popstate", "hashchange", "pageshow"]) addEventListener(ev, () => L("event " + ev + " vis=" + document.visibilityState + " " + innerWidth + "x" + innerHeight), true);
      new MutationObserver((ms) => { for (const m of ms) if (m.target.id === "consent" || (m.target.className && String(m.target.className).includes && String(m.target.className).includes("modal"))) L("mut " + m.target.id + " " + m.attributeName); }).observe(document, { subtree: true, attributes: true, attributeFilter: ["hidden", "open", "class"] });
    })()` });
  }
  if (process.env.ABLATE) {
    // Diagnostic only: neutralise one suspect page behaviour (comma list: scroll, focus, smooth).
    await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `(() => { const a = ${JSON.stringify(process.env.ABLATE)}.split(",");
      if (a.includes("scroll")) Element.prototype.scrollIntoView = function () {};
      if (a.includes("smooth")) { const o = Element.prototype.scrollIntoView; Element.prototype.scrollIntoView = function (x) { return o.call(this, { block: "start" }); }; }
      if (a.includes("focus")) HTMLElement.prototype.focus = function () {};
    })()` });
  }
  if (process.env.TRACE_CHROME) await cdp("Tracing.start", { traceConfig: { recordMode: "recordUntilFull", includedCategories: process.env.TRACE_CHROME.split(",") } });
  // --width N (e.g. 390 for a phone) and --dark (prefers-color-scheme: dark) for screenshot sets.
  const vw = Number(opt("--width", 1440));
  await cdp("Emulation.setDeviceMetricsOverride", { width: vw, height: vw < 600 ? 844 : 1000, deviceScaleFactor: vw < 600 ? 2 : 1, mobile: vw < 600 });
  if (args.includes("--dark")) await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
  await cdp("Page.navigate", { url: cohort.asker.origin + "/" });
  await waitFor("window.__cc && window.__cc.phase === 'ready'");
  await evaluate(`document.getElementById('symptom').value = 'CFO says trade notionals look 1000x too big this morning'; document.getElementById('suggest').click(); true`);
  await shot("01-symptom.png");
  check("query preview built from enums", await evaluate(`document.getElementById('query-bytes').textContent.includes('"field":"notional","deviation":"unit_shift"')`));
  await evaluate(`document.getElementById('agent-mode').click(); true`);
  await waitFor("!document.getElementById('agent-box').hidden && document.getElementById('agent-message').textContent.length > 0");
  const am = await evaluate("document.getElementById('agent-message').textContent");
  let amq = null; try { amq = JSON.parse(am.slice(am.indexOf("{"))); } catch {}
  check("'Run with agent' hands over a code-built query (canonical JSON, asker origin)", amq && amq.schema === "neighbor-query/0.1" && amq.asker === cohort.asker.origin && amq.field === "notional", am.slice(0, 120));
  await shot("01b-agent-mode.png", { full: false });
  await evaluate(`document.getElementById('ask').click(); true`);
  // Click consent cards: "always" for responders and tallies (one card per origin), so the poll needs no more cards.
  let cards = 0, firstCardShot = false;
  if (clickMode === "page") {
    // The visitor's clicks come from the page's own event loop, with no DevTools call in flight.
    await evaluate(`window.__autoclicks = 0; setInterval(() => { const m = document.getElementById('consent'); const b = document.getElementById('c-always'); if (m && !m.hidden && b && !b.hidden) { window.__autoclicks++; b.click(); } }, 40); true`);
  }
  while (true) {
    const phase = await evaluate("window.__cc.phase");
    if (["ready-to-file", "done", "error"].includes(phase)) break;
    if (clickMode === "page") { await sleep(clickMode === "page" ? 250 : 60); continue; }
    const open = await evaluate("!document.getElementById('consent').hidden");
    if (open) {
      if (!firstCardShot && cards === 2) { await shot("02-consent-card.png", { full: false }); firstCardShot = true; }
      await evaluate(`document.getElementById('c-always').click(); true`); cards++;
    }
    await sleep(60);
  }
  if (clickMode === "page") cards = await evaluate("window.__autoclicks");
  report.retried_reads = await evaluate("window.__cc.ledger.entries.filter((e) => /re-sent/.test(e.purpose)).map((e) => e.purpose + ' ' + e.origin)");
  if (process.env.TRACE_CHROME) {
    await cdp("Tracing.end"); for (let i = 0; i < 100 && !traceDone; i++) await sleep(100);
    if (report.retried_reads.length) writeFileSync(join(out, "chrome-trace.json"), JSON.stringify(traceEvents));
  }
  console.log("RETRIED " + report.retried_reads.length + " " + JSON.stringify(report.retried_reads));
  check("no read had to be re-sent (no request was aborted by the browser)", report.retried_reads.length === 0, JSON.stringify(report.retried_reads));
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
  if (slowWrite && real) {
    // (real vendor only: the stub has no incident page.) Visitor checks the vendor's incident page, then re-sends by hand with the same key.
    await evaluate(`[...document.querySelectorAll('#filing button')].find(b => b.textContent.includes('incident page')).click(); true`);
    for (let i = 0; i < 100 && !(await evaluate("!!window.__cc.incidentCheck")); i++) {
      if (await evaluate("!document.getElementById('consent').hidden")) await evaluate(`document.getElementById('c-once').click(); true`);
      await sleep(100);
    }
    const chk = await evaluate("JSON.stringify(window.__cc.incidentCheck)");
    check("incident page check finds the filing made during the timeout", /QMD-INC-/.test(chk), chk);
    await shot(`${real ? "real-" : ""}06b-incident-check.png`);
    const key1 = await evaluate("window.__cc.flow.draft.args.idempotency_key");
    await evaluate(`document.getElementById('file').click(); true`);
    await waitFor("!document.getElementById('consent').hidden");
    check("re-send card says attempt 2 with the same key", (await evaluate("document.getElementById('consent-purpose').textContent")).includes(`${key1}; attempt 2`));
    await evaluate(`document.getElementById('c-once').click(); true`);
    await waitFor("window.__cc.filing && window.__cc.filing.status === 'filed'", 25000);
    const again = await evaluate("JSON.stringify(window.__cc.filing)");
    check("manual re-send replays the original incident (no second filing)", again.includes('"replayed":true'), again);
    const sends = await evaluate("window.__cc.ledger.entries.filter(e => e.purpose === 'file_joint_incident').length");
    check("exactly two filing sends on the wire: the timed-out one and the manual re-send", sends === 2, String(sends));
  }
  await evaluate(`document.getElementById('step-5').scrollIntoView(); true`);
  await shot(`${real ? "real-" : ""}${slowWrite ? "06-outcome-unknown" : "06-filed"}.png`);
  // Ledger completeness in the browser: compare with what the stub origins received.
  const led = JSON.parse(await evaluate("JSON.stringify(window.__cc.ledger.entries.map(e => ({o: e.origin, s: e.sha256, c: e.consent, p: e.purpose, r: e.response_summary})))"));
  if (stubs) {
    const { createHash } = await import("node:crypto");
    const got = stubs.log.map((l) => createHash("sha256").update(l.body).digest("hex")).sort();
    // Every received request is in the ledger; a ledger entry with no arrival must be one the
    // page itself marked "outcome unknown" (a network error before it arrived).
    const ledHashes = led.map((e) => e.s);
    const missing = got.filter((h) => !ledHashes.includes(h));
    const extra = led.filter((e) => !got.includes(e.s) && !/outcome unknown/.test(e.r));
    check("ledger lists every request the other origins received (bytes hash match)", missing.length === 0 && extra.length === 0, `${led.length} ledger entries, ${got.length} received, ${missing.length} missing, ${extra.length} unexplained`);
    check("every request carried the asker origin header", stubs.log.every((l) => l.origin === cohort.asker.origin));
  }
  check("every ledger entry has a consent value", led.every((e) => e.c && e.c.startsWith("approved")));
  check("ledger panel rendered all entries", (await evaluate("document.querySelectorAll('#ledger li').length")) === led.length);
  const csp = consoleLines.filter((l) => /Content Security Policy|EXCEPTION/.test(l));
  check("consent modal is really invisible when closed", await evaluate("getComputedStyle(document.getElementById('consent')).display === 'none'"));
  check("LLM checkbox not shown without a server key", await evaluate("getComputedStyle(document.getElementById('llm-toggle')).display === 'none'"));
  check("no CSP violations or page exceptions", csp.length === 0, csp.join(" | "));
  await evaluate(`window.scrollTo(0,0); true`);
  await shot("07-ledger.png");
  // One "Show details" toggle opened (the count's math), for the screenshot set.
  await evaluate("(() => { const b = document.querySelector('[aria-controls=fold-math]'); b.click(); b.scrollIntoView({ block: 'start' }); return b.getAttribute('aria-expanded'); })()");
  await shot("07b-details-expanded.png");
  if (real && !slowWrite) {
    // One-click handoff: the button opens /assistant.html in a new tab with its chat box already
    // holding the code-built query. Nothing is sent from there; the visitor presses Send.
    const sentBefore = await evaluate("window.__cc.ledger.entries.length");
    await cdp("Runtime.evaluate", { expression: `document.getElementById('agent-open').click(); true`, userGesture: true }); // popups need a user gesture
    let tab;
    for (let i = 0; i < 100 && !tab; i++) {
      tab = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page" && /\/assistant(\.html)?$/.test(t.url));
      if (!tab) await sleep(100);
    }
    // Workers static assets redirect /assistant.html to /assistant (html_handling auto-trailing-slash).
    check("'Open the assistant' opens /assistant.html in a new tab", !!tab, tab && tab.url);
    if (tab) {
      const ws2 = new WebSocket(tab.webSocketDebuggerUrl); await new Promise((r) => ws2.addEventListener("open", r));
      const pend2 = new Map(); let id2 = 0;
      ws2.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id && pend2.has(msg.id)) { pend2.get(msg.id)(msg.result || msg.error); pend2.delete(msg.id); } });
      const cdp2 = (method, params = {}) => new Promise((res) => { const i = ++id2; pend2.set(i, res); ws2.send(JSON.stringify({ id: i, method, params })); });
      const ev2 = async (expr) => (await cdp2("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true })).result?.value;
      for (let i = 0; i < 100 && !(await ev2("(document.querySelector('#ns-input') || {}).value || ''")); i++) await sleep(150);
      const filled = await ev2("(document.querySelector('#ns-input') || {}).value || ''");
      let q = null; try { q = JSON.parse(filled.slice(filled.indexOf("{"))); } catch {}
      check("assistant chat box is pre-filled with the same code-built query (not sent)", q && q.schema === "neighbor-query/0.1" && q.asker === cohort.asker.origin && q.field === "notional" && !(await ev2("document.querySelectorAll('.ns-msg, .ns-bubble, [class*=\"user\"]').length > 99")), filled.slice(0, 100));
      check("handoff message left no copy behind in the tab's sessionStorage", (await ev2("sessionStorage.getItem('neighbor-handoff-message')")) === null);
      await cdp2("Page.enable"); await cdp2("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
      if (!process.env.NOSHOT) { const r = await cdp2("Page.captureScreenshot", { format: "png" }); writeFileSync(join(out, "08-assistant-handoff.png"), Buffer.from(r.data, "base64")); }
      ws2.close();
    }
    check("handoff sent nothing: no new asker ledger entries", (await evaluate("window.__cc.ledger.entries.length")) === sentBefore);
  }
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
