// The responder's HTTP surface as one fetch handler (Request -> Response), shared by the
// Node server (mcp-server.mjs) and the Worker (hosting/workers/responder.mjs):
// POST /mcp (Streamable HTTP, protocol 2025-06-18, plain JSON, no SSE), the well-known file,
// the landing page, and static files through an injected `assets` function.
// CORS follows CONTRACT.md section 2.
import { landingPage } from "./landing.mjs";

const PROTOCOL = "2025-06-18";
const MAX_BODY = 64 * 1024;
// Styles come from this origin's /neighbor-site/ stylesheets; no inline style, no script.
const LANDING_CSP = "default-src 'none'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

/** Paths this handler answers itself (a Worker routes these to its script; the rest are assets). */
export const DYNAMIC_PATHS = ["/", "/index.html", "/mcp", "/.well-known/neighbor.json"];

export function toolList(querySchemaDoc) {
  const { $schema: _s, $id: _i, ...querySchema } = querySchemaDoc;
  return [
    {
      name: "neighbor_describe",
      description: "Public facts about this responder: its id, name, the feed and query schema it understands, its signing key and the two tally origins it reports to.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { effect: "read" },
    },
    {
      name: "neighbor_answer_query",
      description: "Answer one neighbor yes/no query about a vendor data feed. This site checks its own monitors, splits its yes/no answer into two secret shares and sends one share to each of two tally services. It returns only a receipt: it never tells the caller the answer.",
      inputSchema: { type: "object", properties: { query: querySchema }, required: ["query"], additionalProperties: false },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
      _meta: { effect: "write" },
    },
  ];
}

/**
 * JSON-RPC handling for one responder. Sessions are stateless: `initialize` hands out a fresh
 * Mcp-Session-Id and later calls are accepted with any (or no) session id, which the spec
 * allows. That is what lets a Worker answer from any isolate.
 */
export function createMcpHandler(responder, querySchemaDoc) {
  const tools = toolList(querySchemaDoc);

  async function callTool(name, args) {
    if (name === "neighbor_describe") return responder.describe();
    if (name === "neighbor_answer_query") return responder.answerQuery(args || {});
    return null;
  }

  // returns { status, headers?, body? }
  return async function handle(msg) {
    const rpcError = (id, code, message) => ({ status: 200, body: { jsonrpc: "2.0", id: id ?? null, error: { code, message } } });
    if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return rpcError(msg?.id, -32600, "Invalid request");
    const isNotification = msg.id === undefined;
    if (isNotification) return { status: 202 };
    switch (msg.method) {
      case "initialize":
        return {
          status: 200, headers: { "Mcp-Session-Id": crypto.randomUUID() },
          body: { jsonrpc: "2.0", id: msg.id, result: {
            protocolVersion: PROTOCOL, capabilities: { tools: { listChanged: false } },
            serverInfo: { name: `neighbor-responder-${responder.config.id}`, title: responder.config.displayName, version: "0.0.1" },
          } },
        };
      case "ping": return { status: 200, body: { jsonrpc: "2.0", id: msg.id, result: {} } };
      case "tools/list": return { status: 200, body: { jsonrpc: "2.0", id: msg.id, result: { tools } } };
      case "tools/call": {
        const name = msg.params?.name;
        let result;
        try {
          result = await callTool(name, msg.params?.arguments);
        } catch {
          return rpcError(msg.id, -32603, "Internal error; the outcome is unknown."); // never echo internals
        }
        if (result === null) return rpcError(msg.id, -32602, `Unknown tool ${JSON.stringify(String(name)).slice(0, 60)}`);
        return { status: 200, body: { jsonrpc: "2.0", id: msg.id, result: {
          content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result,
        } } };
      }
      default: return rpcError(msg.id, -32601, "Method not found");
    }
  };
}

async function readBody(request, limit) {
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > limit) { reader.cancel().catch(() => {}); return null; }
    chunks.push(value);
  }
  const all = new Uint8Array(n);
  let off = 0;
  for (const c of chunks) { all.set(c, off); off += c.byteLength; }
  return all;
}

