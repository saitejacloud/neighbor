// Contract conformance checks any third-party neighbor responder, tally or vendor can run.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { connect, McpClient, newUuid } from './mcp-client.mjs';
import { Report, assert, assertEq } from './report.mjs';
import { CONTRACT_DIR, cohort, makeQuery, queryHash, verifyObjectSig, allKeys, FORBIDDEN_KEYS, validateQuery, nowIso } from './common.mjs';

const HEX64 = /^[0-9a-f]{64}$/;
const HEX16 = /^[0-9a-f]{16}$/;

export async function fetchPublicKey(base, origin) {
  try {
    const r = await fetch(`${base}/.well-known/neighbor.json`, { headers: origin ? { origin } : {} });
    if (!r.ok) return null;
    const j = await r.json();
    const found = [];
    (function walk(v, k = '') { if (typeof v === 'string' && /^[A-Za-z0-9_-]{43}$/.test(v) && /key/i.test(k)) found.push(v); else if (v && typeof v === 'object') for (const [kk, x] of Object.entries(v)) walk(x, kk); })(j);
    return found[0] || null;
  } catch { return null; }
}

export function invalidQueries() {
  const dir = join(CONTRACT_DIR, 'examples', 'invalid');
  return readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => ({ name: f, query: JSON.parse(readFileSync(join(dir, f), 'utf8')) }));
}

