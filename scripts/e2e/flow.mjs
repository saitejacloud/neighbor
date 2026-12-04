// End-to-end flow against the contract (kit/contract/CONTRACT.md), driven headlessly over MCP.
// Plays the asker's role in plain code: no LLM, no browser. Every step maps to a contract section.
import http from 'node:http';
import { connect, McpError, newUuid } from '../../kit/test-kit/lib/mcp-client.mjs';
import { Report, assert, assertEq } from '../../kit/test-kit/lib/report.mjs';
import { checkOriginBasics, fetchPublicKey } from '../../kit/test-kit/lib/checks.mjs';
import { cohort, makeQuery, queryHash, unshard, aggShareToBigInt, verifyObjectSig, allKeys, FORBIDDEN_KEYS, correlate, sleep } from '../../kit/test-kit/lib/common.mjs';

const dayMs = 1000;

/**
 * @param {{topology: Record<string,{base:string}>, windowSeconds?: number, log?: any[]}} o
 * topology maps cohort ids to the base URL the harness connects to.
 */
export async function runFlow({ topology, windowSeconds = 3, log = [], title = 'neighbor end-to-end' }) {
  const c = cohort();
  const rep = new Report(title);
  const askerOrigin = c.asker.origin;
  const base = (id) => topology[id].base;
  const client = {}; // id -> connected McpClient (as asker)
  const seen = []; // everything the asker-side code received, for the leak scan
  const track = (v) => { seen.push(v); return v; };
  const ids = ['tally-a', 'tally-b', ...c.responders.map((r) => r.id), 'vendor'];

  // ---------- 1. preflight: 11 origins ----------
  await rep.step('origin.asker', 'asker origin serves its page (GET /)', async () => {
    const r = await fetch(base('asker') + '/'); assert(r.ok, `GET / -> ${r.status}`);
  });
  for (const id of ids) {
    const role = id.startsWith('tally') ? 'tally' : id === 'vendor' ? 'vendor' : 'responder';
    const expectTools = role === 'tally' ? ['neighbor_open_query', 'neighbor_get_result'] : role === 'vendor' ? ['vendor_status', 'vendor_read_changelog', 'file_joint_incident'] : ['neighbor_describe', 'neighbor_answer_query'];
    await rep.step(`origin.${id}`, `${id}: MCP up, CORS ok for the asker origin, tools present`, async () => {
      const sub = new Report(id);
      const ctx = await checkOriginBasics(sub, id, base(id), { askerOrigin, expectTools, forbidTools: role === 'responder' ? ['neighbor_submit_share'] : [] });
      if (!sub.ok) throw new Error(sub.failed.concat(sub.blocked).map((s) => `${s.id}: ${s.detail}`).join('; '));
      client[id] = ctx.client; ctx.client.log = log;
      return expectTools.join(', ');
    });
  }
  const pubKey = {};
  await rep.step('keys.discover', 'public keys found (responders: neighbor_describe; tallies and vendor: /.well-known/neighbor.json)', async () => {
    const missing = [];
    for (const r of c.responders) {
      if (!client[r.id]) { missing.push(r.id); continue; }
      const { value } = await client[r.id].callTool('neighbor_describe', {}); pubKey[r.id] = value.signing_key; if (!value.signing_key) missing.push(r.id);
    }
    for (const id of ['tally-a', 'tally-b', 'vendor']) { pubKey[id] = await fetchPublicKey(base(id), askerOrigin); if (!pubKey[id]) missing.push(id); }
    if (missing.length) return { warn: `no public key for ${missing.join(', ')}: signatures from those are not verified here` };
    return 'all 10 keys';
  });

  // ---------- 2. the demo query ----------
  const q = makeQuery();
  await rep.step('q.build', 'query built in code and valid against query.schema.json', async () => {
    const { validateQuery } = await import('../../kit/test-kit/lib/common.mjs');
    assert(validateQuery(q), JSON.stringify(validateQuery.errors));
    return `${q.field}/${q.deviation}/${q.baseline_hours}h since ${q.since}`;
  });
  const tallyIds = ['tally-a', 'tally-b'];
  await rep.step('q.open', 'neighbor_open_query accepted by both tallies (n_min 5, k 3, cohort 7)', async () => {
    for (const t of tallyIds) {
      const { value: v } = await client[t].callTool('neighbor_open_query', { query: q });
      track(v); assertEq(v.ok, true, `${t}: ${v.code || ''} ${v.reason || ''}`);
      assertEq(v.n_min, c.n_min, `${t} n_min`); assertEq(v.k, c.k, `${t} k`); assertEq(v.cohort_size, 7, `${t} cohort_size`);
    }
  }, { needs: ['origin.tally-a', 'origin.tally-b', 'q.build'] });

  // ---------- 3. seven receipts ----------
  const receipts = {};
  await rep.step('responders.answer', 'all 7 responders answer: 7 signed receipts, status submitted, no bit in any response', async () => {
    const problems = [];
    await Promise.all(c.responders.map(async (r) => {
      try {
        const { value: rc } = await client[r.id].callTool('neighbor_answer_query', { query: q }, { timeoutMs: 30000 });
        track(rc); receipts[r.id] = rc;
        if (rc.ok !== true) throw new Error(`${rc.code || ''} ${rc.reason || ''}`);
        if (rc.status !== 'submitted') throw new Error(`status ${rc.status}`);
        if (rc.query_hash !== queryHash(q)) throw new Error('query_hash mismatch');
        if (!/^[0-9a-f]{64}$/.test(rc.commitment)) throw new Error('commitment');
        if (pubKey[r.id]) { const v = verifyObjectSig(rc, pubKey[r.id]); if (!v.ok) throw new Error(`receipt sig: ${v.how}`); }
      } catch (e) { problems.push(`${r.id}: ${e.message}`); }
    }));
    assert(problems.length === 0, problems.join(' | '));
    return '7/7 receipts';
  }, { needs: ['q.open', ...c.responders.map((r) => `origin.${r.id}`)] });
  await rep.step('responders.no-leak', 'no receipt carries a bit, salt, share or monitor detail', async () => {
    for (const [id, rc] of Object.entries(receipts)) {
      const bad = [...allKeys(rc)].filter((k) => FORBIDDEN_KEYS.includes(k));
      assert(bad.length === 0, `${id}: ${bad.join(',')}`);
    }
  }, { needs: ['responders.answer'] });

  // ---------- 4. both tally results ----------
  const results = {};
  async function waitResult(t, query_id, timeoutMs = (windowSeconds + 20) * dayMs) {
    const t0 = Date.now();
    for (;;) {
      const { value: v } = await client[t].callTool('neighbor_get_result', { query_id });
      track(v);
      if (v.ok !== true) throw new Error(`${t}: ${v.code || ''} ${v.reason || ''}`);
      if (v.status !== 'open') return v;
      if (Date.now() - t0 > timeoutMs) throw new Error(`${t}: still open after ${timeoutMs} ms (submitted ${v.submitted})`);
      await sleep(250);
    }
  }
  await rep.step('tally.results', 'both tallies release a signed aggregate share (submitted 7, rejected 0)', async () => {
    for (const t of tallyIds) {
      const v = await waitResult(t, q.query_id); results[t] = v;
      assertEq(v.status, 'released', `${t} status`); assertEq(v.submitted, 7, `${t} submitted`); assertEq(v.rejected, 0, `${t} rejected`);
      assertEq(v.query_hash, queryHash(q), `${t} query_hash`); assertEq(v.tally, t, 'tally id');
      assert(/^[0-9a-f]{16}$/.test(v.agg_share), `${t} agg_share format`);
      if (pubKey[t]) { const s = verifyObjectSig(v, pubKey[t]); assert(s.ok, `${t} result sig: ${s.how}`); }
    }
  }, { needs: ['responders.answer'] });
  let count;
  await rep.step('tally.unshard', 'asker unshards in code: count = (aggA + aggB) mod p = 4, and neither share alone reveals it', async () => {
    count = Number(unshard(results['tally-a'].agg_share, results['tally-b'].agg_share));
    assertEq(count, 4, 'count');
    for (const t of tallyIds) assert(aggShareToBigInt(results[t].agg_share) > 7n, `${t} share alone looks like a plain count`);
    assert(count >= c.k, 'count >= K');
    return `count ${count} of 7; ${count} >= K ${c.k}, joint filing allowed`;
  }, { needs: ['tally.results'] });

  // ---------- 5. vendor changelog + correlation ----------
  let cause;
  await rep.step('vendor.changelog', 'vendor changelog read; asker code flags v2.3.0 (02:05) as likely cause of anomalies from 02:10', async () => {
    const { value: st } = await client.vendor.callTool('vendor_status', { feed_id: q.feed_id });
    assertEq(st.status, 'operational', 'vendor status page stays green (the point)');
    const { value: cl } = await client.vendor.callTool('vendor_read_changelog', { feed_id: q.feed_id, since: '2026-12-14T00:00:00Z', until: '2026-12-16T00:00:00Z' });
    track(cl); assertEq(cl.ok, true, 'changelog ok');
    const hits = correlate(cl.entries, { field: q.field, firstAnomalyAt: '2026-12-15T02:10:00Z' });
    assertEq(hits.length, 1, 'one likely cause'); assertEq(hits[0].version, '2.3.0', 'version'); assertEq(hits[0].released_at, '2026-12-15T02:05:00Z', 'released_at');
    cause = hits[0];
    return 'v2.3.0 released 02:05, anomalies from 02:10';
  }, { needs: ['origin.vendor'] });

  // ---------- 6. idempotent incident filing, with a lost request (timeout = unknown outcome) ----------
  const key1 = newUuid();
  const filing = () => ({ idempotency_key: key1, query: q, evidence: { tally_results: [results['tally-a'], results['tally-b']] }, likely_cause_version: cause && cause.version, contact_origin: askerOrigin });
  const probe = await startFaultProxy(base('vendor'));
  let incident, viaProxy;
  try {
    await rep.step('incident.timeout-unknown', 'file_joint_incident: the request is lost and times out -> outcome UNKNOWN, the asker does NOT auto-retry (1 attempt on the wire)', async () => {
      viaProxy = await connect(probe.url, { origin: askerOrigin, timeoutMs: 1500 });
      probe.mode = 'swallow'; probe.writes = 0;
      let outcome = 'known';
      try { await viaProxy.callTool('file_joint_incident', filing(), { timeoutMs: 800 }); } catch (e) { outcome = e instanceof McpError && e.kind === 'timeout' ? 'unknown' : `other:${e.message}`; }
      assertEq(outcome, 'unknown', 'client outcome'); assertEq(probe.writes, 1, 'no auto-retry');
      probe.mode = 'pass';
    }, { needs: ['tally.unshard', 'vendor.changelog', 'origin.vendor'] });
    await rep.step('incident.file', 'manual resend with the SAME key: incident created, affected_count 4, replayed false, responders not named', async () => {
      const { value: v } = await client.vendor.callTool('file_joint_incident', filing(), { timeoutMs: 30000 });
      assertEq(v.ok, true, `${v.code || ''} ${v.reason || ''}`);
      assertEq(v.affected_count, 4, 'affected_count'); assertEq(v.cohort_size, 7, 'cohort_size'); assertEq(v.replayed, false, 'replayed');
      assert(/^QMD-INC-\d{4}$/.test(v.incident_id), 'incident_id format');
      assert(!JSON.stringify(v).match(/"r[1-7]"/), 'incident must not name responders');
      incident = v; return v.incident_id;
    }, { needs: ['incident.timeout-unknown'] });
    await rep.step('incident.replay', 'same key + same args again: same incident, replayed true (no duplicate)', async () => {
      const { value: v } = await client.vendor.callTool('file_joint_incident', filing(), { timeoutMs: 30000 });
      assertEq(v.ok, true, `${v.code || ''} ${v.reason || ''}`); assertEq(v.replayed, true, 'replayed'); assertEq(v.incident_id, incident.incident_id, 'same incident');
    }, { needs: ['incident.file'] });
    await rep.step('incident.conflict', 'same key + different args: IDEMPOTENCY_CONFLICT', async () => {
      const { value: v } = await client.vendor.callTool('file_joint_incident', { ...filing(), likely_cause_version: '2.2.1' }, { timeoutMs: 30000 });
      assertEq(v.ok, false, 'must be refused'); assertEq(v.code, 'IDEMPOTENCY_CONFLICT', 'code');
    }, { needs: ['incident.file'] });
    await rep.step('incident.already-filed', 'a NEW key for the same query_id is refused ALREADY_FILED and points at the existing incident', async () => {
      const { value: v } = await client.vendor.callTool('file_joint_incident', { ...filing(), idempotency_key: newUuid() }, { timeoutMs: 30000 });
      assertEq(v.ok, false, 'must be refused'); assertEq(v.code, 'ALREADY_FILED', 'code'); assertEq(v.incident_id, incident.incident_id, 'incident_id of the existing incident');
    }, { needs: ['incident.file'] });

    // ---- second round (own query, own asker identity) for the other unknown-outcome case: response lost AFTER the vendor processed it ----
    const askerB = 'http://asker-b.neighbor.localhost:8700'; // a non-browser asker: no Origin header is sent for this round (services only allow the real asker's browser Origin)
    const qb = makeQuery({ asker: askerB });
    const resB = {};
    const keyB = newUuid();
    const filingB = () => ({ idempotency_key: keyB, query: qb, evidence: { tally_results: [resB['tally-a'], resB['tally-b']] }, likely_cause_version: '2.3.0', contact_origin: askerB });
    const setOrigin = (o) => { for (const cl of Object.values(client)) cl.origin = o; if (viaProxy) viaProxy.origin = o; };
    await rep.step('roundB.run', 'second full round (asker identity B): 7 receipts, both tallies release count 4', async () => {
      setOrigin(undefined);
      try {
        for (const t of tallyIds) { const { value: v } = await client[t].callTool('neighbor_open_query', { query: qb }); assertEq(v.ok, true, `${t}: ${v.code || ''} ${v.reason || ''}`); }
        for (const r of c.responders) { const { value: v } = await client[r.id].callTool('neighbor_answer_query', { query: qb }, { timeoutMs: 30000 }); track(v); assertEq(v.status, 'submitted', `${r.id}: ${v.code || ''} ${v.status || ''}`); }
        for (const t of tallyIds) { resB[t] = await waitResult(t, qb.query_id); assertEq(resB[t].status, 'released', `${t} status`); }
        assertEq(Number(unshard(resB['tally-a'].agg_share, resB['tally-b'].agg_share)), 4, 'count');
      } finally { setOrigin(askerOrigin); }
    }, { needs: ['tally.unshard'] });
    await rep.step('incident.drop-unknown', 'response lost AFTER the vendor processed the write: outcome UNKNOWN, no auto-retry; resend with the SAME key replays the one incident', async () => {
      setOrigin(undefined);
      try {
        probe.mode = 'drop-after-forward'; probe.writes = 0;
        let outcome = 'known';
        try { await viaProxy.callTool('file_joint_incident', filingB(), { timeoutMs: 1500 }); } catch (e) { outcome = e instanceof McpError ? 'unknown' : 'weird'; }
        assertEq(outcome, 'unknown', 'client outcome'); assertEq(probe.writes, 1, 'asker must not auto-retry a write of unknown outcome');
        probe.mode = 'pass';
        const { value: v } = await client.vendor.callTool('file_joint_incident', filingB(), { timeoutMs: 30000 });
        assertEq(v.ok, true, `${v.code || ''} ${v.reason || ''}`); assertEq(v.replayed, true, 'the first send had succeeded, so the resend must replay');
        const { value: again } = await client.vendor.callTool('file_joint_incident', filingB(), { timeoutMs: 30000 });
        assertEq(again.incident_id, v.incident_id, 'still one incident for this key');
        return `${v.incident_id} replayed`;
      } finally { setOrigin(askerOrigin); }
    }, { needs: ['roundB.run', 'incident.file'] });
    await rep.step('incident.public-list', 'vendor /incidents.json shows exactly one incident per query_id (no duplicates after either unknown outcome)', async () => {
      const r = await fetch(base('vendor') + '/incidents.json'); assert(r.ok, `GET /incidents.json -> ${r.status}`);
      const j = await r.json();
      const count = (id) => { let n = 0; (function w(v) { if (Array.isArray(v)) v.forEach(w); else if (v && typeof v === 'object') { if (v.query_id === id) n++; Object.values(v).forEach(w); } })(j); return n; };
      assertEq(count(q.query_id), 1, 'incidents for the main query'); assertEq(count(qb.query_id), 1, 'incidents for query B');
    }, { needs: ['incident.drop-unknown'] });
  } finally { await probe.close(); }

  // ---------- 7. negative paths: duplicates, replay, budget ----------
  await rep.step('neg.responder-replay', 'responder replay of the same query_id: ALREADY_ANSWERED with the original receipt; tally count stays 7', async () => {
    const { value: v } = await client.r1.callTool('neighbor_answer_query', { query: q }, { timeoutMs: 30000 });
    assertEq(v.ok, false, 'ok'); assertEq(v.code, 'ALREADY_ANSWERED', 'code'); assertEq((v.receipt || v).commitment, receipts.r1.commitment, 'original receipt (top level or under `receipt`)');
    const after = await waitResult('tally-a', q.query_id); assertEq(after.submitted, 7, 'submitted still 7');
  }, { needs: ['responders.answer', 'tally.results'] });
  await rep.step('neg.tally-garbage', 'a browser cannot see neighbor_submit_share; a server-side forged report is refused and changes nothing', async () => {
    const srv = await connect(base('tally-a')); // no browser Origin = a server-side caller
    const browserView = (await client['tally-a'].listTools()).map((t) => t.name);
    assert(!browserView.includes('neighbor_submit_share'), 'neighbor_submit_share must not be offered to the asker browser');
    const { value: v } = await srv.callTool('neighbor_submit_share', { report: { schema: 'neighbor-report/0.1', query_id: q.query_id, query_hash: queryHash(q), responder_id: 'r1', report_id: '0000000000000000', nonce: 'AAAAAAAAAAAAAAAAAAAAAA', public_share: '', input_share: { forged: true }, commitment: '0'.repeat(64), sent_at: '2026-12-15T09:15:00Z', sig: 'AAAA' } });
    assertEq(v.ok, false, 'forged report must be refused');
    const after = await waitResult('tally-a', q.query_id); assertEq(after.submitted, 7, 'submitted unchanged');
  }, { needs: ['tally.results'] });
  await rep.step('neg.query-budget', 'a second neighbor_open_query for the same (asker, feed, field, deviation) is refused QUERY_BUDGET (differencing)', async () => {
    const { value: v } = await client['tally-a'].callTool('neighbor_open_query', { query: { ...q, query_id: newUuid() } });
    assertEq(v.ok, false, 'must be refused'); assertEq(v.code, 'QUERY_BUDGET', 'code');
  }, { needs: ['q.open'] });

  // ---------- 8. negative path: below cohort (only 4 of 7 submit) ----------
  const q2 = makeQuery({ field: 'rate', deviation: 'precision_loss' });
  const res2 = {};
  await rep.step('neg.below-open', `below cohort: query opened, only r1-r4 are asked (window ${windowSeconds}s)`, async () => {
    for (const t of tallyIds) { const { value: v } = await client[t].callTool('neighbor_open_query', { query: q2 }); assertEq(v.ok, true, `${t}: ${v.code || ''} ${v.reason || ''}`); }
    for (const id of ['r1', 'r2', 'r3', 'r4']) { const { value: v } = await client[id].callTool('neighbor_answer_query', { query: q2 }, { timeoutMs: 30000 }); assertEq(v.status, 'submitted', `${id} status`); }
  }, { needs: ['tally.results', ...['r1', 'r2', 'r3', 'r4'].map((r) => `origin.${r}`)] });
  await rep.step('neg.below-withheld', 'timeout with 4 < n_min 5 submitted: both tallies WITHHOLD, no share released', async () => {
    for (const t of tallyIds) {
      const v = await waitResult(t, q2.query_id, (windowSeconds + 20) * dayMs); res2[t] = v;
      assertEq(v.status, 'withheld', `${t} status`); assertEq(v.submitted, 4, `${t} submitted`); assertEq(v.n_min, c.n_min, 'n_min');
      assert(!('agg_share' in v), `${t} must not release a share`);
    }
  }, { needs: ['neg.below-open'] });
  await rep.step('neg.late-submit', 'a responder answering after close: not counted (receipt partial or refused); result stays withheld at 4', async () => {
    const { value: v } = await client.r5.callTool('neighbor_answer_query', { query: q2 }, { timeoutMs: 30000 }).catch((e) => ({ value: { ok: false, code: 'THREW', reason: e.message } }));
    assert((v.ok === true && v.status !== 'submitted') || v.ok === false, `late answer must not be a clean submission (want status partial/failed or a refusal): ${JSON.stringify(v).slice(0, 160)}`);
    for (const t of tallyIds) { const r = await waitResult(t, q2.query_id); assertEq(r.status, 'withheld', `${t} still withheld`); assertEq(r.submitted, 4, `${t} submitted`); }
  }, { needs: ['neg.below-withheld'] });
  await rep.step('neg.below-filing', 'filing with withheld/below-threshold evidence is refused by the vendor and no incident is created', async () => {
    const { value: v } = await client.vendor.callTool('file_joint_incident', { idempotency_key: newUuid(), query: q2, evidence: { tally_results: [res2['tally-a'], res2['tally-b']] }, likely_cause_version: '2.3.0', contact_origin: askerOrigin }, { timeoutMs: 30000 });
    assertEq(v.ok, false, 'must be refused'); assert(v.code, 'refusal needs a code'); assert(!v.incident_id, 'no incident');
    return v.code;
  }, { needs: ['neg.below-withheld', 'origin.vendor'] });

  // ---------- 10. what the asker saw ----------
  await rep.step('privacy.asker-view', 'across everything the asker received: no bit, salt, input share or monitor detail; only receipts, two aggregate shares and the count', async () => {
    const keys = new Set(); seen.forEach((v) => allKeys(v, keys));
    const bad = [...keys].filter((k) => FORBIDDEN_KEYS.includes(k) && k !== 'agg_share');
    assert(bad.length === 0, `forbidden keys seen by the asker: ${bad.join(', ')}`);
  }, { needs: ['tally.results'] });

  return { rep, count, incident, cause };
}

/** A tiny HTTP proxy in front of the vendor that can drop a response after the vendor processed a write, or swallow a request. */
async function startFaultProxy(target) {
  const p = { mode: 'pass', writes: 0, url: '', close: null };
  const server = http.createServer(async (req, res) => {
    const chunks = []; for await (const ch of req) chunks.push(ch);
    const body = Buffer.concat(chunks);
    const isWrite = body.includes('file_joint_incident');
    if (isWrite) p.writes++;
    if (isWrite && p.mode === 'swallow') return; // never answer, never forward
    const headers = {}; for (const [k, v] of Object.entries(req.headers)) if (!['host', 'connection', 'content-length'].includes(k)) headers[k] = v;
    const up = await fetch(target + req.url, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body });
    const out = Buffer.from(await up.arrayBuffer());
    if (isWrite && p.mode === 'drop-after-forward') return req.socket.destroy();
    const h = Object.fromEntries(up.headers); delete h['content-length']; delete h['content-encoding']; delete h['transfer-encoding'];
    res.writeHead(up.status, h); res.end(out);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  p.url = `http://127.0.0.1:${server.address().port}`;
  p.close = () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); });
  return p;
}
