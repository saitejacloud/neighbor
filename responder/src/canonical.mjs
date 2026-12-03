// Canonical forms from CONTRACT.md: query canonical bytes, query_hash, base64url helpers,
// and Ed25519 signing over "canonical JSON without sig" (keys in listed order, no whitespace).
import { createHash, createPrivateKey, createPublicKey, sign, verify } from "node:crypto";

export const QUERY_KEY_ORDER = ["schema", "query_id", "feed_id", "field", "deviation", "since", "baseline_hours", "issued_at", "asker"];

export const b64u = (buf) => Buffer.from(buf).toString("base64url");
export const fromB64u = (s) => Buffer.from(s, "base64url");
export const sha256 = (...parts) => createHash("sha256").update(Buffer.concat(parts.map((p) => Buffer.from(p)))).digest();

export function canonicalQuery(query) {
  const o = {};
  for (const k of QUERY_KEY_ORDER) o[k] = query[k];
  return JSON.stringify(o);
}

export function queryHash(query) {
  return sha256(Buffer.from(canonicalQuery(query), "utf8")); // 32 bytes
}

// Objects are built in the contract's key order; JSON.stringify keeps insertion order.
export function canonicalWithoutSig(obj) {
  const { sig: _sig, ...rest } = obj;
  return JSON.stringify(rest);
}

export function signObject(obj, privateKeyPem) {
  const key = createPrivateKey(privateKeyPem);
  return b64u(sign(null, Buffer.from(canonicalWithoutSig(obj), "utf8"), key));
}

export function verifyObject(obj, publicKeyB64u) {
  try {
    const jwk = { kty: "OKP", crv: "Ed25519", x: publicKeyB64u };
    const key = createPublicKey({ key: jwk, format: "jwk" });
    return verify(null, Buffer.from(canonicalWithoutSig(obj), "utf8"), key, fromB64u(obj.sig));
  } catch {
    return false;
  }
}
