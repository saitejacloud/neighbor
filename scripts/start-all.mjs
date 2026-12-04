// Start all 11 neighbor origins on their cohort.json ports (127.0.0.1 only).
//
//   node scripts/start-all.mjs                 # run until Ctrl+C
//   node scripts/start-all.mjs --smoke         # start, check every origin, stop (exit 0/1)
//   node scripts/start-all.mjs --only r1,tally-a,tally-b
//   node scripts/start-all.mjs --log-dir ./neighbor-logs --fresh-state
//
// Each origin runs as one process, kit/site/front.mjs with NEIGHBOR_ID set: a site front on the
// cohort port (published agent bundle from sites/<id>/, /runtime/, /assistant.html, request
// log) that proxies everything else (/mcp, the service's pages, /.well-known/neighbor.json,
// /internal/*) to the service's own `<service>/server.mjs` (contract §5.1), which listens on
// cohort port + 1000. A service without server.mjs yet gets the bundle alone.
// Passes through NEIGHBOR_STATE_DIR, NEIGHBOR_KEY_DIR, NEIGHBOR_LOG_DIR, NEIGHBOR_QUERY_WINDOW_SECONDS, NEIGHBOR_NOW.
// --fresh-state makes a new temp NEIGHBOR_STATE_DIR for this run (keys stay where they are
// unless NEIGHBOR_KEY_DIR is set). Origins start in order: tallies, vendor, responders, asker.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { REPO_ROOT, listSites, loadCohort } from "../kit/site/cohort.mjs";

function parseArgs(argv) {
  const opts = { smoke: false, only: null, logDir: null, freshState: false, timeoutMs: 20000, quiet: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--smoke") opts.smoke = true;
    else if (a === "--fresh-state") opts.freshState = true;
    else if (a === "--quiet") opts.quiet = true;
    else if (a === "--only") opts.only = new Set(String(argv[++i] || "").split(",").filter(Boolean));
    else if (a === "--log-dir") opts.logDir = path.resolve(argv[++i]);
    else if (a === "--timeout-ms") opts.timeoutMs = Number(argv[++i]);
    else if (a === "--help" || a === "-h") {
      console.log("Usage: node scripts/start-all.mjs [--smoke] [--only ids] [--log-dir DIR] [--fresh-state] [--timeout-ms N] [--quiet]");
      process.exit(0);
    } else throw new Error(`Unknown argument: ${a}`);
  }
  return opts;
}

function portFree(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once("error", () => resolve(false));
    srv.listen(port, "127.0.0.1", () => srv.close(() => resolve(true)));
  });
}

async function waitReady(site, deadline) {
  const url = `http://127.0.0.1:${site.port}/agent-manifest.json`;
  let last = "";
  while (Date.now() < deadline) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(1000) });
      if (r.ok) {
        const m = await r.json();
        return { ok: true, network: m.networks && m.networks[0] && m.networks[0].name, cors: r.headers.get("access-control-allow-origin") };
      }
      last = `HTTP ${r.status}`;
    } catch (e) { last = e.message; }
    await new Promise((res) => setTimeout(res, 150));
  }
  return { ok: false, error: last || "no answer" };
}

async function mcpProbe(site) {
  try {
    const r = await fetch(`http://127.0.0.1:${site.port}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "start-all", version: "0" } } }),
      signal: AbortSignal.timeout(2000),
    });
    return r.ok ? "ok" : `HTTP ${r.status}`;
  } catch (e) { return e.message; }
}

export async function startAll(opts = {}) {
  const cohort = loadCohort();
  const sites = listSites(cohort).filter((s) => !opts.only || opts.only.has(s.id));
  const env = { ...process.env };
  if (opts.logDir) env.NEIGHBOR_LOG_DIR = opts.logDir;
  if (opts.freshState) env.NEIGHBOR_STATE_DIR = mkdtempSync(path.join(os.tmpdir(), "neighbor-state-"));
  const busy = [];
  for (const s of sites) if (!(await portFree(s.port))) busy.push(`${s.id}:${s.port}`);
  if (busy.length) {
    throw new Error(`Ports already in use: ${busy.join(", ")}. Stop the other servers, or run inside a private network namespace (unshare -rn).`);
  }
  const children = [];
  const results = [];
  for (const s of sites) {
    const own = path.join(REPO_ROOT, s.dir, "server.mjs");
    const entry = existsSync(own) ? own : path.join(REPO_ROOT, "kit", "site", "serve-bundle.mjs");
    const childEnv = { ...env, NEIGHBOR_ID: s.id, NEIGHBOR_PORT: String(s.port) };
    // One state folder per origin, so seven responders never share state files.
    if (env.NEIGHBOR_STATE_DIR) childEnv.NEIGHBOR_STATE_DIR = path.join(env.NEIGHBOR_STATE_DIR, s.id);
    const child = spawn(process.execPath, [path.join(REPO_ROOT, "kit", "site", "front.mjs")], {
      cwd: REPO_ROOT,
      env: childEnv,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const tag = `[${s.id}]`.padEnd(10);
    const relay = (stream, out) => {
      let buf = "";
      stream.on("data", (d) => {
        buf += d.toString();
        let i;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i);
          buf = buf.slice(i + 1);
          if (!opts.quiet) out.write(`${tag} ${line}\n`);
        }
      });
    };
    relay(child.stdout, process.stdout);
    relay(child.stderr, process.stderr);
    child.on("exit", (code, signal) => {
      if (!stopping) console.error(`${tag} exited (code ${code}, signal ${signal})`);
    });
    children.push(child);
    const ready = await waitReady(s, Date.now() + (opts.timeoutMs || 20000));
    // The asker is an MCP client only; every other origin must answer MCP initialize.
    const mcp = !ready.ok ? "-" : s.role === "asker" ? "n/a" : await mcpProbe(s);
    results.push({ id: s.id, port: s.port, origin: s.origin, entry: path.relative(REPO_ROOT, entry), ...ready, mcp });
  }
  let stopping = false;
  const stop = async () => {
    stopping = true;
    for (const c of children) if (c.exitCode === null) c.kill("SIGTERM");
    await Promise.all(children.map((c) => (c.exitCode !== null ? null : new Promise((r) => c.once("exit", r)))));
  };
  return { results, stop, env };
}

function printTable(results) {
  console.log("\nid        port  origin                                 server                        manifest  mcp");
  for (const r of results) {
    console.log(`${r.id.padEnd(9)} ${String(r.port).padEnd(5)} ${r.origin.padEnd(38)} ${r.entry.padEnd(29)} ${r.ok ? `ok (${r.network})` : `FAIL ${r.error}`}  ${r.mcp}`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const opts = parseArgs(process.argv.slice(2));
  let handle;
  try {
    handle = await startAll(opts);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
  printTable(handle.results);
  const allOk = handle.results.every((r) => r.ok && (r.mcp === "ok" || r.mcp === "n/a"));
  if (opts.smoke) {
    await handle.stop();
    console.log(allOk ? "SMOKE OK: every origin served its manifest and answered MCP initialize." : "SMOKE FAILED");
    process.exit(allOk ? 0 : 1);
  }
  console.log(allOk ? "\nAll origins up. Ctrl+C to stop." : "\nSome origins failed (see above). Ctrl+C to stop.");
  const shutdown = async () => { await handle.stop(); process.exit(0); };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  process.on("SIGHUP", shutdown);
  // If whoever started us dies without a signal (e.g. a test harness was killed), stop too.
  const parent = process.ppid;
  setInterval(() => { if (process.ppid !== parent) shutdown(); }, 500).unref();
}
