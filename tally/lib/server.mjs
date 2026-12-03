// HTTP front for one tally: MCP at POST /mcp, public keys at /.well-known/common-cause.json,
// leader-helper prep at POST /internal/* (helper only; bearer token; no browsers).
import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Tally, loadCohort, DEFAULT_WINDOW_MS } from "./tally.mjs";
export { loadCohort };
import { loadTallyKeys, publicKeyB64u } from "./keys.mjs";
import { handleMcp, readBody, sendJson } from "./mcp.mjs";

const ORIGIN_RE = /^https?:\/\/[a-z0-9.-]+(:[0-9]{2,5})?$/; // same form as query.schema.json "asker"
const QUERY_SCHEMA_REF = { type: "object", description: "A query object valid against kit/contract/query.schema.json." };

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
  // Host guard (DNS rebinding). Accept the port we listen on and the public cohort port,
  // because kit/site/front.mjs may proxy the cohort port to us unchanged.
  const hostName = new URL(me.origin).hostname;
  const allowedHosts = (p) => new Set([p, me.port].flatMap((x) => [`127.0.0.1:${x}`, `localhost:${x}`, `${hostName}:${x}`]));
  const wellKnown = { schema: "common-cause-wellknown/0.1", id, role: "tally", origin: me.origin,
    signing_key: publicKeyB64u(keys.signingKey), vdaf_role: me.role, aggregator_id: me.aggregator_id, vdaf: "Prio3Count/draft-irtf-cfrg-vdaf-08/@divviup/prio3@0.8.0",
    n_min: cohort.n_min, k: cohort.k };
  const tokenBuf = Buffer.from(keys.linkToken);

  const tools = [
    { name: "cc_open_query", effect: "write", browser: true,
      description: "Register a Common Cause query on this tally before responders are contacted. Opens a 180 s window. One query per asker per feed, field and deviation per 24 h.",
      inputSchema: { type: "object", properties: { query: QUERY_SCHEMA_REF }, required: ["query"], additionalProperties: false },
      handler: (args, ctx) => (ctx.origin && args?.query?.asker !== ctx.origin)
        ? { ok: false, code: "ASKER_ORIGIN_MISMATCH", reason: "A browser may only open a query whose asker is its own origin." }
        : tally.openQuery(args) },
    { name: "cc_get_result", effect: "read", browser: true,
      description: "Status of a query. When at least n_min responders submitted valid shares and the query closed, returns this tally's signed aggregate share (one Field64 value). Never returns any individual answer.",
      inputSchema: { type: "object", properties: { query_id: { type: "string" } }, required: ["query_id"], additionalProperties: false },
      handler: (args) => tally.getResult(args) },
    { name: "cc_submit_share", effect: "write", browser: false,
      description: "Server-to-server only: a cohort responder submits its signed report envelope with this tally's input share.",
      inputSchema: { type: "object", properties: { report: { type: "object" } }, required: ["report"], additionalProperties: false },
      handler: (args, ctx) => ctx.fromBrowser
        ? { ok: false, code: "NOT_FOR_BROWSERS", reason: "cc_submit_share is called by responder servers only." }
        : tally.submitShare(args) },
  ];

  const internal = {
    "/internal/prep": (b) => tally.internalPrep(b),
    "/internal/prep-finish": (b) => tally.internalPrepFinish(b),
    "/internal/finalize": (b) => tally.internalFinalize(b),
  };

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://x");
      const actualPort = server.address().port;
      if (!allowedHosts(actualPort).has(req.headers.host || "")) return sendJson(res, 421, { ok: false, code: "BAD_HOST", reason: "Unknown Host header." });
      const origin = req.headers.origin;
      // Any asker site may ask (an asker is not a cohort member), but a browser may only
      // open a query in its own name: cc_open_query checks Origin === query.asker, so the
      // per-asker budget binds to the real page origin. CONTRACT.md 2.2.1.
      const goodOrigin = typeof origin === "string" && ORIGIN_RE.test(origin);
      const cors = goodOrigin ? {
        "Access-Control-Allow-Origin": origin, Vary: "Origin",
        "Access-Control-Allow-Headers": "content-type, mcp-session-id, mcp-protocol-version, accept",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Expose-Headers": "Mcp-Session-Id",
        "Access-Control-Max-Age": "600",
      } : {};

      if (url.pathname === "/.well-known/common-cause.json" && req.method === "GET") {
        return sendJson(res, 200, wellKnown, { "Access-Control-Allow-Origin": "*" });
      }
      if (url.pathname === "/mcp") {
        if (req.method === "OPTIONS") return sendJson(res, 204, undefined, cors);
        if (req.method !== "POST") return sendJson(res, 405, undefined, { ...cors, Allow: "POST, OPTIONS" });
        if (origin && !goodOrigin) return sendJson(res, 403, { ok: false, code: "BAD_ORIGIN", reason: "Origin not allowed." });
        return await handleMcp(req, res, { serverName: id, tools, corsHeaders: cors });
      }
      if (url.pathname in internal) {
        if (me.role !== "helper" || req.method !== "POST" || origin) return sendJson(res, 404, { ok: false, code: "NOT_FOUND" });
        const auth = Buffer.from(String(req.headers.authorization || "").replace(/^Bearer /, ""));
        if (auth.length !== tokenBuf.length || !timingSafeEqual(auth, tokenBuf)) return sendJson(res, 401, { ok: false, code: "UNAUTHORIZED" });
        let body;
        try { body = JSON.parse(await readBody(req)); } catch { return sendJson(res, 400, { ok: false, code: "MALFORMED" }); }
        if (!body || typeof body !== "object") return sendJson(res, 400, { ok: false, code: "MALFORMED" });
        return sendJson(res, 200, await internal[url.pathname](body));
      }
      return sendJson(res, 404, { ok: false, code: "NOT_FOUND" });
    } catch (err) {
      console.error(`[${id}] request failed:`, err?.message);
      if (!res.headersSent) sendJson(res, 500, { ok: false, code: "INTERNAL" });
    }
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
