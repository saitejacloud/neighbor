// The asker's protocol flow, independent of the DOM so it runs in Node tests too.
// Every outbound request goes through the Ledger (via LedgerMcpClient). Nothing here
// retries a write automatically.
import { canonicalQuery, queryHash, validateQuery } from "./query.js";
import { combineResults } from "./combine.js";
import { correlate } from "./correlate.js";
import { LedgerMcpClient, ToolRefused } from "./mcp.js";
import { UnknownOutcome } from "./ledger.js";

// Keys that must never appear in a receipt (contract 2.1: receipts only).
export const FORBIDDEN_RECEIPT_KEYS = ["bit", "salt", "share", "input_share", "public_share", "monitor", "monitors", "alerts", "answer", "value"];

export function findForbiddenKeys(obj, path = "") {
  const hits = [];
  if (obj && typeof obj === "object") {
    for (const [k, v] of Object.entries(obj)) {
      const p = path ? `${path}.${k}` : k;
      if (FORBIDDEN_RECEIPT_KEYS.includes(k)) hits.push(p);
      hits.push(...findForbiddenKeys(v, p));
    }
  }
  return hits;
}

export class AskerFlow {
  /**
   * @param {object} o
   * @param {object} o.cohort   cohort.json content
   * @param {import('./ledger.js').Ledger} o.ledger
   * @param {(req:object)=>Promise<"approved-once"|"approved-always"|"approved-for-query"|"declined">} o.consent
   * @param {(ev:object)=>void} [o.onEvent]
   * @param {()=>Date} [o.now]
   * @param {(ms:number)=>Promise<void>} [o.sleep]
   */
  /** verifyResults: tally/lib/verify-result.mjs combineResults (checks both tally signatures). */
  constructor({ cohort, ledger, consent, onEvent, now, sleep, verifyResults, pollMs = 1000, maxPollMs = 200000, writeTimeoutMs = 20000 }) {
    if (typeof verifyResults !== "function") throw new Error("verifyResults (tally/lib/verify-result.mjs combineResults) is required");
    this.verifyResults = verifyResults;
    this.cohort = cohort;
    this.ledger = ledger;
    this.askConsent = consent;
    this.onEvent = onEvent || (() => {});
    this.now = now || (() => new Date());
    this.sleep = sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.pollMs = pollMs;
    this.maxPollMs = maxPollMs;
    this.writeTimeoutMs = writeTimeoutMs;
    this.clients = new Map();
    this.always = new Set(); // origins the visitor chose "always allow" for (this page session)
  }

  /**
   * Hosted demo only: a per-visitor demo session token, added to every URL as ?demo_session=, so
   * this visitor's run goes to its own sandbox on every site (hosting/lib/demo-session.mjs).
   * Null: the shared world, exactly as before. Set it before the first request.
   */
  setDemoSession(token) { this.demoSession = token || null; }
  withDemo(url) {
    if (!this.demoSession) return url;
    const u = new URL(url); u.searchParams.set("demo_session", this.demoSession); return u.toString();
  }

  client(origin, label) {
    if (!this.clients.has(origin)) this.clients.set(origin, new LedgerMcpClient({ url: this.withDemo(origin + "/mcp"), ledger: this.ledger, label }));
    return this.clients.get(origin);
  }

  /** Ask consent unless the visitor already chose "always" for this origin. Irreversible writes always ask. */
  async consent(req) {
    if (!req.irreversible && this.always.has(req.origin)) return "approved-always";
    const d = await this.askConsent(req);
    if (d === "approved-always" && !req.irreversible) this.always.add(req.origin);
    return d;
  }

  async contact(origin, label, purpose, tool, args, { irreversible = false, needsDiscovery = true } = {}) {
    const c = this.client(origin, label);
    const steps = [];
    if (needsDiscovery && !c.tools) steps.push("initialize", "notifications/initialized", "tools/list");
    steps.push(`tools/call ${tool}`);
    const decision = await this.consent({ origin, label, purpose, tool, args, steps, irreversible });
    if (decision === "declined") return { declined: true };
    if (needsDiscovery) {
      const tools = await c.discover(decision);
      if (!tools.some((t) => t.name === tool)) throw new Error(`${label} does not offer ${tool}`);
    }
    return { decision, client: c };
  }

