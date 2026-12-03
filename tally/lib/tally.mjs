// Tally state machine: one codebase, role "leader" (tally-a, aggregator 0) or
// "helper" (tally-b, aggregator 1). CONTRACT.md sections 2.2, 3.3 and 4.
import { readFileSync, writeFileSync, renameSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import { REPORT_KEYS, signedBytes, queryHash, field64ToHex, utcSeconds } from "./codec.mjs";
import { rebuildInputShare, decodeNonce, prepInit, encodePrepShare, decodePrepShare, prepCombine,
  prepFinish, aggregate } from "./vdaf.mjs";
import { signB64u, verifyB64u } from "./keys.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const CONTRACT = join(here, "..", "..", "kit", "contract");
export const loadCohort = () => JSON.parse(readFileSync(join(CONTRACT, "cohort.json"), "utf8"));
const validateQuery = new Ajv2020({ strict: true, allErrors: true })
  .compile(JSON.parse(readFileSync(join(CONTRACT, "query.schema.json"), "utf8")));

export const DEFAULT_WINDOW_MS = 180_000;
export const BUDGET_MS = 24 * 3600_000;
const HELPER_WAIT_MS = 3000;
const HEX16 = /^[0-9a-f]{16}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const UTC = /^20[0-9]{2}-[01][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]Z$/;

const refuse = (code, reason, extra = {}) => ({ ok: false, reason, code, ...extra });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Tally {
  constructor({ id, cohort = loadCohort(), keys, resolveResponderKey, peerUrl, now = () => Date.now(), fetchImpl = fetch,
    windowMs = DEFAULT_WINDOW_MS, stateFile = null }) {
    const me = cohort.tallies.find((t) => t.id === id);
    if (!me) throw new Error(`unknown tally id ${id}`);
    Object.assign(this, { id, cohort, keys, resolveResponderKey, peerUrl, now, fetchImpl, windowMs, stateFile });
    this.role = me.role;
    this.aggregatorId = me.aggregator_id;
    this.responders = new Map(cohort.responders.map((r) => [r.id, r]));
    this.queries = new Map();
    this.budget = new Map();
    this.seenReportIds = new Set();
    this.seenNonces = new Set();
  }

  // ---- cc_open_query --------------------------------------------------------------
  openQuery({ query } = {}) {
    if (!validateQuery(query)) return refuse("INVALID_QUERY", "The query does not match query.schema.json.");
    const hash = queryHash(query);
    const existing = this.queries.get(query.query_id);
    if (existing) {
      if (existing.hash !== hash) return refuse("QUERY_ID_CONFLICT", "This query_id is already open with different contents.");
      return this.#openReply(existing);
    }
    // The window runs on this tally's clock from the cc_open_query call (CONTRACT.md 5.1),
    // so the demo's fixed issued_at (2026-12-15) works on any real date.
    const issuedMs = Date.parse(query.issued_at);
    const closesMs = this.now() + this.windowMs;
    const bkey = [query.asker, query.feed_id, query.field, query.deviation].join("|");
    const prev = this.budget.get(bkey);
    if (prev && Math.abs(issuedMs - prev) < BUDGET_MS) {
      return refuse("QUERY_BUDGET", "This asker already asked about this feed, field and deviation in the last 24 hours.");
    }
    this.budget.set(bkey, issuedMs);
    const q = { query, hash, closesMs, status: "open", reports: new Map(), result: null, closing: null };
    this.queries.set(query.query_id, q);
    this.save();
    return this.#openReply(q);
  }

  #openReply(q) {
    return { ok: true, query_id: q.query.query_id, closes_at: utcSeconds(q.closesMs),
      n_min: this.cohort.n_min, k: this.cohort.k, cohort_size: this.cohort.responders.length };
  }

  #acceptingShares(q) {
    return q.status === "open" && this.now() < q.closesMs;
  }

  // ---- cc_submit_share (responders, server-to-server) ------------------------------
  async submitShare({ report } = {}) {
    if (!report || typeof report !== "object" || Array.isArray(report)) return refuse("MALFORMED_REPORT", "report must be an object.");
    const keys = Object.keys(report);
    const want = [...REPORT_KEYS, "sig"];
    if (keys.length !== want.length || !want.every((k) => keys.includes(k))) return refuse("MALFORMED_REPORT", "report must have exactly the envelope fields.");
    const { schema, query_id, query_hash, responder_id, report_id, nonce, public_share, commitment, sent_at, sig } = report;
    if (schema !== "common-cause-report/0.1" || typeof query_id !== "string" || typeof responder_id !== "string"
      || typeof report_id !== "string" || !HEX16.test(report_id) || typeof commitment !== "string" || !HEX64.test(commitment)
      || public_share !== "" || typeof sent_at !== "string" || !UTC.test(sent_at) || typeof query_hash !== "string") {
      return refuse("MALFORMED_REPORT", "An envelope field has the wrong form.");
    }
    if (!this.responders.has(responder_id)) return refuse("UNKNOWN_RESPONDER", "The responder is not in this cohort.");
    const q = this.queries.get(query_id);
    if (!q) return refuse("UNKNOWN_QUERY", "No query with this query_id is open on this tally.");
    if (!this.#acceptingShares(q)) return refuse("QUERY_CLOSED", "The query is closed.");
    if (query_hash !== q.hash) return refuse("QUERY_HASH_MISMATCH", "query_hash does not match the open query.");

    const bytes = signedBytes(report); // CONTRACT.md 3.5: received key order, sig removed
    if (!await this.#signatureOk(responder_id, bytes, sig)) return refuse("BAD_SIGNATURE", "The responder signature does not verify.");

    const prior = q.reports.get(responder_id);
    if (prior) {
      // The same signed envelope again is a retry: answer with the original ack. Any other
      // envelope from this responder for this query is a second vote: refused.
      if (prior.bytes.equals(bytes) && prior.sig === sig) return prior.ack;
      return refuse("DUPLICATE", "This responder already submitted a different share for this query.");
    }
    if (this.seenReportIds.has(report_id) || this.seenNonces.has(nonce)) return refuse("REPLAY", "This report_id or nonce was already used.");

    let share, nonceBytes;
    try {
      nonceBytes = decodeNonce(nonce);
      share = await rebuildInputShare(report.input_share, this.aggregatorId);
    } catch (err) {
      return refuse("MALFORMED_SHARE", `The input share is not valid cc-share-json/0 for this tally (${err.message}).`);
    }
    // State may have changed during the awaits above.
    if (!this.#acceptingShares(q)) return refuse("QUERY_CLOSED", "The query is closed.");
    if (q.reports.has(responder_id)) return refuse("DUPLICATE", "This responder already submitted a different share for this query.");
    if (this.seenReportIds.has(report_id) || this.seenNonces.has(nonce)) return refuse("REPLAY", "This report_id or nonce was already used.");

    const ack = { ok: true, tally: this.id, query_id, responder_id, report_id, received_at: utcSeconds(this.now()) };
    ack.ack_sig = signB64u(this.keys.signingKey, signedBytes(ack, "ack_sig"));
    q.reports.set(responder_id, { report_id, nonce: nonceBytes, share, bytes, sig, envelope: report, ack, prep: null, output: null });
    this.seenReportIds.add(report_id);
    this.seenNonces.add(nonce);
    this.save();
    if (this.role === "leader" && q.reports.size === this.responders.size) this.close(query_id).catch(() => {});
    return ack;
  }

  async #signatureOk(responderId, bytes, sig) {
    for (const fresh of [false, true]) {
      let key;
      try { key = await this.resolveResponderKey(responderId, { fresh }); } catch { key = null; }
      if (key && verifyB64u(key, bytes, sig)) return true;
    }
    return false;
  }

  // ---- cc_get_result --------------------------------------------------------------
  async getResult({ query_id } = {}) {
    const q = this.queries.get(query_id);
    if (!q) return refuse("UNKNOWN_QUERY", "No query with this query_id on this tally.");
    if (this.role === "leader" && !q.result && this.now() >= q.closesMs) {
      try { await this.close(query_id); } catch { /* helper unreachable: still open, retried */ }
    }
    if (q.result) return q.result;
    return { ok: true, status: "open", submitted: q.reports.size, cohort_size: this.responders.size, closes_at: utcSeconds(q.closesMs) };
  }

  #makeResult(q, accepted, rejected) {
    if (accepted.length < this.cohort.n_min) {
      return { ok: true, status: "withheld", submitted: accepted.length, n_min: this.cohort.n_min };
    }
    const agg = aggregate(accepted.map((r) => r.output));
    const res = { ok: true, status: "released", submitted: accepted.length, rejected, agg_share: field64ToHex(agg),
      agg_param: null, query_hash: q.hash, tally: this.id };
    res.sig = signB64u(this.keys.signingKey, signedBytes(res));
    return res;
  }

  // ---- leader: close the query and run prep with the helper -------------------------
  close(query_id) {
    if (this.role !== "leader") throw new Error("only the leader closes a query");
    const q = this.queries.get(query_id);
    if (!q) throw new Error("unknown query");
    if (q.result) return Promise.resolve(q.result);
    if (!q.closing) {
      q.status = "closing";
      q.closing = this.#runClose(q).catch((err) => { q.status = "open"; throw err; })
        .finally(() => { q.closing = null; });
    }
    return q.closing;
  }

  async #runClose(q) {
    const query_id = q.query.query_id;
    const accepted = [];
    let rejected = 0;
    const reports = [...q.reports.values()].sort((a, b) => a.report_id.localeCompare(b.report_id));
    for (const r of reports) {
      if (!r.prep) r.prep = await prepInit(this.keys.verifyKey, 0, r.nonce, r.share);
      const leader_prep_share = encodePrepShare(r.prep.preparationShare);
      let helper;
      const deadline = Date.now() + HELPER_WAIT_MS;
      for (;;) {
        helper = await this.#peer("/internal/prep", { query_id, report_id: r.report_id, leader_prep_share });
        if (helper.code !== "UNKNOWN_REPORT" || Date.now() > deadline) break;
        await sleep(100);
      }
      if (!helper.helper_prep_share) { rejected++; continue; }
      let msg;
      try { msg = await prepCombine([r.prep.preparationShare, decodePrepShare(helper.helper_prep_share)]); } catch { msg = null; }
      const fin = await this.#peer("/internal/prep-finish", { query_id, report_id: r.report_id, prep_message: msg });
      if (msg === null || fin.ok !== true) { rejected++; continue; }
      r.output = prepFinish(r.prep.preparationState, msg);
      accepted.push(r);
    }
    const fin = await this.#peer("/internal/finalize", { query_id, accepted: accepted.map((r) => r.report_id), rejected });
    if (fin.ok !== true) throw new Error(`helper refused finalize: ${fin.code}`);
    q.result = this.#makeResult(q, accepted, rejected);
    q.status = "closed";
    this.save();
    return q.result;
  }

  async #peer(path, body) {
    const resp = await this.fetchImpl(this.peerUrl + path, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${this.keys.linkToken}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    if (resp.status >= 500 || resp.status === 401 || resp.status === 403) throw new Error(`helper HTTP ${resp.status}`);
    return resp.json();
  }

  // ---- helper: internal prep endpoints ----------------------------------------------
  #helperReport(query_id, report_id) {
    const q = this.queries.get(query_id);
    if (!q) return { err: refuse("UNKNOWN_QUERY", "unknown query") };
    if (q.result) return { err: refuse("QUERY_CLOSED", "already finalized") };
    const r = [...q.reports.values()].find((x) => x.report_id === report_id);
    if (!r) return { err: refuse("UNKNOWN_REPORT", "unknown report") };
    return { q, r };
  }

  async internalPrep({ query_id, report_id, leader_prep_share }) {
    const { r, err } = this.#helperReport(query_id, report_id);
    if (err) return err;
    let leaderShare;
    try { leaderShare = decodePrepShare(leader_prep_share); } catch { return refuse("MALFORMED_PREP", "bad leader prep share"); }
    if (!r.prep) r.prep = await prepInit(this.keys.verifyKey, 1, r.nonce, r.share);
    // The helper checks the proof itself as well, rather than trusting the leader.
    r.ownVerdict = await prepCombine([leaderShare, r.prep.preparationShare]);
    return { helper_prep_share: encodePrepShare(r.prep.preparationShare) };
  }

  internalPrepFinish({ query_id, report_id, prep_message }) {
    const { r, err } = this.#helperReport(query_id, report_id);
    if (err) return err;
    if (!r.prep) return refuse("NOT_PREPARED", "prep not started");
    if (prep_message === null || r.ownVerdict === null || prep_message !== r.ownVerdict) {
      r.output = null;
      return refuse("VERIFY_FAILED", "report dropped");
    }
    r.output = prepFinish(r.prep.preparationState, prep_message);
    return { ok: true };
  }

  internalFinalize({ query_id, accepted, rejected }) {
    const q = this.queries.get(query_id);
    if (!q) return refuse("UNKNOWN_QUERY", "unknown query");
    if (q.result) return { ok: true, status: q.result.status };
    if (!Array.isArray(accepted) || !Number.isInteger(rejected) || rejected < 0) return refuse("MALFORMED", "bad finalize body");
    const byId = new Map([...q.reports.values()].map((r) => [r.report_id, r]));
    const rows = [];
    for (const id of new Set(accepted)) {
      const r = byId.get(id);
      if (!r || !r.output) return refuse("MISMATCH", "accepted report not prepared on helper");
      rows.push(r);
    }
    q.result = this.#makeResult(q, rows, rejected);
    q.status = "closed";
    this.save();
    return { ok: true, status: q.result.status };
  }

  // ---- state file (CC_STATE_DIR): queries, received reports, budget, used ids -------
  save() {
    if (!this.stateFile) return;
    const doc = {
      schema: "common-cause-tally-state/0.1", id: this.id,
      budget: [...this.budget], seen_report_ids: [...this.seenReportIds], seen_nonces: [...this.seenNonces],
      queries: [...this.queries.values()].map((q) => ({
        query: q.query, closes_ms: q.closesMs, result: q.result,
        reports: [...q.reports.entries()].map(([rid, r]) => ({ responder_id: rid, envelope: r.envelope, ack: r.ack })),
      })),
    };
    mkdirSync(dirname(this.stateFile), { recursive: true, mode: 0o700 });
    const tmp = `${this.stateFile}.tmp`;
    writeFileSync(tmp, JSON.stringify(doc), { mode: 0o600 });
    renameSync(tmp, this.stateFile);
  }

  async load() {
    if (!this.stateFile) return;
    let doc;
    try { doc = JSON.parse(readFileSync(this.stateFile, "utf8")); } catch (err) {
      if (err.code === "ENOENT") return;
      throw new Error(`cannot read tally state ${this.stateFile}: ${err.message}`);
    }
    if (doc.schema !== "common-cause-tally-state/0.1" || doc.id !== this.id) throw new Error("tally state file is for another tally");
    this.budget = new Map(doc.budget);
    this.seenReportIds = new Set(doc.seen_report_ids);
    this.seenNonces = new Set(doc.seen_nonces);
    for (const sq of doc.queries) {
      const q = { query: sq.query, hash: queryHash(sq.query), closesMs: sq.closes_ms, status: sq.result ? "closed" : "open",
        reports: new Map(), result: sq.result, closing: null };
      for (const { responder_id, envelope, ack } of sq.reports) {
        const { sig } = envelope;
        q.reports.set(responder_id, { report_id: envelope.report_id, nonce: decodeNonce(envelope.nonce),
          share: await rebuildInputShare(envelope.input_share, this.aggregatorId), bytes: signedBytes(envelope), sig,
          envelope, ack, prep: null, output: null });
      }
      this.queries.set(q.query.query_id, q);
    }
  }

  // Leader timer: close queries whose window has passed.
  tick() {
    if (this.role !== "leader") return;
    for (const [id, q] of this.queries) {
      if (!q.result && !q.closing && this.now() >= q.closesMs) this.close(id).catch(() => {});
    }
  }
}
