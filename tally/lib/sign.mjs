// Ed25519 helpers for the tallies. Runtime-neutral (node:crypto only, which Workers provide
// with nodejs_compat): no files here. Keys come from tally/.keys (keys.mjs, Node) or from
// Worker secrets (hosting/workers/tally.mjs). Never printed.
import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";

export const publicKeyB64u = (privateKey) => createPublicKey(privateKey).export({ format: "jwk" }).x;
export const signB64u = (privateKey, bytes) => sign(null, bytes, privateKey).toString("base64url");

export function verifyB64u(publicB64u, bytes, sigB64u) {
  try {
    if (typeof sigB64u !== "string" || typeof publicB64u !== "string") return false;
    const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: publicB64u }, format: "jwk" });
    return verify(null, bytes, key, Buffer.from(sigB64u, "base64url"));
  } catch { return false; }
}

/** A private key from base64url PKCS#8 DER, the form Worker secrets carry. */
export const privateKeyFromPkcs8B64u = (b64u) => createPrivateKey({ key: Buffer.from(b64u, "base64url"), format: "der", type: "pkcs8" });

/**
 * The tally key set from Worker secrets (base64url strings, see hosting/scripts/keys.mjs).
 * Same shape as loadTallyKeys(): { verifyKey: 16 bytes, linkToken: string, signingKey: KeyObject }.
 */
export function tallyKeysFromSecrets({ NEIGHBOR_SIGNING_KEY, NEIGHBOR_VDAF_VERIFY_KEY, NEIGHBOR_TALLY_LINK_TOKEN }) {
  for (const [k, v] of Object.entries({ NEIGHBOR_SIGNING_KEY, NEIGHBOR_VDAF_VERIFY_KEY, NEIGHBOR_TALLY_LINK_TOKEN })) {
    if (typeof v !== "string" || !v) throw new Error(`${k} secret is not set`);
  }
  const verifyKey = Buffer.from(NEIGHBOR_VDAF_VERIFY_KEY, "base64url");
  if (verifyKey.length !== 16) throw new Error("NEIGHBOR_VDAF_VERIFY_KEY must be 16 bytes");
  return { verifyKey, linkToken: NEIGHBOR_TALLY_LINK_TOKEN.trim(), signingKey: privateKeyFromPkcs8B64u(NEIGHBOR_SIGNING_KEY) };
}