  // Step 1: register the query with both tallies.
  async openQuery(query) {
    const errs = validateQuery(query);
    if (errs.length) throw new Error("query not valid: " + errs.join("; "));
    this.query = query;
    this.queryHash = await queryHash(query);
    this.onEvent({ type: "query", query, canonical: canonicalQuery(query), query_hash: this.queryHash });
    const out = {};
    for (const t of this.cohort.tallies) {
      const r = await this.contact(t.origin, `Tally ${t.id.slice(-1).toUpperCase()}`, "register the query (it closes 180 s after issue)", "neighbor_open_query", { query });
      if (r.declined) throw new Error(`You declined ${t.id}; the count needs both tallies.`);
      out[t.id] = await r.client.call("neighbor_open_query", { query }, { consent: r.decision, summarize: (o) => `query open until ${o.closes_at}` });
      this.onEvent({ type: "tally-open", tally: t.id, result: out[t.id] });
    }
    return out;
  }

  // Step 2: ask every responder. Consent cards are asked one origin at a time; calls run in parallel.
  async askResponders() {
    const query = this.query;
    const decisions = [];
    for (const r of this.cohort.responders) {
      const c = await this.contact(r.origin, r.name, "ask one yes/no question; it returns a receipt only", "neighbor_answer_query", { query });
      decisions.push([r, c]);
      this.onEvent({ type: "responder-consent", responder: r.id, declined: !!c.declined });
    }
    const results = await Promise.all(decisions.map(async ([r, c]) => {
      if (c.declined) return { responder: r.id, name: r.name, status: "declined" };
      try {
        const receipt = await c.client.call("neighbor_answer_query", { query }, {
          consent: c.decision,
          summarize: (o) => o.ok === false
            ? (o.code === "ALREADY_ANSWERED" && o.receipt ? `already answered; original receipt returned, status ${o.receipt.status}` : `refused: ${o.code}`)
            : `receipt, status ${o.status}${o.status === "failed" ? " (no tally acknowledged)" : o.status === "partial" ? " (one tally acknowledged)" : ""}`,
        });
        return this._checkReceipt(r, receipt);
      } catch (err) {
        if (err instanceof ToolRefused) {
          if (err.result.code === "ALREADY_ANSWERED" && err.result.receipt) return this._checkReceipt(r, err.result.receipt, true);
          return { responder: r.id, name: r.name, status: "refused", code: err.result.code, error: err.result.reason };
        }
        return { responder: r.id, name: r.name, status: err instanceof UnknownOutcome ? "unknown" : "error", error: err.message };
      }
    }));
    for (const x of results) this.onEvent({ type: "receipt", ...x });
    this.receipts = results;
    return results;
  }

  _checkReceipt(r, receipt, replayed = false) {
    const leaks = findForbiddenKeys(receipt);
    const hashOk = receipt.query_hash === this.queryHash;
    const status = ["submitted", "partial", "failed"].includes(receipt.status) ? receipt.status : "error";
    const acked = Array.isArray(receipt.tallies) ? receipt.tallies.map((t) => t.tally) : [];
    return { responder: r.id, name: r.name, status, replayed, receipt, leaks, hash_ok: hashOk, acked };
  }

