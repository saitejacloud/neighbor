#!/usr/bin/env node
// Contract stubs for r1..r7, tally-a/b and the vendor, so the asker can be built and
// tested before the real streams land. They follow kit/contract/CONTRACT.md formats but
// are NOT the protocol: no Prio3, no signatures (sig: "stub"), demo bits hard-coded from
// the contract's section 6 table. Never used by the real demo.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { randomBytes, createHash, generateKeyPairSync, sign as edSign } from "node:crypto";
import { mcpServer } from "./mcp-server.mjs";
import { encodeField64LE, parseField64LE, FIELD64_P } from "../public/js/lib/combine.js";
import { validateQuery, canonicalQuery } from "../public/js/lib/query.js";

const here = dirname(fileURLToPath(import.meta.url));
const sha = (s) => createHash("sha256").update(s).digest("hex");
const nowUtc = () => new Date().toISOString().replace(/\.\d{3}Z$/, "Z");

// Contract section 6: who saw notional/unit_shift/72h and when.
const DEMO_ALERTS = { r1: "2026-12-15T02:10:00Z", r2: "2026-12-15T02:15:00Z", r3: "2026-12-15T02:10:00Z", r4: "2026-12-15T02:25:00Z" };

export const CHANGELOG = [
  { version: "2.2.0", released_at: "2026-11-02T14:00:00Z", title: "Trade count added", body_markdown: "Adds `trade_count` per bucket.", fields: ["trade_count"] },
  { version: "2.3.0", released_at: "2026-12-15T02:05:00Z", title: "Notional reporting harmonised", body_markdown: "Notional values are now reported in base currency units for consistency across products.", fields: ["notional"] },
];

