// Minimal MCP Streamable HTTP server (protocol 2025-06-18), plain JSON responses only,
// which is what runtime/mcp.js reads. CONTRACT.md section 2.
import { randomUUID } from "node:crypto";

export const PROTOCOL_VERSION = "2025-06-18";
const MAX_BODY = 256 * 1024;

export function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(Object.assign(new Error("body too large"), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

export function sendJson(res, status, obj, headers = {}) {
  const body = obj === undefined ? "" : JSON.stringify(obj);
  res.writeHead(status, { ...(body ? { "Content-Type": "application/json" } : {}), ...headers });
  res.end(body);
}

export const toolResult = (obj) => ({
  content: [{ type: "text", text: JSON.stringify(obj) }],
  structuredContent: obj,
  isError: false,
});

// tools: [{ name, description, inputSchema, effect, browser: bool, handler(args, ctx) }]
export async function handleMcp(req, res, { serverName, tools, corsHeaders }) {
  const fromBrowser = typeof req.headers.origin === "string";
  let msg;
  try {
    msg = JSON.parse(await readBody(req));
  } catch (err) {
    return sendJson(res, err.status || 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } }, corsHeaders);
  }
  if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    return sendJson(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "invalid request" } }, corsHeaders);
  }
  if (!("id" in msg)) return sendJson(res, 202, undefined, corsHeaders); // notification
  const reply = (result, extra = {}) => sendJson(res, 200, { jsonrpc: "2.0", id: msg.id, result }, { ...corsHeaders, ...extra });
  const fail = (code, message) => sendJson(res, 200, { jsonrpc: "2.0", id: msg.id, error: { code, message } }, corsHeaders);
  const visible = tools.filter((t) => t.browser || !fromBrowser);

  switch (msg.method) {
    case "initialize":
      return reply({
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: serverName, version: "0.1.0" },
      }, { "Mcp-Session-Id": randomUUID() });
    case "ping":
      return reply({});
    case "tools/list":
      return reply({
        tools: visible.map(({ name, description, inputSchema, effect }) => ({
          name, description, inputSchema, effect,
          annotations: { readOnlyHint: effect === "read", destructiveHint: effect === "irreversible", idempotentHint: effect === "read" },
        })),
      });
    case "tools/call": {
      const { name, arguments: args } = msg.params || {};
      const tool = visible.find((t) => t.name === name);
      if (!tool) return fail(-32602, `unknown tool ${String(name).slice(0, 60)}`);
      try {
        return reply(toolResult(await tool.handler(args || {}, { fromBrowser, origin: fromBrowser ? req.headers.origin : null })));
      } catch (err) {
        console.error(`[${serverName}] ${name} failed:`, err?.message);
        return fail(-32603, "internal error; outcome unknown");
      }
    }
    default:
      return fail(-32601, "method not found");
  }
}