  // Step 3: poll both tallies until they close, then combine.
  async getCount() {
    const query_id = this.query.query_id;
    const consents = {};
    for (const t of this.cohort.tallies) {
      const r = await this.contact(t.origin, `Tally ${t.id.slice(-1).toUpperCase()}`, "read the result for this query (polled until it closes)", "neighbor_get_result", { query_id }, { needsDiscovery: false });
      if (r.declined) throw new Error(`You declined ${t.id}; the count needs both tallies.`);
      consents[t.id] = r.decision === "approved-once" ? "approved-for-query" : r.decision;
    }
    const started = Date.now();
    const results = {};
    while (true) {
      for (const t of this.cohort.tallies) {
        if (results[t.id] && results[t.id].status !== "open") continue;
        results[t.id] = await this.client(t.origin).call("neighbor_get_result", { query_id }, {
          consent: consents[t.id],
          summarize: (o) => o.status === "released" ? `released aggregate share, submitted ${o.submitted}` : `${o.status}, submitted ${o.submitted}`,
        });
      }
      const st = this.cohort.tallies.map((t) => results[t.id].status);
      this.onEvent({ type: "poll", results });
      if (st.every((s) => s !== "open")) break;
      if (Date.now() - started > this.maxPollMs) throw new Error("the tallies did not close in time");
      await this.sleep(this.pollMs);
    }
    const [a, b] = this.cohort.tallies.map((t) => results[t.id]);
    this.tallyResults = [a, b];
    if (a.status === "withheld" || b.status === "withheld") {
      const out = { status: "withheld", submitted: a.submitted, n_min: this.cohort.n_min, cohort_size: this.cohort.responders.length };
      this.onEvent({ type: "count", ...out });
      return out;
    }
    // Signatures first (shared verifier from tally/), then our own consistency checks and maths.
    const tallyKeys = await this.fetchTallyKeys();
    const v = await this.verifyResults([a, b], { tallyKeys, expectedQueryHash: this.queryHash, k: this.cohort.k });
    if (!v.ok) throw new Error(`tally results rejected (${v.code}): ${v.reason}`);
    const c = combineResults(a, b, { queryHash: this.queryHash, nMin: this.cohort.n_min });
    if (c.count !== v.count) throw new Error("internal: the two combine implementations disagree");
    const out = { status: "released", ...c, cohort_size: this.cohort.responders.length, k: this.cohort.k, filing_allowed: v.filing_allowed, signatures_verified: true };
    this.count = out;
    this.onEvent({ type: "count", ...out });
    return out;
  }

  // Public signing keys of both tallies (GET /.well-known/neighbor.json), via the ledger.
  async fetchTallyKeys() {
    if (this.tallyKeys) return this.tallyKeys;
    const keys = {};
    for (const t of this.cohort.tallies) {
      const url = this.withDemo(`${t.origin}/.well-known/neighbor.json`);
      const decision = await this.consent({ origin: t.origin, label: `Tally ${t.id.slice(-1).toUpperCase()}`, purpose: "read its public signing key to check its result", tool: "GET /.well-known/neighbor.json", args: {}, steps: [`GET ${url}`] });
      if (decision === "declined") throw new Error(`You declined reading ${t.id}'s public key; its result cannot be checked.`);
      const { resp, entry } = await this.ledger.send({ url, method: "GET", body: "", purpose: "public key (GET well-known)", consent: decision })
        .catch(() => this.ledger.send({ url, method: "GET", body: "", purpose: "public key (GET well-known, re-sent: read only)", consent: decision }));
      const wk = await resp.json();
      if (wk.id !== t.id || typeof wk.signing_key !== "string") { this.ledger.summarize(entry, "bad well-known file"); throw new Error(`${t.id} well-known file is not valid`); }
      this.ledger.summarize(entry, `signing key ${wk.signing_key.slice(0, 10)}…`);
      keys[t.id] = wk.signing_key;
    }
    this.tallyKeys = keys;
    return keys;
  }

