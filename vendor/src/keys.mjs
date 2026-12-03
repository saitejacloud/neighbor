// The vendor's Ed25519 key: made on first start in <keyDir>, never printed or committed.
import { generateKeyPairSync, createPrivateKey, createPublicKey, sign } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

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

export function loadOrCreateSigner(keyDir) {
  const file = path.join(keyDir, "vendor-ed25519.pem");
  mkdirSync(keyDir, { recursive: true, mode: 0o700 });
  if (!existsSync(file)) {
    const { privateKey } = generateKeyPairSync("ed25519");
    writeFileSync(file, privateKey.export({ format: "pem", type: "pkcs8" }), { mode: 0o600 });
  }
  return makeSigner(createPrivateKey(readFileSync(file)));
}
