// The responder's two tools (CONTRACT.md 2.1), with no HTTP and no file system in it, so it
// runs the same in Node (node.mjs fills in files, keys and Ajv) and in a Worker
// (hosting/workers/responder.mjs: Durable Object storage, key from a secret, service bindings).
import { randomBytes } from "node:crypto";
import { queryHash } from "./canonical.mjs";
import { signObject } from "./canonical.mjs";
import { evaluateQuery } from "./evaluate.mjs";
import { McpClient } from "./mcp-client.mjs";
import { buildReports, makeCommitment, nowIso } from "./report.mjs";
import { AnswerStore } from "./store.mjs";

const SCHEMA_ID = "common-cause-query/0.1";
const refuse = (code, reason, extra = {}) => ({ ok: false, reason, code, ...extra });

/**
 * @param config  responderConfig() (cohort-config.mjs), optionally with Node file paths
 * @param deps
 *   monitors       this responder's monitors document (required)
 *   keys           { privateKeyPem, publicKey } (required; identity.mjs)
 *   validateQuery  query schema validator with Ajv's `errors` (required; allErrors: true)
 *   store          AnswerStore (default: in memory)
 *   tallyUrls      { "tally-a": url, "tally-b": url } server-to-server MCP endpoints
 *                  (default: 127.0.0.1:<port>/mcp, or <origin>/mcp when the cohort has no ports)
 *   fetchFor       (tallyId) => fetch function for that tally (Worker: its service binding)
 */
export function createResponder(config, {
  monitors,
  keys,
  validateQuery,
  tallyUrls,
  now = config.now ?? (() => new Date()),
  store = new AnswerStore(undefined, { now: () => now().getTime() }),
  rng = randomBytes,
  fetchImpl = fetch,
  fetchFor = () => fetchImpl,
  timeoutMs = 5000,
} = {}) {
  if (!monitors || !keys || typeof validateQuery !== "function") throw new Error("createResponder needs monitors, keys and validateQuery");
  const defaultUrl = (t) => (t.port == null ? `${t.origin}/mcp` : `http://127.0.0.1:${t.port}/mcp`);
  const urls = tallyUrls ?? Object.fromEntries(config.tallies.map((t) => [t.id, defaultUrl(t)]));
  const clients = Object.fromEntries(config.tallies.map((t) => [t.id, new McpClient(urls[t.id], { timeoutMs, fetchImpl: fetchFor(t.id) })]));
  const inflight = new Map();

  function describe() {
    return {
      ok: true, responder_id: config.id, display_name: config.displayName, schema: SCHEMA_ID,
      feeds: [config.feedId], signing_key: keys.publicKey, tallies: config.tallies.map((t) => t.origin),
    };
  }

  async function submitTo(tallyId, envelope) {
    try {
      const r = await clients[tallyId].callTool("cc_submit_share", { report: envelope });
      if (r?.ok === true && r.tally === tallyId && r.report_id === envelope.report_id && typeof r.ack_sig === "string") {
        return { tally: tallyId, report_id: r.report_id, ack_sig: r.ack_sig };
      }
      return null; // refused, or an answer we cannot match to our report
    } catch {
      return null; // timeout or transport error: unknown outcome, reported as not acknowledged
    }
  }

  function makeReceipt(entry, query) {
    const acked = config.tallies.map((t) => entry.acks[t.id]).filter(Boolean);
    const status = acked.length === config.tallies.length ? "submitted" : acked.length ? "partial" : "failed";
    const receipt = {
      ok: true, schema: "common-cause-receipt/0.1", query_id: query.query_id, query_hash: entry.query_hash,
      responder_id: config.id, commitment: entry.commitment, status,
      tallies: acked.map((a) => ({ tally: a.tally, report_id: a.report_id, ack_sig: a.ack_sig })),
      submitted_at: nowIso(now()),
    };
    receipt.sig = signObject(receipt, keys.privateKeyPem);
    return receipt;
  }

  // Sends every envelope that has not been acknowledged yet; updates the stored entry.
  async function deliver(entry, query) {
    const todo = config.tallies.filter((t) => !entry.acks[t.id] && entry.pending[t.id]);
    const results = await Promise.all(todo.map((t) => submitTo(t.id, entry.pending[t.id])));
    todo.forEach((t, i) => {
      if (results[i]) { entry.acks[t.id] = results[i]; delete entry.pending[t.id]; }
    });
    entry.receipt = makeReceipt(entry, query);
    store.put(query.query_id, entry);
    return entry.receipt;
  }

  async function answerOnce(query) {
    const hash = queryHash(query);
    const bit = evaluateQuery(monitors, query);
    const salt = rng(32);
    const commitment = makeCommitment(hash, bit, salt);
    const sentAt = nowIso(now());
    const { envelopes, reportId } = await buildReports({
      query, queryHashBytes: hash, responderId: config.id, bit, commitment, privateKeyPem: keys.privateKeyPem, sentAt, rng,
    });
    const entry = {
      recorded_at: now().toISOString(), query_hash: hash.toString("hex"), bit, salt: salt.toString("base64url"),
      commitment, report_id: reportId, pending: {}, acks: {}, receipt: null,
    };
    config.tallies.forEach((t, i) => { entry.pending[t.id] = envelopes[i]; });
    store.put(query.query_id, entry); // persisted before any network call
    return deliver(entry, query);
  }

  async function answerQuery(args) {
    const query = args?.query;
    if (query === null || typeof query !== "object" || Array.isArray(query)) {
      return refuse("INVALID_QUERY", "The query is missing or is not an object.");
    }
    if (!validateQuery(query)) {
      const e = validateQuery.errors[0];
      return refuse("INVALID_QUERY", `The query does not match common-cause-query/0.1: ${e.instancePath || "(root)"} ${e.message}.`);
    }
    if (query.since > query.issued_at) return refuse("INVALID_QUERY", "The query's since time is after its issued_at time.");
    if (query.feed_id !== config.feedId) return refuse("INVALID_QUERY", "This responder does not serve that feed.");

    const prior = store.get(query.query_id);
    if (prior || inflight.has(query.query_id)) {
      if (inflight.has(query.query_id)) await inflight.get(query.query_id).catch(() => {});
      const entry = store.get(query.query_id);
      if (!entry) return refuse("ANSWER_FAILED", "An earlier attempt with this query_id failed before it was recorded; ask again with a new query_id.");
      if (entry.query_hash !== queryHash(query).toString("hex")) {
        return refuse("ALREADY_ANSWERED", "That query_id was already answered with a different question.");
      }
      // An earlier call may have left a tally unacknowledged: finish that, never re-decide the bit.
      const receipt = Object.keys(entry.pending).length ? await deliver(entry, query) : entry.receipt;
      return refuse("ALREADY_ANSWERED", "This query_id was already answered; the original receipt is returned.", { receipt });
    }
    const p = answerOnce(query);
    inflight.set(query.query_id, p);
    try { return await p; } finally { inflight.delete(query.query_id); }
  }

  return { describe, answerQuery, publicKey: keys.publicKey, config };
}
