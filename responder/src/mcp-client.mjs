// Minimal MCP Streamable-HTTP client for server-to-server calls (responder -> tally).
// One session per target, re-initialised if the target forgets it. Never retries a
// tools/call: a timeout means "unknown outcome" and is reported as such.
const PROTOCOL = "2025-06-18";

export class McpClient {
  constructor(url, { timeoutMs = 5000, fetchImpl = fetch } = {}) {
    this.url = url;
    this.timeoutMs = timeoutMs;
    this.fetch = fetchImpl;
    this.session = null;
    this.id = 0;
    this.ready = null;
  }

  async #post(body, { expectResult = true } = {}) {
    const headers = { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": PROTOCOL };
    if (this.session) headers["mcp-session-id"] = this.session;
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), this.timeoutMs);
    try {
      const resp = await this.fetch(this.url, { method: "POST", headers, body: JSON.stringify(body), signal: ac.signal });
      const sid = resp.headers.get("mcp-session-id");
      if (sid) this.session = sid;
      if (!expectResult) { await resp.arrayBuffer(); return null; }
      if (!resp.ok) { const e = new Error(`MCP HTTP ${resp.status}`); e.status = resp.status; throw e; }
      const text = await resp.text();
      const json = parseRpc(text, body.id);
      if (json.error) { const e = new Error(`MCP error ${json.error.code}: ${json.error.message}`); e.rpc = true; throw e; }
      return json.result;
    } finally {
      clearTimeout(timer);
    }
  }

  async #init() {
    await this.#post({ jsonrpc: "2.0", id: ++this.id, method: "initialize", params: {
      protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: "common-cause-responder", version: "0.0.1" } } });
    await this.#post({ jsonrpc: "2.0", method: "notifications/initialized", params: {} }, { expectResult: false });
  }

  async callTool(name, args) {
    this.ready ??= this.#init().catch((e) => { this.ready = null; throw e; });
    await this.ready;
    const result = await this.#post({ jsonrpc: "2.0", id: ++this.id, method: "tools/call", params: { name, arguments: args } });
    if (result?.structuredContent) return result.structuredContent;
    const text = (result?.content || []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
    return JSON.parse(text);
  }
}

function parseRpc(text, id) {
  const t = text.trim();
  if (t.startsWith("{")) return JSON.parse(t);
  for (const line of t.split("\n")) {
    const l = line.trim();
    if (!l.startsWith("data:")) continue;
    try {
      const j = JSON.parse(l.slice(5).trim());
      if (("result" in j || "error" in j) && (id == null || j.id === id)) return j;
    } catch { /* skip */ }
  }
  throw new Error("unparseable MCP response");
}
