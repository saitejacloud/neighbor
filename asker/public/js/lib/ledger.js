// Disclosure ledger: one entry per outbound request (contract 3.4). Every request the
// asker app makes goes through Ledger.send(), which records the exact body text before
// the request leaves, so the ledger cannot miss a request made by this app.
import { sha256Hex } from "./query.js";

export class UnknownOutcome extends Error {
  constructor(message) { super(message); this.name = "UnknownOutcome"; }
}

export class Ledger {
  constructor({ fetchImpl, now } = {}) {
    this.entries = [];
    this.listeners = new Set();
    this.fetchImpl = fetchImpl || ((...a) => globalThis.fetch(...a));
    this.now = now || (() => new Date());
  }

  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  _emit(entry) { for (const fn of this.listeners) fn(entry, this.entries); }

  /**
   * Send one request and record it. Returns {resp, entry}.
   * opts: {url, method, headers, body, purpose, consent, timeoutMs}
   * A network error or timeout throws UnknownOutcome (the request may have arrived).
   */
  async send({ url, method = "POST", headers = {}, body = "", purpose, consent, timeoutMs = 15000 }) {
    const u = new URL(url);
    const entry = {
      seq: this.entries.length + 1,
      at: this.now().toISOString().replace(/\.\d{3}Z$/, "Z"),
      origin: u.origin,
      purpose,
      consent,
      method,
      url: u.href,
      bytes: new TextEncoder().encode(body).length,
      sha256: await sha256Hex(body),
      body,
      response_summary: "pending",
    };
    this.entries.push(entry);
    this._emit(entry);
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const resp = await this.fetchImpl(u.href, { method, headers, body: method === "GET" ? undefined : body, signal: ctl.signal });
      entry.http_status = resp.status;
      return { resp, entry };
    } catch (err) {
      entry.response_summary = ctl.signal.aborted ? `no answer within ${timeoutMs} ms: outcome unknown` : `network error: outcome unknown`;
      this._emit(entry);
      throw new UnknownOutcome(entry.response_summary);
    } finally {
      clearTimeout(timer);
    }
  }

  summarize(entry, text) { entry.response_summary = text; this._emit(entry); }
  last() { return this.entries[this.entries.length - 1]; }
  byOrigin() {
    const m = new Map();
    for (const e of this.entries) { if (!m.has(e.origin)) m.set(e.origin, []); m.get(e.origin).push(e); }
    return m;
  }
  export() { return JSON.stringify({ schema: "common-cause-ledger/0.1", entries: this.entries }, null, 2); }
}
