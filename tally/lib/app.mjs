// HTTP surface of one tally as a fetch handler (Request -> Response), shared by the Node
// server (server.mjs) and the Cloudflare Worker (hosting/workers/tally.mjs):
//   POST /mcp                         MCP tools (asker browsers and responder servers)
//   GET  /.well-known/neighbor.json  public keys
//   POST /internal/*                  leader -> helper prep (helper only; bearer link token; no browsers)
import { timingSafeEqual } from "node:crypto";
import { readText, send } from "../../kit/server/http.mjs";
import { handleMcp, MAX_BODY } from "./mcp.mjs";
import { publicKeyB64u } from "./sign.mjs";

const ORIGIN_RE = /^https?:\/\/[a-z0-9.-]+(:[0-9]{2,5})?$/; // same form as query.schema.json "asker"
const QUERY_SCHEMA_REF = { type: "object", description: "A query object valid against kit/contract/query.schema.json." };

/** Paths the handler answers. The /internal/* paths are reached leader -> helper only. */
export const PUBLIC_PATHS = ["/mcp", "/.well-known/neighbor.json"];
export const INTERNAL_PATHS = ["/internal/prep", "/internal/prep-finish", "/internal/finalize"];

/** The tally's public well-known document. */
export function tallyWellKnown(tally, origin) {
  const me = tally.cohort.tallies.find((t) => t.id === tally.id);
  return { schema: "neighbor-wellknown/0.1", id: tally.id, role: "tally", origin,
    signing_key: publicKeyB64u(tally.keys.signingKey), vdaf_role: me.role, aggregator_id: me.aggregator_id,
    vdaf: "Prio3Count/draft-irtf-cfrg-vdaf-08/@divviup/prio3@0.8.0", n_min: tally.cohort.n_min, k: tally.cohort.k };
}

function tallyTools(tally) {
  return [
    { name: "neighbor_open_query", effect: "write", browser: true,
      description: "Register a neighbor query on this tally before responders are contacted. Opens a 180 s window. One query per asker per feed, field and deviation per 24 h.",
      inputSchema: { type: "object", properties: { query: QUERY_SCHEMA_REF }, required: ["query"], additionalProperties: false },
      handler: (args, ctx) => (ctx.origin && args?.query?.asker !== ctx.origin)
        ? { ok: false, code: "ASKER_ORIGIN_MISMATCH", reason: "A browser may only open a query whose asker is its own origin." }
        : tally.openQuery(args) },
    { name: "neighbor_get_result", effect: "read", browser: true,
      description: "Status of a query. When at least n_min responders submitted valid shares and the query closed, returns this tally's signed aggregate share (one Field64 value). Never returns any individual answer.",
      inputSchema: { type: "object", properties: { query_id: { type: "string" } }, required: ["query_id"], additionalProperties: false },
      handler: (args) => tally.getResult(args) },
    { name: "neighbor_submit_share", effect: "write", browser: false,
      description: "Server-to-server only: a cohort responder submits its signed report envelope with this tally's input share.",
      inputSchema: { type: "object", properties: { report: { type: "object" } }, required: ["report"], additionalProperties: false },
      handler: (args, ctx) => ctx.fromBrowser
        ? { ok: false, code: "NOT_FOR_BROWSERS", reason: "neighbor_submit_share is called by responder servers only." }
        : tally.submitShare(args) },
  ];
}

/**
 * :param tally: a core.mjs Tally (keys.linkToken is the helper's bearer token)
 * :param origin: this tally's public origin (for the well-known file)
 * :returns: async (Request) => Response
 */
export function createTallyApp({ tally, origin }) {
  const wellKnown = tallyWellKnown(tally, origin);
  const tools = tallyTools(tally);
  const tokenBuf = Buffer.from(tally.keys.linkToken);
  const internal = {
    "/internal/prep": (b) => tally.internalPrep(b),
    "/internal/prep-finish": (b) => tally.internalPrepFinish(b),
    "/internal/finalize": (b) => tally.internalFinalize(b),
  };

  const handle = async function handle(request) {
    try {
      const url = new URL(request.url);
      const reqOrigin = request.headers.get("origin");
      // Any asker site may ask (an asker is not a cohort member), but a browser may only
      // open a query in its own name: neighbor_open_query checks Origin === query.asker, so the
      // per-asker budget binds to the real page origin. CONTRACT.md 2.2.1.
      const goodOrigin = typeof reqOrigin === "string" && ORIGIN_RE.test(reqOrigin);
      const cors = goodOrigin ? {
        "Access-Control-Allow-Origin": reqOrigin, Vary: "Origin",
        "Access-Control-Allow-Headers": "content-type, mcp-session-id, mcp-protocol-version, accept",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Expose-Headers": "Mcp-Session-Id",
        "Access-Control-Max-Age": "600",
      } : {};

      if (url.pathname === "/.well-known/neighbor.json" && request.method === "GET") {
        return send(200, wellKnown, { "Access-Control-Allow-Origin": "*" });
      }
      if (url.pathname === "/mcp") {
        if (request.method === "OPTIONS") return send(204, "", cors);
        if (request.method !== "POST") return send(405, "", { ...cors, Allow: "POST, OPTIONS" });
        if (reqOrigin && !goodOrigin) return send(403, { ok: false, code: "BAD_ORIGIN", reason: "Origin not allowed." });
        return await handleMcp(request, { serverName: tally.id, tools, corsHeaders: cors });
      }
      if (url.pathname in internal) {
        if (tally.role !== "helper" || request.method !== "POST" || reqOrigin) return send(404, { ok: false, code: "NOT_FOUND" });
        const auth = Buffer.from(String(request.headers.get("authorization") || "").replace(/^Bearer /, ""));
        if (auth.length !== tokenBuf.length || !timingSafeEqual(auth, tokenBuf)) return send(401, { ok: false, code: "UNAUTHORIZED" });
        let body;
        try { body = JSON.parse(await readText(request, MAX_BODY)); } catch { return send(400, { ok: false, code: "MALFORMED" }); }
        if (!body || typeof body !== "object") return send(400, { ok: false, code: "MALFORMED" });
        return send(200, await internal[url.pathname](body));
      }
      return send(404, { ok: false, code: "NOT_FOUND" });
    } catch (err) {
      console.error(`[${tally.id}] request failed:`, err?.message);
      return send(500, { ok: false, code: "INTERNAL" });
    }
  };
  handle.wellKnown = wellKnown;
  return handle;
}
