// The e2e harness itself must be green against the contract-faithful stubs.
// (The real services are exercised by `npm run e2e`, which is red until every stream has merged.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startStubCohort } from '../../../kit/test-kit/mock/stub-cohort.mjs';
import { runFlow } from '../flow.mjs';
import { unshard, bigIntToAggShare, aggShareToBigInt, P, queryHash, canonicalQuery, makeQuery, correlate } from '../../../kit/test-kit/lib/common.mjs';

test('e2e harness: full flow incl. negative paths is green on the stubs', async () => {
  const s = await startStubCohort({ windowSeconds: 2 });
  try {
    const { rep, count } = await runFlow({ topology: s.topology, windowSeconds: 2 });
    assert.ok(rep.ok, rep.text());
    assert.equal(count, 4);
  } finally { await s.close(); }
});

test('unshard: (a + b) mod p, 8-byte little-endian hex', () => {
  assert.equal(bigIntToAggShare(1n), '0100000000000000');
  assert.equal(aggShareToBigInt('0100000000000000'), 1n);
  assert.equal(unshard(bigIntToAggShare(P - 3n), bigIntToAggShare(7n)), 4n);
  assert.throws(() => aggShareToBigInt('01'));
});

test('canonical query bytes use the contract key order and are stable', () => {
  const q = makeQuery({ query_id: '3f1c2a9e-7b4d-4c1a-9e2f-5a6b7c8d9e01' });
  const shuffled = Object.fromEntries(Object.entries(q).reverse());
  assert.equal(canonicalQuery(shuffled), canonicalQuery(q));
  assert.ok(canonicalQuery(q).startsWith('{"schema":"common-cause-query/0.1","query_id":'));
  assert.equal(queryHash(q), queryHash(shuffled));
});

test('correlation: version released <=60 min before the first anomaly, same field', () => {
  const e = [{ version: '2.3.0', released_at: '2026-12-15T02:05:00Z', fields: ['notional'] }, { version: '2.2.1', released_at: '2026-12-08T10:00:00Z', fields: ['notional'] }, { version: '2.3.1', released_at: '2026-12-15T02:06:00Z', fields: ['rate'] }];
  const hits = correlate(e, { field: 'notional', firstAnomalyAt: '2026-12-15T02:10:00Z' });
  assert.deepEqual(hits.map((x) => x.version), ['2.3.0']);
});