  // Step 4: read the vendor's raw changelog and correlate times in code.
  async readChangelog({ firstAnomalyAt }) {
    const v = this.cohort.vendor;
    const since = new Date(Date.parse(this.query.since) - 6 * 3600 * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
    const args = { feed_id: this.query.feed_id, since, until: this.query.issued_at };
    const r = await this.contact(v.origin, "Quillon Market Data", "read the feed's public changelog", "vendor_read_changelog", args);
    if (r.declined) return { declined: true };
    const res = await r.client.call("vendor_read_changelog", args, { consent: r.decision, summarize: (o) => `${(o.entries || []).length} changelog entries` });
    const rows = correlate(res.entries, { firstAnomalyAt, field: this.query.field });
    const likely = rows.find((x) => x.likely_cause) || null;
    const out = { entries: res.entries, rows, likely, firstAnomalyAt };
    this.changelog = out;
    this.onEvent({ type: "changelog", ...out });
    return out;
  }

  // Step 5a: make the filing draft. The idempotency key is made when the draft opens.
  draftFiling() {
    if (!this.count || !this.count.filing_allowed) throw new Error("joint filing needs at least k yes votes");
    const args = {
      idempotency_key: globalThis.crypto.randomUUID(),
      query: this.query,
      evidence: { tally_results: this.tallyResults },
      likely_cause_version: this.changelog && this.changelog.likely ? this.changelog.likely.entry.version : null,
      contact_origin: this.cohort.asker.origin,
    };
    if (args.likely_cause_version === null) delete args.likely_cause_version;
    this.draft = { destination: this.cohort.vendor.origin + "/mcp", tool: "file_joint_incident", args, attempts: 0 };
    this.onEvent({ type: "draft", draft: this.draft });
    return this.draft;
  }

  // After an unknown outcome: read the vendor's public incident list for this query (GET).
  async checkIncidentPage() {
    const v = this.cohort.vendor;
    const url = this.withDemo(`${v.origin}/incidents.json?query_id=${encodeURIComponent(this.query.query_id)}`);
    const decision = await this.consent({ origin: v.origin, label: "Quillon Market Data", purpose: "read the public incident list for this query", tool: "GET /incidents.json", args: { query_id: this.query.query_id }, steps: [`GET ${url}`] });
    if (decision === "declined") return { declined: true };
    const { resp, entry } = await this.ledger.send({ url, method: "GET", body: "", purpose: "incident page (GET)", consent: decision });
    const data = await resp.json();
    const found = (data.incidents || []).find((i) => !i.query_id || i.query_id === this.query.query_id) || null;
    this.ledger.summarize(entry, found ? `lists ${found.incident_id}` : "no incident for this query");
    return { found };
  }

  // Step 5b: send the write once. Never retried automatically; a manual re-send reuses the same key.
  async fileIncident() {
    const d = this.draft;
    if (!d) throw new Error("no draft");
    const v = this.cohort.vendor;
    const c = this.client(v.origin, "Quillon Market Data");
    const steps = c.tools ? [] : ["initialize", "notifications/initialized", "tools/list"];
    steps.push(`tools/call ${d.tool}`);
    const decision = await this.consent({
      origin: v.origin, label: "Quillon Market Data", purpose: "file one joint incident (cannot be undone)",
      tool: d.tool, args: d.args, steps, irreversible: true, destination: d.destination,
      idempotency_key: d.args.idempotency_key, attempt: d.attempts + 1,
    });
    if (decision === "declined") return { status: "cancelled" };
    d.attempts += 1;
    if (!c.tools) {
      try { await c.discover(decision); } catch (err) {
        const out = { status: "error", reason: "could not reach the vendor before filing: " + err.message };
        this.onEvent({ type: "filing", ...out });
        return out;
      }
    }
    try {
      const res = await this.client(v.origin, "Quillon Market Data").call(d.tool, d.args, {
        consent: decision, timeoutMs: this.writeTimeoutMs,
        summarize: (o) => o.ok === false ? `refused: ${o.code}` : `incident ${o.incident_id}${o.replayed ? " (replayed)" : ""}`,
      });
      const out = { status: "filed", result: res };
      this.onEvent({ type: "filing", ...out });
      return out;
    } catch (err) {
      let out;
      if (err instanceof ToolRefused) out = { status: "refused", code: err.result.code, reason: err.result.reason };
      else if (err instanceof UnknownOutcome) out = { status: "unknown", reason: "Outcome unknown. Check the vendor's incident page before re-sending; a re-send uses the same idempotency key." };
      else out = { status: "error", reason: err.message };
      this.onEvent({ type: "filing", ...out });
      return out;
    }
  }
}
