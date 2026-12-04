// A minimal MCP server over Streamable HTTP (protocol 2025-06-18), as the browser
// runtime's runtime/mcp.js client speaks it: initialize -> notifications/initialized ->
// tools/list -> tools/call, JSON responses (no SSE stream needed).
//
// Contract (kit/contract/CONTRACT.md section 2):
// - POST /mcp; answers initialize, tools/list, tools/call (and ping).
// - Tool results: one text content item holding the JSON, plus structuredContent.
// - A refusal is a normal result {ok:false, reason, code} and changes nothing.
// - A thrown handler error becomes HTTP 500: the caller must treat it as unknown outcome.
// - Tools marked exposure "server" are hidden from, and refused for, browser callers
//   (any request that carries an Origin header). Use them for server-to-server calls
//   such as neighbor_submit_share; they still need their own authentication (signatures).
import { randomUUID } from "node:crypto";
import Ajv from "ajv";

export const PROTOCOL_VERSION = "2025-06-18";

const EFFECTS = new Set(["read", "write", "irreversible"]);

/**
 * Build MCP annotations from the skill's effect label, so MCP clients that read
 * annotations see the same meaning: read -> readOnlyHint; irreversible -> destructiveHint.
 */
function annotationsFor(tool) {
  const effect = tool.effect;
  return {
    title: tool.title || tool.name,
    readOnlyHint: effect === "read",
    destructiveHint: effect === "irreversible",
    idempotentHint: effect === "read" || tool.idempotent === true,
    openWorldHint: false,
  };
}

export class McpServer {
  /**
   * :param name: server name for serverInfo, e.g. "neighbor-responder-r3".
   * :param tools: array of {name, description, inputSchema, effect, exposure?, handler(args, ctx)}.
   *   exposure: "browser" (default; offered to browser and server callers) or "server".
   */
  constructor({ name, version = "0.1.0", tools = [] }) {
    this.name = name;
    this.version = version;
    this.tools = new Map();
    this.ajv = new Ajv({ allErrors: true, strict: false });
    this.sessions = new Set();
    for (const tool of tools) this.addTool(tool);
  }

  addTool(tool) {
    if (!tool || typeof tool.name !== "string" || !/^[A-Za-z][A-Za-z0-9_]*$/.test(tool.name)) {
      throw new Error(`MCP tool needs a name of letters, digits and "_": ${tool && tool.name}`);
    }
    if (!EFFECTS.has(tool.effect)) throw new Error(`MCP tool ${tool.name}: effect must be read, write or irreversible.`);
    if (typeof tool.handler !== "function") throw new Error(`MCP tool ${tool.name}: handler is required.`);
    const exposure = tool.exposure || "browser";
    if (!["browser", "server"].includes(exposure)) throw new Error(`MCP tool ${tool.name}: exposure must be browser or server.`);
    const inputSchema = tool.inputSchema || { type: "object", properties: {}, additionalProperties: false };
    this.tools.set(tool.name, { ...tool, exposure, inputSchema, validate: this.ajv.compile(inputSchema) });
  }

  /** The tools a caller may see: browser callers never see server-only tools. */
  visibleTools(fromBrowser) {
    return [...this.tools.values()].filter((t) => !fromBrowser || t.exposure === "browser");
  }

