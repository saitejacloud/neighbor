// Unshard a Prio3Count aggregate in the browser with BigInt (no prio3 library here).
// Each tally releases an aggregate share: one Field64 element, 8 bytes little-endian,
// as 16 hex characters. count = (a + b) mod p, p = 2^64 - 2^32 + 1.

export const FIELD64_P = (1n << 64n) - (1n << 32n) + 1n;

export function parseField64LE(hex) {
  if (typeof hex !== "string" || !/^[0-9a-f]{16}$/.test(hex)) throw new Error("aggregate share must be 16 lowercase hex characters");
  let v = 0n;
  for (let i = 7; i >= 0; i--) v = (v << 8n) | BigInt(parseInt(hex.slice(i * 2, i * 2 + 2), 16));
  if (v >= FIELD64_P) throw new Error("aggregate share is not a Field64 element");
  return v;
}

export function encodeField64LE(v) {
  let x = ((BigInt(v) % FIELD64_P) + FIELD64_P) % FIELD64_P;
  let out = "";
  for (let i = 0; i < 8; i++) { out += Number(x & 0xffn).toString(16).padStart(2, "0"); x >>= 8n; }
  return out;
}

export function combineShares(hexA, hexB) {
  return (parseField64LE(hexA) + parseField64LE(hexB)) % FIELD64_P;
}

/**
 * Check two released tally results belong together and combine them.
 * Returns {count, submitted, cohort_size?} or throws with a plain reason.
 */
export function combineResults(resA, resB, { queryHash, nMin } = {}) {
  for (const [name, r] of [["tally-a", resA], ["tally-b", resB]]) {
    if (!r || r.ok !== true) throw new Error(`${name} did not return a result`);
    if (r.status !== "released") throw new Error(`${name} status is ${r.status}, not released`);
    if (queryHash && r.query_hash !== queryHash) throw new Error(`${name} result is for a different query`);
  }
  if (resA.submitted !== resB.submitted) throw new Error("the tallies disagree on how many responders submitted");
  if (resA.rejected !== resB.rejected) throw new Error("the tallies disagree on how many reports were rejected");
  if (nMin != null && resA.submitted < nMin) throw new Error("fewer than n_min responders submitted");
  const count = combineShares(resA.agg_share, resB.agg_share);
  const valid = resA.submitted - (resA.rejected || 0);
  if (count > BigInt(valid)) throw new Error("combined count is larger than the number of valid reports; shares do not match");
  return { count: Number(count), submitted: resA.submitted, rejected: resA.rejected || 0 };
}
