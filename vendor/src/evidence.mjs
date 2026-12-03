// Verification of the two tally results a joint filing carries (contract 2.2, 2.3, 3.5).
import { createPublicKey, verify } from "node:crypto";
import { queryHash } from "./canonical.mjs";

export const FIELD_P = (1n << 64n) - (1n << 32n) + 1n;

export function publicKeyFromB64u(b64u) {
  return createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: b64u }, format: "jwk" });
}

/** Signed bytes (contract 3.5): the received object without `sig`, insertion order, no whitespace. */
export function signedBytes(obj) {
  const { sig, ...rest } = obj;
  return Buffer.from(JSON.stringify(rest));
}

export function verifySig(obj, publicKeyB64u) {
  if (typeof obj?.sig !== "string" || !/^[A-Za-z0-9_-]{80,100}$/.test(obj.sig)) return false;
  try {
    return verify(null, signedBytes(obj), publicKeyFromB64u(publicKeyB64u), Buffer.from(obj.sig, "base64url"));
  } catch {
    return false;
  }
}

/** 16 hex chars, Field64 little-endian (contract 2.2) -> BigInt, or null. */
export function parseAggShare(hex) {
  if (typeof hex !== "string" || !/^[0-9a-f]{16}$/.test(hex)) return null;
  const v = BigInt(`0x${Buffer.from(hex, "hex").reverse().toString("hex")}`);
  return v < FIELD_P ? v : null;
}

const refuse = (code, reason) => ({ ok: false, code, reason });

/**
 * @param {object} args  {query, evidence}
 * @param {{tallies: {id:string}[], nMin:number}} cohort
 * @param {(tallyId:string)=>Promise<string>} getKey  resolves a tally's signing key (b64url)
 * @returns {Promise<{ok:true,count:number,submitted:number}|{ok:false,code:string,reason:string}>}
 */
export async function verifyEvidence({ query, evidence }, cohort, getKey) {
  const results = evidence?.tally_results;
  if (!Array.isArray(results) || results.length !== 2) return refuse("BAD_EVIDENCE", "evidence.tally_results must hold exactly two results, one per tally");
  const ids = cohort.tallies.map((t) => t.id);
  const seen = new Set();
  const expectedHash = queryHash(query);
  const shares = [];
  for (const r of results) {
    if (!r || typeof r !== "object" || !ids.includes(r.tally) || seen.has(r.tally)) return refuse("BAD_EVIDENCE", "results must come one from each tally");
    seen.add(r.tally);
    if (r.ok !== true || r.status !== "released") return refuse("BAD_EVIDENCE", `${r.tally} did not release a result`);
    if (r.query_hash !== expectedHash) return refuse("BAD_EVIDENCE", `${r.tally} result is for a different query`);
    if (!Number.isInteger(r.submitted) || !Number.isInteger(r.rejected ?? 0)) return refuse("BAD_EVIDENCE", `${r.tally} result has no submitted count`);
    if (r.submitted < cohort.nMin) return refuse("BAD_EVIDENCE", `${r.tally} result is below the minimum cohort`);
    const share = parseAggShare(r.agg_share);
    if (share === null) return refuse("BAD_EVIDENCE", `${r.tally} aggregate share is malformed`);
    let key;
    try { key = await getKey(r.tally); } catch { return refuse("TALLY_KEY_UNAVAILABLE", `could not read ${r.tally}'s signing key`); }
    if (!verifySig(r, key)) return refuse("BAD_EVIDENCE", `${r.tally} signature does not verify`);
    shares.push({ share, submitted: r.submitted });
  }
  if (shares[0].submitted !== shares[1].submitted) return refuse("BAD_EVIDENCE", "the two tallies disagree on how many submitted");
  const count = Number((shares[0].share + shares[1].share) % FIELD_P);
  if (count > shares[0].submitted) return refuse("BAD_EVIDENCE", "recombined count exceeds the number submitted");
  return { ok: true, count, submitted: shares[0].submitted };
}
