// TEST-ONLY contract-faithful stubs of all 11 origins. Not the product.
// Purpose: prove the conformance script and the e2e harness are correct before (and independent of)
// the real streams. The stub "VDAF" is plain additive secret sharing mod p with NO validity proof and NO
// Prio3: do not copy it for anything real. The real tallies use @divviup/prio3.
import http from 'node:http';
import { randomBytes, createHash } from 'node:crypto';
import { validateQuery, cohort, newSigner, sha256hex, queryHash, canonicalQuery, P, bigIntToAggShare, aggShareToBigInt, verifyObjectSig, b64u } from '../lib/common.mjs';
import { McpClient } from '../lib/mcp-client.mjs';


const FIRST_ALERT = { r1: '2026-12-15T02:10:00Z', r2: '2026-12-15T02:15:00Z', r3: '2026-12-15T02:10:00Z', r4: '2026-12-15T02:25:00Z' };
const MONITORS = (id) => (FIRST_ALERT[id] ? [{ feed_id: 'quillon.fx_spot.5m', field: 'notional', deviation: 'unit_shift', baseline_hours: 72, fired_at: FIRST_ALERT[id] }]
  : id === 'r5' ? [{ feed_id: 'quillon.fx_spot.5m', field: 'notional', deviation: 'unit_shift', baseline_hours: 72, fired_at: null }]
  : id === 'r6' ? [{ feed_id: 'quillon.fx_spot.5m', field: 'rate', deviation: 'distribution_shift', baseline_hours: 72, fired_at: null }] : []);

const ok = (o) => ({ ok: true, ...o });
const refuse = (code, reason) => ({ ok: false, reason, code });

function startOrigin({ port, tools, wellKnown, allowOrigin = '*', routes = {} }) {
  const server = http.createServer(async (req, res) => {
    const cors = {
      'access-control-allow-origin': allowOrigin,
      'access-control-allow-headers': 'content-type, mcp-session-id, mcp-protocol-version, accept',
      'access-control-allow-methods': 'POST, GET, OPTIONS',
      'access-control-expose-headers': 'Mcp-Session-Id',
    };
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    if (req.method === 'GET' && req.url === '/.well-known/neighbor.json') { res.writeHead(200, { ...cors, 'content-type': 'application/json' }); return res.end(JSON.stringify(wellKnown)); }
    if (req.method === 'GET' && routes[req.url]) { res.writeHead(200, { ...cors, 'content-type': 'application/json' }); return res.end(JSON.stringify(routes[req.url]())); }
    if (req.method === 'GET' && req.url === '/') { res.writeHead(200, { ...cors, 'content-type': 'text/html' }); return res.end('<!doctype html><title>stub</title>stub origin'); }
    if (req.method !== 'POST' || req.url !== '/mcp') { res.writeHead(404, cors); return res.end(); }
    const chunks = []; for await (const c of req) chunks.push(c);
    let msg; try { msg = JSON.parse(Buffer.concat(chunks).toString()); } catch { res.writeHead(400, cors); return res.end(); }
    const send = (obj, extra = {}) => { res.writeHead(200, { ...cors, ...extra, 'content-type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, ...obj })); };
    if (msg.id === undefined) { res.writeHead(202, cors); return res.end(); }
    if (msg.method === 'initialize') return send({ result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'neighbor-stub', version: '0' } } }, { 'mcp-session-id': randomBytes(8).toString('hex') });
    if (msg.method === 'tools/list') return send({ result: { tools: Object.entries(tools).filter(([, t]) => !(t.serverOnly && req.headers.origin)).map(([name, t]) => ({ name, description: t.description || name, inputSchema: { type: 'object' }, annotations: { effect: t.effect } })) } });
    if (msg.method === 'tools/call') {
      const t = tools[msg.params?.name];
      if (t && t.serverOnly && req.headers.origin) return send({ error: { code: -32602, message: 'unknown tool' } });
      if (!t) return send({ error: { code: -32602, message: 'unknown tool' } });
      let out;
      try { out = await t.run(msg.params.arguments || {}); } catch (e) { res.writeHead(500, cors); return res.end(String(e)); }
      if (out && out.__dropResponse) { return req.socket.destroy(); }
      return send({ result: { content: [{ type: 'text', text: JSON.stringify(out) }], structuredContent: out, isError: out.ok === false } });
    }
    return send({ error: { code: -32601, message: 'method not found' } });
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ server, port: server.address().port })));
}

