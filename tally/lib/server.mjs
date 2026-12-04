// Node front for one tally: the shared fetch handler (app.mjs) on a node:http server, plus
// the Host guard (DNS rebinding) and the leader's interval tick that closes queries whose
// window has passed. The Worker equivalent is hosting/workers/tally.mjs (a Durable Object
// alarm instead of the interval).
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Tally, loadCohort, DEFAULT_WINDOW_MS } from "./tally.mjs";
export { loadCohort };
import { loadTallyKeys } from "./keys.mjs";
import { createTallyApp } from "./app.mjs";
import { createNodeServer } from "../../kit/server/node-adapter.mjs";
import { send } from "../../kit/server/http.mjs";

export const DEFAULT_STATE_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", ".state");

export function defaultResponderKeyResolver(cohort, fetchImpl = fetch) {
  const cache = new Map();
  return async (responderId, { fresh = false } = {}) => {
    if (!fresh && cache.has(responderId)) return cache.get(responderId);
    const r = cohort.responders.find((x) => x.id === responderId);
    if (!r) return null;
    const resp = await fetchImpl(`http://127.0.0.1:${r.port}/.well-known/common-cause.json`, { signal: AbortSignal.timeout(3000) });
    if (!resp.ok) return null;
    const doc = await resp.json();
    if (doc?.id !== responderId || typeof doc.signing_key !== "string") return null;
    cache.set(responderId, doc.signing_key);
    return doc.signing_key;
  };
}

export function startTally({
  id, port, host = "127.0.0.1", cohort = loadCohort(), keysDir, keys, peerUrl, stateDir = null,
  resolveResponderKey, now, fetchImpl = fetch, tickMs = 1000, windowMs = DEFAULT_WINDOW_MS,
} = {}) {
  const me = cohort.tallies.find((t) => t.id === id);
  if (!me) throw new Error(`unknown tally id ${id}`);
  const peer = cohort.tallies.find((t) => t.id !== id);
  keys ||= loadTallyKeys(id, keysDir);
  const tally = new Tally({
    id, cohort, keys, now, fetchImpl, windowMs,
    stateFile: stateDir ? join(stateDir, `${id}-state.json`) : null,
    peerUrl: peerUrl || `http://127.0.0.1:${peer.port}`,
    resolveResponderKey: resolveResponderKey || defaultResponderKeyResolver(cohort, fetchImpl),
  });
  const listenPort = port ?? me.port;
  const app = createTallyApp({ tally, origin: me.origin });
  const wellKnown = app.wellKnown;
  // Host guard (DNS rebinding). Accept the port we listen on and the public cohort port,
  // because kit/site/front.mjs may proxy the cohort port to us unchanged.
  const hostName = new URL(me.origin).hostname;
  const allowedHosts = (p) => new Set([p, me.port].flatMap((x) => [`127.0.0.1:${x}`, `localhost:${x}`, `${hostName}:${x}`]));

  const server = createNodeServer(async (request) => {
    if (!allowedHosts(server.address().port).has(request.headers.get("host") || "")) {
      return send(421, { ok: false, code: "BAD_HOST", reason: "Unknown Host header." });
    }
    return app(request);
  });

  const timer = tickMs ? setInterval(() => tally.tick(), tickMs) : null;
  timer?.unref();
  const ready = tally.load().then(() => new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(listenPort, host, () => resolve(`http://127.0.0.1:${server.address().port}`));
  }));
  return {
    tally, server, ready, wellKnown,
    close: () => new Promise((r) => { if (timer) clearInterval(timer); server.closeAllConnections?.(); server.close(() => r()); }),
  };
}
