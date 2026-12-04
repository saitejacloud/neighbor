// Pure helpers shared by the conformance script, the e2e harness and the mocks.
import { createHash, createPublicKey, createPrivateKey, sign as edSign, verify as edVerify, generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';

export const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO = join(HERE, '..', '..', '..');
export const CONTRACT_DIR = join(REPO, 'kit', 'contract');

export const P = 2n ** 64n - 2n ** 32n + 1n; // Field64 modulus
export const b64u = (buf) => Buffer.from(buf).toString('base64url');
export const sha256hex = (s) => createHash('sha256').update(s).digest('hex');
export const loadJson = (p) => JSON.parse(readFileSync(p, 'utf8'));
// NEIGHBOR_COHORT_FILE: another cohort (e.g. the hosted origins for the local Workers run, scripts/e2e/workers.mjs).
export const cohort = () => loadJson(process.env.NEIGHBOR_COHORT_FILE || join(CONTRACT_DIR, 'cohort.json'));
export const querySchema = () => loadJson(join(CONTRACT_DIR, 'query.schema.json'));

export const QUERY_KEY_ORDER = ['schema', 'query_id', 'feed_id', 'field', 'deviation', 'since', 'baseline_hours', 'issued_at', 'asker'];
/** Contract section 1: canonical query bytes. */
export function canonicalQuery(q) {
  const o = {};
  for (const k of QUERY_KEY_ORDER) o[k] = q[k];
  return JSON.stringify(o);
}
export const queryHash = (q) => sha256hex(canonicalQuery(q));

/** Contract section 4: count = (a + b) mod p, shares are 8 bytes little-endian (16 hex chars). */
export function aggShareToBigInt(hex) {
  if (!/^[0-9a-f]{16}$/.test(hex)) throw new Error('agg_share must be 16 lowercase hex chars');
  return BigInt('0x' + Buffer.from(hex, 'hex').reverse().toString('hex'));
}
export function bigIntToAggShare(n) {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(((n % P) + P) % P);
  return b.toString('hex');
}
export const unshard = (hexA, hexB) => (aggShareToBigInt(hexA) + aggShareToBigInt(hexB)) % P;

// ---- Ed25519 (raw 32-byte public keys, base64url) ----
export function publicKeyFromRaw(b64) {
  const raw = Buffer.from(b64, 'base64url');
  if (raw.length !== 32) throw new Error('public key must be 32 raw bytes');
  return createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: b64u(raw) }, format: 'jwk' });
}
export function newSigner() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const x = publicKey.export({ format: 'jwk' }).x;
  return { publicKey: x, sign: (obj) => b64u(edSign(null, Buffer.from(JSON.stringify(obj)), privateKey)) };
}
/** Contract section 3: signature is over canonical JSON of the object without `sig` (keys in the object's own order). */
export function verifyObjectSig(obj, publicKeyB64, { sigField = 'sig' } = {}) {
  const { [sigField]: sig, ...rest } = obj;
  if (typeof sig !== 'string') return { ok: false, how: 'no signature' };
  let pk;
  try { pk = publicKeyFromRaw(publicKeyB64); } catch (e) { return { ok: false, how: e.message }; }
  const variants = [['as received', rest]];
  const { ok: _ok, ...noOk } = rest;
  variants.push(['without ok', noOk]);
  for (const [how, o] of variants) {
    try {
      if (edVerify(null, Buffer.from(JSON.stringify(o)), pk, Buffer.from(sig, 'base64url'))) return { ok: true, how };
    } catch { /* try next */ }
  }
  return { ok: false, how: 'signature did not verify over the object minus sig (as received, or without ok)' };
}

/** Recursively collect all object keys (to assert nothing secret is in a response). */
export function allKeys(v, out = new Set()) {
  if (Array.isArray(v)) v.forEach((x) => allKeys(x, out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.add(k); allKeys(x, out); }
  return out;
}
export const FORBIDDEN_KEYS = ['bit', 'answer', 'salt', 'share', 'input_share', 'agg_share', 'monitor', 'monitors', 'monitor_id', 'alerts', 'fired_at', 'observed_ratio', 'rule'];

/** Reference correlation (contract section 2.3): code, not an LLM. */
export function correlate(entries, { field, firstAnomalyAt, windowMinutes = 60 }) {
  const t = Date.parse(firstAnomalyAt);
  return (entries || []).filter((e) => {
    const r = Date.parse(e.released_at);
    return Array.isArray(e.fields) && e.fields.includes(field) && r <= t && t - r <= windowMinutes * 60000;
  });
}

export function makeQuery(over = {}) {
  const c = cohort();
  return {
    schema: 'neighbor-query/0.1',
    query_id: crypto.randomUUID(),
    feed_id: c.feed_id,
    field: 'notional',
    deviation: 'unit_shift',
    since: '2026-12-15T02:00:00Z',
    baseline_hours: 72,
    issued_at: '2026-12-15T09:14:27Z',
    asker: c.asker.origin,
    ...over,
  };
}
export const nowIso = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const _ajv = new Ajv2020({ allErrors: true, strict: false });
const _validate = _ajv.compile(querySchema());
/** Validate a query against kit/contract/query.schema.json. Returns true/false; errors on validateQuery.errors. */
export function validateQuery(q) { const r = _validate(q); validateQuery.errors = _validate.errors; return r; }
