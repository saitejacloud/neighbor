// Minimal MCP Streamable HTTP client (protocol 2025-06-18) whose every request goes
// through the disclosure ledger. Mirrors the runtime's mcp.js wire behaviour.
import { UnknownOutcome } from "./ledger.js";

export const PROTOCOL_VERSION = "2025-06-18";
// Tools with effect "read" (contract section 2): safe to re-send after a network error.
export const READ_TOOLS = new Set(["neighbor_get_result", "neighbor_describe", "vendor_read_changelog", "vendor_status"]);

export class ToolRefused extends Error {
  constructor(result) { super(result.reason || "refused"); this.name = "ToolRefused"; this.result = result; }
}

export class LedgerMcpClient {
  constructor({ url, ledger, label }) {
    this.url = url;
    this.ledger = ledger;
    this.label = label || url;
    this.sessionId = null;
    this.rpcId = 0;
    this.initialized = false;
    this.tools = null;
  }

  async _rpc(method, params, { purpose, consent, notification = false, timeoutMs } = {}) {
    const msg = { jsonrpc: "2.0", method, params: params || {} };
    if (!notification) msg.id = ++this.rpcId;
    const headers = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": PROTOCOL_VERSION,
    };
    if (this.sessionId) headers["Mcp-Session-Id"] = this.sessionId;
    const body = JSON.stringify(msg);
    // Reads and discovery may be sent a second time after a network error (each attempt is its
    // own ledger entry). Writes (tools/call of a write tool) are never re-sent automatically.
    const retryable = method !== "tools/call" || READ_TOOLS.has(params && params.name);
    let sent;
    for (let attempt = 0; ; attempt++) {
      try {
        sent = await this.ledger.send({ url: this.url, headers, body, purpose: (purpose || method) + (attempt ? ` (re-sent ${attempt}: read only)` : ""), consent, timeoutMs });
        break;
      } catch (err) {
        if (!(retryable && attempt < 2 && err instanceof UnknownOutcome && !/no answer within/.test(err.message))) throw err;
        await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
      }
    }
    const { resp, entry } = sent;
    const sid = resp.headers.get("Mcp-Session-Id");
    if (sid) this.sessionId = sid;
    if (notification) { await resp.text().catch(() => ""); this.ledger.summarize(entry, `HTTP ${resp.status}`); return null; }
    if (!resp.ok) {
      this.ledger.summarize(entry, `HTTP ${resp.status}: outcome unknown`);
      if (resp.status >= 500) throw new UnknownOutcome(`server error HTTP ${resp.status}`);
      throw new Error(`HTTP ${resp.status}`);
    }
    const json = await readRpc(resp, msg.id);
    if (json.error) {
      this.ledger.summarize(entry, `MCP error ${json.error.code}`);
      throw new Error(`MCP error ${json.error.code}: ${json.error.message}`);
    }
    return { result: json.result, entry };
  }

  async discover(consent) {
    if (!this.initialized) {
      const { entry } = await this._rpc("initialize", {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: "neighbor-asker", version: "0.1.0" },
      }, { purpose: "discovery: initialize", consent });
      this.ledger.summarize(entry, "session opened");
      await this._rpc("notifications/initialized", {}, { purpose: "discovery: initialized", consent, notification: true });
      this.initialized = true;
    }
    if (!this.tools) {
      const { result, entry } = await this._rpc("tools/list", {}, { purpose: "discovery: tools/list", consent });
      this.tools = (result && result.tools) || [];
      this.ledger.summarize(entry, `tools: ${this.tools.map((t) => t.name).join(", ") || "none"}`);
    }
    return this.tools;
  }

  /** Call a tool; returns the parsed JSON object. {ok:false} results throw ToolRefused. */
  async call(name, args, { consent, timeoutMs, summarize } = {}) {
    const { result, entry } = await this._rpc("tools/call", { name, arguments: args || {} }, { purpose: name, consent, timeoutMs });
    const obj = parseToolResult(result);
    this.ledger.summarize(entry, summarize ? summarize(obj) : (obj.ok === false ? `refused: ${obj.code || ""}` : "ok"));
    if (obj.ok === false) throw new ToolRefused(obj);
    return obj;
  }
}

export function parseToolResult(result) {
  if (!result) throw new Error("empty tool result");
  if (result.structuredContent && typeof result.structuredContent === "object") return result.structuredContent;
  const text = (result.content || []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
  try { return JSON.parse(text); } catch { throw new Error("tool result is not JSON"); }
}

async function readRpc(resp, id) {
  const ct = resp.headers.get("Content-Type") || "";
  const text = await resp.text();
  if (!ct.includes("text/event-stream")) return JSON.parse(text);
  let found = null;
  for (const block of text.split(/\r?\n\r?\n/)) {
    const data = block.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n");
    if (!data) continue;
    const msg = JSON.parse(data);
    if (msg.id === id) found = msg;
  }
  if (!found) throw new Error("no JSON-RPC response in event stream");
  return found;
}
