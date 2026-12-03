// Tiny MCP Streamable-HTTP server for the asker's contract stubs (dev/test only).
// JSON responses (no SSE), CORS per contract section 2, including Expose-Headers.
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";

export function mcpServer({ name, tools, allowOrigin = "*", log = [], delayMs = () => 0, drop = () => false, gets = {} }) {
  const sessions = new Set();
  const cors = {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type, mcp-session-id, mcp-protocol-version, accept",
    "Access-Control-Expose-Headers": "Mcp-Session-Id",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
  const server = createServer(async (req, res) => {
    if (req.method === "OPTIONS") { res.writeHead(204, cors); return res.end(); }
    const url = new URL(req.url, "http://x");
    if (req.method === "GET" && gets[url.pathname]) {
      log.push({ server: name, at: new Date().toISOString(), body: "", origin: req.headers.origin || null, get: url.pathname });
      res.writeHead(200, { ...cors, "Content-Type": "application/json" }); return res.end(JSON.stringify(gets[url.pathname](url)));
    }
    if (req.method !== "POST" || url.pathname !== "/mcp") { res.writeHead(404, cors); return res.end(); }
    let body = "";
    for await (const chunk of req) body += chunk;
    log.push({ server: name, at: new Date().toISOString(), body, origin: req.headers.origin || null });
    let msg;
    try { msg = JSON.parse(body); } catch { res.writeHead(400, cors); return res.end(); }
    const headers = { ...cors, "Content-Type": "application/json" };
    const reply = (obj) => { res.writeHead(200, headers); res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, ...obj })); };
    if (msg.method === "initialize") {
      const sid = randomUUID(); sessions.add(sid); headers["Mcp-Session-Id"] = sid;
      return reply({ result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name, version: "stub-0.1" } } });
    }
    if (msg.id === undefined) { res.writeHead(202, cors); return res.end(); }
    if (msg.method === "tools/list") {
      return reply({ result: { tools: Object.entries(tools).map(([n, t]) => ({ name: n, description: t.description, inputSchema: t.inputSchema || { type: "object" }, annotations: { effect: t.effect } })) } });
    }
    if (msg.method === "tools/call") {
      const t = tools[msg.params?.name];
      if (!t) return reply({ error: { code: -32602, message: "unknown tool" } });
      const wait = delayMs(msg.params.name);
      if (wait) await new Promise((r) => setTimeout(r, wait));
      let out;
      try { out = await t.handler(msg.params.arguments || {}, req); } catch (err) { res.writeHead(500, cors); return res.end(String(err.message)); }
      if (drop(msg.params.name)) { req.socket.destroy(); return; }
      return reply({ result: { content: [{ type: "text", text: JSON.stringify(out) }], structuredContent: out } });
    }
    return reply({ error: { code: -32601, message: "method not found" } });
  });
  return server;
}
