// Browser-safe (no Node imports): verify the two tallies' released results and
// recombine the count. Used by the asker page and the vendor. CONTRACT.md 2.2 and 4.
export const FIELD64_P = 18446744069414584321n;

function b64uToBytes(s) {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
export function hexToField64(hex) {
  if (typeof hex !== "string" || !/^[0-9a-f]{16}$/.test(hex)) throw new Error("agg_share is not 16 hex chars");
  let v = 0n;
  for (let i = 7; i >= 0; i--) v = (v << 8n) | BigInt(parseInt(hex.slice(i * 2, i * 2 + 2), 16));
  if (v >= FIELD64_P) throw new Error("agg_share is not a Field64 element");
  return v;
}
// CONTRACT.md 3.5: signed text = JSON.stringify of the received object without "sig".
export function signedText(res) {
  const { sig: _omit, ...rest } = res;
  return JSON.stringify(rest);
}
async function verifySig(publicKeyB64u, text, sigB64u) {
  const key = await crypto.subtle.importKey("raw", b64uToBytes(publicKeyB64u), { name: "Ed25519" }, false, ["verify"]);
  return crypto.subtle.verify("Ed25519", key, b64uToBytes(sigB64u), new TextEncoder().encode(text));
}

// results: [tally-a result, tally-b result]; tallyKeys: {"tally-a": b64u, "tally-b": b64u}
// expectedQueryHash: hex sha256 of the canonical query (the caller computes it).
// Returns {ok:true,count,submitted,rejected,filing_allowed} or {ok:false,code,reason}.
export async function combineResults(results, { tallyKeys, expectedQueryHash, k }) {
  const bad = (code, reason) => ({ ok: false, code, reason });
  if (!Array.isArray(results) || results.length !== 2) return bad("BAD_INPUT", "Need exactly two tally results.");
  const [a, b] = results;
  if (a?.tally !== "tally-a" || b?.tally !== "tally-b") return bad("BAD_INPUT", "Results must be from tally-a then tally-b.");
  if (a.status !== "released" || b.status !== "released") return bad("NOT_RELEASED", "Both tallies must have released.");
  if (a.query_hash !== b.query_hash || (expectedQueryHash && a.query_hash !== expectedQueryHash)) return bad("HASH_MISMATCH", "The results are for a different query.");
  if (a.submitted !== b.submitted || a.rejected !== b.rejected) return bad("COUNT_MISMATCH", "The tallies disagree on the reports aggregated.");
  for (const r of results) {
    let ok = false;
    try { ok = await verifySig(tallyKeys[r.tally], signedText(r), r.sig); } catch { ok = false; }
    if (!ok) return bad("BAD_SIGNATURE", `${r.tally} signature does not verify.`);
  }
  let count;
  try { count = (hexToField64(a.agg_share) + hexToField64(b.agg_share)) % FIELD64_P; } catch (e) { return bad("BAD_SHARE", e.message); }
  if (count > BigInt(a.submitted)) return bad("BAD_SHARE", "The combined count exceeds the number of reports.");
  const n = Number(count);
  return { ok: true, count: n, submitted: a.submitted, rejected: a.rejected, filing_allowed: n >= k };
}