  /**
   * Handle one parsed JSON-RPC message.
   * :return: {status, body|null, headers}
   */
  async handle(message, { fromBrowser, origin, sessionId, request }) {
    const headers = {};
    if (Array.isArray(message)) {
      return { status: 400, headers, body: rpcError(null, -32600, "Batch requests are not supported.") };
    }
    if (!message || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
      return { status: 400, headers, body: rpcError(message && message.id, -32600, "Invalid JSON-RPC request.") };
    }
    const isNotification = !("id" in message);
    if (isNotification) return { status: 202, headers, body: null };
    const id = message.id;
    const params = message.params || {};
    switch (message.method) {
      case "initialize": {
        const sid = randomUUID();
        this.sessions.add(sid);
        if (this.sessions.size > 5000) this.sessions.delete(this.sessions.values().next().value);
        headers["Mcp-Session-Id"] = sid;
        return {
          status: 200, headers,
          body: rpcResult(id, {
            protocolVersion: PROTOCOL_VERSION,
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: this.name, version: this.version },
          }),
        };
      }
      case "ping":
        return { status: 200, headers, body: rpcResult(id, {}) };
      case "tools/list":
        return {
          status: 200, headers,
          body: rpcResult(id, {
            tools: this.visibleTools(fromBrowser).map((t) => ({
              name: t.name,
              title: t.title || t.name,
              description: t.description || "",
              inputSchema: t.inputSchema,
              annotations: annotationsFor(t),
              _meta: { "neighbor/effect": t.effect },
            })),
          }),
        };
      case "tools/call": {
        const tool = this.tools.get(params.name);
        if (!tool || (fromBrowser && tool.exposure !== "browser")) {
          return { status: 200, headers, body: rpcError(id, -32602, `Unknown tool: ${String(params.name)}`) };
        }
        const args = params.arguments || {};
        if (!tool.validate(args)) {
          const reason = `Arguments do not match the input schema: ${this.ajv.errorsText(tool.validate.errors)}.`;
          return { status: 200, headers, body: rpcResult(id, toolResult({ ok: false, reason, code: "BAD_INPUT" })) };
        }
        try {
          const value = await tool.handler(args, { fromBrowser, origin, sessionId, request, tool: tool.name });
          return { status: 200, headers, body: rpcResult(id, toolResult(value)) };
        } catch (error) {
          // Unknown outcome: the handler may have begun a side effect. Never claim success.
          return { status: 500, headers, body: rpcError(id, -32603, "Internal error: the outcome is unknown.") };
        }
      }
      default:
        return { status: 200, headers, body: rpcError(id, -32601, `Method not found: ${message.method}`) };
    }
  }
}

export function toolResult(value) {
  const obj = value && typeof value === "object" ? value : { ok: true, value };
  return { content: [{ type: "text", text: JSON.stringify(obj) }], structuredContent: obj, isError: false };
}

function rpcResult(id, result) {
  return { jsonrpc: "2.0", id, result };
}

function rpcError(id, code, message) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

/**
 * A tiny MCP client for server-to-server calls (e.g. responder -> tally). Node fetch sends
 * no Origin header, so server-only tools are visible to it.
 */
export class McpHttpClient {
  constructor(url, { timeoutMs = 10000, headers = {} } = {}) {
    this.url = url;
    this.timeoutMs = timeoutMs;
    this.headers = headers;
    this.sessionId = null;
    this.nextId = 0;
  }

  async rpc(method, params) {
    const body = { jsonrpc: "2.0", id: ++this.nextId, method, params: params || {} };
    const headers = {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": PROTOCOL_VERSION,
      ...this.headers,
    };
    if (this.sessionId) headers["mcp-session-id"] = this.sessionId;
    const resp = await fetch(this.url, {
      method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(this.timeoutMs),
    });
    const sid = resp.headers.get("mcp-session-id");
    if (sid) this.sessionId = sid;
    const text = await resp.text();
    if (!resp.ok) throw new Error(`MCP HTTP ${resp.status}: ${text.slice(0, 200)}`);
    const json = JSON.parse(text);
    if (json.error) throw new Error(`MCP error ${json.error.code}: ${json.error.message}`);
    return json.result;
  }

  async init() {
    if (this.sessionId) return;
    await this.rpc("initialize", { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: "neighbor-server", version: "0.1.0" } });
    await fetch(this.url, {
      method: "POST",
      headers: { "content-type": "application/json", "mcp-protocol-version": PROTOCOL_VERSION, ...(this.sessionId ? { "mcp-session-id": this.sessionId } : {}) },
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
  }

  async listTools() {
    await this.init();
    return (await this.rpc("tools/list", {})).tools || [];
  }

  /** Call a tool and return its structuredContent (or the parsed text item). */
  async call(name, args) {
    await this.init();
    const result = await this.rpc("tools/call", { name, arguments: args || {} });
    if (result.structuredContent) return result.structuredContent;
    const text = (result.content || []).map((c) => c.text || "").join("");
    try { return JSON.parse(text); } catch { return { ok: false, reason: text, code: "NON_JSON" }; }
  }
}
