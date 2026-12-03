// Synthetic feed quillon.fx_spot.5m (contract section 6). Seeded, from scratch, stateless
// to the caller: the same (seed, time) always gives the same record.
import { parseUtc, toUtc } from "./canonical.mjs";

export const FEED_ID = "quillon.fx_spot.5m";
export const SEED = 20261215;
export const PAIRS = ["EURUSD", "GBPUSD", "USDJPY", "AUDUSD", "USDCAD"];
export const BUCKET_MS = 5 * 60 * 1000;
/** First bucket built by schema 2.3.0: notional changes from thousands of USD to USD. */
export const V23_START = "2026-12-15T02:05:00Z";
export const V23_START_MS = Date.parse(V23_START);
export const WALK_START_MS = Date.parse("2026-12-01T00:00:00Z");
export const MAX_RECORDS = 5000;

const BASE = { EURUSD: 1.0842, GBPUSD: 1.2715, USDJPY: 151.42, AUDUSD: 0.6561, USDCAD: 1.3688 };
const STEP = { EURUSD: 0.00018, GBPUSD: 0.00022, USDJPY: 0.021, AUDUSD: 0.00016, USDCAD: 0.00017 };

/** mulberry32: small seeded PRNG. */
function prng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic per-(pair, bucket) randomness, independent of call order. */
function noise(pairIndex, bucketIndex, salt) {
  const r = prng((SEED ^ Math.imul(pairIndex + 1, 0x9e3779b1) ^ Math.imul(bucketIndex + 1, 0x85ebca6b) ^ Math.imul(salt, 0xc2b2ae35)) >>> 0);
  r(); r();
  return r();
}

const walks = new Map();
function walkTo(pair, bucketIndex) {
  let w = walks.get(pair);
  if (!w) { w = [0]; walks.set(pair, w); }
  const pi = PAIRS.indexOf(pair);
  while (w.length <= bucketIndex) {
    const i = w.length;
    w.push(w[i - 1] + (noise(pi, i, 1) - 0.5) * 2 * STEP[pair]);
  }
  return w[bucketIndex];
}

export function schemaVersionAt(bucketMs) {
  return bucketMs >= V23_START_MS ? "2.3.0" : "2.2.0";
}

export function record(pair, bucketMs) {
  const pi = PAIRS.indexOf(pair);
  const i = Math.round((bucketMs - WALK_START_MS) / BUCKET_MS);
  const dp = pair === "USDJPY" ? 3 : 5;
  const rate = (BASE[pair] + walkTo(pair, i)).toFixed(dp);
  const thousands = Math.round((1000 + noise(pi, i, 2) ** 1.6 * 49000) * 10) / 10;
  const version = schemaVersionAt(bucketMs);
  const notional = version === "2.3.0" ? Math.round(thousands * 1000) : thousands;
  const trade_count = 40 + Math.floor(noise(pi, i, 3) * 360);
  const published_at = toUtc(bucketMs + 20000 + Math.floor(noise(pi, i, 4) * 21) * 1000);
  return { pair, bucket_start: toUtc(bucketMs), rate, notional, trade_count, published_at, schema_version: version };
}

/**
 * Records for buckets in [fromMs, toMs), oldest first, all pairs per bucket.
 * Returns {error, code} when the range is invalid.
 */
export function records({ from, to, pair }) {
  const fromMs = parseUtc(from);
  const toMs = parseUtc(to);
  if (fromMs == null || toMs == null) return { error: "from and to must be UTC times like 2026-12-15T02:00:00Z", code: "BAD_RANGE" };
  if (fromMs < WALK_START_MS || toMs <= fromMs) return { error: "from must be on or after 2026-12-01T00:00:00Z and before to", code: "BAD_RANGE" };
  if (pair && !PAIRS.includes(pair)) return { error: "unknown pair", code: "BAD_ARGS" };
  const pairs = pair ? [pair] : PAIRS;
  const first = Math.ceil(fromMs / BUCKET_MS) * BUCKET_MS;
  const n = Math.max(0, Math.ceil((toMs - first) / BUCKET_MS));
  if (n * pairs.length > MAX_RECORDS) return { error: `at most ${MAX_RECORDS} records per request`, code: "SPAN_TOO_LONG" };
  const out = [];
  for (let b = first; b < toMs; b += BUCKET_MS) for (const p of pairs) out.push(record(p, b));
  return { records: out };
}
