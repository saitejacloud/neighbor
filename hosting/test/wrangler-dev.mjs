// Start `wrangler dev` (local workerd, no Cloudflare login) for tests, and stop it.
import { spawn } from "node:child_process";
import net from "node:net";
import path from "node:path";
import { HOSTING_DIR } from "../lib/config.mjs";

export const WRANGLER = path.join(HOSTING_DIR, "node_modules", ".bin", "wrangler");

export async function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

/**
 * :param configs: wrangler config paths; the first is served on `port`, the rest are reachable
 *   only through its service bindings.
 * :param persistTo: local state dir (Durable Object storage survives a restart with the same dir).
 */
export async function startWranglerDev({ configs, persistTo, timeoutMs = 60000 }) {
  const port = await freePort();
  const inspector = await freePort();
  const args = ["dev", ...configs.flatMap((c) => ["-c", c]), "--port", String(port), "--ip", "127.0.0.1",
    "--inspector-port", String(inspector), "--persist-to", persistTo, "--show-interactive-dev-session=false", "--log-level", "warn"];
  const child = spawn(WRANGLER, args, {
    cwd: HOSTING_DIR, stdio: ["ignore", "pipe", "pipe"], detached: true,
    // Own dev registry per run: wrangler otherwise resolves service bindings through a registry
    // shared by every `wrangler dev` on the machine, so parallel test files that define Workers
    // with the same names (stub and real tallies) would reach each other's Workers.
    env: { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "1", NO_COLOR: "1", WRANGLER_REGISTRY_PATH: `${persistTo}.registry` },
  });
  let log = "";
  child.stdout.on("data", (d) => { log += d; });
  child.stderr.on("data", (d) => { log += d; });
  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`wrangler dev exited ${child.exitCode}:\n${log}`);
    try { const r = await fetch(`${base}/.well-known/common-cause.json`, { signal: AbortSignal.timeout(2000) }); if (r.status) break; } catch { /* not up yet */ }
    if (Date.now() > deadline) { stop(child); throw new Error(`wrangler dev did not start:\n${log}`); }
    await new Promise((r) => setTimeout(r, 300));
  }
  return { base, child, log: () => log, stop: () => stop(child) };
}

function stop(child) {
  return new Promise((resolve) => {
    if (child.exitCode !== null) return resolve();
    child.once("exit", () => resolve());
    try { process.kill(-child.pid, "SIGTERM"); } catch { resolve(); }
    setTimeout(() => { try { process.kill(-child.pid, "SIGKILL"); } catch { /* gone */ } }, 5000).unref();
  });
}
