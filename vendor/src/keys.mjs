// The vendor's Ed25519 signer. Runtime-neutral: the key comes from a file (node.mjs), a
// Worker secret (hosting/workers/vendor.mjs) or is made fresh (tests). Never printed.
import { generateKeyPairSync, createPrivateKey, createPublicKey, sign } from "node:crypto";

export function makeSigner(privateKey) {
  const publicKey = createPublicKey(privateKey);
  return {
    publicKeyB64u: publicKey.export({ format: "jwk" }).x,
    /** Sign an object the contract way (3.5): JSON of the object without `sig`, in its own key order. */
    signObject(obj) {
      const { sig, ...rest } = obj;
      return { ...rest, sig: sign(null, Buffer.from(JSON.stringify(rest)), privateKey).toString("base64url") };
    },
  };
}

export function ephemeralSigner() {
  return makeSigner(generateKeyPairSync("ed25519").privateKey);
}

/** From a PEM (PKCS#8) string. */
export function signerFromPem(pem) {
  return makeSigner(createPrivateKey(pem));
}

/** From base64url PKCS#8 DER, the form Worker secrets carry (one line, no PEM armour). */
export function signerFromPkcs8B64u(b64u) {
  return makeSigner(createPrivateKey({ key: Buffer.from(b64u, "base64url"), format: "der", type: "pkcs8" }));
}