/**
 * @param o.responder       createResponder() result
 * @param o.querySchema     the query schema document (for tools/list)
 * @param o.allowedOrigins  browser origins besides the asker that may call /mcp
 * @param o.allowedHosts    Set of Host names accepted (DNS-rebinding guard), or null to skip
 *                          (a Worker on workers.dev is only reachable under its own name)
 * @param o.assets          async (request, pathname) => Response | null, for static files
 */
export function createResponderApp({ responder, querySchema, allowedOrigins = [], allowedHosts = null, assets = null }) {
  const cfg = responder.config;
  const handle = createMcpHandler(responder, querySchema);
  const origins = new Set([cfg.asker.origin, ...allowedOrigins]);

  return async function app(request) {
    const origin = request.headers.get("origin");
    const cors = {};
    if (origin && origins.has(origin)) {
      cors["Access-Control-Allow-Origin"] = origin;
      cors["Vary"] = "Origin";
      cors["Access-Control-Allow-Headers"] = "content-type, mcp-session-id, mcp-protocol-version, accept";
      cors["Access-Control-Allow-Methods"] = "POST, GET, OPTIONS";
      cors["Access-Control-Expose-Headers"] = "Mcp-Session-Id";
      cors["Access-Control-Max-Age"] = "600";
    }
    const send = (status, body, headers = {}, type = "application/json") => {
      const payload = body === undefined ? null : typeof body === "string" || body instanceof Uint8Array ? body : JSON.stringify(body);
      return new Response(status === 204 ? null : payload, {
        status, headers: { "Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...cors, ...headers },
      });
    };
    try {
      const url = new URL(request.url);
      if (allowedHosts) {
        const hostName = (request.headers.get("host") || url.host).replace(/:\d+$/, "");
        if (!allowedHosts.has(hostName)) return send(421, { ok: false, reason: "Unexpected Host header.", code: "BAD_HOST" });
      }
      if (request.method === "OPTIONS") {
        if (!cors["Access-Control-Allow-Origin"]) return send(403, { ok: false, reason: "Origin not allowed.", code: "BAD_ORIGIN" });
        return send(204);
      }
      if (url.pathname === "/mcp") {
        if (origin && !cors["Access-Control-Allow-Origin"]) return send(403, { ok: false, reason: "Origin not allowed.", code: "BAD_ORIGIN" });
        if (request.method !== "POST") return send(405, { ok: false, reason: "Use POST.", code: "METHOD" }, { Allow: "POST, OPTIONS" });
        const bytes = await readBody(request, MAX_BODY);
        if (bytes === null) return send(413, { ok: false, reason: "Body too large.", code: "TOO_LARGE" });
        let msg;
        try { msg = JSON.parse(new TextDecoder().decode(bytes)); } catch { return send(400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }); }
        if (Array.isArray(msg)) return send(400, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Batches are not supported" } });
        const out = await handle(msg);
        return send(out.status, out.body, out.headers);
      }
      if (request.method !== "GET" && request.method !== "HEAD") return send(405, { ok: false, reason: "Use GET.", code: "METHOD" });
      if (url.pathname === "/.well-known/neighbor.json") {
        const d = responder.describe();
        return send(200, { schema: "neighbor-wellknown/0.1", id: d.responder_id, role: "responder", origin: cfg.origin,
          signing_key: d.signing_key }, { "Access-Control-Allow-Origin": "*" });
      }
      if (assets) {
        const r = await assets(request, url.pathname);
        if (r) return r;
      }
      if (url.pathname === "/" || url.pathname === "/index.html") {
        return send(200, landingPage(responder.describe(), cfg.origin), { "Content-Security-Policy": LANDING_CSP }, "text/html; charset=utf-8");
      }
      return send(404, { ok: false, reason: "Not found.", code: "NOT_FOUND" });
    } catch {
      return send(500, { ok: false, reason: "Internal error.", code: "INTERNAL" });
    }
  };
}
