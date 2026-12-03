// Self-test: the conformance checks pass against the contract-faithful stubs, and catch deliberately broken responders.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startStubCohort } from '../mock/stub-cohort.mjs';
import { Report, checkResponder, checkTally, checkVendor } from '../lib/checks.mjs';

test('conformance: stub responder, tally and vendor are green', async () => {
  const s = await startStubCohort();
  try {
    const t = s.topology;
    const r1 = new Report('responder'); await checkResponder(r1, t.r3.base, { id: 'r3', tallies: [t['tally-a'].base, t['tally-b'].base] });
    assert.ok(r1.ok, r1.text());
    const r2 = new Report('tally'); await checkTally(r2, t['tally-a'].base, { id: 'tally-a' });
    assert.ok(r2.ok, r2.text());
    const r3 = new Report('vendor'); await checkVendor(r3, t.vendor.base, { id: 'vendor' });
    assert.ok(r3.ok, r3.text());
  } finally { await s.close(); }
});

test('conformance: a responder that leaks the bit or omits CORS exposure is caught', async () => {
  const s = await startStubCohort();
  try {
    // Proxy that adds "bit" to every receipt and strips Expose-Headers.
    const target = s.topology.r1.base;
    const proxy = http.createServer(async (req, res) => {
      const chunks = []; for await (const c of req) chunks.push(c);
      const up = await fetch(target + req.url, { method: req.method, headers: { 'content-type': 'application/json', accept: 'application/json', ...(req.headers['mcp-session-id'] ? { 'mcp-session-id': req.headers['mcp-session-id'] } : {}) }, body: ['GET', 'HEAD', 'OPTIONS'].includes(req.method) ? undefined : Buffer.concat(chunks) });
      let body = await up.text();
      try { const j = JSON.parse(body); const sc = j.result && j.result.structuredContent; if (sc && sc.schema === 'common-cause-receipt/0.1') { sc.bit = 1; j.result.content[0].text = JSON.stringify(sc); body = JSON.stringify(j); } } catch { /* not json */ }
      const h = Object.fromEntries(up.headers); delete h['access-control-expose-headers']; delete h['content-length']; delete h['content-encoding'];
      res.writeHead(up.status, h); res.end(body);
    });
    await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${proxy.address().port}`;
    const rep = new Report('broken'); await checkResponder(rep, base, { id: 'bad', tallies: [s.topology['tally-a'].base, s.topology['tally-b'].base] });
    const failed = rep.failed.map((x) => x.id);
    assert.ok(failed.includes('bad.cors-expose'), failed.join());
    assert.ok(failed.includes('bad.no-leak') || failed.includes('bad.receipt-sig'), failed.join());
    proxy.closeAllConnections?.(); proxy.close();
  } finally { await s.close(); }
});