/** Checks common to every origin: MCP handshake, CORS for the asker origin, tools/list. */
export async function checkOriginBasics(rep, id, base, { askerOrigin, expectTools, forbidTools = [] }) {
  const p = (s) => `${id}.${s}`;
  const ctx = {};
  await rep.step(p('mcp-init'), `${id}: MCP initialize over POST /mcp`, async () => {
    ctx.client = await connect(base, { origin: askerOrigin });
    const v = ctx.client.init.result && ctx.client.init.result.protocolVersion;
    assert(v, 'initialize result has no protocolVersion');
    return `protocol ${v}`;
  });
  await rep.step(p('cors-expose'), `${id}: Access-Control-Expose-Headers includes Mcp-Session-Id`, async () => {
    const h = ctx.client.init.headers;
    assert((h.get('access-control-expose-headers') || '').toLowerCase().includes('mcp-session-id'), 'missing Expose-Headers: Mcp-Session-Id (browser clients read the session id with it)');
    const ao = h.get('access-control-allow-origin');
    assert(ao === '*' || ao === askerOrigin, `Access-Control-Allow-Origin is ${ao}, want * or ${askerOrigin}`);
  }, { needs: [p('mcp-init')] });
  await rep.step(p('cors-preflight'), `${id}: OPTIONS preflight allows content-type, mcp-session-id, mcp-protocol-version, accept`, async () => {
    const r = await fetch(`${base}/mcp`, { method: 'OPTIONS', headers: { origin: askerOrigin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type, mcp-session-id, mcp-protocol-version, accept' } });
    assert(r.status >= 200 && r.status < 300, `preflight status ${r.status}`);
    const allow = (r.headers.get('access-control-allow-headers') || '').toLowerCase();
    for (const h of ['content-type', 'mcp-session-id', 'mcp-protocol-version', 'accept']) assert(allow.includes(h) || allow === '*', `Allow-Headers missing ${h}`);
  });
  await rep.step(p('tools-list'), `${id}: tools/list exposes ${expectTools.join(', ')}`, async () => {
    ctx.tools = await ctx.client.listTools();
    const names = ctx.tools.map((t) => t.name);
    for (const t of expectTools) assert(names.includes(t), `missing tool ${t} (has: ${names.join(', ') || 'none'})`);
    for (const t of forbidTools) assert(!names.includes(t), `tool ${t} must not be offered to a browser agent`);
    return names.join(', ');
  }, { needs: [p('mcp-init')] });
  return ctx;
}

/** Responder conformance (contract 2.1, 3.1, 3.2). Side effect: answers one fresh query (submits shares to its tallies). */
export async function checkResponder(rep, base, { askerOrigin = cohort().asker.origin, id = 'responder', tallies, queryOver = {} } = {}) {
  const ctx = await checkOriginBasics(rep, id, base, { askerOrigin, expectTools: ['neighbor_describe', 'neighbor_answer_query'], forbidTools: ['neighbor_submit_share', 'neighbor_open_query', 'neighbor_get_result'] });
  const s = (x) => `${id}.${x}`;
  let described, key;
  await rep.step(s('describe'), `${id}: neighbor_describe returns public facts only`, async () => {
    const { value: d } = await ctx.client.callTool('neighbor_describe', {});
    assertEq(d.ok, true, 'neighbor_describe ok');
    assertEq(d.schema, 'neighbor-query/0.1', 'schema');
    assert(typeof d.responder_id === 'string' && typeof d.display_name === 'string', 'responder_id/display_name');
    assert(Array.isArray(d.feeds) && d.feeds.includes(cohort().feed_id), 'feeds must list the feed');
    assert(typeof d.signing_key === 'string' && Buffer.from(d.signing_key, 'base64url').length === 32, 'signing_key must be 32 raw bytes, base64url');
    assert(Array.isArray(d.tallies) && d.tallies.length === 2, 'tallies must list two tally origins');
    const bad = [...allKeys(d)].filter((k) => FORBIDDEN_KEYS.includes(k));
    assert(bad.length === 0, `neighbor_describe leaks private-looking keys: ${bad.join(', ')}`);
    described = d; key = d.signing_key;
    return `${d.responder_id} (${d.display_name})`;
  }, { needs: [s('mcp-init')] });

  const q = makeQuery({ field: 'trade_count', deviation: 'null_rate', since: '2026-12-15T02:00:00Z', issued_at: '2026-12-15T09:14:27Z', ...queryOver });
  let receipt;
  await rep.step(s('schema-valid'), `${id}: (setup) the test query validates against query.schema.json`, async () => { assert(validateQuery(q), JSON.stringify(validateQuery.errors)); });
  if (tallies) {
    await rep.step(s('open-query'), `${id}: (setup) neighbor_open_query accepted by both tallies`, async () => {
      for (const t of tallies) { const c = await connect(t, { origin: askerOrigin }); const { value } = await c.callTool('neighbor_open_query', { query: q }); assertEq(value.ok, true, `neighbor_open_query at ${t}: ${value.reason || ''}`); }
    }, { needs: [s('schema-valid')] });
  }
  await rep.step(s('answer'), `${id}: neighbor_answer_query returns a well-formed signed receipt`, async () => {
    const { value: r, hasText, hasStructured } = await ctx.client.callTool('neighbor_answer_query', { query: q }, { timeoutMs: 30000 });
    assertEq(r.ok, true, `neighbor_answer_query ok (${r.code || ''} ${r.reason || ''})`);
    assertEq(r.schema, 'neighbor-receipt/0.1', 'receipt schema');
    assertEq(r.query_id, q.query_id, 'query_id echoed');
    assertEq(r.query_hash, queryHash(q), 'query_hash = sha256(canonical query bytes)');
    assert(HEX64.test(r.commitment || ''), 'commitment must be 64 hex chars');
    if (described) assertEq(r.responder_id, described.responder_id, 'responder_id matches neighbor_describe');
    assert(['submitted', 'partial', 'failed'].includes(r.status), `status ${r.status}`);
    assert(Array.isArray(r.tallies), 'tallies array');
    for (const t of r.tallies) assert(HEX16.test(t.report_id || '') && t.tally && t.ack_sig, 'tally ack needs tally, report_id (16 hex), ack_sig');
    if (tallies) assertEq(r.status, 'submitted', 'status with both tallies up');
    assert(hasText && hasStructured, 'tool result must carry a text item and structuredContent');
    receipt = r;
    return `status ${r.status}, ${r.tallies.length} tally acks`;
  }, { needs: [s('mcp-init'), s('schema-valid'), ...(tallies ? [s('open-query')] : [])] });
  await rep.step(s('receipt-sig'), `${id}: receipt signature verifies with the published signing_key`, async () => {
    const v = verifyObjectSig(receipt, key);
    assert(v.ok, v.how);
    return `verified (${v.how})`;
  }, { needs: [s('answer'), s('describe')] });
  await rep.step(s('no-leak'), `${id}: the response never contains the bit, salt, a share or monitor details`, async () => {
    const bad = [...allKeys(receipt)].filter((k) => FORBIDDEN_KEYS.includes(k));
    assert(bad.length === 0, `forbidden keys in receipt: ${bad.join(', ')}`);
    const wire = JSON.stringify(receipt);
    assert(!/"(bit|salt)"/.test(wire), 'bit/salt in wire text');
  }, { needs: [s('answer')] });
  await rep.step(s('replay'), `${id}: same query_id again -> ALREADY_ANSWERED, same receipt, no second submission`, async () => {
    const { value: r2 } = await ctx.client.callTool('neighbor_answer_query', { query: q }, { timeoutMs: 30000 });
    assertEq(r2.ok, false, 'second answer must be refused');
    assertEq(r2.code, 'ALREADY_ANSWERED', 'code');
    assertEq((r2.receipt || r2).commitment, receipt.commitment, 'original receipt returned (same commitment; at top level or under `receipt`)');
  }, { needs: [s('answer')] });
  await rep.step(s('refuse-invalid'), `${id}: every invalid example query is refused with ok:false and a code`, async () => {
    const bads = invalidQueries();
    assert(bads.length >= 10, 'invalid examples missing');
    const problems = [];
    for (const { name, query } of bads) {
      const { value: r } = await ctx.client.callTool('neighbor_answer_query', { query }, { timeoutMs: 15000 }).catch((e) => ({ value: { ok: 'threw', reason: e.message } }));
      if (r.ok !== false || !r.code || !r.reason) problems.push(`${name}: got ${JSON.stringify(r).slice(0, 120)}`);
      if (r.schema === 'neighbor-receipt/0.1') problems.push(`${name}: issued a receipt`);
    }
    assert(problems.length === 0, problems.join(' | '));
    return `${bads.length} invalid queries refused`;
  }, { needs: [s('mcp-init')] });
  return { ctx, receipt, described };
}

/** Tally conformance (contract 2.2) using a fresh query. */
export async function checkTally(rep, base, { askerOrigin = cohort().asker.origin, id = 'tally' } = {}) {
  const ctx = await checkOriginBasics(rep, id, base, { askerOrigin, expectTools: ['neighbor_open_query', 'neighbor_get_result'] });
  const s = (x) => `${id}.${x}`;
  const q = makeQuery({ field: 'published_at', deviation: 'staleness', query_id: newUuid() });
  await rep.step(s('open'), `${id}: neighbor_open_query registers a query`, async () => {
    const { value: v } = await ctx.client.callTool('neighbor_open_query', { query: q });
    assertEq(v.ok, true, `open (${v.code || ''} ${v.reason || ''})`);
    assertEq(v.query_id, q.query_id, 'query_id');
    assertEq(v.n_min, cohort().n_min, 'n_min'); assertEq(v.k, cohort().k, 'k'); assertEq(v.cohort_size, cohort().responders.length, 'cohort_size');
    assert(/^20\d\d-.*Z$/.test(v.closes_at || ''), 'closes_at UTC');
  }, { needs: [s('mcp-init')] });
  await rep.step(s('budget'), `${id}: a second query for the same (asker, feed, field, deviation) is refused QUERY_BUDGET`, async () => {
    const { value: v } = await ctx.client.callTool('neighbor_open_query', { query: { ...q, query_id: newUuid() } });
    assertEq(v.ok, false, 'second open must be refused'); assertEq(v.code, 'QUERY_BUDGET', 'code');
  }, { needs: [s('open')] });
  await rep.step(s('open-status'), `${id}: neighbor_get_result before close reports status open with a count of submissions only`, async () => {
    const { value: v } = await ctx.client.callTool('neighbor_get_result', { query_id: q.query_id });
    assertEq(v.ok, true, 'ok'); assertEq(v.status, 'open', 'status');
    assert(!('agg_share' in v), 'no agg_share while open');
  }, { needs: [s('open')] });
  await rep.step(s('submit-not-for-browsers'), `${id}: a browser (asker Origin) cannot submit shares: neighbor_submit_share is hidden from tools/list or refused`, async () => {
    const names = (await ctx.client.listTools()).map((t) => t.name);
    if (!names.includes('neighbor_submit_share')) return 'hidden from the browser tool list';
    const { value: v } = await ctx.client.callTool('neighbor_submit_share', { report: { schema: 'neighbor-report/0.1', query_id: q.query_id, responder_id: 'r1' } }).catch((e) => ({ value: { ok: false, code: 'THREW', reason: e.message } }));
    assertEq(v.ok, false, 'a browser call to neighbor_submit_share must be refused');
    return `refused: ${v.code}`;
  }, { needs: [s('open')] });
  await rep.step(s('reject-garbage'), `${id}: server-to-server neighbor_submit_share refuses a forged report and the count stays 0`, async () => {
    const srv = await connect(base); // no browser Origin header = a server caller
    const { value: v } = await srv.callTool('neighbor_submit_share', { report: { schema: 'neighbor-report/0.1', query_id: q.query_id, query_hash: queryHash(q), responder_id: 'r1', report_id: '0000000000000000', nonce: 'AAAAAAAAAAAAAAAAAAAAAA', public_share: '', input_share: { forged: true }, commitment: '0'.repeat(64), sent_at: '2026-12-15T09:15:00Z', sig: 'AAAA' } });
    assertEq(v.ok, false, 'forged report must be refused'); assert(v.code, 'refusal needs a code');
    const { value: st } = await ctx.client.callTool('neighbor_get_result', { query_id: q.query_id });
    assertEq(st.submitted, 0, 'submitted count unchanged');
    return v.code;
  }, { needs: [s('open')] });
  await rep.step(s('unknown'), `${id}: neighbor_get_result for an unknown query_id is refused`, async () => {
    const { value: v } = await ctx.client.callTool('neighbor_get_result', { query_id: newUuid() });
    assertEq(v.ok, false, 'unknown query refused');
  }, { needs: [s('mcp-init')] });
  return ctx;
}

/** Vendor conformance (contract 2.3), read-only plus one refusal check. */
export async function checkVendor(rep, base, { askerOrigin = cohort().asker.origin, id = 'vendor' } = {}) {
  const ctx = await checkOriginBasics(rep, id, base, { askerOrigin, expectTools: ['vendor_status', 'vendor_read_changelog', 'file_joint_incident'] });
  const s = (x) => `${id}.${x}`;
  const feed = cohort().feed_id;
  await rep.step(s('status'), `${id}: vendor_status is green ("is it down?" says fine)`, async () => {
    const { value: v } = await ctx.client.callTool('vendor_status', { feed_id: feed });
    assertEq(v.ok, true, 'ok'); assertEq(v.status, 'operational', 'status');
  }, { needs: [s('mcp-init')] });
  await rep.step(s('changelog'), `${id}: vendor_read_changelog returns the raw v2.3.0 entry`, async () => {
    const { value: v } = await ctx.client.callTool('vendor_read_changelog', { feed_id: feed, since: '2026-12-14T00:00:00Z', until: '2026-12-16T00:00:00Z' });
    assertEq(v.ok, true, 'ok');
    const e = (v.entries || []).find((x) => x.version === '2.3.0');
    assert(e, 'no v2.3.0 entry'); assertEq(e.released_at, '2026-12-15T02:05:00Z', 'released_at');
    assert(Array.isArray(e.fields) && e.fields.includes('notional') && typeof e.body_markdown === 'string' && typeof e.title === 'string', 'entry shape');
  }, { needs: [s('mcp-init')] });
  await rep.step(s('refuse-forged'), `${id}: file_joint_incident refuses forged evidence and changes nothing`, async () => {
    const q = makeQuery();
    const forged = { tally: 'tally-a', status: 'released', submitted: 7, rejected: 0, agg_share: '0300000000000000', agg_param: null, query_hash: queryHash(q), sig: 'AAAA' };
    const { value: v } = await ctx.client.callTool('file_joint_incident', { idempotency_key: newUuid(), query: q, evidence: { tally_results: [forged, { ...forged, tally: 'tally-b' }] }, likely_cause_version: '2.3.0', contact_origin: askerOrigin });
    assertEq(v.ok, false, 'forged evidence must be refused'); assert(v.code, 'refusal needs a code');
    return v.code;
  }, { needs: [s('mcp-init')] });
  return ctx;
}

export { Report };