export function startStubs({ cohort, log = [], vendorDelayMs = 0, vendorDrop = false, closeMs = 180000, tallyDown = {} } = {}) {
  // tallyDown: {r6: ["tally-a","tally-b"]} makes that responder's submits to those tallies fail (partial/failed receipts).
  const askerOrigin = cohort.asker.origin;
  const tallies = {};
  for (const t of cohort.tallies) {
    // Real Ed25519 keys (in memory only) so the asker's signature check runs against stubs too.
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const pub = publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("base64url");
    tallies[t.id] = { queries: new Map(), pub, signObj: (o) => ({ ...o, sig: edSign(null, Buffer.from(JSON.stringify(o)), privateKey).toString("base64url") }) };
  }

  function tallyTools(id) {
    const st = tallies[id];
    return {
      neighbor_open_query: { effect: "write", description: "Register a query.", handler: ({ query }) => {
        const errs = validateQuery(query);
        if (errs.length) return { ok: false, reason: errs.join("; "), code: "BAD_QUERY" };
        if (!st.queries.has(query.query_id)) st.queries.set(query.query_id, { query, hash: sha(canonicalQuery(query)), sum: 0n, submitted: new Set(), opened: Date.now() });
        const q = st.queries.get(query.query_id);
        return { ok: true, query_id: query.query_id, closes_at: new Date(Date.parse(query.issued_at) + 180000).toISOString().replace(/\.\d{3}Z$/, "Z"), n_min: cohort.n_min, k: cohort.k, cohort_size: cohort.responders.length };
      } },
      neighbor_get_result: { effect: "read", description: "Read the result.", handler: ({ query_id }) => {
        const q = st.queries.get(query_id);
        if (!q) return { ok: false, reason: "unknown query", code: "UNKNOWN_QUERY" };
        const closed = q.submitted.size === cohort.responders.length || Date.now() - q.opened > closeMs;
        if (!closed) return { ok: true, status: "open", submitted: q.submitted.size, cohort_size: cohort.responders.length, closes_at: "" };
        if (q.submitted.size < cohort.n_min) return { ok: true, status: "withheld", submitted: q.submitted.size, n_min: cohort.n_min };
        return st.signObj({ ok: true, status: "released", submitted: q.submitted.size, rejected: 0, agg_share: encodeField64LE(q.sum), agg_param: null, query_hash: q.hash, tally: id });
      } },
    };
  }

  function submit(tallyId, query_id, responder, share) {
    const q = tallies[tallyId].queries.get(query_id);
    if (!q) return false;
    if (q.submitted.has(responder)) return false;
    q.submitted.add(responder);
    q.sum = (q.sum + share) % FIELD64_P;
    return true;
  }

  const answered = new Map();
  function responderTools(r) {
    return {
      neighbor_describe: { effect: "read", description: "Public facts.", handler: () => ({ ok: true, responder_id: r.id, display_name: r.name, schema: "neighbor-query/0.1", feeds: [cohort.feed_id], signing_key: "stub", tallies: cohort.tallies.map((t) => t.origin), stub: true }) },
      neighbor_answer_query: { effect: "write", description: "Answer the one yes/no question; returns a receipt only.", handler: ({ query }) => {
        const errs = validateQuery(query);
        if (errs.length) return { ok: false, reason: errs.join("; "), code: "BAD_QUERY" };
        const key = r.id + "|" + query.query_id;
        if (answered.has(key)) return { ok: false, reason: "This query was already answered.", code: "ALREADY_ANSWERED", receipt: answered.get(key) };
        const alert = DEMO_ALERTS[r.id];
        const match = query.field === "notional" && query.deviation === "unit_shift" && query.baseline_hours === 72 && alert && Date.parse(query.since) <= Date.parse(alert) && Date.parse(alert) <= Date.parse(query.issued_at);
        const bit = match ? 1n : 0n;
        const a = BigInt("0x" + randomBytes(8).toString("hex")) % FIELD64_P;
        const b = ((bit - a) % FIELD64_P + FIELD64_P) % FIELD64_P;
        const reportId = randomBytes(8).toString("hex");
        const hash = sha(canonicalQuery(query));
        const commitment = sha(Buffer.concat([Buffer.from(hash, "hex"), Buffer.from([Number(bit)]), randomBytes(32)]));
        const acks = [];
        for (const [t, share] of [[cohort.tallies[0].id, a], [cohort.tallies[1].id, b]]) if (!(tallyDown[r.id] || []).includes(t) && submit(t, query.query_id, r.id, share)) acks.push({ tally: t, report_id: reportId, ack_sig: "stub" });
        const receipt = { ok: true, schema: "neighbor-receipt/0.1", query_id: query.query_id, query_hash: hash, responder_id: r.id, commitment, status: acks.length === 2 ? "submitted" : acks.length ? "partial" : "failed", tallies: acks, submitted_at: nowUtc(), sig: "stub" };
        answered.set(key, receipt);
        return receipt;
      } },
    };
  }

  const incidents = new Map();
  let nextIncident = 1;
  const vendorTools = {
    vendor_status: { effect: "read", description: "Feed status.", handler: ({ feed_id }) => ({ ok: true, feed_id, status: "operational", checked_at: nowUtc() }) },
    vendor_read_changelog: { effect: "read", description: "Raw changelog entries.", handler: ({ feed_id, since, until }) => {
      if (feed_id !== cohort.feed_id) return { ok: false, reason: "unknown feed", code: "UNKNOWN_FEED" };
      const s = Date.parse(since), u = until ? Date.parse(until) : Date.now();
      if (!(u - s <= 7 * 86400000)) return { ok: false, reason: "span over 7 days", code: "SPAN" };
      return { ok: true, feed_id, entries: CHANGELOG.filter((e) => Date.parse(e.released_at) >= s && Date.parse(e.released_at) <= u) };
    } },
    file_joint_incident: { effect: "irreversible", description: "File one joint incident.", handler: (args) => {
      const canon = JSON.stringify({ query: args.query, evidence: args.evidence, likely_cause_version: args.likely_cause_version, contact_origin: args.contact_origin });
      const prev = incidents.get(args.idempotency_key);
      if (prev) return prev.canon === canon ? { ...prev.result, replayed: true } : { ok: false, reason: "This idempotency key was used with different arguments.", code: "IDEMPOTENCY_CONFLICT" };
      const [ra, rb] = args.evidence?.tally_results || [];
      if (!ra || !rb) return { ok: false, reason: "Both tally results are needed.", code: "BAD_EVIDENCE" };
      const count = (parseField64LE(ra.agg_share) + parseField64LE(rb.agg_share)) % FIELD64_P;
      if (count < BigInt(cohort.k)) return { ok: false, reason: `Count ${count} is below k=${cohort.k}.`, code: "BELOW_THRESHOLD" };
      const result = { ok: true, incident_id: "QMD-INC-" + String(nextIncident++).padStart(4, "0"), affected_count: Number(count), cohort_size: cohort.responders.length, status: "open", replayed: false };
      incidents.set(args.idempotency_key, { canon, result, query_id: args.query.query_id });
      return result;
    } },
  };

  let vendorDropOnce = vendorDrop;
  let vendorDelayOnce = vendorDelayMs;
  const servers = [];
  const pageServerHandlers = { "/incidents.json": (url) => ({ ok: true, incidents: [...incidents.values()].map((x) => ({ incident_id: x.result.incident_id, query_id: x.query_id, status: "open" })).filter((i) => !url.searchParams.get("query_id") || i.query_id === url.searchParams.get("query_id")) }) };
  for (const r of cohort.responders) servers.push([r.port, mcpServer({ name: r.id, tools: responderTools(r), allowOrigin: askerOrigin, log })]);
  for (const t of cohort.tallies) servers.push([t.port, mcpServer({ name: t.id, tools: tallyTools(t.id), allowOrigin: askerOrigin, log,
    gets: { "/.well-known/neighbor.json": () => ({ schema: "neighbor-wellknown/0.1", id: t.id, role: "tally", origin: t.origin, signing_key: tallies[t.id].pub, stub: true }) } })]);
  servers.push([cohort.vendor.port, mcpServer({
    name: "vendor", tools: vendorTools, allowOrigin: askerOrigin, log, gets: pageServerHandlers,
    // The delay applies to the first filing only, so a later manual re-send can succeed.
    delayMs: (tool) => { if (tool === "file_joint_incident" && vendorDelayOnce) { vendorDelayOnce = 0; return vendorDelayMs; } return 0; },
    drop: (tool) => { if (tool === "file_joint_incident" && vendorDropOnce) { vendorDropOnce = false; return true; } return false; },
  })]);
  // An entry with port 0 gets a free port; its origin is rewritten in place (tests).
  const entries = [...cohort.responders, ...cohort.tallies, cohort.vendor];
  return Promise.all(servers.map(([port, s], i) => new Promise((res, rej) => {
    s.once("error", rej);
    s.listen(port, "127.0.0.1", () => {
      if (port === 0) { entries[i].port = s.address().port; entries[i].origin = `http://127.0.0.1:${entries[i].port}`; }
      res(s);
    });
  })))
    .then((list) => ({ servers: list, log, incidents, close: () => Promise.all(list.map((s) => new Promise((r) => { s.closeAllConnections?.(); s.close(r); }))) }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = process.env.NEIGHBOR_COHORT_FILE || join(here, "../../kit/contract/cohort.json");
  const cohort = JSON.parse(readFileSync(file, "utf8"));
  const s = await startStubs({ cohort, vendorDelayMs: Number(process.env.STUB_VENDOR_DELAY_MS || 0), vendorDrop: process.env.STUB_VENDOR_DROP === "1" });
  console.log(`contract stubs up: ${s.servers.length} origins (responders, tallies, vendor) on 127.0.0.1; Ctrl-C to stop`);
}