/**
 * @param {{ports?: Record<string,number>, windowSeconds?: number}} opts ports per id; omitted = ephemeral
 * @returns topology {id: {base, origin}}, plus close() and hooks
 */
export async function startStubCohort({ ports = {}, windowSeconds = 3 } = {}) {
  const c = cohort();
  const servers = [];
  const topo = {};
  const signers = {};
  for (const id of ['asker', 'vendor', 'tally-a', 'tally-b', ...c.responders.map((r) => r.id)]) signers[id] = newSigner();
  const tallyBase = {}; // filled after listen
  const respBase = {};
  const state = { tally: { 'tally-a': { queries: new Map(), budget: new Map() }, 'tally-b': { queries: new Map(), budget: new Map() } }, incidents: new Map(), nextInc: 1, dropNextIncidentResponse: false };

  // ---- tallies ----
  const tallyDefs = {};
  for (const t of c.tallies) {
    const st = state.tally[t.id];
    const closed = (q) => q.reports.size >= c.responders.length || Date.now() >= q.closesAt;
    tallyDefs[t.id] = {
      neighbor_open_query: { effect: 'write', run: async ({ query }) => {
        if (!validateQuery(query)) return refuse('INVALID_QUERY', 'query does not match the schema');
        const bkey = `${query.asker}|${query.feed_id}|${query.field}|${query.deviation}`;
        if (st.budget.has(bkey)) return refuse('QUERY_BUDGET', 'this asker already asked this question within 24 h');
        if (st.queries.has(query.query_id)) return refuse('DUPLICATE_QUERY', 'query_id already open');
        st.budget.set(bkey, Date.now());
        const closesAt = Date.now() + windowSeconds * 1000;
        st.queries.set(query.query_id, { query, hash: queryHash(query), reports: new Map(), closesAt });
        return ok({ query_id: query.query_id, closes_at: new Date(closesAt).toISOString().replace(/\.\d{3}Z$/, 'Z'), n_min: c.n_min, k: c.k, cohort_size: c.responders.length });
      } },
      neighbor_submit_share: { effect: 'write', serverOnly: true, run: async ({ report }) => {
        if (!report || typeof report !== 'object') return refuse('INVALID_REPORT', 'report missing');
        const q = st.queries.get(report.query_id);
        if (!q) return refuse('UNKNOWN_QUERY', 'query is not open');
        if (closed(q)) return refuse('QUERY_CLOSED', 'query window has closed');
        if (!c.responders.some((r) => r.id === report.responder_id)) return refuse('NOT_IN_COHORT', 'responder is not in the cohort');
        const v = verifyObjectSig(report, signers[report.responder_id].publicKey);
        if (!v.ok) return refuse('BAD_SIGNATURE', 'report signature invalid');
        if (q.reports.has(report.responder_id)) return refuse('DUPLICATE_SUBMISSION', 'this responder already submitted for this query');
        q.reports.set(report.responder_id, BigInt(report.input_share.value));
        const ack = { tally: t.id, query_id: report.query_id, responder_id: report.responder_id, report_id: report.report_id };
        return ok({ tally: t.id, query_id: report.query_id, responder_id: report.responder_id, report_id: report.report_id, received_at: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'), ack_sig: signers[t.id].sign(ack) });
      } },
      neighbor_get_result: { effect: 'read', run: async ({ query_id }) => {
        const q = st.queries.get(query_id);
        if (!q) return refuse('UNKNOWN_QUERY', 'unknown query');
        const submitted = q.reports.size;
        if (!closed(q)) return ok({ status: 'open', submitted, cohort_size: c.responders.length, closes_at: new Date(q.closesAt).toISOString().replace(/\.\d{3}Z$/, 'Z') });
        if (submitted < c.n_min) return ok({ status: 'withheld', submitted, n_min: c.n_min });
        let a = 0n; for (const s of q.reports.values()) a = (a + s) % P;
        const body = { ok: true, status: 'released', submitted, rejected: 0, agg_share: bigIntToAggShare(a), agg_param: null, query_hash: q.hash, tally: t.id };
        return { ...body, sig: signers[t.id].sign(body) };
      } },
    };
  }

  // ---- responders ----
  const respDefs = {};
  for (const r of c.responders) {
    const answered = new Map();
    respDefs[r.id] = {
      neighbor_describe: { effect: 'read', run: async () => ok({ responder_id: r.id, display_name: r.name, schema: 'neighbor-query/0.1', feeds: [c.feed_id], signing_key: signers[r.id].publicKey, tallies: c.tallies.map((t) => t.origin) }) },
      neighbor_answer_query: { effect: 'write', run: async ({ query }) => {
        if (!validateQuery(query)) return refuse('INVALID_QUERY', 'query does not match the schema');
        if (answered.has(query.query_id)) return { ok: false, code: 'ALREADY_ANSWERED', reason: 'this query_id was already answered', receipt: answered.get(query.query_id) };
        const qh = queryHash(query);
        const bit = MONITORS(r.id).some((m) => m.feed_id === query.feed_id && m.field === query.field && m.deviation === query.deviation && m.baseline_hours === query.baseline_hours && m.fired_at && query.since <= m.fired_at && m.fired_at <= query.issued_at) ? 1 : 0;
        const salt = randomBytes(32);
        const commitment = createHash('sha256').update(Buffer.from(qh, 'hex')).update(Buffer.from([bit])).update(salt).digest('hex');
        const shareA = BigInt('0x' + randomBytes(8).toString('hex')) % P;
        const shareB = ((BigInt(bit) - shareA) % P + P) % P;
        const report_id = randomBytes(8).toString('hex');
        const tallies = [];
        for (const [t, share] of [[c.tallies[0], shareA], [c.tallies[1], shareB]]) {
          const env = { schema: 'neighbor-report/0.1', query_id: query.query_id, query_hash: qh, responder_id: r.id, report_id, nonce: b64u(randomBytes(16)), public_share: '', input_share: { schema: 'neighbor-stub-share', value: share.toString() }, commitment, sent_at: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z') };
          env.sig = signers[r.id].sign(env);
          try {
            const { value } = await new McpClient(tallyBase[t.id]).callTool('neighbor_submit_share', { report: env }).catch(async () => { const cl = new McpClient(tallyBase[t.id]); await cl.initialize(); return cl.callTool('neighbor_submit_share', { report: env }); });
            if (value.ok) tallies.push({ tally: t.id, report_id, ack_sig: value.ack_sig });
          } catch { /* partial */ }
        }
        const rec = { ok: true, schema: 'neighbor-receipt/0.1', query_id: query.query_id, query_hash: qh, responder_id: r.id, commitment, status: tallies.length === 2 ? 'submitted' : 'partial', tallies, submitted_at: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z') };
        rec.sig = signers[r.id].sign(rec);
        answered.set(query.query_id, rec);
        return rec;
      } },
    };
  }

  // ---- vendor ----
  const CHANGELOG = [{ version: '2.3.0', released_at: '2026-12-15T02:05:00Z', title: 'Notional reporting harmonised', body_markdown: 'Notional values are now reported in base currency units for consistency across products.', fields: ['notional'] },
    { version: '2.2.1', released_at: '2026-12-08T10:00:00Z', title: 'Docs fixes', body_markdown: 'Typos.', fields: [] }];
  const vendorTools = {
    vendor_status: { effect: 'read', run: async ({ feed_id }) => ok({ feed_id, status: 'operational', checked_at: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z') }) },
    vendor_read_changelog: { effect: 'read', run: async ({ feed_id, since, until }) => ok({ feed_id, entries: CHANGELOG.filter((e) => e.released_at >= since && (!until || e.released_at <= until)) }) },
    file_joint_incident: { effect: 'irreversible', run: async (a) => {
      const { idempotency_key, query, evidence, likely_cause_version, contact_origin } = a;
      if (!idempotency_key || !query || !evidence) return refuse('INVALID_ARGS', 'missing arguments');
      const canon = JSON.stringify({ query: canonicalQuery(query), likely_cause_version, contact_origin, hashes: (evidence.tally_results || []).map((t) => t.query_hash) });
      const prior = state.incidents.get(idempotency_key);
      if (prior) return prior.canon === canon ? { ...prior.result, replayed: true } : refuse('IDEMPOTENCY_CONFLICT', 'this key was used with different arguments');
      const rs = evidence.tally_results || [];
      if (rs.length !== 2 || new Set(rs.map((x) => x.tally)).size !== 2) return refuse('BAD_EVIDENCE', 'need one released result from each tally');
      for (const x of rs) {
        if (x.status !== 'released') return refuse('BELOW_THRESHOLD', 'tally did not release a result');
        if (!signers[x.tally] || !verifyObjectSig(x, signers[x.tally].publicKey).ok) return refuse('BAD_SIGNATURE', 'tally signature invalid');
        if (x.query_hash !== queryHash(query)) return refuse('BAD_EVIDENCE', 'query hash mismatch');
      }
      const count = Number((aggShareToBigInt(rs[0].agg_share) + aggShareToBigInt(rs[1].agg_share)) % P);
      if (count < c.k) return refuse('BELOW_THRESHOLD', 'fewer than k responders reported the deviation');
      const dup = [...state.incidents.values()].find((i) => i.query_id === query.query_id);
      if (dup) return { ...refuse('ALREADY_FILED', 'this query already has an incident under another key'), incident_id: dup.result.incident_id };
      const result = { ok: true, incident_id: `QMD-INC-${String(state.nextInc++).padStart(4, '0')}`, affected_count: count, cohort_size: c.responders.length, status: 'open', replayed: false };
      state.incidents.set(idempotency_key, { canon, result, query_id: query.query_id });
      if (state.dropNextIncidentResponse) { state.dropNextIncidentResponse = false; return { __dropResponse: true }; }
      return result;
    } },
  };

  const start = async (id, tools, extraWellKnown = {}) => {
    const want = ports[id] ?? 0;
    const { server, port } = await startOrigin({ port: want, tools, wellKnown: { schema: 'neighbor-wellknown/0.1', id, role: id.startsWith('r') ? 'responder' : id.startsWith('tally') ? 'tally' : id, origin: (c.responders.concat(c.tallies, [c.vendor, c.asker]).find((x) => x.id === id) || {}).origin, signing_key: signers[id].publicKey, ...extraWellKnown }, routes: id === 'vendor' ? { '/incidents.json': () => ({ incidents: [...state.incidents.values()].map((i) => ({ incident_id: i.result.incident_id, query_id: i.query_id, affected_count: i.result.affected_count })) }) } : {} });
    servers.push(server);
    topo[id] = { base: `http://127.0.0.1:${port}`, port };
    return port;
  };
  for (const t of c.tallies) { await start(t.id, tallyDefs[t.id]); tallyBase[t.id] = topo[t.id].base; }
  for (const r of c.responders) { await start(r.id, respDefs[r.id]); respBase[r.id] = topo[r.id].base; }
  await start('vendor', vendorTools);
  await start('asker', {});
  return { topology: topo, state, close: () => Promise.all(servers.map((s) => new Promise((r) => { s.closeAllConnections?.(); s.close(r); }))), publicKeys: Object.fromEntries(Object.entries(signers).map(([k, v]) => [k, v.publicKey])) };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const c = cohort();
  const ports = Object.fromEntries([c.asker, c.vendor, ...c.tallies, ...c.responders].map((x) => [x.id, x.port]));
  const s = await startStubCohort({ ports, windowSeconds: Number(process.env.NEIGHBOR_QUERY_WINDOW_SECONDS || 3) });
  console.log('stub cohort (TEST ONLY) listening on the contract ports; Ctrl-C to stop');
  process.on('SIGTERM', () => s.close().then(() => process.exit(0)));
  process.on('SIGINT', () => s.close().then(() => process.exit(0)));
}
