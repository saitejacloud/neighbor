// MCP Streamable HTTP server (protocol 2025-06-18) for one responder: POST /mcp, plus
// GET /.well-known/common-cause.json and a small static site directory. Binds 127.0.0.1.
// Plain JSON responses only (no SSE). CORS follows CONTRACT.md section 2.
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize, sep } from "node:path";
import { loadQuerySchema } from "./config.mjs";
import { landingPage } from "./landing.mjs";

const PROTOCOL = "2025-06-18";
const MAX_BODY = 64 * 1024;
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".txt": "text/plain; charset=utf-8" };

export function toolList() {
  const { $schema: _s, $id: _i, ...querySchema } = loadQuerySchema();
  return [
    {
      name: "cc_describe",
      description: "Public facts about this responder: its id, name, the feed and query schema it understands, its signing key and the two tally origins it reports to.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { effect: "read" },
    },
    {
      name: "cc_answer_query",
      description: "Answer one Common Cause yes/no query about a vendor data feed. This site checks its own monitors, splits its yes/no answer into two secret shares and sends one share to each of two tally services. It returns only a receipt: it never tells the caller the answer.",
      inputSchema: { type: "object", properties: { query: querySchema }, required: ["query"], additionalProperties: false },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
      _meta: { effect: "write" },
    },
  ];
}

export function createMcpHandler(responder) {
  const tools = toolList();
  const sessions = new Set();

  async function callTool(name, args) {
    if (name === "cc_describe") return responder.describe();
    if (name === "cc_answer_query") return responder.answerQuery(args || {});
    return null;
  }

  // returns { status, headers?, body? }
  return async function handle(msg, sessionId) {
    const rpcError = (id, code, message) => ({ status: 200, body: { jsonrpc: "2.0", id: id ?? null, error: { code, message } } });
    if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return rpcError(msg?.id, -32600, "Invalid request");
    const isNotification = msg.id === undefined;
    if (isNotification) return { status: 202 };
    switch (msg.method) {
      case "initialize": {
        const sid = randomUUID();
        sessions.add(sid);
        return {
          status: 200, headers: { "Mcp-Session-Id": sid },
          body: { jsonrpc: "2.0", id: msg.id, result: {
            protocolVersion: PROTOCOL, capabilities: { tools: { listChanged: false } },
            serverInfo: { name: `common-cause-responder-${responder.config.id}`, title: responder.config.displayName, version: "0.0.1" },
          } },
        };
      }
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

export function startResponderServer(responder, { host = "127.0.0.1", port = responder.config.port, siteDir, allowedOrigins = [], extraHosts = [] } = {}) {
  const cfg = responder.config;
  const handle = createMcpHandler(responder);
  const origins = new Set([cfg.asker.origin, ...allowedOrigins]);
  const hosts = new Set([`${cfg.id}.cc.localhost`, "127.0.0.1", "localhost", "[::1]", ...extraHosts]);

  const server = createServer(async (req, res) => {
    const origin = req.headers.origin;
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
      const payload = body === undefined ? "" : typeof body === "string" ? body : JSON.stringify(body);
      res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...cors, ...headers });
      res.end(payload);
    };
    try {
      // DNS-rebinding guard: only our own host names.
      const hostName = (req.headers.host || "").replace(/:\d+$/, "");
      if (!hosts.has(hostName)) return send(421, { ok: false, reason: "Unexpected Host header.", code: "BAD_HOST" });
      const url = new URL(req.url, "http://x");
      if (req.method === "OPTIONS") {
        if (!cors["Access-Control-Allow-Origin"]) return send(403, { ok: false, reason: "Origin not allowed.", code: "BAD_ORIGIN" });
        return send(204);
      }
      if (url.pathname === "/mcp") {
        if (origin && !cors["Access-Control-Allow-Origin"]) return send(403, { ok: false, reason: "Origin not allowed.", code: "BAD_ORIGIN" });
        if (req.method !== "POST") return send(405, { ok: false, reason: "Use POST.", code: "METHOD" }, { Allow: "POST, OPTIONS" });
        let size = 0; const chunks = [];
        for await (const c of req) { size += c.length; if (size > MAX_BODY) return send(413, { ok: false, reason: "Body too large.", code: "TOO_LARGE" }); chunks.push(c); }
        let msg;
        try { msg = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return send(400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }); }
        if (Array.isArray(msg)) return send(400, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Batches are not supported" } });
        const out = await handle(msg, req.headers["mcp-session-id"]);
        return send(out.status, out.body, out.headers);
      }
      if (req.method !== "GET" && req.method !== "HEAD") return send(405, { ok: false, reason: "Use GET.", code: "METHOD" });
      if (url.pathname === "/.well-known/common-cause.json") {
        const d = responder.describe();
        return send(200, { schema: "common-cause-wellknown/0.1", id: d.responder_id, role: "responder", origin: cfg.origin,
          signing_key: d.signing_key }, { "Access-Control-Allow-Origin": "*" });
      }
      if (siteDir) {
        const rel = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, "");
        let file = join(siteDir, rel);
        if (file !== siteDir && !file.startsWith(siteDir + sep)) return send(403, { ok: false, reason: "Forbidden.", code: "FORBIDDEN" });
        if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
        if (existsSync(file) && statSync(file).isFile()) {
          return send(200, req.method === "HEAD" ? undefined : readFileSync(file), {}, MIME[extname(file)] || "application/octet-stream");
        }
      }
      if (url.pathname === "/" || url.pathname === "/index.html") {
        const page = landingPage(responder.describe(), cfg.origin);
        return send(200, req.method === "HEAD" ? undefined : page, { "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" }, "text/html; charset=utf-8");
      }
      return send(404, { ok: false, reason: "Not found.", code: "NOT_FOUND" });
    } catch {
      return send(500, { ok: false, reason: "Internal error.", code: "INTERNAL" });
    }
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => resolve({ server, port: server.address().port, close: () => new Promise((r) => server.close(r)) }));
  });
}
