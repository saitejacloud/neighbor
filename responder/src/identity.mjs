// A responder's Ed25519 identity from key material, without touching the file system:
// shared by the Node key file loader (keys.mjs) and the Worker (key from a secret).
import { createPrivateKey, createPublicKey } from "node:crypto";

/** { privateKeyPem, publicKey } where publicKey is the base64url raw 32-byte key. */
export function keysFromPem(privateKeyPem) {
  const publicKey = createPublicKey(privateKeyPem).export({ format: "jwk" }).x;
  return { privateKeyPem, publicKey };
}

/** Same, from PKCS#8 DER in base64url (the NEIGHBOR_SIGNING_KEY Worker secret). */
export function keysFromPkcs8B64u(b64u) {
  const key = createPrivateKey({ key: Buffer.from(String(b64u).trim(), "base64url"), format: "der", type: "pkcs8" });
  if (key.asymmetricKeyType !== "ed25519") throw new Error("NEIGHBOR_SIGNING_KEY is not an Ed25519 key");
  return keysFromPem(key.export({ type: "pkcs8", format: "pem" }));
}
