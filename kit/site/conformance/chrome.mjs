// A real headless Chrome backend for the §6 scenarios. It has the same shape as
// harness.mjs runVisitorTurn() (cards, router, web, result, error, trace), so
// scenarios.mjs runs unchanged on either backend.
//
// What is real here: Chrome loads the site's /assistant.html, runs the spec runtime from
// /runtime/, enforces CORS, CSP and Origin for every request, and the runtime's own
// consent cards are clicked in the DOM. What is scripted: the model (a ScriptedRouter
// behind a local HTTP server with a fake key). Error cases replace one served file in the
// browser's view through DevTools Fetch interception; the origin servers are not changed.
//
// Run it in a private network namespace (the shared box has other servers on the cohort
// ports) and with --no-sandbox (Chrome cannot create its sandbox inside the user
// namespace): unshare -rn sh -c 'ip link set lo up; node scripts/record-chrome-conformance.mjs'
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { ScriptedRouter } from "./scripted-router.mjs";
import { FAKE_KEY } from "./harness.mjs";
import { startSite } from "../site-server.mjs";
import { HELLO_PUBLIC } from "../examples/hello/build.mjs";
import { listSites, loadCohort } from "../cohort.mjs";

const COHORT_ORIGINS = new Set(listSites(loadCohort()).map((x) => x.origin));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Cdp {
  constructor(wsUrl) { this.wsUrl = wsUrl; this.id = 0; this.pending = new Map(); this.handlers = new Map(); }
  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => { this.ws.addEventListener("open", resolve); this.ws.addEventListener("error", reject); });
    this.ws.addEventListener("message", (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id); this.pending.delete(msg.id);
        msg.error ? p.rej(new Error(`${msg.error.message}`)) : p.res(msg.result);
      } else if (msg.method) {
        const h = this.handlers.get(msg.sessionId || "");
        if (h) h(msg.method, msg.params);
      }
    });
  }
  send(method, params = {}, sessionId) {
    return new Promise((res, rej) => {
      const id = ++this.id;
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }
  on(sessionId, fn) { this.handlers.set(sessionId, fn); }
  close() { try { this.ws.close(); } catch {} }
}

export async function launchChrome({ chrome = process.env.CHROME || "/usr/bin/google-chrome" } = {}) {
  const profile = mkdtempSync(path.join(os.tmpdir(), "neighbor-chrome-"));
  const proc = spawn(chrome, [
    "--headless=new", "--no-sandbox", "--disable-gpu", "--no-first-run", "--disable-extensions",
    `--user-data-dir=${profile}`, "--remote-debugging-port=0", "--window-size=1280,900", "about:blank",
  ], { stdio: "ignore" });
  const portFile = path.join(profile, "DevToolsActivePort");
  for (let i = 0; i < 100 && !existsSync(portFile); i++) await sleep(100);
  if (!existsSync(portFile)) { proc.kill("SIGKILL"); throw new Error("Chrome did not start (no DevToolsActivePort)"); }
  const [port, wsPath] = readFileSync(portFile, "utf8").trim().split("\n");
  const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  const cdp = new Cdp(`ws://127.0.0.1:${port}${wsPath}`);
  await cdp.connect();
  return {
    cdp, proc, version: version.Browser,
    async close() {
      cdp.close();
      proc.kill("SIGKILL");
      await sleep(100);
      try { rmSync(profile, { recursive: true, force: true }); } catch {}
    },
  };
}

/** The scripted router over HTTP with CORS, so a page can use it as a visitor-chosen provider. */
export async function startRouterServer(router) {
  const server = http.createServer(async (req, res) => {
    const cors = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": req.headers["access-control-request-headers"] || "authorization, content-type",
      "access-control-allow-methods": "GET, POST, OPTIONS",
      "access-control-max-age": "0",
    };
    if (req.method === "OPTIONS") { res.writeHead(204, cors); return res.end(); }
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const url = new URL(req.url, `http://127.0.0.1`);
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
    const out = await router.respond({ method: req.method, url, headers, body: Buffer.concat(chunks).toString("utf8") });
    const h = { ...cors };
    out.headers.forEach((v, k) => { h[k] = v; });
    res.writeHead(out.status, h);
    res.end(Buffer.from(await out.arrayBuffer()));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { port: server.address().port, close: () => new Promise((r) => server.close(r)) };
}

function portOpen(port) {
  return new Promise((resolve) => {
    const s = net.connect(port, "127.0.0.1");
    s.once("connect", () => { s.destroy(); resolve(true); });
    s.once("error", () => resolve(false));
  });
}

/** An origin with nothing of its own but the runtime and a page, for the "other origin" cases. */
export async function ensureServed(pageOrigin) {
  const u = new URL(pageOrigin);
  const port = Number(u.port);
  if (await portOpen(port)) return null;
  const site = { id: "intruder", role: "other", origin: pageOrigin, port };
  return startSite({ site, publicDir: HELLO_PUBLIC, tools: [], mcpOrigins: [] });
}

export class ChromeWeb {
  constructor(pageOrigin) { this.pageOrigin = pageOrigin; this.records = []; this.replaced = new Map(); this.assets = 0; }
  replace(url, json) { this.replaced.set(new URL(url).href, json); }
}

/**
 * Same options and result as harness.js runVisitorTurn, plus:
 * :param chrome: a launchChrome() handle
 * :param pagePath: the page to open (default /assistant.html on a cohort origin, / elsewhere)
 * :param viaUi: type into the chat box and click Send instead of calling engine.runTurn
 * :param shots: {dir, name} to save a screenshot at the end
 */
export async function runChromeTurn(opts) {
  const { chrome, pageOrigin, pagePath = COHORT_ORIGINS.has(pageOrigin) ? "/assistant.html" : "/", rules, message, decide = () => "allow", slyData, stage, key = FAKE_KEY, useRouter = true, viaUi = false, shots } = opts;
  const cdp = chrome.cdp;
  const extra = await ensureServed(pageOrigin);
  const router = new ScriptedRouter({ rules, key: key || FAKE_KEY });
  const routerServer = await startRouterServer(router);
  router.origin = `http://127.0.0.1:${routerServer.port}`;
  router.base = `${router.origin}/v1`;
  const web = new ChromeWeb(pageOrigin);
  if (stage) stage(web);
  const out = { cards: [], router, web, result: null, error: null, trace: null, console: [], screenshot: null };

  const { browserContextId } = await cdp.send("Target.createBrowserContext", { disposeOnDetach: true });
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank", browserContextId });
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  const S = (method, params) => cdp.send(method, params, sessionId);
  const evaluate = async (expression) => {
    const r = await S("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };

  const byId = new Map();
  const order = [];
  const fulfilled = new Set();
  cdp.on(sessionId, (method, p) => {
    if (method === "Network.requestWillBeSent") {
      const rq = p.request;
      if (!/^https?:/.test(rq.url)) return;
      // The page and its own scripts are not part of the evidence of what the runtime contacted.
      const u0 = new URL(rq.url);
      if (u0.origin === pageOrigin && (u0.pathname.startsWith("/runtime/") || u0.pathname.startsWith("/neighbor-site/") || u0.pathname === pagePath || u0.pathname === "/favicon.ico")) { web.assets += 1; return; }
      const rec = {
        seq: order.length + 1, method: rq.method, url: rq.url, origin: new URL(rq.url).origin, status: null, outcome: "pending",
        authorization: Object.keys(rq.headers || {}).some((h) => h.toLowerCase() === "authorization"),
        postData: rq.postData || "", requestId: p.requestId, type: p.type,
      };
      byId.set(p.requestId, rec); order.push(rec); web.records.push(rec);
    } else if (method === "Network.responseReceived") {
      const rec = byId.get(p.requestId); if (rec) rec.status = p.response.status;
    } else if (method === "Network.loadingFailed") {
      const rec = byId.get(p.requestId);
      if (rec) { rec.failed = p.errorText; rec.cors = p.corsErrorStatus?.corsError || (p.blockedReason === "cors" ? "blocked" : ""); }
    } else if (method === "Fetch.requestPaused") {
      const url = new URL(p.request.url).href;
      if (web.replaced.has(url)) {
        fulfilled.add(url);
        S("Fetch.fulfillRequest", {
          requestId: p.requestId, responseCode: 200,
          responseHeaders: [
            { name: "content-type", value: "application/json" },
            { name: "access-control-allow-origin", value: "*" },
            { name: "cache-control", value: "no-store" },
          ],
          body: Buffer.from(JSON.stringify(web.replaced.get(url))).toString("base64"),
        }).catch(() => {});
      } else S("Fetch.continueRequest", { requestId: p.requestId }).catch(() => {});
    } else if (method === "Runtime.consoleAPICalled" && p.type === "error") {
      out.console.push("console.error " + p.args.map((a) => a.description || a.value).join(" ").split("\n")[0]);
    } else if (method === "Runtime.exceptionThrown") {
      out.console.push(`EXCEPTION ${p.exceptionDetails.exception?.description || p.exceptionDetails.text}`);
    } else if (method === "Log.entryAdded") {
      out.console.push(`${p.entry.level} ${p.entry.text}`);
    }
  });

  try {
    await S("Page.enable"); await S("Runtime.enable"); await S("Log.enable"); await S("Network.enable");
    await S("Network.setCacheDisabled", { cacheDisabled: true });
    await S("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    if (web.replaced.size) {
      await S("Fetch.enable", { patterns: [...web.replaced.keys()].map((u) => ({ urlPattern: u, requestStage: "Request" })) });
    }
    if (key && useRouter) {
      const seed = `try{if(location.origin===${JSON.stringify(pageOrigin)}){`
        + `sessionStorage.setItem("nsweb-byok-tab-key",${JSON.stringify(key)});sessionStorage.setItem("nsweb-byok-key",${JSON.stringify(key)});`
        + `sessionStorage.setItem("nsweb-byok-model","");sessionStorage.setItem("nsweb-byok-router",${JSON.stringify(router.base)});}}catch(e){}`;
      await S("Page.addScriptToEvaluateOnNewDocument", { source: seed });
    }
    await S("Page.navigate", { url: pageOrigin + pagePath });
    for (let i = 0; i < 200; i++) {
      if (await evaluate("typeof window.ccEngine !== 'undefined' || /^The assistant could not load/i.test(document.getElementById('assistant-status')?.textContent||'')")) break;
      await sleep(100);
    }
    if (!(await evaluate("typeof window.ccEngine !== 'undefined'"))) {
      const status = await evaluate("document.getElementById('assistant-status')?.textContent || document.body.innerText.slice(0,200)");
      const why = out.console.find((l) => /Assistant startup failed/.test(l)) || "";
      throw new Error(`the assistant did not boot: ${status} ${why}`.trim());
    }
    // Record each consent card as the runtime raises it, then let the runtime's own UI show it.
    await evaluate(`(() => { const e = window.ccEngine; window.__cards = []; const orig = e.onConsent;
      e.onConsent = (info) => { window.__cards.push({ kind: info.kind, phase: info.phase || "call", peerLabel: info.peerLabel, peerOrigin: info.peerOrigin, requestText: String(info.requestText || "").slice(0, 300) });
        return orig ? orig.call(e, info) : "allow"; }; return true; })()`);

    if (viaUi) {
      await evaluate(`(() => { const i = document.getElementById("ns-input"); i.value = ${JSON.stringify(message)}; i.dispatchEvent(new Event("input", { bubbles: true })); document.getElementById("ns-send").click(); return true; })()`);
    } else {
      await evaluate(`(() => { window.__done = null; window.ccEngine.runTurn(${JSON.stringify(message)}, ${JSON.stringify(slyData ? { slyData } : {})})
        .then((r) => { window.__done = { ok: true, text: r.text }; }, (e) => { window.__done = { ok: false, message: String(e && e.message || e) }; }); return true; })()`);
    }
    let handled = 0;
    const deadline = Date.now() + 90000;
    let finished = false;
    while (Date.now() < deadline && !finished) {
      const cards = await evaluate("window.__cards.length");
      if (cards > handled) {
        const card = await evaluate(`window.__cards[${handled}]`);
        const decision = decide(card) || "allow";
        out.cards.push({ ...card, requestsBefore: web.records.length, decision });
        // The card is in the page's DOM; click its button like a visitor.
        const clicked = await evaluate(`(() => { const all = [...document.querySelectorAll('.ns-consent .ns-consent-actions button[data-d="${decision}"]')]; const b = all[all.length - 1]; if (!b) return false; b.click(); return true; })()`);
        if (!clicked) throw new Error("no consent button in the page for decision " + decision);
        handled += 1;
        continue;
      }
      if (viaUi) {
        finished = await evaluate(`document.querySelector(".ns-inputbar")?.dataset.turnActive === "false" && !!document.querySelector(".ns-msg.user") && window.__cards.length === ${handled}`);
      } else {
        finished = !!(await evaluate("window.__done"));
      }
      if (!finished) await sleep(60);
    }
    if (!finished) throw new Error("the turn did not finish within 90 s");
    if (viaUi) {
      const text = await evaluate(`(() => { const bots = [...document.querySelectorAll(".ns-msg.bot:not(.ns-consent)")]; const t = bots.length ? bots[bots.length - 1].textContent : ""; return t; })()`);
      out.result = { text };
      if (/^⚠️/.test(text)) out.error = new Error(text.replace(/^⚠️\s*/, ""));
    } else {
      const done = await evaluate("window.__done");
      if (done.ok) out.result = { text: done.text }; else out.error = new Error(done.message);
    }
    out.trace = JSON.parse(await evaluate(`(() => { try { return JSON.stringify(window.ccEngine.trace.events, (k, v) => (typeof v === "function" ? undefined : v)); } catch (e) { return "[]"; } })()`));
    if (shots) {
      const r = await S("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
      out.screenshot = Buffer.from(r.data, "base64");
    }
    await sleep(150);
  } catch (error) {
    out.error = out.error || error;
  } finally {
    // Outcomes, as a browser reports them.
    for (const rec of order) {
      if (rec.method === "OPTIONS" && !rec.failed) rec.outcome = `CORS preflight answered ${rec.status}`;
      else if (rec.failed) rec.outcome = rec.cors ? `CORS refused (${rec.cors}; browser blocked the response)` : `network error: ${rec.failed}`;
      else if (web.replaced.has(new URL(rec.url).href) && fulfilled.has(new URL(rec.url).href)) rec.outcome = "staged";
      else if (rec.url.startsWith(router.origin)) rec.outcome = "router";
      else if (rec.origin === pageOrigin) rec.outcome = "same-origin";
      else rec.outcome = "cors-ok";
    }
    try { await cdp.send("Target.disposeBrowserContext", { browserContextId }); } catch {}
    await routerServer.close();
    if (extra) await extra.close();
  }
  return out;
}

/** Open a page in a fresh browser context; returns {evaluate, console, close}. */
export async function openPage(chrome, url) {
  const cdp = chrome.cdp;
  const { browserContextId } = await cdp.send("Target.createBrowserContext", { disposeOnDetach: true });
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank", browserContextId });
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  const consoleLines = [];
  cdp.on(sessionId, (method, p) => {
    if (method === "Runtime.exceptionThrown") consoleLines.push(`EXCEPTION ${p.exceptionDetails.exception?.description || p.exceptionDetails.text}`);
    if (method === "Log.entryAdded") consoleLines.push(`${p.entry.level} ${p.entry.text}`);
  });
  await cdp.send("Page.enable", {}, sessionId); await cdp.send("Runtime.enable", {}, sessionId); await cdp.send("Log.enable", {}, sessionId);
  await cdp.send("Page.navigate", { url }, sessionId);
  await sleep(500);
  return {
    console: consoleLines,
    async evaluate(expression) {
      const r = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    },
    async close() { try { await cdp.send("Target.disposeBrowserContext", { browserContextId }); } catch {} },
  };
}
