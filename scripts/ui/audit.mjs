#!/usr/bin/env node
// UI audit: every neighbor screen at 390 px and 1280 px (plus a 360 px overflow check), with
// axe-core (WCAG 2.0/2.1/2.2 A+AA rules) and a few design-system probes that axe does not cover
// (reduced motion, dark mode, focus styles, live regions, horizontal overflow).
// Starts the 11 real Node origins itself, so run it in a private network namespace:
//   unshare -rn sh -c 'ip link set lo up && node scripts/ui/audit.mjs --out evidence/ui/before'
// Writes <out>/<screen>-390.png, <screen>-1280.png, <screen>-1280-dark.png (flow states: -390-dark),
// and <out>/audit.json. Exit 0 always unless
// the harness itself fails (findings are data, not a test failure); --strict exits 1 on any axe
// violation.
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, "../..");
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const out = resolve(opt("--out", join(ROOT, "evidence/ui/audit")));
const strict = args.includes("--strict");
const noShots = args.includes("--no-shots");
const chrome = opt("--chrome", process.env.CHROME || "/usr/bin/google-chrome");
mkdirSync(out, { recursive: true });
const axeSource = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const cohort = JSON.parse(readFileSync(join(ROOT, "kit/contract/cohort.json"), "utf8"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { launchOrigins } = await import("../e2e/launch.mjs");
const launched = await launchOrigins({ windowSeconds: 60 });
if (launched.notUp.length) console.log("not up:", launched.notUp.join(","));

const o = (id) => [cohort.asker, cohort.vendor, ...cohort.tallies, ...cohort.responders].find((x) => x.id === id).origin;
const screens = [
  { id: "asker-app", url: o("asker") + "/", ready: "window.__cc && window.__cc.phase === 'ready'", file: "asker/public/index.html" },
  { id: "asker-assistant", url: o("asker") + "/assistant.html", file: "sites/asker/index.html (+ kit/site/web/assistant.*)" },
  { id: "vendor-status", url: o("vendor") + "/", file: "vendor/site/index.html" },
  { id: "vendor-changelog", url: o("vendor") + "/changelog.html", file: "vendor/site/changelog.html" },
  { id: "vendor-incidents", url: o("vendor") + "/incidents.html", file: "vendor/site/incidents.html" },
  { id: "vendor-assistant", url: o("vendor") + "/assistant.html", file: "sites/vendor/index.html" },
  { id: "tally-a-home", url: o("tally-a") + "/", file: "sites/tally-a/index.html (fallback)" },
  { id: "tally-a-assistant", url: o("tally-a") + "/assistant.html", file: "sites/tally-a/index.html" },
  { id: "tally-b-assistant", url: o("tally-b") + "/assistant.html", file: "sites/tally-b/index.html" },
  { id: "r1-landing", url: o("r1") + "/", file: "responder/src/landing.mjs" },
  ...cohort.responders.map((r) => ({ id: `${r.id}-assistant`, url: r.origin + "/assistant.html", file: `sites/${r.id}/index.html` })),
];

const profile = mkdtempSync(join(tmpdir(), "neighbor-ui-audit-"));
const proc = spawn(chrome, ["--headless=new", "--no-sandbox", "--disable-gpu", "--no-first-run", "--disable-extensions", `--user-data-dir=${profile}`, "--remote-debugging-port=0", "--hide-scrollbars", "about:blank"], { stdio: "ignore" });
let ws, id = 0; const pending = new Map(); const consoleLines = [];
const cdp = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
async function evaluate(expr) {
  const r = await cdp("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}
async function waitFor(expr, ms = 20000) { const t = Date.now(); while (Date.now() - t < ms) { try { if (await evaluate(expr)) return true; } catch {} await sleep(100); } return false; }
async function viewport(width, scheme = "light") {
  await cdp("Emulation.setDeviceMetricsOverride", { width, height: width < 600 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 600 });
  await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });
}
async function shot(name) {
  if (noShots) return;
  const r = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
  writeFileSync(join(out, name), Buffer.from(r.data, "base64"));
}
async function nav(url, ready) {
  await cdp("Page.navigate", { url });
  await waitFor("document.readyState === 'complete'");
  if (ready) await waitFor(ready);
  await sleep(900); // assistant mount, fonts, async renders
}
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
async function axe() {
  if (!(await evaluate("typeof window.axe === 'object'"))) await evaluate(axeSource + ";true");
  const r = await evaluate(`axe.run(document, { runOnly: { type: "tag", values: ${JSON.stringify(AXE_TAGS)} }, resultTypes: ["violations"] }).then(r => r.violations.map(v => ({ id: v.id, impact: v.impact, tags: v.tags.filter(t => /^wcag/.test(t)), help: v.help, nodes: v.nodes.length, sample: v.nodes.slice(0, 3).map(n => n.target.join(" ") + (n.any[0] && n.any[0].message ? " :: " + n.any[0].message.slice(0, 140) : "")) })))`);
  return r;
}
// Probes for criteria axe does not decide.
const PROBE = `(() => {
  const rules = []; for (const s of document.styleSheets) { try { for (const r of s.cssRules) rules.push(r); } catch {} }
  const text = rules.map(r => r.cssText).join("\\n");
  const fs = new Set(); for (const el of document.querySelectorAll("body *")) { if (el.offsetParent !== null && el.childNodes.length && [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) fs.add(getComputedStyle(el).fontSize); }
  return {
    title: document.title,
    landmarks: { main: document.querySelectorAll("main,[role=main]").length, header: document.querySelectorAll("header,[role=banner]").length, nav: document.querySelectorAll("nav,[role=navigation]").length, footer: document.querySelectorAll("footer,[role=contentinfo]").length },
    h1: document.querySelectorAll("h1").length,
    liveRegions: document.querySelectorAll("[aria-live],[role=status],[role=alert],[role=log],output").length,
    reducedMotion: /prefers-reduced-motion/.test(text),
    darkMode: /prefers-color-scheme:\\s*dark/.test(text),
    focusVisible: /:focus-visible/.test(text),
    outlineNone: /outline:\\s*(none|0)/.test(text),
    customProps: (text.match(/--[a-z0-9-]+:/g) || []).length,
    distinctFontSizes: [...fs].sort((a, b) => parseFloat(a) - parseFloat(b)),
    inlineStyleBlocks: document.querySelectorAll("style").length,
    styleAttrs: document.querySelectorAll("[style]").length,
    overflowX: document.documentElement.scrollWidth - innerWidth,
    smallTargets: [...document.querySelectorAll("button,a,input,select,summary,[role=button]")].filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && (r.height < 24 || r.width < 24) && !(e.tagName === "A" && getComputedStyle(e).display === "inline"); }).length,
  };
})()`;

// Keyboard: press Tab like a visitor and record where focus lands and whether it is visible.
async function key(k, shift = false) {
  const code = { Tab: 9, Escape: 27, Enter: 13 }[k];
  for (const type of ["rawKeyDown", "keyUp"]) await cdp("Input.dispatchKeyEvent", { type, key: k, code: k, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code, modifiers: shift ? 8 : 0 });
  await sleep(40);
}
const FOCUSED = `(() => { const a = document.activeElement; if (!a || a === document.body) return null; const cs = getComputedStyle(a);
  return { sel: a.id ? "#" + a.id : a.tagName.toLowerCase() + (a.className ? "." + String(a.className).split(" ")[0] : ""), visible: (cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) >= 2) || cs.boxShadow !== "none", inConsent: !!a.closest("#consent") }; })()`;
async function tabWalk(n) { const seen = []; for (let i = 0; i < n; i++) { await key("Tab"); seen.push(await evaluate(FOCUSED)); } return seen.filter(Boolean); }

const results = { started: new Date().toISOString(), commit: null, chrome, axe_version: null, screens: [] };
try {
  let target, port;
  for (let i = 0; i < 100 && !target; i++) {
    try { port = port || Number(readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]); target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page"); } catch {}
    if (!target) await sleep(200);
  }
  if (!target) throw new Error("no Chrome page target");
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) { const p = pending.get(msg.id); pending.delete(msg.id); msg.error ? p.rej(new Error(msg.error.message)) : p.res(msg.result); }
    if (msg.method === "Runtime.exceptionThrown") consoleLines.push("EXCEPTION " + (msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text));
    if (msg.method === "Log.entryAdded" && /Security Policy/.test(msg.params.entry.text)) consoleLines.push("CSP " + msg.params.entry.text.slice(0, 200));
  });
  await cdp("Page.enable"); await cdp("Runtime.enable"); await cdp("Log.enable");

  const record = async (s, extra = {}) => {
    const entry = { id: s.id, url: s.url, file: s.file, ...extra };
    await viewport(1280); await nav(s.url, s.ready);
    if (s.drive) await s.drive();
    entry.axe = await axe(); entry.probe1280 = await evaluate(PROBE);
    await shot(`${s.id}-1280.png`);
    await viewport(1280, "dark"); await sleep(200);
    entry.axeDark = (await axe()).filter((v) => v.id === "color-contrast");
    await shot(`${s.id}-1280-dark.png`);
    await viewport(390); await sleep(400);
    entry.probe390 = await evaluate(PROBE); entry.axe390 = (await axe()).filter((v) => !entry.axe.some((w) => w.id === v.id));
    await shot(`${s.id}-390.png`);
    await viewport(360); await sleep(300);
    entry.overflow360 = await evaluate("document.documentElement.scrollWidth - innerWidth");
    results.screens.push(entry);
    console.log(`${s.id}: axe ${entry.axe.length} rule(s) [${entry.axe.map((v) => v.id + "×" + v.nodes).join(", ")}], dark-contrast ${entry.axeDark.reduce((n, v) => n + v.nodes, 0)}, overflow360 ${entry.overflow360}px`);
  };
  for (const s of screens) await record(s);

  // The asker demo flow, state by state (1280 px for the flow, then each state at 390 px too).
  const askerUrl = o("asker") + "/";
  const flowState = async (name, prep) => {
    const entry = { id: `asker-${name}`, url: askerUrl, file: "asker/public/index.html + js/app.js (state: " + name + ")" };
    await sleep(450); // let the consent card's 200 ms entrance finish before measuring contrast
    entry.axe = await axe(); entry.probe1280 = await evaluate(PROBE);
    await shot(`asker-${name}-1280.png`);
    await viewport(390); await sleep(300);
    entry.axe390 = (await axe()).filter((v) => !entry.axe.some((w) => w.id === v.id)); entry.probe390 = await evaluate(PROBE);
    entry.overflow360 = entry.probe390.overflowX;
    await shot(`asker-${name}-390.png`);
    await viewport(390, "dark"); await sleep(200);
    entry.axeDark = (await axe()).filter((v) => v.id === "color-contrast");
    await shot(`asker-${name}-390-dark.png`);
    await viewport(1280); await sleep(200);
    results.screens.push(entry);
    console.log(`${entry.id}: axe ${entry.axe.length} rule(s) [${entry.axe.map((v) => v.id + "×" + v.nodes).join(", ")}]`);
  };
  await viewport(1280); await nav(askerUrl, "window.__cc && window.__cc.phase === 'ready'");
  const walk = await tabWalk(30);
  results.keyboard = { asker_tab_walk: walk.map((f) => f.sel), focus_not_visible: walk.filter((f) => !f.visible).map((f) => f.sel), skip_link_first: walk[0]?.sel === "a.skip-link" };
  console.log(`keyboard: ${walk.length} stops, first ${walk[0]?.sel}, ${results.keyboard.focus_not_visible.length} without a visible ring`);
  await evaluate(`document.getElementById('symptom').value = 'CFO says trade notionals look 1000x too big this morning'; document.getElementById('suggest').click(); true`);
  await sleep(300);
  await evaluate(`document.getElementById('ask').click(); true`);
  await waitFor("!document.getElementById('consent').hidden", 10000);
  await flowState("consent");
  {
    const trap = await tabWalk(12);
    results.keyboard.consent_focus_trapped = trap.length > 0 && trap.every((f) => f.inConsent);
    results.keyboard.consent_focus_not_visible = trap.filter((f) => !f.visible).map((f) => f.sel);
    console.log(`keyboard: consent card keeps focus over 12 Tabs: ${results.keyboard.consent_focus_trapped}`);
  }
  for (let n = 0; n < 400; n++) {
    const phase = await evaluate("window.__cc.phase");
    if (["ready-to-file", "done", "error"].includes(phase)) break;
    if (await evaluate("!document.getElementById('consent').hidden")) await evaluate(`document.getElementById('c-always').click(); true`);
    await sleep(60);
  }
  await flowState("ready-to-file");
  await evaluate(`document.getElementById('file').click(); true`);
  await waitFor("!document.getElementById('consent').hidden", 10000);
  await flowState("irreversible-consent");
  // Escape on the irreversible card declines: nothing is sent, focus returns to step 5.
  await key("Escape");
  await waitFor("document.getElementById('consent').hidden && document.getElementById('filing').textContent.includes('Not filed')", 5000);
  results.keyboard.escape_declines_irreversible = await evaluate("document.getElementById('consent').hidden && document.getElementById('filing').textContent.includes('Not filed')");
  results.keyboard.focus_after_escape = (await evaluate(FOCUSED))?.sel || null;
  console.log(`keyboard: Escape declined the filing: ${results.keyboard.escape_declines_irreversible}; focus then on ${results.keyboard.focus_after_escape}`);
  await waitFor("!document.getElementById('file').disabled", 5000);
  await evaluate(`document.getElementById('file').click(); true`);
  await waitFor("!document.getElementById('consent').hidden", 10000);
  await evaluate(`document.getElementById('c-once').click(); true`);
  await waitFor("String(window.__cc.phase).startsWith('filed:')", 20000);
  await flowState("filed");
  // The vendor's incident list with the filing in it (the populated "ledger" view; 6-column table).
  await record({ id: "vendor-incidents-filed", url: o("vendor") + "/incidents", file: "vendor/site/incidents.html (with QMD-INC-0001)" });
} catch (e) {
  results.error = e.stack || String(e); console.error(e);
} finally {
  results.console = consoleLines;
  results.axe_version = await evaluate("window.axe && axe.version").catch(() => null);
  results.finished = new Date().toISOString();
  writeFileSync(join(out, "audit.json"), JSON.stringify(results, null, 2));
  proc.kill("SIGKILL"); await sleep(300); try { rmSync(profile, { recursive: true, force: true }); } catch {}
  await launched.stop();
  const total = results.screens.reduce((n, s) => n + s.axe.length + (s.axe390 || []).length, 0);
  console.log(`${results.screens.length} screens, ${total} axe rule violations (light), ${results.screens.reduce((n, s) => n + (s.axeDark || []).length, 0)} dark-mode contrast; written ${out}`);
  process.exit(results.error ? 2 : strict && total ? 1 : 0);
}
