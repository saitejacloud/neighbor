// Minimal MCP Streamable-HTTP client for Common Cause tests (protocol 2025-06-18).
// Records every exchange so a harness can write an honest transcript.
import { randomUUID } from 'node:crypto';

export const PROTOCOL = '2025-06-18';

export class McpError extends Error {
  constructor(message, { kind, status, cause } = {}) {
    super(message);
    this.name = 'McpError';
    this.kind = kind || 'transport'; // 'transport' | 'http' | 'rpc' | 'timeout'
    this.status = status;
    this.cause = cause;
  }
}

function parseBody(text, contentType) {
  if ((contentType || '').includes('text/event-stream')) {
    const msgs = [];
    for (const block of text.split(/\r?\n\r?\n/)) {
      const data = block.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
      if (data) msgs.push(JSON.parse(data));
    }
    return msgs.find((m) => m.id !== undefined) || msgs[0];
  }
  return text ? JSON.parse(text) : undefined;
}

export class McpClient {
  /** @param {string} base e.g. http://127.0.0.1:8711  @param {{origin?:string,timeoutMs?:number,log?:Array}} opts */
  constructor(base, { origin, timeoutMs = 10000, log } = {}) {
    this.base = base.replace(/\/$/, '');
    this.url = `${this.base}/mcp`;
    this.origin = origin;
    this.timeoutMs = timeoutMs;
    this.log = log || [];
    this.sessionId = null;
    this.lastHeaders = null;
    this._id = 1;
  }

  async _post(body, { timeoutMs } = {}) {
    const headers = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': PROTOCOL,
    };
    if (this.origin) headers.origin = this.origin;
    if (this.sessionId) headers['mcp-session-id'] = this.sessionId;
    const text = JSON.stringify(body);
    const entry = { at: new Date().toISOString(), to: this.url, request: body };
    this.log.push(entry);
    let res, raw;
    try {
      res = await fetch(this.url, { method: 'POST', headers, body: text, signal: AbortSignal.timeout(timeoutMs ?? this.timeoutMs) });
      raw = await res.text();
    } catch (e) {
      entry.error = String(e && e.message || e);
      const kind = e && (e.name === 'TimeoutError' || e.name === 'AbortError') ? 'timeout' : 'transport';
      throw new McpError(`${this.url}: ${entry.error}`, { kind, cause: e });
    }
    this.lastHeaders = res.headers;
    entry.status = res.status;
    entry.response = raw.length > 20000 ? raw.slice(0, 20000) + '…' : raw;
    if (!res.ok && res.status !== 202) throw new McpError(`${this.url}: HTTP ${res.status}`, { kind: 'http', status: res.status });
    return { res, msg: parseBody(raw, res.headers.get('content-type')) };
  }

  async initialize() {
    const { res, msg } = await this._post({
      jsonrpc: '2.0', id: this._id++, method: 'initialize',
      params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'common-cause-test-kit', version: '0.1.0' } },
    });
    const sid = res.headers.get('mcp-session-id');
    if (sid) this.sessionId = sid;
    if (msg && msg.error) throw new McpError(`initialize: ${msg.error.message}`, { kind: 'rpc' });
    try { await this._post({ jsonrpc: '2.0', method: 'notifications/initialized' }); } catch { /* servers may 4xx; not fatal */ }
    return { result: msg && msg.result, headers: res.headers };
  }

  async listTools() {
    const { msg } = await this._post({ jsonrpc: '2.0', id: this._id++, method: 'tools/list', params: {} });
    if (!msg || msg.error) throw new McpError(`tools/list: ${msg && msg.error && msg.error.message}`, { kind: 'rpc' });
    return msg.result.tools || [];
  }

  /** Returns the parsed JSON object a tool returned (structuredContent, else JSON in the first text item). */
  async callTool(name, args = {}, opts) {
    const { msg } = await this._post({ jsonrpc: '2.0', id: this._id++, method: 'tools/call', params: { name, arguments: args } }, opts);
    if (!msg) throw new McpError(`tools/call ${name}: empty response`, { kind: 'rpc' });
    if (msg.error) throw new McpError(`tools/call ${name}: ${msg.error.message}`, { kind: 'rpc' });
    const r = msg.result || {};
    const text = (r.content || []).find((c) => c.type === 'text');
    let parsed;
    if (r.structuredContent) parsed = r.structuredContent;
    else if (text) { try { parsed = JSON.parse(text.text); } catch { parsed = { ok: false, reason: text.text, code: 'NON_JSON' }; } }
    else parsed = {};
    if (r.isError && parsed.ok !== false) parsed = { ok: false, reason: text ? text.text : 'tool error', code: 'TOOL_ERROR' };
    return { value: parsed, raw: r, hasText: !!text, hasStructured: !!r.structuredContent, textMatchesStructured: text && r.structuredContent ? safeEq(text.text, r.structuredContent) : null };
  }
}

function safeEq(t, s) { try { return JSON.stringify(JSON.parse(t)) === JSON.stringify(s); } catch { return false; } }

export async function connect(base, opts) {
  const c = new McpClient(base, opts);
  const init = await c.initialize();
  return Object.assign(c, { init });
}

export const newUuid = () => randomUUID();
